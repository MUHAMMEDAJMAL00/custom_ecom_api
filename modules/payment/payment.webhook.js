"use strict";

const asyncHandler = require("../../utils/asyncHandler");
const payments = require("./payment.service");

// Razorpay webhooks. Razorpay calls the API host directly, so these run before tenant
// resolution; the shop comes from the Razorpay order the event is about.
//   POST /api/v1/webhooks/razorpay        platform account (one URL for every shop)
//   POST /api/v1/webhooks/razorpay/:slug  a shop's own account (older URL, still works)
// The signature is checked against the raw request body (app.js keeps req.rawBody), and
// each event id is processed once.

module.exports = asyncHandler(async (req, res) => {
  const result = await payments.handleWebhook({
    rawBody: req.rawBody,
    signature: req.headers["x-razorpay-signature"],
    eventIdHeader: req.headers["x-razorpay-event-id"],
    body: req.body,
    tenantKey: req.params.tenantKey || null,
  });
  res.status(result.status).json(result.body);
});
