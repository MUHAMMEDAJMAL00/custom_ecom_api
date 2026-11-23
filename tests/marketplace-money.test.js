"use strict";

// Marketplace money flow: a seller lists a product, it sells, commission is split,
// the seller is paid out, and a later return is recovered from the next payout.
// Run: npm test

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { DEFAULT_KEYS } = require("../modules/platform/modules/catalogue");
const { start, stop, api, db, PLATFORM_OWNER } = require("./helpers");

const T = "bazaar";
const ctx = {};
const today = () => new Date().toISOString().slice(0, 10);

async function jeTotals(referenceType, referenceId) {
  const je = await db.JournalEntry.findOne({
    where: { reference_type: referenceType, reference_id: referenceId },
    include: [{ model: db.JournalEntryLine, as: "lines" }],
  });
  if (!je) return null;
  const accounts = await db.LedgerAccount.findAll({
    where: { id: je.lines.map((l) => l.ledger_account_id) },
    attributes: ["id", "name"],
    raw: true,
  });
  const names = new Map(accounts.map((a) => [a.id, a.name]));
  const amount = (name, kind) => Math.round((je.lines || [])
    .filter((l) => names.get(l.ledger_account_id) === name)
    .reduce((s, l) => s + Number(l[kind] || 0), 0) * 100) / 100;
  const debit = Math.round((je.lines || []).reduce((s, l) => s + Number(l.debit || 0), 0) * 100) / 100;
  const credit = Math.round((je.lines || []).reduce((s, l) => s + Number(l.credit || 0), 0) * 100) / 100;
  return { je, amount, debit, credit };
}

before(async () => {
  await start();
  const platformToken = (await api("POST", "/platform/auth/login", { body: PLATFORM_OWNER })).body.data.token;
  const res = await api("POST", "/platform/tenants", {
    token: platformToken,
    body: {
      profile: { name: "Bazaar", slug: T, email: "bazaar@example.com" },
      modules: [...DEFAULT_KEYS, "marketplace", "pos", "returns", "accounting", "reports"],
      owner: { name: "Owner", email: "owner.bazaar@example.com", mode: "password", password: "bazaar-owner-pass" },
    },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const login = await api("POST", "/auth/login", { tenant: T, body: { username: res.body.data.invite.username, password: "bazaar-owner-pass" } });
  ctx.staff = login.body.data.token;

  const signup = await api("POST", "/seller-auth/signup", {
    tenant: T,
    body: { business_name: "Acme", owner_name: "Asha", email: "acme@example.com", phone: "9876543210", password: "seller-pass-123", confirm_password: "seller-pass-123" },
  });
  assert.equal(signup.status, 201, JSON.stringify(signup.body));
  ctx.sellerId = signup.body.data.id;
  await api("PATCH", `/sellers/${ctx.sellerId}/approve`, { tenant: T, token: ctx.staff });
  await api("PUT", `/sellers/${ctx.sellerId}`, { tenant: T, token: ctx.staff, body: { commission_rate: 10 } });
  const sl = await api("POST", "/seller-auth/login", { tenant: T, body: { email: "acme@example.com", password: "seller-pass-123" } });
  assert.equal(sl.status, 200, JSON.stringify(sl.body));
  ctx.seller = sl.body.data.token;
});
after(stop);

test("a seller lists a product and sets its stock", async () => {
  const p = await api("POST", "/seller/products", {
    tenant: T, token: ctx.seller,
    body: { name: "Glow Serum", sku: "ACME-SERUM", selling_price: 1000, tax_rate: 0, tax_included: 1 },
  });
  assert.equal(p.status, 201, JSON.stringify(p.body));
  ctx.product = p.body.data;
  const stock = await api("PUT", `/seller/products/${ctx.product.id}/stock`, { tenant: T, token: ctx.seller, body: { quantity: 10 } });
  assert.equal(stock.status, 200, JSON.stringify(stock.body));
  const list = await api("GET", "/seller/products", { tenant: T, token: ctx.seller });
  assert.equal(list.body.data.length, 1);
  assert.equal(Number(list.body.data[0].stock), 10);
});

test("a sale of the seller's product splits commission and earning", async () => {
  const sale = await api("POST", "/sales", {
    tenant: T, token: ctx.staff,
    body: {
      store_id: ctx.product.store_id,
      status: "completed",
      items: [{ product_id: ctx.product.id, quantity: 2, unit_price: 1000, tax_rate: 0 }],
      payments: [{ payment_method: "cash", amount: 2000 }],
    },
  });
  assert.equal(sale.status, 201, JSON.stringify(sale.body));
  ctx.sale = sale.body.data;

  const orders = await api("GET", "/seller/orders", { tenant: T, token: ctx.seller });
  assert.equal(orders.status, 200, JSON.stringify(orders.body));
  assert.equal(orders.body.data.length, 1);
  const line = orders.body.data[0];
  ctx.saleItemId = line.id;
  assert.equal(Number(line.commission_amount), 200);
  assert.equal(Number(line.seller_earning), 1800);

  const dash = await api("GET", "/seller/dashboard", { tenant: T, token: ctx.seller });
  assert.equal(dash.status, 200);
  assert.equal(Number(dash.body.data.settlement.ready_for_payout), 1800);

  const store = await db.Store.findByPk(ctx.product.store_id, { raw: true });
  ctx.storeId = store.id;
  ctx.tenantId = store.tenant_id;
  const je = await jeTotals("sale", ctx.sale.id);
  assert.ok(je, "sale journal entry exists");
  assert.equal(je.debit, je.credit, "seller sale journal balances");
  assert.equal(je.amount("Sales Products", "credit"), 2000);
  assert.equal(je.amount("Cost of Goods Sold", "debit"), 1800);
  assert.equal(je.amount("Seller Payable", "credit"), 1800);
  assert.equal(je.amount("Cash", "debit"), 2000);
});

test("the shop pays the seller out", async () => {
  const preview = await api("GET", `/sellers/${ctx.sellerId}/payout-preview?period_to=${today()}`, { tenant: T, token: ctx.staff });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.equal(Number(preview.body.data.net_payable), 1800);

  const payout = await api("POST", `/sellers/${ctx.sellerId}/payouts`, { tenant: T, token: ctx.staff, body: { period_to: today() } });
  assert.equal(payout.status, 201, JSON.stringify(payout.body));
  ctx.payoutId = payout.body.data.id;
  const paid = await api("PATCH", `/sellers/payouts/${payout.body.data.id}/mark-paid`, {
    tenant: T, token: ctx.staff, body: { payment_method: "upi", payment_reference: "UTR123" },
  });
  assert.equal(paid.status, 200, JSON.stringify(paid.body));
  assert.equal(paid.body.data.status, "paid");
  assert.equal(Number(paid.body.data.net_payable), 1800);

  const payoutJe = await jeTotals("seller_payout", ctx.payoutId);
  assert.ok(payoutJe, "payout journal entry exists");
  assert.equal(payoutJe.debit, payoutJe.credit, "payout journal balances");
  assert.equal(payoutJe.amount("Seller Payable", "debit"), 1800);
  assert.equal(payoutJe.amount("Bank/Current Account", "credit"), 1800);

  const mine = await api("GET", "/seller/payouts", { tenant: T, token: ctx.seller });
  assert.equal(mine.body.data[0].status, "paid");
});

test("a return after the payout is recovered from the next payout", async () => {
  const ret = await api("POST", "/returns", {
    tenant: T, token: ctx.staff,
    body: { sale_id: ctx.sale.id, refund_method: "upi", items: [{ sale_item_id: ctx.saleItemId, quantity: 1, restock: 1 }] },
  });
  assert.equal(ret.status, 201, JSON.stringify(ret.body));

  const returnJe = await jeTotals("return", ret.body.data.id);
  assert.ok(returnJe, "return journal entry exists");
  assert.equal(returnJe.debit, returnJe.credit, "return journal balances");
  assert.equal(returnJe.amount("Seller Payable", "debit"), 900);
  assert.equal(returnJe.amount("Cost of Goods Sold", "credit"), 900);
  assert.equal(returnJe.amount("Sales Return", "debit"), 1000);
  assert.equal(returnJe.amount("Bank/Current Account", "credit"), 1000);

  const report = await api("GET", "/reports/sales", { tenant: T, token: ctx.staff });
  assert.equal(report.status, 200, JSON.stringify(report.body));
  assert.equal(report.body.data.total_orders, 1);
  assert.equal(Number(report.body.data.total_revenue), 1000);
  assert.equal(Number(report.body.data.total_cost), 900);
  assert.equal(Number(report.body.data.total_profit), 100);

  const top = await api("GET", "/reports/top-products", { tenant: T, token: ctx.staff });
  assert.equal(top.status, 200, JSON.stringify(top.body));
  assert.equal(top.body.data.length, 1);
  assert.equal(Number(top.body.data[0].total_qty), 1);
  assert.equal(Number(top.body.data[0].total_revenue), 1000);

  // A new sale gives the seller something to be paid from
  const sale = await api("POST", "/sales", {
    tenant: T, token: ctx.staff,
    body: {
      store_id: ctx.product.store_id, status: "completed",
      items: [{ product_id: ctx.product.id, quantity: 3, unit_price: 1000, tax_rate: 0 }],
      payments: [{ payment_method: "cash", amount: 3000 }],
    },
  });
  assert.equal(sale.status, 201, JSON.stringify(sale.body));

  const preview = await api("GET", `/sellers/${ctx.sellerId}/payout-preview?period_to=${today()}`, { tenant: T, token: ctx.staff });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  // 3 × 900 earned, minus 900 for the returned unit already paid out
  assert.equal(Number(preview.body.data.clawback_amount), 900);
  assert.equal(Number(preview.body.data.net_payable), 1800);

  const dashBefore = await api("GET", "/seller/dashboard", { tenant: T, token: ctx.seller });
  assert.equal(Number(dashBefore.body.data.settlement.ready_for_payout), 1800);

  const payout = await api("POST", `/sellers/${ctx.sellerId}/payouts`, { tenant: T, token: ctx.staff, body: { period_to: today() } });
  assert.equal(payout.status, 201, JSON.stringify(payout.body));
  assert.equal(Number(payout.body.data.clawback_amount), 900);
  const paid = await api("PATCH", `/sellers/payouts/${payout.body.data.id}/mark-paid`, { tenant: T, token: ctx.staff, body: { payment_method: "upi" } });
  assert.equal(paid.status, 200, JSON.stringify(paid.body));
  assert.equal(Number(paid.body.data.net_payable), 1800);

  const dashAfter = await api("GET", "/seller/dashboard", { tenant: T, token: ctx.seller });
  assert.equal(Number(dashAfter.body.data.settlement.paid), 3600);
  assert.equal(Number(dashAfter.body.data.settlement.clawback_open), 0);

  // Nothing left to recover
  const after = await api("GET", `/sellers/${ctx.sellerId}/payout-preview?period_to=${today()}`, { tenant: T, token: ctx.staff });
  assert.equal(Number(after.body.data.clawback_amount), 0);
});

test("settlement report runs (raw SQL stays inside the shop)", async () => {
  const res = await api("GET", `/sellers/reports/settlement?from=${today()}&to=${today()}`, { tenant: T, token: ctx.staff });
  assert.equal(res.status, 200, JSON.stringify(res.body));
});

test("a pending payout with no payable lines cannot be marked paid", async () => {
  const sale = await api("POST", "/sales", {
    tenant: T, token: ctx.staff,
    body: {
      store_id: ctx.product.store_id, status: "completed",
      items: [{ product_id: ctx.product.id, quantity: 2, unit_price: 1000, tax_rate: 0 }],
      payments: [{ payment_method: "cash", amount: 2000 }],
    },
  });
  assert.equal(sale.status, 201, JSON.stringify(sale.body));

  const payout = await api("POST", `/sellers/${ctx.sellerId}/payouts`, {
    tenant: T, token: ctx.staff, body: { period_to: today() },
  });
  assert.equal(payout.status, 201, JSON.stringify(payout.body));

  const orders = await api("GET", "/seller/orders", { tenant: T, token: ctx.seller });
  const line = orders.body.data.find((l) => l.sale_id === sale.body.data.id);
  assert.ok(line);

  const ret = await api("POST", "/returns", {
    tenant: T, token: ctx.staff,
    body: { sale_id: sale.body.data.id, refund_method: "upi", items: [{ sale_item_id: line.id, quantity: 2, restock: 1 }] },
  });
  assert.equal(ret.status, 201, JSON.stringify(ret.body));

  const paid = await api("PATCH", `/sellers/payouts/${payout.body.data.id}/mark-paid`, {
    tenant: T, token: ctx.staff, body: { payment_method: "upi" },
  });
  assert.equal(paid.status, 400, JSON.stringify(paid.body));

  const cancelled = await api("PATCH", `/sellers/payouts/${payout.body.data.id}/cancel`, {
    tenant: T, token: ctx.staff,
  });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
});

test("cash tendered above the bill stores only the amount kept", async () => {
  const sale = await api("POST", "/sales", {
    tenant: T, token: ctx.staff,
    body: {
      store_id: ctx.product.store_id, status: "completed",
      items: [{ product_id: ctx.product.id, quantity: 1, unit_price: 1000, tax_rate: 0 }],
      payments: [{ payment_method: "cash", amount: 2500 }],
    },
  });
  assert.equal(sale.status, 201, JSON.stringify(sale.body));

  const full = await api("GET", `/sales/${sale.body.data.id}`, { tenant: T, token: ctx.staff });
  assert.equal(full.status, 200, JSON.stringify(full.body));
  assert.equal(Number(full.body.data.paid_amount), 1000);
  assert.equal(Number(full.body.data.due_amount), 0);
  assert.equal(Number(full.body.data.payments[0].amount), 1000);
});

test("cancelling a sale already paid out creates a seller clawback", async () => {
  const sale = await api("POST", "/sales", {
    tenant: T, token: ctx.staff,
    body: {
      store_id: ctx.product.store_id, status: "completed",
      items: [{ product_id: ctx.product.id, quantity: 1, unit_price: 1000, tax_rate: 0 }],
      payments: [{ payment_method: "cash", amount: 1000 }],
    },
  });
  assert.equal(sale.status, 201, JSON.stringify(sale.body));

  const payout = await api("POST", `/sellers/${ctx.sellerId}/payouts`, {
    tenant: T, token: ctx.staff, body: { period_to: today() },
  });
  assert.equal(payout.status, 201, JSON.stringify(payout.body));
  const paid = await api("PATCH", `/sellers/payouts/${payout.body.data.id}/mark-paid`, {
    tenant: T, token: ctx.staff, body: { payment_method: "upi" },
  });
  assert.equal(paid.status, 200, JSON.stringify(paid.body));

  const cancel = await api("PATCH", `/sales/${sale.body.data.id}/status`, {
    tenant: T, token: ctx.staff, body: { status: "cancelled" },
  });
  assert.equal(cancel.status, 200, JSON.stringify(cancel.body));

  const preview = await api("GET", `/sellers/${ctx.sellerId}/payout-preview?period_to=${today()}`, {
    tenant: T, token: ctx.staff,
  });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.equal(Number(preview.body.data.clawback_amount), 900);
});
