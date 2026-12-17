"use strict";

// Razorpay API for every storefront layout (one implementation, no per-layout code).
//
// Which Razorpay account a shop uses:
//   1. the shop's own account (Shop admin → Online payments), when the shop turned it on
//      and saved a key id and secret;
//   2. otherwise the platform account (Super Admin → Payment gateway, secret encrypted in
//      the database);
//   3. otherwise the platform keys in .env (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET).
//
// Test mode is the default. Live keys (rzp_live_...) are refused unless the server sets
// RAZORPAY_ALLOW_LIVE=true, so a live key saved by mistake can never take real money.
// Mock payments (no Razorpay at all) are only possible when RAZORPAY_MOCK=true outside
// production.

const crypto = require("crypto");
const env = require("../../config/env");
const AppError = require("../../utils/AppError");

const PLACEHOLDER_KEY = "rzp_test_xxxxxxxxxxxx";

const modeOfKey = (keyId) => (String(keyId || "").startsWith("rzp_live_") ? "live" : "test");
/** Live payments need an explicit server switch; off by default (test mode only). */
const liveAllowed = () => process.env.RAZORPAY_ALLOW_LIVE === "true";

// Same rule as config/env.js: anything other than NODE_ENV=development/test is production
// (staging, prod, live...), so a forgotten RAZORPAY_MOCK=true can never give free orders.
const mockAllowed = () => !env.isProd && process.env.RAZORPAY_MOCK === "true";

// ─── Accounts ────────────────────────────────────────────────────────────────

async function shopAccount(tenantId) {
  if (!tenantId) return null;
  const settings = require("../settings/settings.service");
  const own = await settings.getSetting(tenantId, "razorpay", { reveal: true });
  return {
    source: "shop",
    enabled: own.enabled !== false,
    use_own: own.use_own_account === true,
    key_id: own.key_id || "",
    key_secret: own.key_secret || "",
    webhook_secret: own.webhook_secret || "",
  };
}

async function platformAccount() {
  const gateway = require("./gateway-settings.service");
  const saved = await gateway.get({ reveal: true });
  if (saved.key_id && saved.key_secret) {
    return { source: "platform", enabled: saved.enabled, key_id: saved.key_id, key_secret: saved.key_secret, webhook_secret: saved.webhook_secret || "" };
  }
  return {
    source: "env",
    enabled: saved.enabled,
    key_id: env.razorpay.key_id || "",
    key_secret: env.razorpay.key_secret || "",
    webhook_secret: process.env.RAZORPAY_WEBHOOK_SECRET || "",
  };
}

const hasKeys = (a) => !!(a && a.key_id && a.key_secret && a.key_id !== PLACEHOLDER_KEY);

function finish(account) {
  const out = { ...account, mode: modeOfKey(account.key_id) };
  out.usable = hasKeys(out) && out.enabled !== false && (out.mode === "test" || liveAllowed());
  if (!hasKeys(out)) out.reason = "No Razorpay keys are set";
  else if (out.enabled === false) out.reason = "Online payment is switched off";
  else if (!out.usable) out.reason = "Live mode is locked on this server (RAZORPAY_ALLOW_LIVE is not true)";
  return out;
}

/**
 * The account new payments for this shop use, with `usable` and a `reason` when not.
 * A shop that switched online payment off gets usable=false even on the platform account.
 */
async function accountFor(tenantId) {
  const shop = await shopAccount(tenantId);
  if (shop && shop.use_own && hasKeys(shop)) return finish(shop);
  const platform = finish(await platformAccount());
  if (shop && !shop.enabled) return { ...platform, usable: false, reason: "The shop switched online payment off" };
  return platform;
}

/**
 * The account that created an existing payment, found by its key id, so a payment is
 * always verified, captured and refunded with the keys it was made with, even after the
 * shop or platform settings change.
 */
async function accountByKeyId(tenantId, keyId) {
  const candidates = [await shopAccount(tenantId), await platformAccount()];
  if (!keyId) {
    // Payments made before key ids were recorded: use the current account
    return accountFor(tenantId);
  }
  const match = candidates.find((a) => a && a.key_id === keyId && a.key_secret);
  if (!match) throw new AppError("The Razorpay account this payment was made with is no longer configured.", 409);
  return { ...match, mode: modeOfKey(match.key_id), usable: true };
}

// ─── API client ──────────────────────────────────────────────────────────────

const clients = new Map(); // key id + secret hash -> Razorpay client
let clientFactory = (account) => {
  const Razorpay = require("razorpay");
  return new Razorpay({ key_id: account.key_id, key_secret: account.key_secret });
};

/** Tests replace the Razorpay SDK with a fake; never used by the app itself. */
function setClientFactory(factory) {
  clientFactory = factory;
  clients.clear();
}

function client(account) {
  if (!hasKeys(account)) throw new AppError("Online payment is not available right now", 503);
  const cacheKey = `${account.key_id}:${crypto.createHash("sha256").update(account.key_secret).digest("hex")}`;
  if (!clients.has(cacheKey)) clients.set(cacheKey, clientFactory(account));
  return clients.get(cacheKey);
}

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/** HMAC-SHA256 of "order_id|payment_id" with the key secret, as Razorpay Checkout signs it. */
const verifyCheckoutSignature = (account, orderId, paymentId, signature) => {
  if (!account?.key_secret) return false;
  const expected = crypto.createHmac("sha256", account.key_secret).update(`${orderId}|${paymentId}`).digest("hex");
  return safeEqual(expected, signature);
};

/** HMAC-SHA256 of the raw webhook body with the webhook secret. */
const verifyWebhookSignature = (secret, rawBody, signature) => {
  if (!secret || !rawBody || !signature) return false;
  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  return safeEqual(expected, signature);
};

const gatewayError = (err, fallback) => {
  if (err instanceof AppError) return err;
  const reason = err?.error?.description || err?.message;
  return new AppError(reason ? `${fallback} (${reason})` : fallback, 502);
};

async function createOrder(account, { amount, currency, receipt, notes }) {
  try {
    return await client(account).orders.create({ amount, currency, receipt, notes });
  } catch (err) {
    throw gatewayError(err, "Could not start the payment. Please try again.");
  }
}

async function fetchPayment(account, paymentId) {
  try {
    return await client(account).payments.fetch(paymentId);
  } catch (err) {
    throw gatewayError(err, "Could not confirm the payment with Razorpay. Please contact support.");
  }
}

/**
 * Razorpay customer for saved cards. fail_existing "0" returns the existing customer
 * with the same details instead of an error, so this is safe to repeat.
 */
async function createCustomer(account, { name, email, contact, notes }) {
  try {
    return await client(account).customers.create({
      name: String(name || "Customer").slice(0, 50),
      ...(email ? { email } : {}),
      ...(contact ? { contact: String(contact) } : {}),
      fail_existing: "0",
      notes,
    });
  } catch (err) {
    throw gatewayError(err, "Could not set up saved cards");
  }
}

/** Captures an authorized payment (amount in paise) so it settles and can be refunded. */
async function capturePayment(account, paymentId, amount, currency = "INR") {
  try {
    return await client(account).payments.capture(paymentId, amount, currency);
  } catch (err) {
    throw gatewayError(err, "Could not complete the payment with Razorpay. Please contact support.");
  }
}

/** Refunds a captured payment (amount in paise). */
async function refundPayment(account, paymentId, amount) {
  try {
    return await client(account).payments.refund(paymentId, { amount });
  } catch (err) {
    throw gatewayError(err, "Razorpay refund failed");
  }
}

/** Checks a key id and secret by asking Razorpay for one order. */
async function checkKeys(account) {
  try {
    await client(account).orders.all({ count: 1 });
    return { ok: true };
  } catch (err) {
    const reason = err?.error?.description || err?.message || "Razorpay did not accept these keys";
    return { ok: false, reason };
  }
}

module.exports = {
  PLACEHOLDER_KEY,
  modeOfKey,
  liveAllowed,
  mockAllowed,
  accountFor,
  accountByKeyId,
  setClientFactory,
  verifyCheckoutSignature,
  verifyWebhookSignature,
  createOrder,
  createCustomer,
  fetchPayment,
  capturePayment,
  refundPayment,
  checkKeys,
};
