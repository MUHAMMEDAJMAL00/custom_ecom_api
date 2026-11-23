"use strict";

const { Role, Permission } = require("../database/index");

// Role permission cache, keyed by role id. Role ids are global, and a user's role is
// always one of their own tenant's roles (checked when it is assigned).
// Entries expire so a revoke reaches every Node worker, not only the one that cleared it.
const PERMISSION_CACHE_MS = 60 * 1000;
const permissionCache = new Map();

async function getRolePermissions(tenantId, roleId) {
  const hit = permissionCache.get(roleId);
  if (hit && hit.expires > Date.now()) return hit.value;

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

  permissionCache.set(roleId, { value: permissions, expires: Date.now() + PERMISSION_CACHE_MS });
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

/** Passes when the user has at least one of the given "module:action" permissions (shared lookups). */
function authorizeAny(...keys) {
  return async function (req, res, next) {
    try {
      if (req.isFullAccess) return next();
      const permissions = await getRolePermissions(req.tenantId, req.user.role_id);
      if (keys.some((key) => permissions.has(key))) return next();
      return res.status(403).json({ success: false, message: "Access denied. You don't have permission to view this." });
    } catch (err) {
      next(err);
    }
  };
}

module.exports = { authorize, authorizeAny, getRolePermissions, clearPermissionCache };
