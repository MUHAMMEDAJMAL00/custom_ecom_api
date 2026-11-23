"use strict";

const { Op } = require("sequelize");
const { Tenant, User, Role, Store } = require("../../../database/index");
const { TENANT_ROLES } = require("../../../config/constants");
const AppError = require("../../../utils/AppError");
const usersService = require("../../users/users.service");
const audit = require("../audit/platform-audit.service");

// Shop users managed by Super Admin from the shop edit screen (platform/tenants/:id/edit).
// Reuses the shop's own users service, so the same rules apply: role and branch must
// belong to the shop, the owner keeps its role, and a password change signs the user out.

async function tenantOr404(tenantId) {
  const tenant = await Tenant.findByPk(tenantId, { attributes: ["id", "name", "slug"] });
  if (!tenant) throw new AppError("Tenant not found", 404);
  return tenant;
}

const shape = (user) => ({
  id: user.id,
  name: user.name,
  username: user.username,
  email: user.email,
  phone: user.phone,
  role_id: user.role_id,
  is_active: user.is_active ? 1 : 0,
  must_change_password: user.must_change_password ? 1 : 0,
  last_login: user.last_login,
  role: user.Role ? { id: user.Role.id, name: user.Role.name } : null,
  is_owner: user.Role?.name === TENANT_ROLES.OWNER,
});

/** Clear messages instead of "Duplicate value for username" (deleted users still hold theirs). */
async function assertFree(tenantId, { username, email }, exceptId = null) {
  const not = exceptId ? { id: { [Op.ne]: exceptId } } : {};
  if (username) {
    const taken = await User.findOne({ where: { tenant_id: tenantId, username, ...not }, paranoid: false, attributes: ["id"] });
    if (taken) throw new AppError("That username is already used in this shop", 409);
  }
  if (email) {
    const taken = await User.findOne({ where: { tenant_id: tenantId, email: email.toLowerCase(), ...not }, paranoid: false, attributes: ["id"] });
    if (taken) throw new AppError("That email is already used in this shop", 409);
  }
}

/** Users of the shop plus the roles Super Admin may give (all but owner). */
async function list(tenantId) {
  await tenantOr404(tenantId);
  const [users, roles] = await Promise.all([
    User.findAll({
      where: { tenant_id: tenantId },
      include: [{ model: Role, attributes: ["id", "name"] }],
      order: [["id", "ASC"]],
    }),
    Role.findAll({ where: { tenant_id: tenantId, name: { [Op.ne]: TENANT_ROLES.OWNER } }, attributes: ["id", "name"], order: [["id", "ASC"]] }),
  ]);
  return { users: users.map(shape), roles: roles.map((r) => ({ id: r.id, name: r.name })) };
}

/** New shop user, assigned to every branch of the shop unless branches are given. */
async function create(tenantId, data, req) {
  const tenant = await tenantOr404(tenantId);
  await assertFree(tenantId, data);
  let storeIds = data.store_ids || [];
  if (!storeIds.length) {
    const stores = await Store.findAll({ where: { tenant_id: tenantId }, attributes: ["id"], order: [["id", "ASC"]] });
    storeIds = stores.map((s) => s.id);
  }
  const user = await usersService.create(tenantId, { ...data, store_ids: storeIds }, usersService.PLATFORM_ACTOR);
  await audit.record(req, {
    action: "tenant.user.create",
    tenantId: tenant.id,
    entityType: "user",
    entityId: user.id,
    newValues: { name: user.name, username: user.username, email: user.email, role: user.Role?.name },
  });
  return shape(user);
}

/** Name, username, email, password, role or active flag; the owner keeps its role and stays active. */
async function update(tenantId, userId, data, req) {
  const tenant = await tenantOr404(tenantId);
  await assertFree(tenantId, data, userId);
  const before = shape(await usersService.get(tenantId, userId));
  const user = await usersService.update(tenantId, userId, data, usersService.PLATFORM_ACTOR);
  const changed = Object.keys(data).filter((k) => k !== "password");
  await audit.record(req, {
    action: "tenant.user.update",
    tenantId: tenant.id,
    entityType: "user",
    entityId: user.id,
    oldValues: Object.fromEntries(changed.map((k) => [k, before[k]])),
    newValues: { ...Object.fromEntries(changed.map((k) => [k, data[k]])), ...(data.password ? { password: "changed" } : {}) },
  });
  return shape(user);
}

module.exports = { list, create, update };
