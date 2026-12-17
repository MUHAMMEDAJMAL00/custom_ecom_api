"use strict";

// Kept for older callers (sales cancel and returns refunds, tests). The payment code now
// lives in modules/payment; everything here forwards to it.

const razorpay = require("../payment/razorpay.service");
const { currentTenantId } = require("../../utils/tenantContext");

module.exports = {
  mockAllowed: razorpay.mockAllowed,
  keyId: async () => (await razorpay.accountFor(currentTenantId())).key_id,
  isConfigured: async () => (await razorpay.accountFor(currentTenantId())).usable,
  /** Refunds (part of) a payment, in paise, with the account that took it. */
  refundPayment: (paymentId, amount) => require("../payment/payment.service").refundPayment(paymentId, amount),
};
