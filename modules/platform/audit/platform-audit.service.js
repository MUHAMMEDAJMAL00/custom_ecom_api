"use strict";

const { Op } = require("sequelize");
const { PlatformAuditLog, PlatformUser, Tenant } = require("../../../database/index");
const { pageParams, pageResult } = require("../../../utils/paginate");

/**
 * Writes one platform audit row. Callers pass values that are already safe to store
 * (secrets masked). Never throws: a failed audit write is logged, not fatal.
 */
async function record(req, { action, tenantId = null, entityType = null, entityId = null, oldValues = null, newValues = null, actorId = null }, { transaction } = {}) {
  try {
    await PlatformAuditLog.create(
      {
        platform_user_id: actorId || req?.platformUser?.id || null,
        tenant_id: tenantId,
        action,
        entity_type: entityType,
        entity_id: entityId === null || entityId === undefined ? null : String(entityId),
        old_values: oldValues,
        new_values: newValues,
        ip_address: req?.ip || null,
        user_agent: (req?.headers?.["user-agent"] || "").slice(0, 255) || null,
      },
      { transaction },
    );
  } catch (err) {
    console.error("[PlatformAudit] write failed:", err.message);
  }
}

async function list(query = {}) {
  const paging = pageParams(query);
  const where = {};
  if (query.tenant_id) where.tenant_id = parseInt(query.tenant_id, 10);
  if (query.platform_user_id) where.platform_user_id = parseInt(query.platform_user_id, 10);
  if (query.action) where.action = query.action;
  if (query.from || query.to) {
    where.created_at = {};
    if (query.from) where.created_at[Op.gte] = new Date(query.from);
    if (query.to) {
      const to = new Date(query.to);
      // A date-only filter should include the whole day, not just midnight.
      if (/^\d{4}-\d{2}-\d{2}$/.test(String(query.to))) to.setHours(23, 59, 59, 999);
      where.created_at[Op.lte] = to;
    }
  }
  const result = await PlatformAuditLog.findAndCountAll({
    where,
    order: [["id", "DESC"]],
    limit: paging.limit,
    offset: paging.offset,
  });

  // Names for the list without associations on an append-only table
  const userIds = [...new Set(result.rows.map((r) => r.platform_user_id).filter(Boolean))];
  const tenantIds = [...new Set(result.rows.map((r) => r.tenant_id).filter(Boolean))];
  const [users, tenants] = await Promise.all([
    userIds.length ? PlatformUser.findAll({ where: { id: userIds }, attributes: ["id", "name"], raw: true }) : [],
    tenantIds.length ? Tenant.findAll({ where: { id: tenantIds }, attributes: ["id", "name", "slug"], raw: true }) : [],
  ]);
  const userName = new Map(users.map((u) => [u.id, u.name]));
  const tenant = new Map(tenants.map((t) => [t.id, t]));
  result.rows = result.rows.map((r) => ({
    ...r.toJSON(),
    created_at: r.createdAt,
    platform_user_name: userName.get(r.platform_user_id) || null,
    tenant_name: tenant.get(r.tenant_id)?.name || null,
    tenant_slug: tenant.get(r.tenant_id)?.slug || null,
  }));
  return pageResult(result, paging);
}

module.exports = { record, list };
