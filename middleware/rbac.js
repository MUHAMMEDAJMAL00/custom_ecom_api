"use strict";

const { Role, Permission } = require("../database/index");

// Role permission cache, keyed by role id. Role ids are global, and a user's role is
// always one of their own tenant's roles (checked when it is assigned).
const permissionCache = new Map();

async function getRolePermissions(tenantId, roleId) {
  if (permissionCache.has(roleId)) {
    return permissionCache.get(roleId);
  }

  const role = await Role.findOne({
    where: { id: roleId, tenant_id: tenantId },
    include: [
      {
        model: Permission,
        through: { attributes: [] },
        attributes: ["module", "action"],
      },
    ],
  });

  const permissions = new Set(
    (role?.Permissions || []).map(
      ({ module, action }) => `${module}:${action}`,
    ),
  );

  permissionCache.set(roleId, permissions);
  return permissions;
}

function clearPermissionCache(roleId) {
  if (roleId) {
    permissionCache.delete(roleId);
  } else {
    permissionCache.clear();
  }
}

function authorize(module, action) {
  return async function (req, res, next) {
    try {
      // owner and admin pass every permission inside their own tenant.
      // Module entitlements were already enforced by requireModule.
      if (req.isFullAccess) return next();

      const permissions = await getRolePermissions(req.tenantId, req.user.role_id);
      const key = `${module}:${action}`;

      if (!permissions.has(key)) {
        return res.status(403).json({
          success: false,
          message:
            "Access denied. You don't have permission to " +
            action +
            " " +
            module.replace(/_/g, " ") +
            ".",
        });
      }

      next();
    } catch (err) {
      next(err);
    }
  };
}

module.exports = { authorize, getRolePermissions, clearPermissionCache };
