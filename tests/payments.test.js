"use strict";

// Payment module (modules/payment, task new.md): Razorpay in test mode, one module for
// every storefront layout. The Razorpay SDK is replaced by an in-memory fake, so no real
// account, credentials or network are used; signatures are real HMAC-SHA256.
// Run: npm test

const crypto = require("crypto");
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { DEFAULT_KEYS } = require("../modules/platform/modules/catalogue");
const { start, stop, api, db, PLATFORM_OWNER } = require("./helpers");
const razorpay = require("../modules/payment/razorpay.service");

const PLATFORM_KEY = { key_id: "rzp_test_Platform123", key_secret: "platform_test_secret", webhook_secret: "platform_hook_secret" };
const SHOP_KEY = { key_id: "rzp_test_ShopOwn456", key_secret: "shop_test_secret", webhook_secret: "shop_hook_secret" };

// ─── Fake Razorpay ───────────────────────────────────────────────────────────
const fake = { orders: new Map(), payments: new Map(), refunds: [], customers: [], seq: 0 };
const nextId = (prefix) => `${prefix}_${(++fake.seq).toString().padStart(6, "0")}TEST`;
razorpay.setClientFactory((account) => ({
  orders: {
    create: async ({ amount, currency, notes }) => {
      const order = { id: nextId("order"), amount, currency, notes, key_id: account.key_id };
      fake.orders.set(order.id, order);
      return order;
    },
    all: async () => ({ items: [] }),
  },
  customers: {
    create: async (body) => {
      fake.customers.push({ ...body, key_id: account.key_id });
      return { id: nextId("cust"), entity: "customer", ...body };
    },
  },
  payments: {
    fetch: async (id) => {
      const p = fake.payments.get(id);
      if (!p) throw { error: { description: "The id provided does not exist" } };
      return { ...p };
    },
    capture: async (id) => {
      fake.payments.get(id).status = "captured";
      return fake.payments.get(id);
    },
    refund: async (id, { amount }) => {
      const refund = { id: nextId("rfnd"), payment_id: id, amount };
      fake.refunds.push(refund);
      return refund;
    },
  },
}));

/** The customer pays in Razorpay Checkout; returns what Checkout hands the browser. */
function pay(orderId, { status = "captured", amount, secret = PLATFORM_KEY.key_secret, method = "card" } = {}) {
  const order = fake.orders.get(orderId);
  const payment = { id: nextId("pay"), order_id: orderId, amount: amount ?? order.amount, status, method };
  fake.payments.set(payment.id, payment);
  const signature = crypto.createHmac("sha256", secret).update(`${orderId}|${payment.id}`).digest("hex");
  return { razorpay_order_id: orderId, razorpay_payment_id: payment.id, razorpay_signature: signature };
}

function webhook(path, body, { secret = PLATFORM_KEY.webhook_secret, eventId } = {}) {
  const raw = JSON.stringify(body);
  const signature = crypto.createHmac("sha256", secret).update(raw).digest("hex");
  return api("POST", path, { body, headers: { "x-razorpay-signature": signature, ...(eventId ? { "x-razorpay-event-id": eventId } : {}) } });
}

// ─── Two shops with different layouts ───────────────────────────────────────
let platformToken;
const shops = {};
const ADDRESS = { name: "Pay Customer", phone: "9876543210", address: "12 Test Street", city: "Kochi", state: "Kerala", postal_code: "682001" };

async function setupShop(slug, layout) {
  const created = await api("POST", "/platform/tenants", {
    token: platformToken,
    body: {
      profile: { name: `${slug} shop`, slug, email: `${slug}@example.com`, currency: "INR" },
      design: { layout_template: layout, theme: { primary: "#123456" } },
      modules: [...DEFAULT_KEYS, "online_payments", "inventory"],
      owner: { name: "Owner", email: `${slug}.owner@example.com`, mode: "password", password: `${slug}-owner-pass` },
      starter_content: false,
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const login = await api("POST", "/auth/login", { tenant: slug, body: { username: created.body.data.invite.username, password: `${slug}-owner-pass` } });
  const staff = login.body.data.token;
  const store = await db.Store.findOne({ where: { tenant_id: created.body.data.tenant.id }, raw: true });
  const product = await api("POST", "/products", {
    tenant: slug, token: staff,
    body: { name: `${slug} item`, sku: `${slug}-1`, selling_price: 1000, mrp: 1200, purchase_price: 600, tax_rate: 18, tax_included: 1, is_active: 1 },
  });
  assert.equal(product.status, 201, JSON.stringify(product.body));
  await api("POST", "/inventory/adjust", { tenant: slug, token: staff, body: { product_id: product.body.data.id, store_id: store.id, quantity_change: 100, movement_type: "adjustment" } });
  const signup = await api("POST", "/storefront/customer-auth/signup", {
    tenant: slug,
    body: { name: "Pay Customer", email: `buyer@${slug}.example.com`, password: "customer-pass-123", confirm_password: "customer-pass-123" },
  });
  assert.equal(signup.status, 201, JSON.stringify(signup.body));
  shops[slug] = { id: created.body.data.tenant.id, staff, customer: signup.body.data.token, productId: product.body.data.id };
}

const items = (slug, quantity = 1) => [{ product_id: shops[slug].productId, quantity }];
const startPayment = (slug, quantity = 1) => api("POST", "/storefront/payments/razorpay-order", { tenant: slug, token: shops[slug].customer, body: { items: items(slug, quantity) } });
const placeOnline = (slug, paid, quantity = 1) => api("POST", "/storefront/orders", {
  tenant: slug, token: shops[slug].customer,
  body: { items: items(slug, quantity), payment_method: "online", shipping_address: ADDRESS, ...paid },
});
const txn = (orderId) => db.RazorpayOrder.findOne({ where: { razorpay_order_id: orderId }, raw: true });

before(async () => {
  await start();
  platformToken = (await api("POST", "/platform/auth/login", { body: PLATFORM_OWNER })).body.data.token;
  await setupShop("payalpha", "classic");
  await setupShop("paybeta", "fashion");
});
after(stop);

// ─── Settings ────────────────────────────────────────────────────────────────

test("online payment is hidden at checkout until a Razorpay account is set up", async () => {
  const boot = await api("GET", "/storefront/bootstrap", { tenant: "payalpha" });
  assert.equal(boot.body.data.features.online_payments, false);
  const res = await startPayment("payalpha");
  assert.equal(res.status, 503);
  assert.match(res.body.message, /Cash on Delivery/);
});

test("Super Admin saves the platform test account; secrets never come back", async () => {
  const wrongPrefix = await api("PUT", "/platform/payments/settings", { token: platformToken, body: { mode: "test", key_id: "rzp_live_Abc123", key_secret: "x" } });
  assert.equal(wrongPrefix.status, 400);
  const live = await api("PUT", "/platform/payments/settings", { token: platformToken, body: { mode: "live", key_id: "rzp_live_Abc123", key_secret: "x", webhook_secret: "y" } });
  assert.equal(live.status, 400, "live mode is locked without RAZORPAY_ALLOW_LIVE");
  assert.match(live.body.message, /locked/);

  const saved = await api("PUT", "/platform/payments/settings", { token: platformToken, body: { enabled: true, mode: "test", ...PLATFORM_KEY } });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const data = saved.body.data;
  assert.equal(data.settings.key_secret, "••••cret");
  assert.ok(!JSON.stringify(data).includes(PLATFORM_KEY.key_secret));
  assert.ok(!JSON.stringify(data).includes(PLATFORM_KEY.webhook_secret));
  assert.equal(data.account.usable, true);
  assert.equal(data.account.mode, "test");
  assert.match(data.webhook_url, /\/api\/v1\/webhooks\/razorpay$/);

  const row = await db.PlatformSetting.findByPk("payment_gateway");
  const stored = typeof row.value === "string" ? row.value : JSON.stringify(row.value);
  assert.ok(!stored.includes(PLATFORM_KEY.key_secret), "secret encrypted at rest");

  // A blank secret keeps the stored one
  const again = await api("PUT", "/platform/payments/settings", { token: platformToken, body: { key_id: PLATFORM_KEY.key_id, key_secret: "" } });
  assert.equal(again.body.data.account.usable, true);

  const check = await api("POST", "/platform/payments/settings/check", { token: platformToken });
  assert.equal(check.body.data.ok, true);
  assert.equal((await api("GET", "/platform/payments/settings")).status, 401);
});

test("every layout gets the same online payment option", async () => {
  for (const slug of ["payalpha", "paybeta"]) {
    const boot = await api("GET", "/storefront/bootstrap", { tenant: slug });
    assert.equal(boot.body.data.features.online_payments, true, slug);
  }
});

// ─── Checkout ────────────────────────────────────────────────────────────────

test("successful test payment: verified on the server, order confirmed, transaction recorded", async () => {
  const started = await startPayment("payalpha", 2);
  assert.equal(started.status, 200, JSON.stringify(started.body));
  const order = started.body.data;
  assert.equal(order.amount, 200000, "server total in paise (2 × ₹1000)");
  assert.equal(order.key, PLATFORM_KEY.key_id);
  assert.equal(order.mode, "test");
  assert.equal(fake.orders.get(order.id).notes.tenant_id, String(shops.payalpha.id));

  const placed = await placeOnline("payalpha", pay(order.id), 2);
  assert.equal(placed.status, 201, JSON.stringify(placed.body));
  const sale = await db.Sale.findByPk(placed.body.data.id, { raw: true });
  assert.equal(sale.status, "confirmed");

  const row = await txn(order.id);
  assert.equal(row.status, "used");
  assert.equal(row.payment_status, "captured");
  assert.equal(!!row.signature_verified, true);
  assert.equal(row.sale_id, sale.id);
  assert.equal(row.tenant_id, shops.payalpha.id);
  assert.equal(row.method, "card");
  assert.equal(row.account, "platform");
  shops.payalpha.paid = { order, saleId: sale.id, publicId: placed.body.data.public_id, paymentId: row.razorpay_payment_id };
});

test("saved cards: one Razorpay customer per customer and account, reused on later payments", async () => {
  const before = fake.customers.length;
  const first = await startPayment("payalpha", 2);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.match(first.body.data.customer_id, /^cust_/);
  const second = await startPayment("payalpha", 3);
  assert.equal(second.body.data.customer_id, first.body.data.customer_id);
  assert.ok(fake.customers.length - before <= 1, "Razorpay customer created at most once");
});

test("the same payment sent twice returns the first order, never a second one", async () => {
  const { order, publicId, paymentId } = shops.payalpha.paid;
  const payment = fake.payments.get(paymentId);
  const signature = crypto.createHmac("sha256", PLATFORM_KEY.key_secret).update(`${order.id}|${paymentId}`).digest("hex");
  const again = await placeOnline("payalpha", { razorpay_order_id: order.id, razorpay_payment_id: payment.id, razorpay_signature: signature }, 2);
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal(again.body.data.public_id, publicId);
  assert.equal(again.body.duplicate, true);
  assert.equal(await db.RazorpayOrder.count({ where: { razorpay_payment_id: paymentId } }), 1);
});

test("an authorized payment is captured before the order is confirmed", async () => {
  const order = (await startPayment("payalpha", 3)).body.data;
  const placed = await placeOnline("payalpha", pay(order.id, { status: "authorized" }), 3);
  assert.equal(placed.status, 201, JSON.stringify(placed.body));
  assert.equal((await txn(order.id)).payment_status, "captured");
});

test("an invalid signature is refused and nothing is marked paid", async () => {
  const order = (await startPayment("payalpha", 4)).body.data;
  const paid = pay(order.id);
  const res = await placeOnline("payalpha", { ...paid, razorpay_signature: "0".repeat(64) }, 4);
  assert.equal(res.status, 400);
  assert.match(res.body.message, /verification failed/);
  const row = await txn(order.id);
  assert.equal(row.status, "created");
  assert.equal(row.payment_status, "created");
  assert.equal(row.error_code, "invalid_signature");
  assert.equal(row.sale_id, null);
});

test("a payment for the wrong amount is refused", async () => {
  const order = (await startPayment("payalpha", 5)).body.data;
  const res = await placeOnline("payalpha", pay(order.id, { amount: 100 }), 5);
  assert.equal(res.status, 400);
  assert.equal((await txn(order.id)).error_code, "amount_mismatch");
  // A cart changed after paying is refused too
  const order2 = (await startPayment("payalpha", 6)).body.data;
  const other = await placeOnline("payalpha", pay(order2.id), 7);
  assert.equal(other.status, 409);
});

test("retrying with the same cart reuses the open Razorpay order", async () => {
  const first = (await startPayment("payalpha", 8)).body.data;
  const second = (await startPayment("payalpha", 8)).body.data;
  assert.equal(second.id, first.id);
  const other = (await startPayment("payalpha", 9)).body.data;
  assert.notEqual(other.id, first.id);
});

test("failed and cancelled checkouts are recorded, and can then be paid", async () => {
  const order = (await startPayment("payalpha", 10)).body.data;
  const report = (body) => api("POST", `/storefront/payments/razorpay-order/${order.id}/failed`, { tenant: "payalpha", token: shops.payalpha.customer, body });
  const failed = await report({ kind: "failed", code: "BAD_REQUEST_ERROR", description: "Card declined", payment_id: "pay_FailedOne1" });
  assert.equal(failed.status, 200, JSON.stringify(failed.body));
  let row = await txn(order.id);
  assert.equal(row.payment_status, "failed");
  assert.equal(row.error_description, "Card declined");
  assert.equal(row.attempts, 1);

  await report({ kind: "cancelled" });
  assert.equal((await txn(order.id)).payment_status, "cancelled");

  // Retry: same order, and this time it works
  const retry = (await startPayment("payalpha", 10)).body.data;
  assert.equal(retry.id, order.id);
  const placed = await placeOnline("payalpha", pay(order.id), 10);
  assert.equal(placed.status, 201, JSON.stringify(placed.body));
  row = await txn(order.id);
  assert.equal(row.payment_status, "captured");
  assert.equal(row.error_code, null);

  // A late "failed" report can never undo a paid transaction
  await report({ kind: "failed" });
  assert.equal((await txn(order.id)).payment_status, "captured");
});

test("an out-of-stock cart is refused before the customer is charged", async () => {
  const before = await db.RazorpayOrder.count({ where: { tenant_id: shops.paybeta.id } });
  const res = await startPayment("paybeta", 500); // 100 in stock
  assert.equal(res.status, 400, JSON.stringify(res.body));
  assert.match(res.body.message, /in stock/);
  assert.equal(await db.RazorpayOrder.count({ where: { tenant_id: shops.paybeta.id } }), before, "no Razorpay order opened");
});

test("the storefront marks products without stock as out of stock", async () => {
  const fresh = await api("POST", "/products", {
    tenant: "paybeta", token: shops.paybeta.staff,
    body: { name: "No stock item", sku: "paybeta-nostock", selling_price: 100, mrp: 100, purchase_price: 50, tax_rate: 0, tax_included: 1, is_active: 1 },
  });
  assert.equal(fresh.status, 201, JSON.stringify(fresh.body));
  const list = await api("GET", "/storefront/products?limit=50", { tenant: "paybeta" });
  assert.equal(list.status, 200, JSON.stringify(list.body));
  const byId = new Map(list.body.data.map((p) => [p.id, p]));
  assert.equal(byId.get(shops.paybeta.productId).in_stock, true);
  assert.equal(byId.get(fresh.body.data.id).in_stock, false);
  const detail = await api("GET", `/storefront/products/${fresh.body.data.public_id}`, { tenant: "paybeta" });
  assert.equal(detail.status, 200, JSON.stringify(detail.body));
  assert.equal(detail.body.data.in_stock, false);
});

test("Cash on Delivery still works", async () => {
  const res = await api("POST", "/storefront/orders", {
    tenant: "paybeta", token: shops.paybeta.customer,
    body: { items: items("paybeta"), payment_method: "cod", shipping_address: ADDRESS },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const sale = await db.Sale.findByPk(res.body.data.id, { raw: true });
  assert.equal(sale.status, "pending");
});

// ─── Webhooks ────────────────────────────────────────────────────────────────

test("webhooks: verified, applied once per event, and only for the right shop", async () => {
  // Customer paid but closed the browser before the order was placed
  const order = (await startPayment("paybeta", 2)).body.data;
  const paid = pay(order.id);
  const body = {
    event: "payment.captured",
    payload: { payment: { entity: { id: paid.razorpay_payment_id, order_id: order.id, amount: order.amount, status: "captured", method: "upi" } } },
  };

  const forged = await webhook("/webhooks/razorpay", body, { secret: "wrong" });
  assert.equal(forged.status, 400);
  assert.equal((await txn(order.id)).payment_status, "created");

  const ok = await webhook("/webhooks/razorpay", body, { eventId: "evt_TEST_1" });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  let row = await txn(order.id);
  assert.equal(row.payment_status, "captured");
  assert.equal(row.status, "captured", "paid without an order: support can find it");
  assert.equal(row.method, "upi");

  const dup = await webhook("/webhooks/razorpay", body, { eventId: "evt_TEST_1" });
  assert.equal(dup.status, 200);
  assert.equal(dup.body.duplicate, true);
  assert.equal(await db.PaymentWebhookEvent.count({ where: { event_id: "evt_TEST_1" } }), 1);

  // The shop's own webhook URL cannot be used for another shop's payment
  const wrongShop = await webhook("/webhooks/razorpay/payalpha", { ...body, event: "payment.failed" }, { eventId: "evt_TEST_2" });
  assert.equal(wrongShop.status, 400);
  assert.equal((await txn(order.id)).payment_status, "captured");

  // The customer comes back and places the order with the same payment
  const placed = await placeOnline("paybeta", paid, 2);
  assert.equal(placed.status, 201, JSON.stringify(placed.body));
  row = await txn(order.id);
  assert.equal(row.status, "used");

  // A refund made in the Razorpay dashboard
  const refund = await webhook("/webhooks/razorpay", {
    event: "refund.processed",
    payload: {
      refund: { entity: { id: "rfnd_TEST1", payment_id: paid.razorpay_payment_id, amount: 50000 } },
      payment: { entity: { id: paid.razorpay_payment_id, order_id: order.id, amount: order.amount, amount_refunded: 50000, status: "captured" } },
    },
  }, { eventId: "evt_TEST_3" });
  assert.equal(refund.status, 200);
  row = await txn(order.id);
  assert.equal(row.refunded_amount, 50000);
  assert.equal(row.payment_status, "partially_refunded");

  // payment.failed for an unpaid order
  const order2 = (await startPayment("paybeta", 3)).body.data;
  await webhook("/webhooks/razorpay", {
    event: "payment.failed",
    payload: { payment: { entity: { id: "pay_FailedHook1", order_id: order2.id, amount: order2.amount, status: "failed", error_code: "BAD_REQUEST_ERROR", error_description: "Payment failed" } } },
  }, { eventId: "evt_TEST_4" });
  assert.equal((await txn(order2.id)).payment_status, "failed");
});

test("refunds go through the account that took the payment and are recorded", async () => {
  const { runWithTenant } = require("../utils/tenantContext");
  const payments = require("../modules/payment/payment.service");
  const { paymentId } = shops.payalpha.paid;
  await runWithTenant(shops.payalpha.id, () => payments.refundPayment(paymentId, 200000));
  const row = await db.RazorpayOrder.findOne({ where: { razorpay_payment_id: paymentId }, raw: true });
  assert.equal(row.refunded_amount, 200000);
  assert.equal(row.payment_status, "refunded");
  assert.equal(fake.refunds.at(-1).payment_id, paymentId);
});

// ─── Shop isolation and history ─────────────────────────────────────────────

test("each shop sees only its own transactions; Super Admin sees all", async () => {
  const alpha = await api("GET", "/online-payments/transactions?limit=100", { tenant: "payalpha", token: shops.payalpha.staff });
  assert.equal(alpha.status, 200, JSON.stringify(alpha.body));
  const rows = alpha.body.data.data;
  assert.ok(rows.length >= 5);
  assert.ok(rows.every((t) => t.gateway_order_id && t.amount > 0));
  const alphaOrderIds = new Set(rows.map((t) => t.gateway_order_id));
  const paid = rows.find((t) => t.gateway_payment_id === shops.payalpha.paid.paymentId);
  assert.equal(paid.order.public_id, shops.payalpha.paid.publicId);
  assert.ok(!("key_secret" in paid));

  const beta = (await api("GET", "/online-payments/transactions?limit=100", { tenant: "paybeta", token: shops.paybeta.staff })).body.data.data;
  assert.ok(beta.length >= 1);
  assert.ok(beta.every((t) => !alphaOrderIds.has(t.gateway_order_id)), "no alpha payments in beta's list");

  // Beta's customer cannot touch alpha's payment
  const steal = await api("POST", `/storefront/payments/razorpay-order/${shops.payalpha.paid.order.id}/failed`, { tenant: "paybeta", token: shops.paybeta.customer, body: { kind: "failed" } });
  assert.equal(steal.status, 404);

  const all = await api("GET", "/platform/payments/transactions?limit=100", { token: platformToken });
  assert.equal(all.status, 200);
  const slugs = new Set(all.body.data.data.map((t) => t.shop.slug));
  assert.ok(slugs.has("payalpha") && slugs.has("paybeta"));
  const onlyBeta = (await api("GET", "/platform/payments/transactions?shop=paybeta", { token: platformToken })).body.data.data;
  assert.ok(onlyBeta.length && onlyBeta.every((t) => t.shop.slug === "paybeta"));
  const failedOnly = (await api("GET", "/online-payments/transactions?status=failed", { tenant: "paybeta", token: shops.paybeta.staff })).body.data.data;
  assert.ok(failedOnly.every((t) => t.payment_status === "failed"));
});

test("a shop can use its own Razorpay test account instead of the platform's", async () => {
  const bad = await api("PUT", "/settings/payments", { tenant: "paybeta", token: shops.paybeta.staff, body: { use_own_account: true, mode: "test", key_id: "rzp_live_Nope1", key_secret: "s" } });
  assert.equal(bad.status, 400);
  const missing = await api("PUT", "/settings/payments", { tenant: "paybeta", token: shops.paybeta.staff, body: { use_own_account: true, mode: "test", key_id: SHOP_KEY.key_id } });
  assert.equal(missing.status, 400);
  const saved = await api("PUT", "/settings/payments", { tenant: "paybeta", token: shops.paybeta.staff, body: { use_own_account: true, mode: "test", ...SHOP_KEY } });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const status = (await api("GET", "/online-payments/status", { tenant: "paybeta", token: shops.paybeta.staff })).body.data;
  assert.equal(status.account.source, "shop");
  assert.equal(status.account.key_id, SHOP_KEY.key_id);
  assert.match(status.webhook_url, /\/webhooks\/razorpay\/paybeta$/);

  const order = (await startPayment("paybeta", 4)).body.data;
  assert.equal(order.key, SHOP_KEY.key_id);
  // Signed with the shop's secret, not the platform's
  assert.equal((await placeOnline("paybeta", pay(order.id), 4)).status, 400);
  const placed = await placeOnline("paybeta", pay(order.id, { secret: SHOP_KEY.key_secret }), 4);
  assert.equal(placed.status, 201, JSON.stringify(placed.body));
  assert.equal((await txn(order.id)).account, "shop");

  // The other shop still uses the platform account
  assert.equal((await startPayment("payalpha", 11)).body.data.key, PLATFORM_KEY.key_id);

  // Switching the shop off hides online payment at checkout
  await api("PUT", "/settings/payments", { tenant: "paybeta", token: shops.paybeta.staff, body: { enabled: false, use_own_account: true, mode: "test", key_id: SHOP_KEY.key_id } });
  const boot = await api("GET", "/storefront/bootstrap", { tenant: "paybeta" });
  assert.equal(boot.body.data.features.online_payments, false);
});
