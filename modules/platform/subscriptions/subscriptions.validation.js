"use strict";

const Joi = require("joi");
const { BILLING_CYCLES, PAYMENT_METHODS } = require("./subscriptions.service");
const { GST_STATES } = require("./gst-states");

const money = Joi.number().min(0).max(99999999).precision(2);
const days = Joi.number().integer().min(0).max(3650);
const note = Joi.string().trim().max(500).allow("", null);
const GSTIN = /^[0-9]{2}[A-Z0-9]{10}[0-9A-Z]{3}$/;
const gstin = Joi.string().trim().uppercase().pattern(GSTIN).message("Enter a valid 15-character GSTIN").allow("", null);
const stateCode = Joi.string().valid(...Object.keys(GST_STATES)).allow("", null);

const planFields = {
  name: Joi.string().trim().min(2).max(100),
  description: Joi.string().trim().max(500).allow("", null),
  price: money,
  billing_cycle: Joi.string().valid(...BILLING_CYCLES),
  trial_days: days,
  grace_days: days,
  is_default: Joi.boolean(),
  is_active: Joi.boolean(),
  sort_order: Joi.number().integer().min(0).max(9999),
};

const createPlan = Joi.object({
  ...planFields,
  name: planFields.name.required(),
  price: planFields.price.required(),
  billing_cycle: planFields.billing_cycle.required(),
});

const updatePlan = Joi.object(planFields).min(1);

// Custom edit of one shop's subscription; dates may be cleared (no end date)
const editSubscription = Joi.object({
  plan_id: Joi.number().integer().allow(null),
  plan_name: Joi.string().trim().min(1).max(100),
  price: money,
  billing_cycle: Joi.string().valid(...BILLING_CYCLES),
  grace_days: days,
  starts_at: Joi.date().iso(),
  trial_ends_at: Joi.date().iso().allow(null),
  ends_at: Joi.date().iso().allow(null),
  notes: Joi.string().trim().max(1000).allow("", null),
  // Bill-to details for this shop's invoices
  bill_to_name: Joi.string().trim().max(200).allow("", null),
  bill_to_gstin: gstin,
  bill_to_address: Joi.string().trim().max(500).allow("", null),
  bill_to_state_code: stateCode,
}).min(1);

const extend = Joi.object({
  months: Joi.number().integer().min(0).max(120).default(0),
  days: Joi.number().integer().min(0).max(3650).default(0),
  note,
});

// plan_id: a plan's id or public_id
const reset = Joi.object({
  plan_id: Joi.alternatives(Joi.number().integer(), Joi.string().trim().max(32)).allow(null),
  note,
});

const payment = Joi.object({
  amount: money.required(),
  method: Joi.string().valid(...PAYMENT_METHODS).required(),
  reference: Joi.string().trim().max(100).allow("", null),
  paid_on: Joi.date().iso(),
  note,
  // true = add one billing cycle; or give the number of months
  extend: Joi.boolean().default(false),
  extend_months: Joi.number().integer().min(0).max(120).default(0),
  // false = record the payment without a GST invoice
  invoice: Joi.boolean().default(true),
});

const withNote = Joi.object({ note });

const cancelInvoice = Joi.object({ reason: Joi.string().trim().min(3).max(300).required() });

// Platform → Billing settings (billing-settings.service.js)
const billingSettings = Joi.object({
  company_name: Joi.string().trim().max(200).allow(""),
  legal_name: Joi.string().trim().max(200).allow(""),
  gstin,
  pan: Joi.string().trim().uppercase().pattern(/^[A-Z]{5}[0-9]{4}[A-Z]$/).message("Enter a valid 10-character PAN").allow("", null),
  address: Joi.string().trim().max(500).allow(""),
  state_code: stateCode,
  email: Joi.string().trim().email().max(150).allow(""),
  phone: Joi.string().trim().max(20).allow(""),
  website: Joi.string().trim().max(150).allow(""),
  gst_enabled: Joi.boolean(),
  gst_rate: Joi.number().min(0).max(100).precision(2),
  prices_include_gst: Joi.boolean(),
  sac_code: Joi.string().trim().pattern(/^[0-9]{4,8}$/).message("SAC is 4 to 8 digits").allow(""),
  invoice_prefix: Joi.string().trim().max(15).pattern(/^[A-Za-z0-9/_-]*$/).message("Use letters, numbers, - / _ only").allow(""),
  invoice_number_digits: Joi.number().integer().min(1).max(10),
  service_description: Joi.string().trim().max(150).allow(""),
  invoice_notes: Joi.string().trim().max(1000).allow(""),
  payment_details: Joi.string().trim().max(1000).allow(""),
  email_invoices: Joi.boolean(),
}).min(1);

module.exports = { createPlan, updatePlan, editSubscription, extend, reset, payment, withNote, cancelInvoice, billingSettings };
