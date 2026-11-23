"use strict";

const bcrypt = require("bcrypt");
const { Op } = require("sequelize");
const { PlatformUser, PlatformRefreshToken, PlatformRole, PlatformPermission, sequelize } = require("../../../database/index");
const env = require("../../../config/env");
const { AUDIENCES } = require("../../../config/constants");
const { signToken, passwordVersion } = require("../../../utils/tokens");
const { hashToken, randomToken } = require("../../../utils/secrets");
const { forgetPlatformUser } = require("../../../middleware/platformAuth");

const REFRESH_TOKEN_EXPIRY_DAYS = 30;
// Compared when the account is missing, so response time does not reveal valid usernames
const DUMMY_HASH = bcrypt.hashSync("no-such-account", env.bcrypt.saltRounds);
const INVALID = { status: 401, message: "Invalid email or password" };

async function publicUser(user) {
  let role = null;
  if (user.platform_role_id) {
    role = await PlatformRole.findByPk(user.platform_role_id, {
      include: [{ model: PlatformPermission, as: "permissions", through: { attributes: [] } }],
    });
  }
  const permissions = role
    ? role.permissions.map((permission) => `${permission.module}:${permission.action}`)
    : user.role === "platform_owner"
      ? ["*"]
      : ["dashboard:read", "tenants:read", "modules:read", "audit_log:read"];
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: role ? role.name : user.role,
    role_id: user.platform_role_id || null,
    role_label: role ? role.label : user.role,
    permissions,
    last_login_at: user.last_login_at,
  };
}

async function issueRefreshToken(userId, transaction) {
  const raw = randomToken(48);
  await PlatformRefreshToken.create(
    { platform_user_id: userId, token_hash: hashToken(raw), expires_at: new Date(Date.now() + REFRESH_TOKEN_EXPIRY_DAYS * 86400000) },
    { transaction },
  );
  return raw;
}

async function createSession(user, transaction) {
  const token = signToken({ id: user.id, role: user.role, pv: passwordVersion(user) }, AUDIENCES.PLATFORM);
  const refresh_token = await issueRefreshToken(user.id, transaction);
  return { token, refresh_token, user: await publicUser(user) };
}

async function login(email, password) {
  const user = await PlatformUser.findOne({ where: { email: email.toLowerCase() } });
  if (!user) {
    await bcrypt.compare(password, DUMMY_HASH);
    throw INVALID;
  }
  if (!(await bcrypt.compare(password, user.password_hash))) throw INVALID;
  if (user.status !== "active") throw { status: 403, message: "Your account is disabled." };
  await user.update({ last_login_at: new Date() });
  return { user, session: await createSession(user) };
}

/** Rotates the refresh token: the old one is used up, a new pair is returned. */
async function refresh(rawToken) {
  if (!rawToken) throw { status: 401, message: "Refresh token required" };
  // A used token presented again means it was stolen: end every session of that user
  const spent = await PlatformRefreshToken.findOne({ where: { token_hash: hashToken(rawToken), used_at: { [Op.ne]: null } } });
  if (spent) {
    await PlatformRefreshToken.update({ used_at: new Date() }, { where: { platform_user_id: spent.platform_user_id, used_at: null } });
    forgetPlatformUser(spent.platform_user_id);
    throw { status: 401, message: "Session expired. Please login again." };
  }
  return sequelize.transaction(async (t) => {
    const row = await PlatformRefreshToken.findOne({
      where: { token_hash: hashToken(rawToken), used_at: null, expires_at: { [Op.gt]: new Date() } },
      transaction: t,
    });
    if (!row) throw { status: 401, message: "Session expired. Please login again." };
    await row.update({ used_at: new Date() }, { transaction: t });
    const user = await PlatformUser.findByPk(row.platform_user_id, { transaction: t });
    if (!user || user.status !== "active") throw { status: 401, message: "Session expired. Please login again." };
    return createSession(user, t);
  });
}

async function logout(rawToken) {
  if (!rawToken) return;
  await PlatformRefreshToken.update({ used_at: new Date() }, { where: { token_hash: hashToken(rawToken), used_at: null } });
}

async function me(userId) {
  const user = await PlatformUser.findByPk(userId);
  if (!user) throw { status: 404, message: "User not found" };
  return publicUser(user);
}

async function changePassword(userId, currentPassword, newPassword) {
  const user = await PlatformUser.findByPk(userId);
  if (!user || !(await bcrypt.compare(currentPassword, user.password_hash))) {
    throw { status: 400, message: "Current password is incorrect" };
  }
  await user.update({ password_hash: await bcrypt.hash(newPassword, env.bcrypt.saltRounds), password_changed_at: new Date() });
  await PlatformRefreshToken.update({ used_at: new Date() }, { where: { platform_user_id: user.id, used_at: null } });
  forgetPlatformUser(user.id);
  return createSession(user);
}

module.exports = { login, refresh, logout, me, changePassword };
