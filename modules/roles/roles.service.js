"use strict";

const { Role, Permission, RolePermission, User, sequelize } = require("../../database/index");
const { TENANT_ROLES } = require("../../config/constants");
const AppError = require("../../utils/AppError");
const { clearPermissionCache, getRolePermissions } = require("../../middleware/rbac");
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

// System role names grant full access (isFullAccessRole lowercases), so custom roles can't reuse them
const RESERVED = Object.values(TENANT_ROLES).map((n) => n.toLowerCase());
function assertNotReserved(name) {
  if (name && RESERVED.includes(String(name).trim().toLowerCase())) throw new AppError("This role name is reserved", 409);
}

async function create(tenantId, { name, description }) {
  assertNotReserved(name);
  const exists = await Role.findOne({ where: { tenant_id: tenantId, name } });
  if (exists) throw new AppError("A role with this name already exists", 409);
  return Role.create({ tenant_id: tenantId, name, description: description || null, is_system: false });
}

async function update(tenantId, id, data, actor = null) {
  const role = await getRoleOr404(tenantId, id);
  await assertCanEditRole(tenantId, role, actor);
  if (role.is_system && data.name && data.name !== role.name) throw new AppError("System roles cannot be renamed", 403);
  if (!role.is_system && data.name) assertNotReserved(data.name);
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

/**
 * A signed-in user without full access may not edit their own role, and may only add or
 * remove permissions they hold themselves, so `roles:update` can't be used to self-escalate.
 * `actor` is { roleId, isFullAccess }; platform calls pass none (Super Admin).
 */
async function assertCanEditRole(tenantId, role, actor) {
  if (!actor || actor.isFullAccess) return;
  if (role.id === actor.roleId) throw new AppError("You cannot change your own role", 403, "own_role");
}

async function assertCanGrant(tenantId, role, requested, actor) {
  if (!actor || actor.isFullAccess) return;
  const current = (await RolePermission.findAll({ where: { role_id: role.id }, attributes: ["permission_id"], raw: true })).map((r) => r.permission_id);
  const before = new Set(current);
  const after = new Set(requested);
  const changed = [...current.filter((pid) => !after.has(pid)), ...requested.filter((pid) => !before.has(pid))];
  if (!changed.length) return;
  const held = await getRolePermissions(tenantId, actor.roleId);
  const rows = await Permission.findAll({ where: { id: changed }, attributes: ["module", "action"], raw: true });
  const notHeld = rows.map((r) => `${r.module}:${r.action}`).filter((key) => !held.has(key));
  if (notHeld.length) {
    throw new AppError(`You can only grant or remove permissions you have yourself: ${notHeld.join(", ")}`, 403, "permission_not_held");
  }
}

async function setPermissions(tenantId, id, permissionIds, actor = null) {
  const role = await getRoleOr404(tenantId, id);
  if (role.name === TENANT_ROLES.OWNER) throw new AppError("The owner role always has full access", 403);
  await assertCanEditRole(tenantId, role, actor);

  const grantable = new Set((await grantablePermissions(tenantId)).map((p) => p.id));
  const requested = [...new Set(permissionIds)];
  await assertCanGrant(tenantId, role, requested, actor);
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

/** The signed-in staff user, for the self-escalation checks above. */
const actorOf = (req) => ({ roleId: req.user.role_id, isFullAccess: !!req.isFullAccess });

module.exports = { list, create, update, remove, getPermissions, setPermissions, actorOf };
