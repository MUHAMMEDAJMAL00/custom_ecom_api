"use strict";

const { Op } = require("sequelize");
const { Store, User, Role, UserStoreAssign, sequelize } = require("../../database/index");
const AppError = require("../../utils/AppError");
const { pageParams, pageResult } = require("../../utils/paginate");
const { enabledModules } = require("../platform/modules/entitlements.service");
const { seedBranchAccounts } = require("../accounting/chartOfAccounts.seed");

// MySkin modules/stores (branches, screen 16), tenant-scoped. MySkin's
// _seedDefaultAccounts lives in accounting/chartOfAccounts.seed.js and only runs when
// the tenant has accounting enabled.

const getAllStores = async (tenantId, query = {}) => {
  const paging = pageParams(query);
  const where = { tenant_id: tenantId };
  if (query.is_active !== undefined && query.is_active !== "") where.is_active = parseInt(query.is_active, 10);
  if (query.search) {
    where[Op.or] = [
      { name: { [Op.like]: `%${query.search}%` } },
      { code: { [Op.like]: `%${query.search}%` } },
      { phone: { [Op.like]: `%${query.search}%` } },
    ];
  }
  const result = await Store.findAndCountAll({
    where,
    order: [["created_at", "DESC"], ["id", "DESC"]],
    limit: paging.limit,
    offset: paging.offset,
  });
  return pageResult(result, paging);
};

const getStoreById = async (tenantId, id, t = null) => {
  const store = await Store.findOne({ where: { id, tenant_id: tenantId }, transaction: t });
  if (!store) throw new AppError("Branch not found", 404);
  return store;
};

const createStore = async (tenantId, data) => {
  const existing = await Store.findOne({ where: { tenant_id: tenantId, code: data.code }, attributes: ["id"] });
  if (existing) throw new AppError("Branch code already exists", 409);

  return sequelize.transaction(async (transaction) => {
    const store = await Store.create({
      tenant_id: tenantId,
      name: data.name,
      code: data.code,
      address: data.address || null,
      phone: data.phone || null,
      email: data.email || null,
      gstin: data.gstin || null,
      currency: data.currency || "INR",
      timezone: data.timezone || "Asia/Kolkata",
      allow_negative_stock: data.allow_negative_stock || 0,
    }, { transaction });
    // As in MySkin, a new branch gets the default chart of accounts — only when accounting is on
    if ((await enabledModules(tenantId)).has("accounting")) await seedBranchAccounts(tenantId, store.id, transaction);
    return store;
  });
};

const updateStore = async (tenantId, id, data) => {
  const store = await getStoreById(tenantId, id);
  if (!Object.keys(data).length) throw new AppError("No fields to update", 400);
  if (data.is_active === 0 && store.is_active) await assertNotLastActive(tenantId, store.id);
  await store.update(data);
  return store;
};

async function assertNotLastActive(tenantId, storeId) {
  const others = await Store.count({ where: { tenant_id: tenantId, is_active: 1, id: { [Op.ne]: storeId } } });
  if (!others) throw new AppError("A shop needs at least one active branch", 409);
}

// ─── Soft Delete Branch ───────────────────────────────────────────────────────
const deleteStore = async (tenantId, id) => {
  const store = await getStoreById(tenantId, id);
  await assertNotLastActive(tenantId, store.id);
  await sequelize.transaction(async (t) => {
    await store.update({ is_active: 0 }, { transaction: t });
    await store.destroy({ transaction: t });
  });
  return { message: "Branch deleted successfully" };
};

const getStoreUsers = async (tenantId, id) => {
  await getStoreById(tenantId, id);
  return UserStoreAssign.findAll({
    where: { tenant_id: tenantId, store_id: id },
    include: [
      {
        model: User,
        attributes: ["id", "name", "username", "email", "phone", "is_active"],
        include: [{ model: Role, attributes: ["id", "name"] }],
      },
    ],
    order: [[User, "name", "ASC"]],
  });
};

module.exports = { getAllStores, getStoreById, createStore, updateStore, deleteStore, getStoreUsers };
