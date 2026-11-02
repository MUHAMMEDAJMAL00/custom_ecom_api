"use strict";

const {
  PlatformModule,
  Permission,
  PlatformRole,
  PlatformPermission,
  PlatformRolePermission,
  PlatformUser,
} = require("../../../database/index");
const { MODULES } = require("./catalogue");
const { PERMISSIONS } = require("../../permissions/permissions.catalogue");
const {
  PLATFORM_PERMISSIONS,
  SYSTEM_PLATFORM_ROLES,
  keyOf,
} = require("../rbac/platform-permissions.catalogue");

/** Seeds platform permissions and system roles; keeps custom role edits intact. */
async function syncPlatformRbac() {
  const permissions = [];
  for (const permission of PLATFORM_PERMISSIONS) {
    const [row] = await PlatformPermission.findOrCreate({
      where: { module: permission.module, action: permission.action },
      defaults: permission,
    });
    permissions.push(row);
  }
  const byKey = new Map(permissions.map((p) => [keyOf(p), p]));

  for (const definition of SYSTEM_PLATFORM_ROLES) {
    const [role, created] = await PlatformRole.findOrCreate({
      where: { name: definition.name },
      defaults: {
        label: definition.label,
        description: definition.description,
        is_system: true,
      },
    });

    if (definition.permissions === "*") {
      // Owner always has every permission, including future additions.
      await PlatformRolePermission.bulkCreate(
        permissions.map((permission) => ({ role_id: role.id, permission_id: permission.id })),
        { ignoreDuplicates: true },
      );
    } else if (created) {
      const rows = definition.permissions
        .map((key) => byKey.get(key))
        .filter(Boolean)
        .map((permission) => ({ role_id: role.id, permission_id: permission.id }));
      if (rows.length) await PlatformRolePermission.bulkCreate(rows, { ignoreDuplicates: true });
    }
  }

  // Map legacy role strings to the new role rows.
  const owner = await PlatformRole.findOne({ where: { name: "platform_owner" } });
  const support = await PlatformRole.findOne({ where: { name: "platform_support" } });
  if (owner) {
    await PlatformUser.update(
      { platform_role_id: owner.id, role: "platform_owner" },
      { where: { role: "platform_owner", platform_role_id: null } },
    );
  }
  if (support) {
    await PlatformUser.update(
      { platform_role_id: support.id, role: "platform_support" },
      { where: { role: "platform_support", platform_role_id: null } },
    );
  }
}

/**
 * Upserts catalogue.js and permissions.catalogue.js into the database. Safe to run on
 * every start: it never deletes, and it keeps the display fields edited on the
 * platform Module Catalogue screen (label, description, sort order, status).
 */
async function syncCatalogue() {
  for (const mod of MODULES) {
    const contract = {
      group: mod.group,
      is_core: mod.is_core,
      is_built: mod.is_built,
      depends_on: mod.depends_on,
      permission_modules: mod.permission_modules,
    };
    const [row, created] = await PlatformModule.findOrCreate({
      where: { key: mod.key },
      defaults: { key: mod.key, label: mod.label, description: mod.description, sort_order: mod.sort_order, ...contract },
    });
    if (!created) await row.update(contract);
  }

  for (const perm of PERMISSIONS) {
    await Permission.findOrCreate({ where: { module: perm.module, action: perm.action }, defaults: perm });
  }

  await syncPlatformRbac();
}

module.exports = { syncCatalogue };
