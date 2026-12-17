"use strict";

const crypto = require("crypto");
const { Op } = require("sequelize");
const { RazorpayOrder, PaymentWebhookEvent, PaymentCustomer, Sale, Tenant } = require("../../database/index");
const AppError = require("../../utils/AppError");
const { randomToken } = require("../../utils/secrets");
const { runWithTenant, currentTenantId } = require("../../utils/tenantContext");
const { pageParams, pageResult } = require("../../utils/paginate");
const razorpay = require("./razorpay.service");

// The one payment module every storefront layout uses (docs: new.md, phases 2-4).
// A transaction is a razorpay_orders row: shop (tenant_id), customer, the internal order
// (sale_id, set once the order exists), Razorpay order and payment ids, amount in paise,
// gateway status, method and whether the checkout signature was verified.
//
// Money rules:
// - The amount always comes from checkout.service (server prices), never from the browser.
// - An order is marked paid only after the signature is verified AND Razorpay itself says
//   the payment for this Razorpay order and amount is authorized/captured.
// - A payment can pay for one order only (status "created" → "used" in one UPDATE).
// - Webhooks are verified against the raw body and processed once per event id.

/** Reuse an unpaid Razorpay order for the same cart this long (retry / page refresh). */
const REUSE_MINUTES = 30;
const PAID = ["authorized", "captured", "refunded", "partially_refunded"];

/** Fingerprint of the cart a payment was opened for. */
const cartHash = (items, couponCode) => {
  const lines = (items || [])
    .map((i) => [Number(i.product_id), i.variant_id ? Number(i.variant_id) : null, Number(i.quantity)])
    .sort((a, b) => a[0] - b[0] || (a[1] || 0) - (b[1] || 0));
  const code = (couponCode || "").trim().toUpperCase();
  return crypto.createHash("sha256").update(JSON.stringify({ lines, code })).digest("hex");
};

const truncate = (text, max) => (text ? String(text).slice(0, max) : null);

// ─── Availability ────────────────────────────────────────────────────────────

/** True when this shop can take online payments right now (account set up, or mock). */
async function onlineAvailable(tenantId) {
  const account = await razorpay.accountFor(tenantId);
  return account.usable || razorpay.mockAllowed();
}

// ─── Start a payment (before Razorpay Checkout opens) ────────────────────────

/**
 * Opens (or reuses) a Razorpay order for the server-priced total of this cart.
 * Returns what the browser needs to open Checkout: the order id, amount and the public
 * key id (never a secret).
 */
/**
 * Saved cards: the customer's Razorpay customer id on this account, created once.
 * Checkout given this id offers to save the card and shows saved cards next time.
 * Never blocks a payment: any problem just means no saved cards this time.
 */
async function savedCardCustomer(account, customer, shop) {
  try {
    const existing = await PaymentCustomer.findOne({ where: { customer_id: customer.id, key_id: account.key_id } });
    if (existing) return existing.gateway_customer_id;
    const created = await razorpay.createCustomer(account, {
      name: customer.name,
      email: customer.email,
      contact: customer.phone,
      notes: { shop: shop?.slug || String(currentTenantId()), customer_id: String(customer.id) },
    });
    if (!created?.id) return null;
    const [row] = await PaymentCustomer.findOrCreate({
      where: { customer_id: customer.id, key_id: account.key_id },
      defaults: { provider: "razorpay", gateway_customer_id: created.id },
    });
    return row.gateway_customer_id;
  } catch (err) {
    console.warn(`[payments] saved cards unavailable for customer ${customer.id}: ${err.message}`);
    return null;
  }
}

async function startPayment({ customer, items, couponCode, total, shop }) {
  if (!total || total <= 0) throw new AppError("Invalid amount", 400);
  const tenantId = currentTenantId();
  const amount = Math.round(total * 100);
  const currency = "INR";
  const hash = cartHash(items, couponCode);
  const account = await razorpay.accountFor(tenantId);
  const isMock = !account.usable && razorpay.mockAllowed();
  if (!account.usable && !isMock) {
    throw new AppError("Online payment is not available right now. Please choose Cash on Delivery.", 503);
  }

  // Retry or page refresh with the same cart: keep the same Razorpay order (Razorpay
  // allows several attempts on one order), so no stray orders pile up.
  const reusable = await RazorpayOrder.findOne({
    where: {
      customer_id: customer.id,
      cart_hash: hash,
      amount,
      status: "created",
      payment_status: { [Op.in]: ["created", "failed", "cancelled"] },
      is_mock: isMock ? 1 : 0,
      ...(isMock ? {} : { key_id: account.key_id }),
      created_at: { [Op.gte]: new Date(Date.now() - REUSE_MINUTES * 60000) },
    },
    order: [["id", "DESC"]],
  });

  let row = reusable;
  if (!row) {
    let orderId;
    if (isMock) {
      orderId = `mock_order_${customer.id}_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    } else {
      const order = await razorpay.createOrder(account, {
        amount,
        currency,
        receipt: `c${customer.id}_${Date.now()}`.slice(0, 40),
        notes: { shop: shop?.slug || String(tenantId), tenant_id: String(tenantId), customer_id: String(customer.id) },
      });
      if (Number(order.amount) !== amount) throw new AppError("Payment amount mismatch. Please try again.", 502);
      orderId = order.id;
    }
    row = await RazorpayOrder.create({
      public_id: randomToken(16),
      provider: "razorpay",
      account: isMock ? "mock" : account.source,
      mode: isMock ? "test" : account.mode,
      key_id: isMock ? null : account.key_id,
      razorpay_order_id: orderId,
      customer_id: customer.id,
      store_id: customer.store_id,
      amount,
      currency,
      cart_hash: hash,
      status: "created",
      payment_status: "created",
      is_mock: isMock ? 1 : 0,
    });
  }

  return {
    id: row.razorpay_order_id,
    transaction_id: row.public_id,
    amount,
    currency,
    mock: !!row.is_mock,
    mode: row.mode,
    // The browser opens Razorpay Checkout with this public key id (never the secret)
    key: row.is_mock ? null : row.key_id,
    // Razorpay customer id for saved cards (null when unavailable)
    customer_id: row.is_mock ? null : await savedCardCustomer(account, customer, shop),
  };
}

// ─── Verify and claim (when the order is placed) ─────────────────────────────

async function noteError(row, code, description) {
  await RazorpayOrder.update(
    { error_code: truncate(code, 60), error_description: truncate(description, 300) },
    { where: { id: row.id } },
  ).catch(() => {});
}

/**
 * Confirms an online payment really paid for this cart and claims it, so it can never
 * pay for another order. Returns the claimed row.
 */
async function claimPayment({ customer, body, amount }) {
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = body;
  if (!razorpay_order_id) throw new AppError("Payment details are missing", 400);

  const row = await RazorpayOrder.findOne({ where: { razorpay_order_id, customer_id: customer.id } });
  if (!row) throw new AppError("Payment not recognised", 400);
  if (row.status === "used") throw new AppError("This payment has already been used for an order", 409);
  if (row.cart_hash !== cartHash(body.items, body.coupon_code) || row.amount !== Math.round(amount * 100)) {
    await noteError(row, "cart_changed", "Cart or total changed after the payment was opened");
    throw new AppError("Your cart changed after payment. Please contact support with your payment id.", 409);
  }

  let account = null;
  let payment = null;
  if (row.is_mock) {
    if (!razorpay.mockAllowed()) throw new AppError("Payment not recognised", 400);
  } else {
    if (!razorpay_payment_id || !razorpay_signature) throw new AppError("Payment details are missing", 400);
    account = await razorpay.accountByKeyId(row.tenant_id, row.key_id);
    if (!razorpay.verifyCheckoutSignature(account, razorpay_order_id, razorpay_payment_id, razorpay_signature)) {
      await noteError(row, "invalid_signature", `Signature check failed for payment ${razorpay_payment_id}`);
      throw new AppError("Payment verification failed", 400);
    }
    // The signature proves Razorpay sent these ids; Razorpay itself confirms the amount
    payment = await razorpay.fetchPayment(account, razorpay_payment_id);
    if (payment.order_id !== razorpay_order_id || Number(payment.amount) !== row.amount) {
      await noteError(row, "amount_mismatch", `Razorpay reports ${payment.amount} paise for order ${payment.order_id}`);
      throw new AppError("Payment was not completed", 400);
    }
    if (!["captured", "authorized"].includes(payment.status)) {
      await noteError(row, payment.error_code || "not_paid", payment.error_description || `Payment status is ${payment.status}`);
      throw new AppError("Payment was not completed", 400);
    }
  }

  // Single use: only one request can move the row out of created/captured
  const [claimed] = await RazorpayOrder.update(
    {
      status: "used",
      razorpay_payment_id: row.is_mock ? null : razorpay_payment_id,
      signature_verified: !row.is_mock,
      payment_status: payment ? payment.status : "captured",
      method: payment ? truncate(payment.method, 30) : "mock",
      error_code: null,
      error_description: null,
      attempts: row.attempts + 1,
    },
    { where: { id: row.id, status: ["created", "captured"] } },
  );
  if (!claimed) throw new AppError("This payment has already been used for an order", 409);

  // An authorized payment is only a hold: capture it so it settles (and can be refunded)
  if (payment && payment.status === "authorized") {
    try {
      await razorpay.capturePayment(account, razorpay_payment_id, row.amount, row.currency);
    } catch (err) {
      // Not captured: let the customer retry with the same payment
      await RazorpayOrder.update({ status: "created", payment_status: "authorized" }, { where: { id: row.id, sale_id: null } }).catch(() => {});
      throw err;
    }
  }
  await RazorpayOrder.update({ payment_status: "captured", paid_at: new Date() }, { where: { id: row.id } });
  return row.reload();
}

/**
 * The customer's callback came twice (double click, retry after a slow response):
 * if this exact payment already made an order, return that order instead of an error.
 */
async function orderForRepeatedCallback({ customer, body }) {
  if (!body.razorpay_order_id || !body.razorpay_payment_id) return null;
  const row = await RazorpayOrder.findOne({
    where: { razorpay_order_id: body.razorpay_order_id, customer_id: customer.id, status: "used", razorpay_payment_id: body.razorpay_payment_id },
  });
  if (!row?.sale_id) return null;
  // Same signature as the first callback, so the caller really holds this payment
  const account = await razorpay.accountByKeyId(row.tenant_id, row.key_id);
  if (!razorpay.verifyCheckoutSignature(account, body.razorpay_order_id, body.razorpay_payment_id, body.razorpay_signature)) return null;
  return Sale.findByPk(row.sale_id, { attributes: ["id", "public_id", "invoice_number", "status", "total_amount"] });
}

/** Links the claimed payment to the order it paid for. */
const linkToOrder = (row, saleId) => RazorpayOrder.update({ sale_id: saleId }, { where: { id: row.id } });

/** The order could not be made after the customer paid: free the row and refund now. */
async function refundUnfulfilled(row, reason) {
  if (!row) return;
  // Keep why the order failed, so the transaction list explains a paid row with no order
  await RazorpayOrder.update(
    { status: "captured", error_code: "order_failed", error_description: truncate(reason || "Order could not be created", 300) },
    { where: { id: row.id, sale_id: null } },
  ).catch(() => {});
  if (row.is_mock || !row.razorpay_payment_id) return;
  try {
    await refundPayment(row.razorpay_payment_id, row.amount);
    await RazorpayOrder.update({ status: "refunded" }, { where: { id: row.id, sale_id: null } });
  } catch (err) {
    console.error(`[payments] auto-refund failed for payment ${row.razorpay_payment_id} (${reason}): ${err.message}`);
    await RazorpayOrder.update(
      { error_description: truncate(`${reason || "Order failed"}; auto-refund failed: ${err.message}`, 300) },
      { where: { id: row.id, sale_id: null } },
    ).catch(() => {});
  }
}

// ─── Failed / cancelled (reported by the browser) ────────────────────────────

/**
 * Records that Checkout failed or was closed. Only ever moves an unpaid transaction to
 * failed/cancelled; it can never mark anything paid, and a paid row is left alone.
 */
async function reportFailure({ customer, orderId, kind, code, description, paymentId }) {
  const row = await RazorpayOrder.findOne({ where: { razorpay_order_id: orderId, customer_id: customer.id } });
  if (!row) throw new AppError("Payment not found", 404);
  if (row.status !== "created" || PAID.includes(row.payment_status)) {
    return { transaction_id: row.public_id, payment_status: row.payment_status };
  }
  const values = {
    payment_status: kind === "cancelled" ? "cancelled" : "failed",
    error_code: truncate(code || (kind === "cancelled" ? "checkout_closed" : "payment_failed"), 60),
    error_description: truncate(description || (kind === "cancelled" ? "Customer closed the payment window" : null), 300),
    failed_at: new Date(),
  };
  if (kind === "failed") {
    values.attempts = row.attempts + 1;
    // Failed payment ids belong to this order only; keep the latest for support
    if (paymentId && /^pay_[A-Za-z0-9]+$/.test(paymentId)) {
      const taken = await RazorpayOrder.count({ where: { razorpay_payment_id: paymentId, id: { [Op.ne]: row.id } } });
      if (!taken) values.razorpay_payment_id = paymentId;
    }
  }
  await RazorpayOrder.update(values, { where: { id: row.id, status: "created" } });
  return { transaction_id: row.public_id, payment_status: values.payment_status };
}

// ─── Refunds ─────────────────────────────────────────────────────────────────

/**
 * Refunds (part of) a payment, in paise, with the account that took it, and records the
 * refunded amount. Used by order cancel (sales.service) and returns (returns.service).
 */
async function refundPayment(paymentId, paise) {
  const row = await RazorpayOrder.findOne({ where: { razorpay_payment_id: paymentId } });
  if (!row) throw new AppError("Payment not found", 404);
  const account = await razorpay.accountByKeyId(row.tenant_id, row.key_id);
  const refund = await razorpay.refundPayment(account, paymentId, paise);
  const refunded = Math.min(row.amount, row.refunded_amount + Number(refund.amount || paise));
  await RazorpayOrder.update(
    { refunded_amount: refunded, payment_status: refunded >= row.amount ? "refunded" : "partially_refunded" },
    { where: { id: row.id } },
  );
  return refund;
}

// ─── Webhooks ────────────────────────────────────────────────────────────────

/** Gateway order / payment ids named in a webhook body. */
function idsOf(body) {
  const payment = body?.payload?.payment?.entity;
  const order = body?.payload?.order?.entity;
  const refund = body?.payload?.refund?.entity;
  return {
    payment,
    refund,
    orderId: payment?.order_id || order?.id || null,
    paymentId: payment?.id || refund?.payment_id || null,
  };
}

function applyEvent(row, event, { payment, refund }) {
  const values = {};
  const paid = PAID.includes(row.payment_status);
  switch (event) {
    case "payment.authorized":
      if (!paid || row.payment_status === "authorized") Object.assign(values, { payment_status: "authorized" });
      break;
    case "payment.captured":
    case "order.paid":
      if (!["captured", "refunded", "partially_refunded"].includes(row.payment_status)) {
        Object.assign(values, { payment_status: "captured", paid_at: row.paid_at || new Date() });
      }
      // Paid but no order yet (browser closed): support finds it as status "captured"
      if (row.status === "created") values.status = "captured";
      break;
    case "payment.failed":
      if (!paid && row.status === "created") {
        Object.assign(values, {
          payment_status: "failed",
          error_code: truncate(payment?.error_code, 60),
          error_description: truncate(payment?.error_description, 300),
          failed_at: new Date(),
          attempts: row.attempts + 1,
        });
      }
      break;
    case "refund.processed":
    case "refund.created": {
      const total = payment?.amount_refunded != null ? Number(payment.amount_refunded) : row.refunded_amount + Number(refund?.amount || 0);
      const refunded = Math.min(row.amount, Math.max(row.refunded_amount, total));
      Object.assign(values, { refunded_amount: refunded, payment_status: refunded >= row.amount ? "refunded" : "partially_refunded" });
      break;
    }
    default:
      return null;
  }
  if (payment?.id && /^pay_/.test(payment.id) && !row.razorpay_payment_id) values.razorpay_payment_id = payment.id;
  if (payment?.method && !row.method) values.method = truncate(payment.method, 30);
  if (payment?.amount != null && Number(payment.amount) !== row.amount && event !== "payment.failed") {
    values.error_code = "amount_mismatch";
    values.error_description = `Webhook reports ${payment.amount} paise, expected ${row.amount}`;
  }
  return values;
}

/**
 * Handles one webhook call. `tenantKey` is the shop slug from the older per-shop URL
 * (/webhooks/razorpay/:slug); the platform URL (/webhooks/razorpay) finds the shop from
 * the Razorpay order. Returns { status, body } for the HTTP response.
 */
async function handleWebhook({ rawBody, signature, eventIdHeader, body, tenantKey }) {
  const event = String(body?.event || "");
  const ids = idsOf(body);
  // Read-only lookup to find whose secret signs this event; nothing is trusted until verified
  const row = ids.orderId
    ? await RazorpayOrder.findOne({ where: { razorpay_order_id: ids.orderId } })
    : ids.paymentId ? await RazorpayOrder.findOne({ where: { razorpay_payment_id: ids.paymentId } }) : null;

  let shop = null;
  if (tenantKey) {
    shop = await Tenant.findOne({ where: { slug: String(tenantKey).trim().toLowerCase(), status: "active" }, attributes: ["id", "name", "slug"] });
    if (!shop) return { status: 404, body: { success: false, message: "Shop not found" } };
  }
  const tenantId = row ? row.tenant_id : shop?.id || null;
  if (row && shop && row.tenant_id !== shop.id) return { status: 400, body: { success: false, message: "Invalid signature" } };

  // The secret of the account that took this payment (or the shop's / platform's)
  let secret = "";
  if (row && !row.is_mock) {
    const account = await razorpay.accountByKeyId(row.tenant_id, row.key_id).catch(() => null);
    secret = account?.webhook_secret || "";
  } else {
    const account = await razorpay.accountFor(tenantId);
    secret = account.webhook_secret || "";
  }
  if (!razorpay.verifyWebhookSignature(secret, rawBody, signature)) {
    return { status: 400, body: { success: false, message: "Invalid signature" } };
  }

  // Once per event: Razorpay retries until it gets a 2xx, and may send an event twice
  const eventId = truncate(eventIdHeader, 80) || `sha256:${crypto.createHash("sha256").update(rawBody).digest("hex")}`.slice(0, 80);
  if (await PaymentWebhookEvent.findOne({ where: { event_id: eventId } })) {
    return { status: 200, body: { success: true, duplicate: true } };
  }
  let log;
  try {
    log = await PaymentWebhookEvent.create({
      provider: "razorpay",
      event_id: eventId,
      event: truncate(event, 60) || "unknown",
      shop_id: tenantId,
      gateway_order_id: truncate(ids.orderId, 64),
      gateway_payment_id: truncate(ids.paymentId, 64),
      result: row ? "processed" : "unknown_order",
    });
  } catch (err) {
    if (err.name === "SequelizeUniqueConstraintError") return { status: 200, body: { success: true, duplicate: true } };
    throw err;
  }

  if (!row) return { status: 200, body: { success: true } };
  try {
    await runWithTenant(row.tenant_id, async () => {
      const values = applyEvent(row, event, ids);
      if (!values) {
        await log.update({ result: "ignored" });
        return;
      }
      if (Object.keys(values).length) await RazorpayOrder.update(values, { where: { id: row.id } });
    });
  } catch (err) {
    // Let Razorpay retry: forget this event so the retry is processed
    await log.destroy().catch(() => {});
    throw err;
  }
  return { status: 200, body: { success: true } };
}

// ─── Transaction history ─────────────────────────────────────────────────────

const STATUSES = ["created", "authorized", "captured", "failed", "cancelled", "refunded", "partially_refunded"];

function present(row) {
  const json = typeof row.toJSON === "function" ? row.toJSON() : { ...row };
  return {
    id: json.public_id,
    provider: json.provider,
    account: json.account,
    mode: json.mode,
    gateway_order_id: json.razorpay_order_id,
    gateway_payment_id: json.razorpay_payment_id,
    amount: json.amount / 100,
    refunded_amount: (json.refunded_amount || 0) / 100,
    currency: json.currency,
    payment_status: json.payment_status,
    used_for_order: json.status === "used",
    method: json.method,
    signature_verified: !!json.signature_verified,
    error_code: json.error_code,
    error_description: json.error_description,
    attempts: json.attempts,
    is_mock: !!json.is_mock,
    paid_at: json.paid_at,
    failed_at: json.failed_at,
    created_at: json.created_at || json.createdAt,
    order: json.Sale ? { id: json.Sale.id, public_id: json.Sale.public_id, invoice_number: json.Sale.invoice_number, status: json.Sale.status } : null,
    shop: json.Tenant ? { name: json.Tenant.name, slug: json.Tenant.slug, public_id: json.Tenant.public_id } : undefined,
  };
}

/**
 * Transactions, newest first. In a shop request the tenant scope limits them to that shop;
 * the platform list (allShops) may filter by shop.
 */
async function listTransactions(query = {}, { allShops = false } = {}) {
  const paging = pageParams(query);
  const where = {};
  if (query.status && STATUSES.includes(query.status)) where.payment_status = query.status;
  if (query.mode === "test" || query.mode === "live") where.mode = query.mode;
  if (query.from || query.to) {
    where.created_at = {};
    if (query.from) where.created_at[Op.gte] = new Date(`${query.from}T00:00:00`);
    if (query.to) where.created_at[Op.lte] = new Date(`${query.to}T23:59:59.999`);
  }
  if (query.q) {
    const like = `%${String(query.q).trim()}%`;
    where[Op.or] = [{ razorpay_order_id: { [Op.like]: like } }, { razorpay_payment_id: { [Op.like]: like } }];
  }
  const include = [{ model: Sale, attributes: ["id", "public_id", "invoice_number", "status"], required: false }];
  if (allShops) {
    const tenantWhere = query.shop ? { [Op.or]: [{ slug: query.shop }, { public_id: query.shop }] } : undefined;
    include.push({ model: Tenant, attributes: ["name", "slug", "public_id"], where: tenantWhere, required: !!tenantWhere });
  }
  const result = await RazorpayOrder.findAndCountAll({
    where,
    include,
    order: [["created_at", "DESC"], ["id", "DESC"]],
    limit: paging.limit,
    offset: paging.offset,
    distinct: true,
  });
  result.rows = result.rows.map(present);
  const out = pageResult(result, paging);
  // Money received on this page (captured, minus refunds)
  out.summary = {
    captured: result.rows.filter((t) => ["captured", "partially_refunded", "refunded"].includes(t.payment_status)).reduce((s, t) => s + t.amount - t.refunded_amount, 0),
  };
  return out;
}

module.exports = {
  REUSE_MINUTES,
  STATUSES,
  cartHash,
  onlineAvailable,
  startPayment,
  claimPayment,
  orderForRepeatedCallback,
  linkToOrder,
  refundUnfulfilled,
  reportFailure,
  refundPayment,
  handleWebhook,
  listTransactions,
  present,
};
