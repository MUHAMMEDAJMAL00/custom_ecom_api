"use strict";

const { PlatformSetting } = require("../../../database/index");
const audit = require("../audit/platform-audit.service");

// Billing settings set by Super Admin (Platform → Billing settings): the company that
// issues subscription invoices, GST rate, invoice numbering. Nothing here is hardcoded
// elsewhere: invoices copy these values in when they are issued.

const KEY = "billing";

const DEFAULTS = Object.freeze({
  company_name: "",
  legal_name: "",
  gstin: "",
  pan: "",
  address: "",
  state_code: "",
  email: "",
  phone: "",
  website: "",
  // Off = not GST registered: invoices carry no tax
  gst_enabled: true,
  gst_rate: 18,
  // On = plan prices already include GST; off = GST is added on top of the plan price
  prices_include_gst: true,
  sac_code: "",
  invoice_prefix: "INV-",
  invoice_number_digits: 4,
  service_description: "Online shop software subscription",
  invoice_notes: "This is a computer-generated invoice.",
  // Bank / UPI details printed on invoices (optional)
  payment_details: "",
  // Email the invoice PDF to the shop when a payment is recorded
  email_invoices: true,
});

async function get() {
  const row = await PlatformSetting.findByPk(KEY);
  // MariaDB keeps JSON as text, so it may come back as a string
  const value = row ? (typeof row.value === "string" ? JSON.parse(row.value) : row.value) : {};
  return { ...DEFAULTS, ...value };
}

async function update(data, req) {
  const old = await get();
  const value = { ...old, ...data };
  const row = await PlatformSetting.findByPk(KEY);
  if (row) await row.update({ value });
  else await PlatformSetting.create({ key: KEY, value });
  await audit.record(req, { action: "billing_settings.update", entityType: "platform_setting", entityId: null, oldValues: old, newValues: value });
  return value;
}

module.exports = { DEFAULTS, get, update };
