"use strict";

// Thin wrapper around the Razorpay API. Each shop uses its own keys from
// tenant_settings.razorpay; the platform keys in .env are only a fallback (for
// development or a shop that has not configured payments yet). Mock payments are
// only possible when RAZORPAY_MOCK=true outside production, so a missing key can
// never give free orders.

const crypto = require("crypto");
const env = require("../../config/env");
const AppError = require("../../utils/AppError");
const { currentTenantId } = require("../../utils/tenantContext");

const PLACEHOLDER_KEY = "rzp_test_xxxxxxxxxxxx";
const clients = new Map(); // key id -> Razorpay client

async function config() {
  const tenantId = currentTenantId();
  if (tenantId) {
    const settings = require("../settings/settings.service");
    const own = await settings.getSetting(tenantId, "razorpay", { reveal: true });
    if (own.key_id && own.key_secret) {
      return {
        key_id: own.key_id,
        key_secret: own.key_secret,
        webhook_secret: own.webhook_secret || process.env.RAZORPAY_WEBHOOK_SECRET,
      };
    }
  }
  return {
    key_id: env.razorpay.key_id,
    key_secret: env.razorpay.key_secret,
    webhook_secret: process.env.RAZORPAY_WEBHOOK_SECRET,
  };
}

const keyId = async () => (await config()).key_id;

const isConfigured = async () => {
  const own = await config();
  return !!own.key_secret && own.key_id !== PLACEHOLDER_KEY;
};

// Same rule as config/env.js: anything other than NODE_ENV=development/test is production
// (staging, prod, live...), so a forgotten RAZORPAY_MOCK=true can never give free orders.
const mockAllowed = () => !env.isProd && process.env.RAZORPAY_MOCK === "true";

async function client() {
  const own = await config();
  if (!own.key_secret || own.key_id === PLACEHOLDER_KEY) {
    throw new AppError("Online payment is not available right now", 503);
  }
  if (!clients.has(own.key_id)) {
    const Razorpay = require("razorpay");
    clients.set(own.key_id, new Razorpay({ key_id: own.key_id, key_secret: own.key_secret }));
  }
  return clients.get(own.key_id);
}

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/** Checks the checkout signature Razorpay returns to the browser. */
const verifyCheckoutSignature = async (orderId, paymentId, signature) => {
  const own = await config();
  const expected = crypto.createHmac("sha256", own.key_secret)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");
  return safeEqual(expected, signature);
};

/** Checks a webhook body against the shop's webhook secret (platform fallback). */
const verifyWebhookSignature = async (rawBody, signature) => {
  const own = await config();
  if (!own.webhook_secret || !rawBody) return false;
  const expected = crypto.createHmac("sha256", own.webhook_secret).update(rawBody).digest("hex");
  return safeEqual(expected, signature);
};

const createOrder = async ({ amount, currency, receipt }) => {
  try {
    return await (await client()).orders.create({ amount, currency, receipt });
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError("Could not start the payment. Please try again.", 502);
  }
};

const fetchPayment = async (paymentId) => {
  try {
    return await (await client()).payments.fetch(paymentId);
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError("Could not confirm the payment with Razorpay. Please contact support.", 502);
  }
};

/** Captures an authorized payment (amount in paise) so it settles and can be refunded. */
const capturePayment = async (paymentId, amount, currency = "INR") => {
  try {
    return await (await client()).payments.capture(paymentId, amount, currency);
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError("Could not complete the payment with Razorpay. Please contact support.", 502);
  }
};

/** Refunds a captured payment in full (amount in paise). */
const refundPayment = async (paymentId, amount) => {
  try {
    return await (await client()).payments.refund(paymentId, { amount });
  } catch (err) {
    if (err instanceof AppError) throw err;
    const reason = err?.error?.description || err.message || "unknown error";
    throw new AppError(`Razorpay refund failed: ${reason}`, 502);
  }
};

module.exports = {
  keyId,
  isConfigured,
  mockAllowed,
  verifyCheckoutSignature,
  verifyWebhookSignature,
  createOrder,
  fetchPayment,
  capturePayment,
  refundPayment,
};
