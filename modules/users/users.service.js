"use strict";

const bcrypt = require("bcrypt");
const { Op } = require("sequelize");
const { User, Role, Store, UserStoreAssign, RefreshToken, sequelize } = require("../../database/index");
const env = require("../../config/env");
const { TENANT_ROLES } = require("../../config/constants");
const AppError = require("../../utils/AppError");
const { pageParams, pageResult } = require("../../utils/paginate");
const { forgetAccount } = require("../../middleware/auth");
const { isFullAccessRole } = require("../roles/role-defaults");

// MySkin modules/users, tenant-scoped (screen 15). Role and branch ids sent by the
// client are only accepted when they belong to the same tenant (else 404).

const includeRole = { model: Role, attributes: ["id", "name"] };

async function getUserOr404(tenantId, id, options = {}) {
  const user = await User.findOne({ where: { id, tenant_id: tenantId }, include: [includeRole], ...options });
  if (!user) throw new AppError("User not found", 404);
  return user;
}

/** `actor` is the signed-in user: { id, role, isFullAccess }. */
async function roleOr404(tenantId, roleId, actor) {
  const role = await Role.findOne({ where: { id: roleId, tenant_id: tenantId } });
  if (!role) throw new AppError("Role not found", 404);
  if (role.name.toLowerCase() === TENANT_ROLES.OWNER) throw new AppError("The owner role is assigned by the platform only", 403);
  if (isFullAccessRole(role.name) && !actor?.isFullAccess) {
    throw new AppError("Only an owner or admin can give full-access roles", 403);
  }
  // Without full access, a role can only be given if it has no permission the giver lacks
  if (actor && !actor.isFullAccess && actor.roleId) {
    const { getRolePermissions } = require("../../middleware/rbac");
    const [held, target] = await Promise.all([getRolePermissions(tenantId, actor.roleId), getRolePermissions(tenantId, role.id)]);
    const extra = [...target].filter((key) => !held.has(key));
    if (extra.length) throw new AppError(`This role has permissions you don't have: ${extra.join(", ")}`, 403, "permission_not_held");
  }
  return role;
}

const isOwnerRole = (name) => (name || "").toLowerCase() === TENANT_ROLES.OWNER;

/** Owner/admin accounts may only be changed by the owner, or by themselves. */
function assertCanManage(user, actor) {
  if (!isFullAccessRole(user.Role.name) || user.id === actor?.id) return;
  if (!isOwnerRole(actor?.role)) throw new AppError("Only the shop owner can change an owner or admin account", 403);
}

async function revokeSessions(tenantId, userId, transaction) {
  await RefreshToken.update({ used_at: new Date() }, { where: { tenant_id: tenantId, user_id: userId, used_at: null }, transaction });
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

async function create(tenantId, data, actor) {
  await roleOr404(tenantId, data.role_id, actor);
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

async function update(tenantId, id, data, actor) {
  const user = await getUserOr404(tenantId, id);
  const isOwner = isOwnerRole(user.Role.name);
  if (isOwner && (data.role_id !== undefined || data.is_active === 0)) {
    throw new AppError("The shop owner cannot be demoted or deactivated here", 403);
  }
  assertCanManage(user, actor);
  if (data.role_id !== undefined && data.role_id !== user.role_id) {
    if (user.id === actor?.id) throw new AppError("You cannot change your own role", 403);
    await roleOr404(tenantId, data.role_id, actor);
  }
  const revoke = !!data.password || data.is_active === 0;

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
    if (revoke) await revokeSessions(tenantId, user.id, transaction);
  });
  forgetAccount(tenantId, user.id);
  return get(tenantId, user.id);
}

async function remove(tenantId, id, actor) {
  const user = await getUserOr404(tenantId, id);
  if (isOwnerRole(user.Role.name)) throw new AppError("The shop owner cannot be deleted", 403);
  if (user.id === actor?.id) throw new AppError("You cannot delete your own account", 400);
  assertCanManage(user, actor);
  await sequelize.transaction(async (transaction) => {
    await user.update({ is_active: 0 }, { transaction });
    await revokeSessions(tenantId, user.id, transaction);
    await user.destroy({ transaction });
  });
  forgetAccount(tenantId, user.id);
  return { message: "User deleted successfully" };
}

// ─── MySkin: reset password, branch assignments ──────────────────────────────
async function resetPassword(tenantId, id, newPassword, actor) {
  const user = await getUserOr404(tenantId, id);
  assertCanManage(user, actor);
  const hash = await bcrypt.hash(newPassword, env.bcrypt.saltRounds);
  await sequelize.transaction(async (transaction) => {
    await user.update({ password_hash: hash, password_changed_at: new Date(), must_change_password: 1 }, { transaction });
    await revokeSessions(tenantId, user.id, transaction);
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

async function assignStore(tenantId, userId, storeId, isPrimary = false, actor) {
  assertCanManage(await getUserOr404(tenantId, userId), actor);
  await storesOr404(tenantId, [storeId]);
  const existing = await UserStoreAssign.findOne({ where: { tenant_id: tenantId, user_id: userId, store_id: storeId } });
  if (existing) throw new AppError("User is already assigned to this branch.", 409);
  if (isPrimary) await UserStoreAssign.update({ is_primary: 0 }, { where: { tenant_id: tenantId, user_id: userId } });
  await UserStoreAssign.create({ tenant_id: tenantId, user_id: userId, store_id: storeId, is_primary: isPrimary ? 1 : 0 });
  forgetAccount(tenantId, userId);
  return getUserStores(tenantId, userId);
}

async function removeStore(tenantId, userId, storeId, actor) {
  assertCanManage(await getUserOr404(tenantId, userId), actor);
  await UserStoreAssign.destroy({ where: { tenant_id: tenantId, user_id: userId, store_id: storeId } });
  forgetAccount(tenantId, userId);
}

/** Platform staff act with owner-level rights inside a tenant. */
const PLATFORM_ACTOR = Object.freeze({ id: null, role: TENANT_ROLES.OWNER, isFullAccess: true });

const actorOf = (req) => ({ id: req.user.id, role: req.user.role, roleId: req.user.role_id, isFullAccess: !!req.isFullAccess });

module.exports = { list, get, create, update, remove, resetPassword, getUserStores, assignStore, removeStore, PLATFORM_ACTOR, actorOf };
