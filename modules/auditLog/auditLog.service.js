"use strict";

const { AuditLog } = require("../../database/index");
const { pageParams, pageResult } = require("../../utils/paginate");

/** Writes one tenant audit row (MySkin shape + tenant_id). Never throws. */
async function record(req, { module, action, referenceType = null, referenceId = null, oldValues = null, newValues = null }, { transaction } = {}) {
  try {
    await AuditLog.create(
      {
        tenant_id: req.tenantId,
        store_id: req.storeId || null,
        user_id: req.user?.id || null,
        module,
        action,
        reference_type: referenceType,
        reference_id: referenceId,
        old_values: oldValues ? JSON.stringify(oldValues) : null,
        new_values: newValues ? JSON.stringify(newValues) : null,
        ip_address: req.ip || null,
        user_agent: (req.headers["user-agent"] || "").slice(0, 255) || null,
      },
      { transaction },
    );
  } catch (err) {
    console.error("[AuditLog] write failed:", err.message);
  }
}

async function list(tenantId, query = {}) {
  const paging = pageParams(query);
  const where = { tenant_id: tenantId };
  if (query.module) where.module = query.module;
  if (query.user_id) where.user_id = parseInt(query.user_id, 10);
  const result = await AuditLog.findAndCountAll({ where, order: [["id", "DESC"]], limit: paging.limit, offset: paging.offset });
  return pageResult(result, paging);
}

// ─── MySkin auditLog.service API (log, getAll, getModules, getOne) ───────────
// Used by the copied MySkin modules and screens. Rows are tenant-scoped by the
// database tenant hooks (database/tenantScope.js).
const legacy = {}; // copied audit API (log, getAll, getOne, getModules)
const { Op } = require("sequelize");
const { User } = require("../../database/index");

// ─── Log creator — call this from any other service ──────────────────────────
legacy.log = async ({
  store_id,
  user_id,
  module,
  action,
  reference_type,
  reference_id,
  old_values,
  new_values,
  ip_address,
  user_agent,
}) => {
  try {
    await AuditLog.create({
      store_id,
      user_id,
      module,
      action,
      reference_type,
      reference_id,
      old_values: old_values ? JSON.stringify(old_values) : null,
      new_values: new_values ? JSON.stringify(new_values) : null,
      ip_address,
      user_agent,
    });
  } catch (err) {
    // Never crash the main request because of audit log failure
    console.error("Audit log error:", err.message);
  }
};

// ─── Get all logs with filters ────────────────────────────────────────────────
legacy.getAll = async (filters) => {
  const where = {};
  if (filters.store_id != null) where.store_id = filters.store_id;

  if (filters.module) where.module = filters.module;
  if (filters.action) where.action = filters.action;
  if (filters.user_id) where.user_id = parseInt(filters.user_id);

  if (filters.from || filters.to) {
    where.created_at = {};
    if (filters.from) where.created_at[Op.gte] = new Date(filters.from);
    if (filters.to) {
      // A plain date means "up to the end of that day", not its midnight
      const to = new Date(filters.to);
      if (/^\d{4}-\d{2}-\d{2}$/.test(String(filters.to))) to.setHours(23, 59, 59, 999);
      where.created_at[Op.lte] = to;
    }
  }

  const offset = (filters.page - 1) * filters.limit;

  const { count, rows } = await AuditLog.findAndCountAll({
    where,
    include: [{ model: User, attributes: ["id", "name", "username"] }],
    order: [["created_at", "DESC"]],
    limit: filters.limit,
    offset,
  });

  return {
    total: count,
    page: filters.page,
    limit: filters.limit,
    total_pages: Math.ceil(count / filters.limit),
    logs: rows,
  };
};

legacy.getOne = async (id, storeId = null) => {
  const where = { id };
  if (storeId != null) where.store_id = parseInt(storeId, 10);
  return await AuditLog.findOne({
    where,
    include: [{ model: User, attributes: ["id", "name", "username"] }],
  });
};

legacy.getModules = async (storeId = null) => {
  const where = {};
  if (storeId != null) where.store_id = parseInt(storeId, 10);
  const rows = await AuditLog.findAll({
    where,
    attributes: ["module"],
    group: ["module"],
    raw: true,
  });
  return rows.map((r) => r.module);
};

module.exports = { record, list, ...legacy };
