"use strict";

const { Op } = require("sequelize");
const {
  sequelize,
  PlatformRole,
  PlatformPermission,
  PlatformRolePermission,
  PlatformUser,
} = require("../../../database/index");
const AppError = require("../../../utils/AppError");
const { forgetPlatformUsersForRole } = require("../../../middleware/platformAuth");

async function permissionsForRole(roleId) {
  const rows = await PlatformPermission.findAll({
    include: [{ model: PlatformRole, as: "roles", where: { id: roleId }, attributes: [], through: { attributes: [] } }],
    order: [["module", "ASC"], ["action", "ASC"]],
  });
  return rows;
}

async function list() {
  const roles = await PlatformRole.findAll({
    include: [{ model: PlatformPermission, as: "permissions", through: { attributes: [] } }],
    order: [["is_system", "DESC"], ["id", "ASC"]],
  });

  const counts = await PlatformUser.findAll({
    attributes: ["platform_role_id", [sequelize.fn("COUNT", sequelize.col("id")), "users"]],
    where: { platform_role_id: { [Op.ne]: null } },
    group: ["platform_role_id"],
    raw: true,
  });
  const countOf = new Map(counts.map((row) => [row.platform_role_id, Number(row.users)]));

  return roles.map((role) => {
    const view = role.toJSON();
    const permissions = role.permissions || [];
    return {
      ...view,
      permissions: permissions.map((permission) => ({
        id: permission.id,
        module: permission.module,
        action: permission.action,
        description: permission.description,
      })),
      permission_ids: permissions.map((permission) => permission.id),
      users: countOf.get(role.id) || 0,
    };
  });
}

async function listPermissions() {
  const rows = await PlatformPermission.findAll({
    order: [["module", "ASC"], ["action", "ASC"]],
  });
  return rows;
}

async function create(data, req) {
  const existing = await PlatformRole.findOne({ where: { name: data.name } });
  if (existing) throw new AppError("A platform role with this name already exists", 409);

  return PlatformRole.create({
    name: data.name,
    label: data.label || data.name,
    description: data.description || null,
    is_system: false,
  });
}

async function update(roleId, data, req) {
  const role = await PlatformRole.findByPk(roleId);
  if (!role) throw new AppError("Platform role not found", 404);
  if (role.is_system && data.name && data.name !== role.name) {
    throw new AppError("System role names cannot be changed", 409);
  }
  if (data.name && data.name !== role.name) {
    const duplicate = await PlatformRole.findOne({ where: { name: data.name } });
    if (duplicate) throw new AppError("A platform role with this name already exists", 409);
  }

  const changes = {};
  for (const field of ["name", "label", "description"]) {
    if (data[field] !== undefined) changes[field] = data[field];
  }
  await role.update(changes);
  forgetPlatformUsersForRole(role.id);
  return role;
}

async function remove(roleId) {
  const role = await PlatformRole.findByPk(roleId);
  if (!role) throw new AppError("Platform role not found", 404);
  if (role.is_system) throw new AppError("System roles cannot be deleted", 409);

  const users = await PlatformUser.count({ where: { platform_role_id: role.id } });
  if (users > 0) throw new AppError("Move users to another role before deleting this role", 409);

  await role.destroy();
  return { message: "Platform role deleted" };
}

async function setPermissions(roleId, permissionIds, req) {
  const role = await PlatformRole.findByPk(roleId);
  if (!role) throw new AppError("Platform role not found", 404);
  if (role.name === "platform_owner") {
    throw new AppError("The Super Admin role always has every permission", 409);
  }

  const unique = [...new Set(permissionIds)];
  const permissions = await PlatformPermission.findAll({ where: { id: unique } });
  if (permissions.length !== unique.length) throw new AppError("One or more permissions do not exist", 400);

  await sequelize.transaction(async (transaction) => {
    await PlatformRolePermission.destroy({ where: { role_id: role.id }, transaction });
    if (permissions.length) {
      await PlatformRolePermission.bulkCreate(
        permissions.map((permission) => ({ role_id: role.id, permission_id: permission.id })),
        { transaction },
      );
    }
  });

  forgetPlatformUsersForRole(role.id);

  return {
    role_id: role.id,
    permissions: await permissionsForRole(role.id),
  };
}

module.exports = {
  list,
  listPermissions,
  create,
  update,
  remove,
  setPermissions,
};
