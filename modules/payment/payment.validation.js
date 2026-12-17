"use strict";

const Joi = require("joi");

// Checkout failed or was closed in the browser (POST /storefront/payments/razorpay-order/:orderId/failed)
const paymentFailure = Joi.object({
  kind: Joi.string().valid("failed", "cancelled").required(),
  code: Joi.string().trim().max(60).allow("", null),
  description: Joi.string().trim().max(300).allow("", null),
  payment_id: Joi.string().trim().max(64).allow("", null),
});

// Super Admin → Payment gateway. Blank secrets keep the stored ones.
const gatewaySettings = Joi.object({
  enabled: Joi.boolean(),
  mode: Joi.string().valid("test", "live"),
  key_id: Joi.string().trim().pattern(/^rzp_(test|live)_[A-Za-z0-9]+$/).allow("")
    .messages({ "string.pattern.base": "Razorpay key id must start with rzp_test_ or rzp_live_" }),
  key_secret: Joi.string().trim().max(200).allow(""),
  webhook_secret: Joi.string().trim().max(200).allow(""),
  clear_key_secret: Joi.boolean(),
  clear_webhook_secret: Joi.boolean(),
}).min(1);

module.exports = { paymentFailure, gatewaySettings };
