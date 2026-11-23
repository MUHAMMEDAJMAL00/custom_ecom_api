"use strict";

const { AUDIENCES, PLATFORM_ROLES } = require("../config/constants");
const { verifyToken, passwordVersion, bearer } = require("../utils/tokens");

// Super Admin / platform staff authentication. Only tokens with audience "platform"
// are accepted, so no tenant token can ever reach a platform route.

const ACCOUNT_CACHE_MS = 30 * 1000;
const accountCache = new Map();

async function loadPlatformUser(id) {
  const hit = accountCache.get(id);
  if (hit && hit.expires > Date.now()) return hit.value;

  const { PlatformUser, PlatformRole, PlatformPermission } = require("../database/index");
  const row = await PlatformUser.findByPk(id, {
    attributes: ["id", "name", "email", "role", "status", "password_changed_at", "platform_role_id"],
  });

  let role = null;
  if (row && row.platform_role_id) {
    role = await PlatformRole.findByPk(row.platform_role_id, {
      include: [{ model: PlatformPermission, as: "permissions", through: { attributes: [] } }],
    });
  }

  // The Super Admin is either an account with the owner role and no role row, or an
  // account linked to the built-in (system) owner role. A custom role can't count as
  // owner even if it reuses the name: custom roles are never system roles.
  const isOwner = role
    ? role.name === PLATFORM_ROLES.OWNER && !!role.is_system
    : row?.role === PLATFORM_ROLES.OWNER;

  const permissions = isOwner
    ? ["*"]
    : role
      ? role.permissions.map((p) => `${p.module}:${p.action}`)
      : ["dashboard:read", "tenants:read", "modules:read", "audit_log:read"];

  const value = row
    ? {
        id: row.id,
        name: row.name,
        email: row.email,
        role: role ? role.name : row.role,
        role_id: row.platform_role_id,
        role_label: role ? role.label : row.role,
        is_owner: isOwner,
        active: row.status === "active",
        pv: passwordVersion(row),
        permissions,
      }
    : null;

  accountCache.set(id, { value, expires: Date.now() + ACCOUNT_CACHE_MS });
  return value;
}

function forgetPlatformUser(id) {
  accountCache.delete(id);
}

/** Invalidate every cached account using this role, after role permissions change. */
function forgetPlatformUsersForRole(roleId) {
  for (const [id, hit] of accountCache.entries()) {
    if (hit.value?.role_id === roleId) accountCache.delete(id);
  }
}

const deny = (res, message) => res.status(401).json({ success: false, message });

async function authenticatePlatform(req, res, next) {
  try {
    const token = bearer(req);
    if (!token) return deny(res, "Access denied. No token provided.");

    const decoded = verifyToken(token, AUDIENCES.PLATFORM);
    const user = decoded.id ? await loadPlatformUser(decoded.id) : null;
    if (!user || !user.active || (user.pv && decoded.pv !== user.pv)) {
      return deny(res, "Session expired. Please login again.");
    }

    req.platformUser = user;
    next();
  } catch (err) {
    if (err.name === "TokenExpiredError") return deny(res, "Session expired. Please login again.");
    if (err.name === "JsonWebTokenError") return deny(res, "Invalid token. Please login again.");
    next(err);
  }
}

/** Restricts a platform route to the given platform role(s). Kept for legacy routes. */
function requirePlatformRole(...roles) {
  return (req, res, next) => {
    const user = req.platformUser;
    // A custom role could be named like a built-in one; the owner check uses the real flag.
    const ok = user && roles.includes(user.role) && (user.role !== PLATFORM_ROLES.OWNER || user.is_owner);
    if (!ok) {
      return res.status(403).json({ success: false, message: "Access denied for your platform role." });
    }
    next();
  };
}

/** Dynamic permission check, e.g. requirePlatformPermission("tenants", "suspend"). */
function requirePlatformPermission(module, action) {
  return (req, res, next) => {
    const permissions = req.platformUser?.permissions || [];
    if (permissions.includes("*") || permissions.includes(`${module}:${action}`)) return next();
    return res.status(403).json({
      success: false,
      message: `Access denied. You don't have permission to ${action} ${String(module).replace(/_/g, " ")}.`,
    });
  };
}

module.exports = {
  authenticatePlatform,
  requirePlatformRole,
  requirePlatformPermission,
  forgetPlatformUser,
  forgetPlatformUsersForRole,
};
