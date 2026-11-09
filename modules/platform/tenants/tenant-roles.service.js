"use strict";

const { Tenant, RolePermission } = require("../../../database/index");
const AppError = require("../../../utils/AppError");
const rolesService = require("../../roles/roles.service");
const audit = require("../audit/platform-audit.service");

// Shop roles managed by Super Admin from the shop edit screen (platform/tenants/:id/edit).
// Reuses the shop's own roles service, so the same rules apply: system roles keep their
// names, the owner always has full access, and only permissions of the shop's enabled
// modules can be granted.

async function tenantOr404(tenantId) {
  const tenant = await Tenant.findByPk(tenantId, { attributes: ["id"] });
  if (!tenant) throw new AppError("Tenant not found", 404);
  return tenant;
}

async function list(tenantId) {
  await tenantOr404(tenantId);
  return rolesService.list(tenantId);
}

/** New role; its permissions come from `permission_ids`, or are copied from another role of the shop. */
async function create(tenantId, data, req) {
  await tenantOr404(tenantId);
  let permissionIds = data.permission_ids;
  if (!permissionIds && data.copy_from_role_id) {
    const source = await rolesService.getPermissions(tenantId, data.copy_from_role_id);
    permissionIds = source.permissions.filter((p) => p.granted).map((p) => p.id);
  }
  const role = await rolesService.create(tenantId, { name: data.name, description: data.description });
  if (permissionIds && permissionIds.length) await rolesService.setPermissions(tenantId, role.id, permissionIds);
  await audit.record(req, {
    action: "tenant.role.create",
    tenantId,
    entityType: "role",
    entityId: role.id,
    newValues: { name: role.name, permissions: permissionIds ? permissionIds.length : 0 },
  });
  return role;
}

async function update(tenantId, roleId, data, req) {
  await tenantOr404(tenantId);
  const role = await rolesService.update(tenantId, roleId, data);
  await audit.record(req, { action: "tenant.role.update", tenantId, entityType: "role", entityId: role.id, newValues: data });
  return role;
}

async function remove(tenantId, roleId, req) {
  await tenantOr404(tenantId);
  const result = await rolesService.remove(tenantId, roleId);
  await audit.record(req, { action: "tenant.role.delete", tenantId, entityType: "role", entityId: roleId });
  return result;
}

async function getPermissions(tenantId, roleId) {
  await tenantOr404(tenantId);
  return rolesService.getPermissions(tenantId, roleId);
}

async function setPermissions(tenantId, roleId, permissionIds, req) {
  await tenantOr404(tenantId);
  const before = await RolePermission.count({ where: { role_id: roleId } });
  const result = await rolesService.setPermissions(tenantId, roleId, permissionIds);
  await audit.record(req, {
    action: "tenant.role.permissions",
    tenantId,
    entityType: "role",
    entityId: roleId,
    oldValues: { permissions: before },
    newValues: { permissions: permissionIds.length },
  });
  return result;
}

module.exports = { list, create, update, remove, getPermissions, setPermissions };
