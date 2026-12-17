"use strict";

const asyncHandler = require("../../utils/asyncHandler");
const payments = require("./payment.service");
const razorpay = require("./razorpay.service");
const gateway = require("./gateway-settings.service");

/** Public webhook URL for this API, as the browser reached it (proxy-aware). */
const webhookUrl = (req, shopSlug) => `${req.protocol}://${req.get("host")}/api/v1/webhooks/razorpay${shopSlug ? `/${shopSlug}` : ""}`;

/** Account a shop uses now, without secrets (Shop admin → Online payments). */
const accountSummary = (account) => ({
  source: account.source,
  mode: account.mode,
  key_id: account.key_id || null,
  usable: account.usable,
  reason: account.usable ? null : account.reason,
  has_webhook_secret: !!account.webhook_secret,
});

// ─── Shop admin ──────────────────────────────────────────────────────────────

const shopTransactions = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await payments.listTransactions(req.query) });
});

const shopStatus = asyncHandler(async (req, res) => {
  const account = await razorpay.accountFor(req.tenantId);
  res.json({
    success: true,
    data: {
      account: accountSummary(account),
      mock: !account.usable && razorpay.mockAllowed(),
      live_allowed: razorpay.liveAllowed(),
      webhook_url: account.source === "shop" ? webhookUrl(req, req.tenant.slug) : webhookUrl(req),
    },
  });
});

// ─── Super Admin ─────────────────────────────────────────────────────────────

const platformSettings = asyncHandler(async (req, res) => {
  const account = await razorpay.accountFor(null);
  res.json({
    success: true,
    data: {
      settings: await gateway.get(),
      account: accountSummary(account),
      live_allowed: razorpay.liveAllowed(),
      env_keys: !!(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET),
      webhook_url: webhookUrl(req),
      webhook_events: ["payment.authorized", "payment.captured", "payment.failed", "order.paid", "refund.processed"],
    },
  });
});

const updatePlatformSettings = asyncHandler(async (req, res) => {
  await gateway.update(req.body, req);
  res.locals.message = "Payment gateway saved";
  return platformSettings(req, res);
});

const checkPlatformKeys = asyncHandler(async (req, res) => {
  const account = await razorpay.accountFor(null);
  if (!account.key_id || !account.key_secret) return res.json({ success: true, data: { ok: false, reason: "No keys are saved yet" } });
  res.json({ success: true, data: { ...(await razorpay.checkKeys(account)), mode: account.mode } });
});

const platformTransactions = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await payments.listTransactions(req.query, { allShops: true }) });
});

module.exports = { shopTransactions, shopStatus, platformSettings, updatePlatformSettings, checkPlatformKeys, platformTransactions };
