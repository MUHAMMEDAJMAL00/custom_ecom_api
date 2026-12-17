"use strict";

const express = require("express");
const router = express.Router();
const asyncHandler = require("../../../utils/asyncHandler");
const validate = require("../../../middleware/validate");
const { requirePlatformPermission } = require("../../../middleware/platformAuth");
const settings = require("./billing-settings.service");
const invoices = require("./invoices.service");
const subscriptions = require("./subscriptions.service");
const schema = require("./subscriptions.validation");
const { GST_STATES } = require("./gst-states");

// /api/v1/platform/billing: Billing settings (company, GST, invoice numbering) and the
// list of every subscription invoice.

router.get("/settings", requirePlatformPermission("billing", "read"), asyncHandler(async (req, res) => {
  res.json({ success: true, data: { settings: await settings.get(), states: GST_STATES } });
}));

router.put("/settings", requirePlatformPermission("billing", "update"), validate(schema.billingSettings), asyncHandler(async (req, res) => {
  res.json({ success: true, message: "Billing settings saved", data: { settings: await settings.update(req.body, req), states: GST_STATES } });
}));

router.get("/invoices", requirePlatformPermission("billing", "read"), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await invoices.listAll(req.query) });
}));

router.get("/invoices/:invoiceId/pdf", requirePlatformPermission("billing", "read"), asyncHandler(async (req, res) => {
  await invoices.sendPdf(res, await invoices.invoiceOr404(req.params.invoiceId));
}));

router.post("/invoices/:invoiceId/cancel", requirePlatformPermission("billing", "update"), validate(schema.cancelInvoice), asyncHandler(async (req, res) => {
  res.json({ success: true, message: "Invoice cancelled", data: await subscriptions.cancelInvoice(req.params.invoiceId, req.body.reason, req) });
}));

module.exports = router;
