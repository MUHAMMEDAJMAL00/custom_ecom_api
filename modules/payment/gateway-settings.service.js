"use strict";

const { PlatformSetting } = require("../../database/index");
const AppError = require("../../utils/AppError");
const { encrypt, decrypt, mask } = require("../../utils/secrets");
const audit = require("../platform/audit/platform-audit.service");

// Super Admin → Payment gateway: the platform Razorpay account every shop uses unless the
// shop turned on its own account. Stored in platform_settings ("payment_gateway"); the key
// secret and webhook secret are encrypted (AES-256-GCM, SECRETS_KEY) and only ever leave
// the server masked ("••••1234").

const KEY = "payment_gateway";
const SECRET_FIELDS = ["key_secret", "webhook_secret"];
const DEFAULTS = Object.freeze({ provider: "razorpay", enabled: true, mode: "test", key_id: "", key_secret: "", webhook_secret: "" });

const parse = (value) => (typeof value === "string" ? JSON.parse(value) : value || {});

async function readStored() {
  const row = await PlatformSetting.findByPk(KEY);
  return row ? parse(row.value) : {};
}

/** Saved settings; secrets masked unless `reveal` (server-side use only). */
async function get({ reveal = false } = {}) {
  const value = { ...DEFAULTS, ...(await readStored()) };
  for (const field of SECRET_FIELDS) {
    if (!value[field]) continue;
    const plain = decrypt(value[field]);
    value[field] = reveal ? plain : mask(plain);
  }
  return value;
}

/**
 * Test mode needs an rzp_test_ key, live mode an rzp_live_ key plus a webhook secret, and
 * live mode is refused unless the server allows it (RAZORPAY_ALLOW_LIVE=true).
 */
function checkMode(value, { liveAllowed }) {
  const prefix = value.mode === "live" ? "rzp_live_" : "rzp_test_";
  if (value.key_id && !value.key_id.startsWith(prefix)) {
    throw new AppError(`${value.mode === "live" ? "Live" : "Test"} mode needs a key id starting with ${prefix}`, 400);
  }
  if (value.mode === "live") {
    if (!liveAllowed) throw new AppError("Live mode is locked on this server. Keep Test mode until live payments are approved (RAZORPAY_ALLOW_LIVE).", 400);
    if (!value.key_id || !value.key_secret || !value.webhook_secret) {
      throw new AppError("Live mode needs the key id, key secret and webhook secret.", 400);
    }
  }
  if (value.enabled && value.key_id && !value.key_secret) {
    throw new AppError("Enter the key secret for this key id.", 400);
  }
}

/** Saves the settings. A blank secret keeps the stored one; clear_* removes it. */
async function update(input, req) {
  const stored = await readStored();
  const value = { ...DEFAULTS, ...stored };
  for (const field of ["enabled", "mode", "key_id"]) {
    if (input[field] !== undefined) value[field] = input[field];
  }
  const plain = {};
  for (const field of SECRET_FIELDS) {
    if (input[`clear_${field}`]) value[field] = "";
    else if (input[field]) value[field] = encrypt(input[field]);
    plain[field] = value[field] ? decrypt(value[field]) : "";
  }
  if (!value.key_id) {
    value.key_secret = "";
    plain.key_secret = "";
  }
  const { liveAllowed } = require("./razorpay.service");
  checkMode({ ...value, ...plain }, { liveAllowed: liveAllowed() });

  const row = await PlatformSetting.findByPk(KEY);
  if (row) await row.update({ value });
  else await PlatformSetting.create({ key: KEY, value });
  const shown = await get();
  await audit.record(req, { action: "payment_gateway.update", entityType: "platform_setting", newValues: shown });
  return shown;
}

module.exports = { DEFAULTS, get, update, checkMode };
