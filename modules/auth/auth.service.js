"use strict";

const bcrypt = require("bcrypt");
const { Op } = require("sequelize");
const { User, Role, Store, UserStoreAssign, RefreshToken, TenantDomain, sequelize } = require("../../database/index");
const env = require("../../config/env");
const { AUDIENCES } = require("../../config/constants");
const { signToken, passwordVersion } = require("../../utils/tokens");
const { hashToken, randomToken } = require("../../utils/secrets");
const { forgetAccount } = require("../../middleware/auth");
const { getRolePermissions } = require("../../middleware/rbac");
const { enabledModules, permissionPrefixes } = require("../platform/modules/entitlements.service");
const { isFullAccessRole } = require("../roles/role-defaults");
const { resolveLayout } = require("../../config/layouts");

// MySkin modules/auth/auth.service.js, made tenant-aware: every lookup is inside the
// resolved tenant, tokens carry tenant_id with audience tenant-staff, and the session
// lists only permissions of enabled modules.

const REFRESH_TOKEN_EXPIRY_DAYS = 30;
// Compared when the account is missing, so response time does not reveal valid usernames
const DUMMY_HASH = bcrypt.hashSync("no-such-account", env.bcrypt.saltRounds);
const INVALID = { status: 401, message: "Invalid username or password" };

// ─── Find User By Username Or Email (inside the tenant only) ─────────────────
async function findUser(tenantId, username) {
  return User.findOne({
    where: { tenant_id: tenantId, [Op.or]: [{ username }, { email: username.toLowerCase() }] },
    include: [{ model: Role, attributes: ["id", "name"] }],
  });
}

/** `{ "module:action": true }` for the user's role, limited to enabled modules. */
async function sessionPermissions(tenantId, user, modules) {
  const prefixes = permissionPrefixes(modules);
  const granted = await getRolePermissions(tenantId, user.role_id);
  const permissions = {};
  for (const key of granted) if (prefixes.has(key.split(":")[0])) permissions[key] = true;
  return permissions;
}

async function getUserStores(tenantId, userId) {
  const assignments = await UserStoreAssign.findAll({
    where: { tenant_id: tenantId, user_id: userId },
    include: [{ model: Store, where: { is_active: 1, tenant_id: tenantId }, attributes: ["id", "name", "code", "currency", "allow_negative_stock"] }],
    order: [["is_primary", "DESC"]],
  });
  return assignments.filter((a) => a.Store).map((a) => ({
    id: a.Store.id,
    name: a.Store.name,
    code: a.Store.code,
    currency: a.Store.currency,
    allow_negative_stock: a.Store.allow_negative_stock,
    is_primary: a.is_primary,
  }));
}

async function issueRefreshToken(tenantId, userId, transaction) {
  const raw = randomToken(48);
  await RefreshToken.create(
    { tenant_id: tenantId, user_id: userId, token_hash: hashToken(raw), expires_at: new Date(Date.now() + REFRESH_TOKEN_EXPIRY_DAYS * 86400000) },
    { transaction },
  );
  return raw;
}

/** The user object returned by login and /me. */
async function profile(tenant, user) {
  const modules = await enabledModules(tenant.id);
  const [permissions, stores, primaryDomain] = await Promise.all([
    sessionPermissions(tenant.id, user, modules),
    getUserStores(tenant.id, user.id),
    // The shop's public address (Domains screen), so "View website" links open the real storefront
    TenantDomain.findOne({
      where: { tenant_id: tenant.id, verified_at: { [Op.ne]: null } },
      order: [["is_primary", "DESC"], ["id", "ASC"]],
      attributes: ["domain"],
      raw: true,
    }),
  ]);
  const primaryStore = stores.find((s) => s.is_primary) || stores[0] || null;
  return {
    user: {
      id: user.id,
      name: user.name,
      username: user.username,
      email: user.email,
      phone: user.phone,
      role: user.Role.name,
      role_id: user.role_id,
      full_access: isFullAccessRole(user.Role.name),
      store_id: primaryStore ? primaryStore.id : null,
      allow_negative_stock: primaryStore ? primaryStore.allow_negative_stock : 0,
      must_change_password: !!user.must_change_password,
      last_login: user.last_login,
      permissions,
      stores,
    },
    tenant: {
      id: tenant.id, name: tenant.name, slug: tenant.slug, logo_url: tenant.logo_url, currency: tenant.currency,
      layout_template: resolveLayout(tenant.layout_template),
      primary_domain: primaryDomain ? primaryDomain.domain : null,
    },
    modules: [...modules],
  };
}

async function createSession(tenant, user, transaction) {
  const data = await profile(tenant, user);
  const token = signToken(
    {
      id: user.id,
      tenant_id: tenant.id,
      name: user.name,
      username: user.username,
      role: user.Role.name,
      role_id: user.role_id,
      store_id: data.user.store_id,
      pv: passwordVersion(user),
    },
    AUDIENCES.STAFF,
  );
  const refresh_token = await issueRefreshToken(tenant.id, user.id, transaction);
  return { token, refresh_token, ...data };
}

// ─── Login ────────────────────────────────────────────────────────────────────
async function login(tenant, username, password) {
  const user = await findUser(tenant.id, username);
  if (!user) {
    await bcrypt.compare(password, DUMMY_HASH);
    throw INVALID;
  }
  if (!(await bcrypt.compare(password, user.password_hash))) throw INVALID;
  if (!user.is_active) throw { status: 403, message: "Your account has been deactivated. Contact admin." };
  await user.update({ last_login: new Date() });
  return createSession(tenant, user);
}

async function me(tenant, userId) {
  const user = await User.findOne({ where: { id: userId, tenant_id: tenant.id, is_active: 1 }, include: [{ model: Role, attributes: ["id", "name"] }] });
  if (!user) throw { status: 404, message: "User not found" };
  return profile(tenant, user);
}

/** Rotates the refresh token: the old one is used up, a new pair is returned. */
async function refresh(tenant, rawToken) {
  if (!rawToken) throw { status: 401, message: "Refresh token required" };
  // A used token presented again means it was stolen: end every session of that user
  const spent = await RefreshToken.findOne({ where: { tenant_id: tenant.id, token_hash: hashToken(rawToken), used_at: { [Op.ne]: null } } });
  if (spent) {
    await RefreshToken.update({ used_at: new Date() }, { where: { tenant_id: tenant.id, user_id: spent.user_id, used_at: null } });
    throw { status: 401, message: "Session expired. Please login again." };
  }
  return sequelize.transaction(async (t) => {
    const row = await RefreshToken.findOne({
      where: { tenant_id: tenant.id, token_hash: hashToken(rawToken), used_at: null, expires_at: { [Op.gt]: new Date() } },
      transaction: t,
    });
    if (!row) throw { status: 401, message: "Session expired. Please login again." };
    await row.update({ used_at: new Date() }, { transaction: t });
    const user = await User.findOne({ where: { id: row.user_id, tenant_id: tenant.id, is_active: 1 }, include: [{ model: Role, attributes: ["id", "name"] }], transaction: t });
    if (!user) throw { status: 401, message: "Session expired. Please login again." };
    return createSession(tenant, user, t);
  });
}

async function logout(tenant, rawToken) {
  if (!rawToken) return;
  await RefreshToken.update({ used_at: new Date() }, { where: { tenant_id: tenant.id, token_hash: hashToken(rawToken), used_at: null } });
}

async function setPassword(tenant, user, newPassword) {
  await user.update({
    password_hash: await bcrypt.hash(newPassword, env.bcrypt.saltRounds),
    password_changed_at: new Date(),
    must_change_password: 0,
    invite_token_hash: null,
    invite_expires_at: null,
  });
  await RefreshToken.update({ used_at: new Date() }, { where: { tenant_id: tenant.id, user_id: user.id, used_at: null } });
  forgetAccount(tenant.id, user.id);
}

async function changePassword(tenant, userId, currentPassword, newPassword) {
  const user = await User.findOne({ where: { id: userId, tenant_id: tenant.id }, include: [{ model: Role, attributes: ["id", "name"] }] });
  if (!user || !(await bcrypt.compare(currentPassword, user.password_hash))) {
    throw { status: 400, message: "Current password is incorrect" };
  }
  await setPassword(tenant, user, newPassword);
  return { message: "Password changed", ...(await createSession(tenant, user)) };
}

/** Owner / staff invite link (screen 04 step 4): sets the first password and signs in. */
async function acceptInvite(tenant, rawToken, newPassword) {
  const user = await User.findOne({
    where: { tenant_id: tenant.id, invite_token_hash: hashToken(rawToken), invite_expires_at: { [Op.gt]: new Date() } },
    include: [{ model: Role, attributes: ["id", "name"] }],
  });
  if (!user) throw { status: 400, message: "This invite link is invalid or has expired." };
  await setPassword(tenant, user, newPassword);
  return createSession(tenant, user);
}

module.exports = { login, me, refresh, logout, changePassword, acceptInvite };
