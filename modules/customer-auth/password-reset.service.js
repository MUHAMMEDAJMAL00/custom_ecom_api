"use strict";
const { currentShopName } = require("../../utils/tenantContext");

// Customer forgot-password flow:
//   1. requestReset  — a 6-digit code is sent by email or SMS (hash stored, 10 min expiry)
//   2. verifyCode    — correct code returns a short-lived reset token (max 5 attempts)
//   3. resetPassword — the reset token sets a new password and signs out every session
// Responses never reveal whether an account exists.

const bcrypt = require("bcrypt");
const crypto = require("crypto");
const { Op } = require("sequelize");
const { Customer, CustomerPasswordReset, CustomerRefreshToken, sequelize } = require("../../database/index");
const env = require("../../config/env");
const messaging = require("../../services/messaging.service");

const CODE_TTL_MIN = 10;
const RESET_TOKEN_TTL_MIN = 15;
const MAX_ATTEMPTS = 5;
const MAX_REQUESTS_PER_WINDOW = 3;
const REQUEST_WINDOW_MIN = 15;

const sha256 = (raw) => crypto.createHash("sha256").update(raw).digest("hex");
const minutesFromNow = (m) => new Date(Date.now() + m * 60_000);

/** "email" when the identifier looks like an email address, otherwise "sms". */
const channelFor = (identifier) => (identifier.includes("@") ? "email" : "sms");

/** Last 10 digits, so "+91 98765 43210" and "9876543210" match the same customer. */
const phoneDigits = (value) => String(value || "").replace(/\D/g, "").slice(-10);

async function findCustomer(identifier) {
  if (channelFor(identifier) === "email") {
    return Customer.findOne({ where: { email: identifier.toLowerCase(), is_active: 1 } });
  }
  const digits = phoneDigits(identifier);
  if (digits.length !== 10) return null;
  const candidates = await Customer.findAll({
    where: { phone: { [Op.like]: `%${digits.slice(-4)}` }, is_active: 1 },
    attributes: ["id", "name", "email", "phone"],
  });
  return candidates.find((c) => phoneDigits(c.phone) === digits) || null;
}

// Requests per identifier, counted the same way whether or not an account exists, so
// neither the response nor the rate limit reveals which identifiers are registered.
const requestLog = new Map();
const overIdentifierLimit = (id) => {
  const key = sha256(id.toLowerCase());
  const since = Date.now() - REQUEST_WINDOW_MIN * 60_000;
  const times = (requestLog.get(key) || []).filter((t) => t > since);
  times.push(Date.now());
  requestLog.set(key, times);
  if (requestLog.size > 10_000) requestLog.delete(requestLog.keys().next().value);
  return times.length > MAX_REQUESTS_PER_WINDOW;
};

async function sendCode(record, customer, channel, code) {
  try {
    await messaging.send(channel, { name: customer.name, email: customer.email, phone: customer.phone }, {
      subject: `Your ${currentShopName()} password reset code`,
      text: [
        `Hi ${customer.name || "there"},`,
        "",
        `Your ${currentShopName()} password reset code is ${code}.`,
        `It expires in ${CODE_TTL_MIN} minutes. If you didn't ask to reset your password, you can ignore this message.`,
      ].join("\n"),
      sms: { template: "otp", vars: { otp: code } },
    });
  } catch (err) {
    // Remove the unusable code so it doesn't count against the customer's request limit
    await record.destroy().catch(() => {});
    console.error(`[password-reset] could not send ${channel} code to customer ${customer.id}:`, err.message);
  }
}

// Always resolves with the same answer; delivery happens in the background.
async function requestReset(identifier, requestIp) {
  const id = String(identifier || "").trim();
  const channel = channelFor(id);
  if (overIdentifierLimit(id)) return { channel };

  const customer = await findCustomer(id);
  if (!customer) return { channel };

  const recent = await CustomerPasswordReset.count({
    where: { customer_id: customer.id, created_at: { [Op.gte]: new Date(Date.now() - REQUEST_WINDOW_MIN * 60_000) } },
  });
  if (recent >= MAX_REQUESTS_PER_WINDOW) return { channel };

  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
  const record = await CustomerPasswordReset.create({
    customer_id: customer.id,
    channel,
    otp_hash: await bcrypt.hash(code, env.bcrypt.saltRounds),
    expires_at: minutesFromNow(CODE_TTL_MIN),
    request_ip: requestIp || null,
  });

  sendCode(record, customer, channel, code);
  return { channel };
}

/** Latest unexpired, unused code for the identifier's customer, or null. */
async function activeResetFor(identifier) {
  const customer = await findCustomer(String(identifier || "").trim());
  if (!customer) return { customer: null, record: null };
  const record = await CustomerPasswordReset.findOne({
    where: { customer_id: customer.id, used_at: null, expires_at: { [Op.gt]: new Date() } },
    order: [["created_at", "DESC"]],
  });
  return { customer, record };
}

async function verifyCode(identifier, code) {
  const { record } = await activeResetFor(identifier);
  const invalid = { status: 400, message: "Invalid or expired code" };
  if (!record) throw invalid;
  if (record.attempts >= MAX_ATTEMPTS) {
    throw { status: 429, message: "Too many incorrect attempts. Please request a new code." };
  }

  const ok = await bcrypt.compare(String(code || ""), record.otp_hash);
  if (!ok) {
    await record.increment("attempts");
    throw invalid;
  }

  const resetToken = crypto.randomBytes(32).toString("hex");
  await record.update({
    verified_at: new Date(),
    reset_token_hash: sha256(resetToken),
    expires_at: minutesFromNow(RESET_TOKEN_TTL_MIN),
  });
  return { reset_token: resetToken, expires_in_minutes: RESET_TOKEN_TTL_MIN };
}

async function resetPassword(resetToken, newPassword) {
  const record = await CustomerPasswordReset.findOne({
    where: {
      reset_token_hash: sha256(String(resetToken || "")),
      verified_at: { [Op.ne]: null },
      used_at: null,
      expires_at: { [Op.gt]: new Date() },
    },
  });
  if (!record) throw { status: 400, message: "This reset link has expired. Please start again." };

  const passwordHash = await bcrypt.hash(newPassword, env.bcrypt.saltRounds);
  await sequelize.transaction(async (t) => {
    await Customer.update(
      { password_hash: passwordHash, password_changed_at: new Date() },
      { where: { id: record.customer_id }, transaction: t },
    );
    await record.update({ used_at: new Date() }, { transaction: t });
    // Invalidate every other outstanding code and all sessions for this customer
    await CustomerPasswordReset.update(
      { used_at: new Date() },
      { where: { customer_id: record.customer_id, used_at: null }, transaction: t },
    );
    await CustomerRefreshToken.destroy({ where: { customer_id: record.customer_id }, transaction: t });
  });
  return { message: "Your password has been reset. Please log in with your new password." };
}

module.exports = { requestReset, verifyCode, resetPassword, channelFor };
