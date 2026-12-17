"use strict";

const { TenantSetting } = require("../../database/index");
const AppError = require("../../utils/AppError");
const { encrypt, decrypt, mask } = require("../../utils/secrets");
const { SETTINGS } = require("./settings.registry");

function definition(key) {
  const def = SETTINGS[key];
  if (!def) throw new AppError(`Unknown setting: ${key}`, 404);
  return def;
}

async function readStored(tenantId, key, transaction) {
  const row = await TenantSetting.findOne({ where: { tenant_id: tenantId, setting_key: key }, transaction });
  return row && row.value && typeof row.value === "object" ? row.value : {};
}

/**
 * Saved value merged over the defaults (so new fields always have a value).
 * Secrets are masked unless `reveal` is set — reveal is for server-side use only
 * (payment / mail clients), never for an API response.
 */
async function getSetting(tenantId, key, { reveal = false, transaction } = {}) {
  const def = definition(key);
  const value = { ...def.defaults, ...(await readStored(tenantId, key, transaction)) };
  for (const field of def.secretFields || []) {
    if (!value[field]) continue;
    const plain = decrypt(value[field]);
    value[field] = reveal ? plain : mask(plain);
  }
  return value;
}

/**
 * Validates and saves a setting. For secret fields, a blank value keeps the stored
 * secret (the UI never receives it to send back); a new value is encrypted.
 */
async function putSetting(tenantId, key, input, { transaction } = {}) {
  const def = definition(key);
  const { error, value } = def.schema.validate(input || {}, { abortEarly: true, stripUnknown: true, convert: true });
  if (error) throw new AppError(error.details[0].message, 400);

  const secretFields = def.secretFields || [];
  const plain = {};
  if (secretFields.length) {
    const stored = await readStored(tenantId, key, transaction);
    for (const field of secretFields) {
      if (value[field] === undefined || value[field] === null || value[field] === "") {
        if (stored[field]) value[field] = stored[field];
        else delete value[field];
      } else {
        plain[field] = value[field];
        value[field] = encrypt(value[field]);
      }
      if (value[field] && plain[field] === undefined) plain[field] = decrypt(value[field]);
    }
  }
  // Rules that need the whole saved value, secrets included (e.g. Razorpay test/live keys)
  if (def.check) def.check({ ...value, ...plain });

  await TenantSetting.upsert(
    { tenant_id: tenantId, setting_key: key, value, is_secret: secretFields.length > 0 },
    { transaction },
  );
  return getSetting(tenantId, key, { transaction });
}

module.exports = { getSetting, putSetting, KEYS: Object.keys(SETTINGS) };
