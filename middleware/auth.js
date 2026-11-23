"use strict";

const { AUDIENCES } = require("../config/constants");
const { verifyToken, passwordVersion, bearer } = require("../utils/tokens");
const { isFullAccessRole } = require("../modules/roles/role-defaults");

// Tenant staff authentication. Kept from MySkin: inactive accounts are refused, tokens
// issued before the last password change are refused (pv), results cached briefly,
// and X-Store-ID only switches to branches the user is assigned to.
// Added: the token audience must be tenant-staff and its tenant_id must equal the
// tenant resolved from the request, so a token never works on another tenant.

const ACCOUNT_CACHE_MS = 30 * 1000;
const accountCache = new Map();

function cachedValue(key) {
  const hit = accountCache.get(key);
  return hit && hit.expires > Date.now() ? hit : null;
}

async function loadAccount(tenantId, id) {
  const key = `staff:${tenantId}:${id}`;
  const hit = cachedValue(key);
  if (hit) return hit.value;
  const { User, Role } = require("../database/index");
  const row = await User.findOne({
    where: { id, tenant_id: tenantId },
    attributes: ["id", "is_active", "password_changed_at", "role_id"],
    include: [{ model: Role, attributes: ["name"] }],
  });
  const account = row ? { is_active: !!row.is_active, pv: passwordVersion(row), role_id: row.role_id, role: row.Role?.name || null } : null;
  accountCache.set(key, { value: account, expires: Date.now() + ACCOUNT_CACHE_MS });
  return account;
}

// Branches a staff user is assigned to (for switching branch with X-Store-ID)
async function assignedStoreIds(tenantId, userId) {
  const key = `stores:${tenantId}:${userId}`;
  const hit = cachedValue(key);
  if (hit) return hit.value;
  const { UserStoreAssign } = require("../database/index");
  const rows = await UserStoreAssign.findAll({ where: { tenant_id: tenantId, user_id: userId }, attributes: ["store_id"], raw: true });
  const ids = rows.map((r) => r.store_id);
  accountCache.set(key, { value: ids, expires: Date.now() + ACCOUNT_CACHE_MS });
  return ids;
}

/** Call after deactivating a user, changing a password, or changing branch assignments. */
function forgetAccount(tenantId, id) {
  accountCache.delete(`staff:${tenantId}:${id}`);
  accountCache.delete(`stores:${tenantId}:${id}`);
}

const deny = (res, message) => res.status(401).json({ success: false, message });

async function authenticate(req, res, next) {
  try {
    const token = bearer(req);
    if (!token) return deny(res, "Access denied. No token provided.");

    const decoded = verifyToken(token, AUDIENCES.STAFF);
    if (!decoded.id || !decoded.role || !decoded.tenant_id) return deny(res, "Invalid token payload.");

    // resolveTenant runs first on every tenant route
    if (decoded.tenant_id !== req.tenantId) return deny(res, "Invalid token for this shop. Please login again.");

    const account = await loadAccount(req.tenantId, decoded.id);
    if (!account || !account.is_active || !account.role || (account.pv && decoded.pv !== account.pv)) {
      return deny(res, "Session expired. Please login again.");
    }

    // Role comes from the DB (cached 30s), so a demotion applies without waiting for token expiry
    req.user = { ...decoded, role: account.role, role_id: account.role_id };
    req.isFullAccess = isFullAccessRole(account.role);

    // Store-scoped users work in their token's branch. X-Store-ID may switch to another
    // branch only if the user is assigned to it (assignments are tenant-scoped).
    req.storeId = decoded.store_id || null;
    const requested = parseInt(req.headers["x-store-id"], 10);
    if (requested && requested !== req.storeId) {
      if ((await assignedStoreIds(req.tenantId, decoded.id)).includes(requested)) req.storeId = requested;
    }

    next();
  } catch (err) {
    if (err.name === "TokenExpiredError") return deny(res, "Session expired. Please login again.");
    if (err.name === "JsonWebTokenError") return deny(res, "Invalid token. Please login again.");
    next(err);
  }
}

// MySkin requireRole: restricts a route to tokens of the given role(s).
function requireRole(...roles) {
  const allowed = roles.map((r) => r.toLowerCase());
  return (req, res, next) => {
    if (!allowed.includes((req.user?.role || "").toLowerCase())) {
      return res.status(403).json({ success: false, message: "Access denied for this account type." });
    }
    next();
  };
}

module.exports = { authenticate, forgetAccount, requireRole };
