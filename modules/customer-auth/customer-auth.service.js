"use strict";

const bcrypt = require("bcrypt");
const crypto = require("crypto");
const { signToken, passwordVersion } = require("../../utils/tokens");
const { AUDIENCES } = require("../../config/constants");
const { Customer, CustomerRefreshToken, Store } = require("../../database/index");
const env = require("../../config/env");
const { forgetCustomer } = require("../../middleware/customerAuth");

const REFRESH_TOKEN_EXPIRY_DAYS = 30;
const DUMMY_HASH = bcrypt.hashSync("no-such-account", env.bcrypt.saltRounds);
// One answer for a taken email or phone: says neither which field matched nor more than needed
const ACCOUNT_EXISTS = { status: 409, message: "An account with these details already exists. Please sign in or reset your password." };

// ─── Helpers ───────────────────────────────────────────────────────────────────

function _hashToken(raw) {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

function generateToken(payload) {
  return signToken(payload, AUDIENCES.CUSTOMER);
}

// A customer belongs to the shop the request came from, so pick that shop's store —
// never the first store in the whole database.
async function getDefaultStore(tenantId) {
  const store = await Store.findOne({
    where: { tenant_id: tenantId, is_active: 1 },
    order: [["id", "ASC"]],
  });
  return store ? store.id : null;
}

// ─── Signup ────────────────────────────────────────────────────────────────────

async function signup({ name, email, phone, password }, tenantId) {
  const existing = await Customer.findOne({ where: { email } });
  if (existing) throw ACCOUNT_EXISTS;

  if (phone) {
    const phoneExisting = await Customer.findOne({ where: { phone } });
    if (phoneExisting) throw ACCOUNT_EXISTS;
  }

  const storeId = await getDefaultStore(tenantId);
  const passwordHash = await bcrypt.hash(password, env.bcrypt.saltRounds);

  const customer = await Customer.create({
    store_id: storeId,
    name,
    email,
    phone: phone || null,
    password_hash: passwordHash,
  });

  return session(customer);
}

/** Access + refresh token and safe profile for a customer row. */
async function session(customer) {
  const token = generateToken({
    id: customer.id,
    tenant_id: customer.tenant_id,
    name: customer.name,
    email: customer.email,
    role: "customer",
    pv: passwordVersion(customer),
  });
  const refreshToken = await issueRefreshToken(customer.id);
  return {
    token,
    refresh_token: refreshToken,
    customer: await getMe(customer.id),
  };
}

// ─── Login ─────────────────────────────────────────────────────────────────────

async function login(email, password) {
  const customer = await Customer.findOne({ where: { email, is_active: 1 } });
  // Unknown emails and accounts without a password take as long and answer the same as
  // a wrong password, so login can't be used to find out which emails have accounts.
  const isMatch = await bcrypt.compare(password, customer?.password_hash || DUMMY_HASH);
  if (!customer || !customer.password_hash || !isMatch) {
    throw { status: 401, message: "Invalid email or password" };
  }

  return session(customer);
}

// ─── Get Me ────────────────────────────────────────────────────────────────────

async function getMe(customerId) {
  const customer = await Customer.findOne({
    where: { id: customerId, is_active: 1 },
    attributes: { exclude: ["password_hash"] },
  });
  if (!customer) {
    throw { status: 404, message: "Customer not found" };
  }
  return customer;
}

// ─── Update Profile ────────────────────────────────────────────────────────────

async function updateProfile(customerId, data) {
  const customer = await Customer.findOne({ where: { id: customerId, is_active: 1 } });
  if (!customer) {
    throw { status: 404, message: "Customer not found" };
  }

  if (data.email && data.email !== customer.email) {
    const existing = await Customer.findOne({ where: { email: data.email } });
    if (existing) {
      throw { status: 409, message: "Email already in use" };
    }
  }

  if (data.phone && data.phone !== customer.phone) {
    const existing = await Customer.findOne({ where: { phone: data.phone } });
    if (existing) {
      throw { status: 409, message: "Phone number already in use" };
    }
  }

  await customer.update(data);
  return Customer.findByPk(customerId, { attributes: { exclude: ["password_hash"] } });
}

// ─── Change Password ───────────────────────────────────────────────────────────

async function changePassword(customerId, currentPassword, newPassword) {
  const customer = await Customer.findOne({
    where: { id: customerId, is_active: 1 },
    attributes: ["id", "tenant_id", "password_hash"],
  });
  if (!customer) {
    throw { status: 404, message: "Customer not found" };
  }

  if (!customer.password_hash) {
    throw { status: 400, message: "No password is set on this account" };
  }

  const isMatch = await bcrypt.compare(currentPassword, customer.password_hash);
  if (!isMatch) {
    throw { status: 400, message: "Current password is incorrect" };
  }

  const newHash = await bcrypt.hash(newPassword, env.bcrypt.saltRounds);
  // Ends every other session: old access tokens and all refresh tokens stop working
  await Customer.update({ password_hash: newHash, password_changed_at: new Date() }, { where: { id: customerId } });
  await CustomerRefreshToken.destroy({ where: { customer_id: customerId } });
  forgetCustomer(customer.tenant_id, customerId);

  // This device gets a fresh session with the new password version
  const fresh = await session(await Customer.findByPk(customerId));
  return { message: "Password changed successfully. Please sign in again on your other devices.", ...fresh };
}

// ─── Refresh Token Rotation ────────────────────────────────────────────────────

async function issueRefreshToken(customerId, t = null) {
  const raw = crypto.randomBytes(48).toString("hex");
  const hash = _hashToken(raw);
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_EXPIRY_DAYS * 86400_000);
  const opts = t ? { transaction: t } : {};
  await CustomerRefreshToken.create({ customer_id: customerId, token_hash: hash, expires_at: expiresAt }, opts);
  return raw;
}

async function refreshToken(rawToken) {
  if (!rawToken) throw { status: 401, message: "Refresh token required" };

  const hash = _hashToken(rawToken);
  const record = await CustomerRefreshToken.findOne({ where: { token_hash: hash } });

  if (!record) throw { status: 401, message: "Invalid refresh token" };

  if (record.used_at) {
    await CustomerRefreshToken.destroy({ where: { customer_id: record.customer_id } });
    throw { status: 401, message: "Refresh token reuse detected. Please log in again." };
  }

  if (new Date() > new Date(record.expires_at)) {
    await record.destroy();
    throw { status: 401, message: "Refresh token expired" };
  }

  const customer = await Customer.findOne({
    where: { id: record.customer_id, is_active: 1 },
    attributes: ["id", "tenant_id", "name", "email", "password_changed_at"],
  });
  if (!customer) throw { status: 401, message: "Customer not found or inactive" };

  const accessToken = generateToken({
    id: customer.id,
    tenant_id: customer.tenant_id,
    name: customer.name,
    email: customer.email,
    role: "customer",
    pv: passwordVersion(customer),
  });

  const { sequelize } = require("../../database/index");
  const newRawRefreshToken = await sequelize.transaction(async (t) => {
    // Claim the old token atomically: of two concurrent refreshes only one succeeds
    const [claimed] = await CustomerRefreshToken.update(
      { used_at: new Date() },
      { where: { id: record.id, used_at: null }, transaction: t },
    );
    if (claimed !== 1) throw { status: 401, message: "Refresh token already used. Please log in again." };
    return issueRefreshToken(customer.id, t);
  });

  return { token: accessToken, refresh_token: newRawRefreshToken };
}

// Revokes the refresh token of the device that is logging out
async function logout(rawToken) {
  if (!rawToken) return;
  await CustomerRefreshToken.destroy({ where: { token_hash: _hashToken(rawToken) } });
}

module.exports = { signup, login, logout, getMe, updateProfile, changePassword, refreshToken };
