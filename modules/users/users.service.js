"use strict";

const bcrypt = require("bcrypt");
const { Op } = require("sequelize");
const { User, Role, Store, UserStoreAssign, sequelize } = require("../../database/index");
const env = require("../../config/env");
const { TENANT_ROLES } = require("../../config/constants");
const AppError = require("../../utils/AppError");
const { pageParams, pageResult } = require("../../utils/paginate");
const { forgetAccount } = require("../../middleware/auth");

// MySkin modules/users, tenant-scoped (screen 15). Role and branch ids sent by the
// client are only accepted when they belong to the same tenant (else 404).

const includeRole = { model: Role, attributes: ["id", "name"] };

async function getUserOr404(tenantId, id, options = {}) {
  const user = await User.findOne({ where: { id, tenant_id: tenantId }, include: [includeRole], ...options });
  if (!user) throw new AppError("User not found", 404);
  return user;
}

async function roleOr404(tenantId, roleId) {
  const role = await Role.findOne({ where: { id: roleId, tenant_id: tenantId } });
  if (!role) throw new AppError("Role not found", 404);
  if (role.name === TENANT_ROLES.OWNER) throw new AppError("The owner role is assigned by the platform only", 403);
  return role;
}

async function storesOr404(tenantId, storeIds, transaction) {
  const unique = [...new Set(storeIds)];
  const found = await Store.count({ where: { id: unique, tenant_id: tenantId }, transaction });
  if (found !== unique.length) throw new AppError("Branch not found", 404);
  return unique;
}

async function assignStores(tenantId, userId, storeIds, primaryStoreId, transaction) {
  await UserStoreAssign.destroy({ where: { tenant_id: tenantId, user_id: userId }, transaction });
  if (!storeIds.length) return null;
  const primary = storeIds.includes(primaryStoreId) ? primaryStoreId : storeIds[0];
  await UserStoreAssign.bulkCreate(
    storeIds.map((storeId) => ({ tenant_id: tenantId, user_id: userId, store_id: storeId, is_primary: storeId === primary ? 1 : 0 })),
    { transaction },
  );
  return primary;
}

async function list(tenantId, query = {}) {
  const paging = pageParams(query);
  const where = { tenant_id: tenantId };
  if (query.search) {
    const like = `%${query.search}%`;
    where[Op.or] = [{ name: { [Op.like]: like } }, { username: { [Op.like]: like } }, { email: { [Op.like]: like } }];
  }
  if (query.role_id) where.role_id = parseInt(query.role_id, 10);
  if (query.is_active !== undefined && query.is_active !== "") where.is_active = parseInt(query.is_active, 10);
  const result = await User.findAndCountAll({
    where,
    include: [includeRole, { model: Store, as: "assignedStores", attributes: ["id", "name", "code"], through: { attributes: ["is_primary"] } }],
    order: [["name", "ASC"]],
    limit: paging.limit,
    offset: paging.offset,
    distinct: true,
  });
  return pageResult(result, paging);
}

async function get(tenantId, id) {
  return getUserOr404(tenantId, id, {
    include: [includeRole, { model: Store, as: "assignedStores", attributes: ["id", "name", "code"], through: { attributes: ["is_primary"] } }],
  });
}

async function create(tenantId, data) {
  await roleOr404(tenantId, data.role_id);
  return sequelize.transaction(async (transaction) => {
    const storeIds = await storesOr404(tenantId, data.store_ids || [], transaction);
    const user = await User.create({
      tenant_id: tenantId,
      role_id: data.role_id,
      name: data.name,
      username: data.username,
      email: data.email ? data.email.toLowerCase() : null,
      phone: data.phone || null,
      password_hash: await bcrypt.hash(data.password, env.bcrypt.saltRounds),
      must_change_password: data.must_change_password ? 1 : 0,
    }, { transaction });
    const primary = await assignStores(tenantId, user.id, storeIds, data.primary_store_id, transaction);
    if (primary) await user.update({ store_id: primary }, { transaction });
    return user;
  }).then((user) => get(tenantId, user.id));
}

async function update(tenantId, id, data) {
  const user = await getUserOr404(tenantId, id);
  const isOwner = user.Role.name === TENANT_ROLES.OWNER;
  if (isOwner && (data.role_id !== undefined || data.is_active === 0)) {
    throw new AppError("The shop owner cannot be demoted or deactivated here", 403);
  }
  if (data.role_id !== undefined) await roleOr404(tenantId, data.role_id);

  await sequelize.transaction(async (transaction) => {
    const changes = {};
    for (const field of ["name", "username", "phone", "role_id", "is_active"]) if (data[field] !== undefined) changes[field] = data[field];
    if (data.email !== undefined) changes.email = data.email ? data.email.toLowerCase() : null;
    if (data.password) {
      changes.password_hash = await bcrypt.hash(data.password, env.bcrypt.saltRounds);
      changes.password_changed_at = new Date();
    }
    if (data.store_ids) {
      const storeIds = await storesOr404(tenantId, data.store_ids, transaction);
      changes.store_id = await assignStores(tenantId, user.id, storeIds, data.primary_store_id, transaction);
    }
    await user.update(changes, { transaction });
  });
  forgetAccount(tenantId, user.id);
  return get(tenantId, user.id);
}

async function remove(tenantId, id, actingUserId) {
  const user = await getUserOr404(tenantId, id);
  if (user.Role.name === TENANT_ROLES.OWNER) throw new AppError("The shop owner cannot be deleted", 403);
  if (user.id === actingUserId) throw new AppError("You cannot delete your own account", 400);
  await sequelize.transaction(async (transaction) => {
    await user.update({ is_active: 0 }, { transaction });
    await user.destroy({ transaction });
  });
  forgetAccount(tenantId, user.id);
  return { message: "User deleted successfully" };
}

// ─── MySkin: reset password, branch assignments ──────────────────────────────
async function resetPassword(tenantId, id, newPassword) {
  const user = await getUserOr404(tenantId, id);
  await user.update({
    password_hash: await bcrypt.hash(newPassword, env.bcrypt.saltRounds),
    password_changed_at: new Date(),
    must_change_password: 1,
  });
  forgetAccount(tenantId, user.id);
}

async function getUserStores(tenantId, userId) {
  await getUserOr404(tenantId, userId);
  return UserStoreAssign.findAll({
    where: { tenant_id: tenantId, user_id: userId },
    include: [{ model: Store, attributes: ["id", "name", "code"] }],
    order: [["is_primary", "DESC"], ["id", "ASC"]],
  });
}

async function assignStore(tenantId, userId, storeId, isPrimary = false) {
  await getUserOr404(tenantId, userId);
  await storesOr404(tenantId, [storeId]);
  const existing = await UserStoreAssign.findOne({ where: { tenant_id: tenantId, user_id: userId, store_id: storeId } });
  if (existing) throw new AppError("User is already assigned to this branch.", 409);
  if (isPrimary) await UserStoreAssign.update({ is_primary: 0 }, { where: { tenant_id: tenantId, user_id: userId } });
  await UserStoreAssign.create({ tenant_id: tenantId, user_id: userId, store_id: storeId, is_primary: isPrimary ? 1 : 0 });
  forgetAccount(tenantId, userId);
  return getUserStores(tenantId, userId);
}

async function removeStore(tenantId, userId, storeId) {
  await getUserOr404(tenantId, userId);
  await UserStoreAssign.destroy({ where: { tenant_id: tenantId, user_id: userId, store_id: storeId } });
  forgetAccount(tenantId, userId);
}

module.exports = { list, get, create, update, remove, resetPassword, getUserStores, assignStore, removeStore };
