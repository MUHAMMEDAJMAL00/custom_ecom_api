"use strict";

const { Role, Permission, RolePermission, User, sequelize } = require("../../database/index");
const { TENANT_ROLES } = require("../../config/constants");
const AppError = require("../../utils/AppError");
const { clearPermissionCache } = require("../../middleware/rbac");
const { grantablePermissions } = require("../platform/modules/entitlements.service");

// MySkin modules/roles, tenant-scoped (screen 14). A permission can only be granted
// when the tenant has a module that covers it.

async function getRoleOr404(tenantId, id) {
  const role = await Role.findOne({ where: { id, tenant_id: tenantId } });
  if (!role) throw new AppError("Role not found", 404);
  return role;
}

async function list(tenantId) {
  const roles = await Role.findAll({ where: { tenant_id: tenantId }, order: [["is_system", "DESC"], ["name", "ASC"]] });
  const counts = await User.findAll({
    where: { tenant_id: tenantId },
    attributes: ["role_id", [sequelize.fn("COUNT", sequelize.col("id")), "count"]],
    group: ["role_id"],
    raw: true,
  });
  const countOf = new Map(counts.map((c) => [c.role_id, Number(c.count)]));
  return roles.map((r) => ({ ...r.toJSON(), user_count: countOf.get(r.id) || 0 }));
}

async function create(tenantId, { name, description }) {
  const exists = await Role.findOne({ where: { tenant_id: tenantId, name } });
  if (exists) throw new AppError("A role with this name already exists", 409);
  return Role.create({ tenant_id: tenantId, name, description: description || null, is_system: false });
}

async function update(tenantId, id, data) {
  const role = await getRoleOr404(tenantId, id);
  if (role.is_system && data.name && data.name !== role.name) throw new AppError("System roles cannot be renamed", 403);
  if (data.name && data.name !== role.name && (await Role.findOne({ where: { tenant_id: tenantId, name: data.name } }))) {
    throw new AppError("A role with this name already exists", 409);
  }
  await role.update(data);
  return role;
}

async function remove(tenantId, id) {
  const role = await getRoleOr404(tenantId, id);
  if (role.is_system) throw new AppError("System roles cannot be deleted", 403);
  if (await User.count({ where: { tenant_id: tenantId, role_id: role.id } })) {
    throw new AppError("Move this role's users to another role first", 409);
  }
  await sequelize.transaction(async (transaction) => {
    await RolePermission.destroy({ where: { role_id: role.id }, transaction });
    await role.destroy({ transaction });
  });
  clearPermissionCache(role.id);
  return { message: "Role deleted successfully" };
}

/** Grantable permissions with a `granted` flag for the role (permission matrix). */
async function getPermissions(tenantId, id) {
  const role = await getRoleOr404(tenantId, id);
  const [grantable, current] = await Promise.all([
    grantablePermissions(tenantId),
    RolePermission.findAll({ where: { role_id: role.id }, attributes: ["permission_id"], raw: true }),
  ]);
  const granted = new Set(current.map((c) => c.permission_id));
  return { role, permissions: grantable.map((p) => ({ ...p, granted: granted.has(p.id) })) };
}

async function setPermissions(tenantId, id, permissionIds) {
  const role = await getRoleOr404(tenantId, id);
  if (role.name === TENANT_ROLES.OWNER) throw new AppError("The owner role always has full access", 403);

  const grantable = new Set((await grantablePermissions(tenantId)).map((p) => p.id));
  const requested = [...new Set(permissionIds)];
  const refused = requested.filter((pid) => !grantable.has(pid));
  if (refused.length) {
    const rows = await Permission.findAll({ where: { id: refused }, attributes: ["module", "action"], raw: true });
    const names = rows.length ? rows.map((r) => `${r.module}:${r.action}`).join(", ") : refused.join(", ");
    throw new AppError(`These permissions belong to modules not enabled for this shop: ${names}`, 400, "permission_not_grantable");
  }

  await sequelize.transaction(async (transaction) => {
    await RolePermission.destroy({ where: { role_id: role.id }, transaction });
    if (requested.length) await RolePermission.bulkCreate(requested.map((pid) => ({ role_id: role.id, permission_id: pid })), { transaction });
  });
  clearPermissionCache(role.id);
  return getPermissions(tenantId, role.id);
}

module.exports = { list, create, update, remove, getPermissions, setPermissions };
