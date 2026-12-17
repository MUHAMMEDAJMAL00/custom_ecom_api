"use strict";

const express = require("express");
const asyncHandler = require("../../../utils/asyncHandler");
const validate = require("../../../middleware/validate");
const { requirePlatformPermission } = require("../../../middleware/platformAuth");
const service = require("./subscriptions.service");
const schema = require("./subscriptions.validation");
const invoices = require("./invoices.service");

// /api/v1/platform/tenants/:id/subscription: one shop's subscription. Mounted from
// tenants.routes.js, so :id is already the numeric id (public_id is resolved there).

const router = express.Router({ mergeParams: true });
const canRead = requirePlatformPermission("subscriptions", "read");
const canUpdate = requirePlatformPermission("subscriptions", "update");
const tenantId = (req) => parseInt(req.params.id, 10);

router.get("/", canRead, asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.getForTenant(tenantId(req), req) });
}));

router.put("/", canUpdate, validate(schema.editSubscription), asyncHandler(async (req, res) => {
  res.json({ success: true, message: "Subscription saved", data: await service.edit(tenantId(req), req.body, req) });
}));

router.post("/extend", canUpdate, validate(schema.extend), asyncHandler(async (req, res) => {
  res.json({ success: true, message: "Subscription extended", data: await service.extend(tenantId(req), req.body, req) });
}));

router.post("/reset", canUpdate, validate(schema.reset), asyncHandler(async (req, res) => {
  res.json({ success: true, message: "Subscription restarted", data: await service.reset(tenantId(req), req.body, req) });
}));

router.post("/payments", canUpdate, validate(schema.payment), asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, message: "Payment recorded", data: await service.recordPayment(tenantId(req), req.body, req) });
}));

router.post("/cancel", canUpdate, validate(schema.withNote), asyncHandler(async (req, res) => {
  res.json({ success: true, message: "Subscription cancelled", data: await service.cancel(tenantId(req), req.body, req) });
}));

router.post("/reactivate", canUpdate, validate(schema.withNote), asyncHandler(async (req, res) => {
  res.json({ success: true, message: "Subscription reactivated", data: await service.reactivate(tenantId(req), req.body, req) });
}));

router.get("/invoices/:invoiceId/pdf", canRead, asyncHandler(async (req, res) => {
  await invoices.sendPdf(res, await invoices.invoiceOr404(req.params.invoiceId, tenantId(req)));
}));

router.post("/invoices/:invoiceId/email", canUpdate, asyncHandler(async (req, res) => {
  await service.resendInvoice(tenantId(req), req.params.invoiceId);
  res.json({ success: true, message: "Invoice emailed to the shop" });
}));

module.exports = router;
