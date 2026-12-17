"use strict";

const Joi = require("joi");
const theme = require("./theme");

const optionalText = (max) => Joi.string().trim().max(max).allow("", null);

// Every tenant setting key, its schema, its defaults, and which fields are secrets.
// Secret fields are encrypted at rest and only ever returned masked.
const SETTINGS = {
  theme: {
    schema: theme.schema,
    defaults: theme.DEFAULT_THEME,
  },
  branding: {
    schema: Joi.object({
      legal_name: optionalText(200),
      gstin: Joi.string().trim().uppercase().pattern(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/).allow("", null)
        .messages({ "string.pattern.base": "GSTIN must be a valid 15-character GSTIN" }),
      address: optionalText(500),
      phone: optionalText(20),
      email: Joi.string().trim().email().max(150).allow("", null),
      logo_url: optionalText(500),
      favicon_url: optionalText(500),
    }),
    defaults: {},
  },
  seo: {
    schema: Joi.object({
      title: optionalText(70),
      description: optionalText(160),
      keywords: optionalText(255),
    }),
    defaults: {},
  },
  checkout: {
    schema: Joi.object({
      min_order_value: Joi.number().min(0).default(0),
      flat_shipping_fee: Joi.number().min(0).default(0),
      flat_shipping_cost: Joi.number().min(0).default(0),
      free_shipping_above: Joi.number().min(0).allow(null),
    }),
    defaults: { min_order_value: 0, flat_shipping_fee: 0, flat_shipping_cost: 0, free_shipping_above: null },
  },
  // About / Terms / Privacy / Refund text, shown at /pages/:slug until the
  // cms_pages module is built (screen 34). Seeded at provisioning.
  legal: {
    schema: Joi.object(Object.fromEntries(["about", "terms", "privacy", "refund"].map((page) => [
      page,
      Joi.object({ title: Joi.string().trim().max(120).required(), body: Joi.string().max(50000).allow("") }),
    ]))),
    defaults: {},
  },
  // Shop → Online payments (modules/payment). Off by default the platform Razorpay account
  // is used; use_own_account switches this shop to its own keys.
  razorpay: {
    schema: Joi.object({
      enabled: Joi.boolean().default(true),
      use_own_account: Joi.boolean().default(false),
      mode: Joi.string().valid("test", "live").default("test"),
      key_id: Joi.string().trim().pattern(/^rzp_(test|live)_[A-Za-z0-9]+$/).allow("", null)
        .messages({ "string.pattern.base": "Razorpay key id must start with rzp_test_ or rzp_live_" }),
      key_secret: optionalText(200),
      webhook_secret: optionalText(200),
    }),
    defaults: { enabled: true, use_own_account: false, mode: "test" },
    secretFields: ["key_secret", "webhook_secret"],
    // Runs after blank secrets were filled from the stored ones (plain values)
    check: (value) => {
      if (!value.use_own_account) return;
      const { checkMode } = require("../payment/gateway-settings.service");
      const { liveAllowed } = require("../payment/razorpay.service");
      if (!value.key_id || !value.key_secret) {
        const AppError = require("../../utils/AppError");
        throw new AppError("To use your own Razorpay account, enter its key id and key secret.", 400);
      }
      checkMode({ ...value, enabled: true }, { liveAllowed: liveAllowed() });
    },
  },
  smtp: {
    schema: Joi.object({
      host: optionalText(200),
      port: Joi.number().integer().min(1).max(65535).default(587),
      secure: Joi.boolean().default(false),
      user: optionalText(200),
      pass: optionalText(200),
      from: optionalText(200),
    }),
    defaults: { port: 587, secure: false },
    secretFields: ["pass"],
  },
  centrix: {
    schema: Joi.object({
      api_url: Joi.string().trim().uri().allow("", null),
      client_id: optionalText(200),
      client_secret: optionalText(200),
      scope: optionalText(200),
    }),
    defaults: {},
    secretFields: ["client_secret"],
  },
};

module.exports = { SETTINGS };
