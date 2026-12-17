"use strict";

const express = require("express");
const router = express.Router();
const asyncHandler = require("../../utils/asyncHandler");
const { TenantSubscription, SubscriptionPayment, SubscriptionInvoice } = require("../../database/index");
const { present } = require("../platform/subscriptions/status");
const invoices = require("../platform/subscriptions/invoices.service");

// GET /api/v1/subscription: the signed-in shop's own plan, payments and invoices, read-only
// (My plan page and the "ending soon" / "plan ended" screens). Super Admin changes it from
// the platform console. Stays open while the plan has ended (middleware/resolveTenant.js),
// so the admin can explain why and the owner can still download invoices.

router.get("/", asyncHandler(async (req, res) => {
  const sub = await TenantSubscription.findOne({
    where: { tenant_id: req.tenantId },
    attributes: ["plan_name", "price", "billing_cycle", "grace_days", "starts_at", "trial_ends_at", "ends_at", "cancelled_at"],
  });
  const [payments, invoiceRows] = sub
    ? await Promise.all([
      SubscriptionPayment.findAll({
        where: { tenant_id: req.tenantId, status: "received" },
        attributes: ["amount", "method", "reference", "paid_on", "created_at"],
        include: [{ model: SubscriptionInvoice, as: "invoice", attributes: ["public_id", "invoice_number"] }],
        order: [["paid_on", "DESC"], ["id", "DESC"]],
        limit: 50,
      }),
      SubscriptionInvoice.findAll({
        where: { tenant_id: req.tenantId },
        attributes: ["public_id", "invoice_number", "issue_date", "taxable_amount", "gst_rate", "cgst", "sgst", "igst", "total", "status"],
        order: [["issue_date", "DESC"], ["id", "DESC"]],
        limit: 100,
      }),
    ])
    : [[], []];
  res.json({ success: true, data: { subscription: present(sub), payments, invoices: invoiceRows.map(invoices.present) } });
}));

router.get("/invoices/:invoiceId/pdf", asyncHandler(async (req, res) => {
  await invoices.sendPdf(res, await invoices.invoiceOr404(req.params.invoiceId, req.tenantId));
}));

module.exports = router;
