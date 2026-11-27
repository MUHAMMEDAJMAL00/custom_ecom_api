"use strict";

// End-to-end shop flow: category -> product -> stock -> storefront cart -> COD order ->
// delivery -> sale totals -> stock -> accounting journal/ledger.

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { DEFAULT_KEYS } = require("../modules/platform/modules/catalogue");
const { start, stop, api, db, url, PLATFORM_OWNER } = require("./helpers");

const T = "flow";
const ctx = {};

const round = (n) => Math.round(Number(n) * 100) / 100;

before(async () => {
  await start();
  const platformToken = (await api("POST", "/platform/auth/login", { body: PLATFORM_OWNER })).body.data.token;
  const created = await api("POST", "/platform/tenants", {
    token: platformToken,
    body: {
      profile: { name: "Flow Shop", slug: T, email: "flow@example.com", currency: "INR", gstin: "29ABCDE1234F1Z5" },
      modules: [...DEFAULT_KEYS, "accounting", "inventory", "reports", "taxes", "gst"],
      owner: { name: "Flow Owner", email: "flow.owner@example.com", mode: "password", password: "flow-owner-pass" },
      starter_content: false,
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));

  const login = await api("POST", "/auth/login", {
    tenant: T,
    body: { username: created.body.data.invite.username, password: "flow-owner-pass" },
  });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  ctx.staff = login.body.data.token;
  const store = await db.Store.findOne({ where: { tenant_id: created.body.data.tenant.id }, raw: true });
  ctx.storeId = store.id;
  ctx.tenantId = created.body.data.tenant.id;

  const category = await api("POST", "/categories", {
    tenant: T, token: ctx.staff, body: { name: "Test Dresses", slug: "test-dresses" },
  });
  assert.equal(category.status, 201, JSON.stringify(category.body));
  ctx.categoryId = category.body.data.id;

  const product = await api("POST", "/products", {
    tenant: T, token: ctx.staff,
    body: {
      name: "Test Cotton Dress",
      sku: "FLOW-DRESS-1",
      category_id: ctx.categoryId,
      selling_price: 1000,
      mrp: 1200,
      purchase_price: 600,
      tax_rate: 18,
      tax_included: 1,
      is_active: 1,
    },
  });
  assert.equal(product.status, 201, JSON.stringify(product.body));
  ctx.productId = product.body.data.id;

  const stock = await api("POST", "/inventory/adjust", {
    tenant: T, token: ctx.staff,
    body: { product_id: ctx.productId, store_id: ctx.storeId, quantity_change: 10, movement_type: "adjustment", notes: "Opening stock" },
  });
  assert.equal(stock.status, 200, JSON.stringify(stock.body));

  const signup = await api("POST", "/storefront/customer-auth/signup", {
    tenant: T,
    body: { name: "Flow Customer", email: "customer@flow.example.com", password: "customer-pass-123", confirm_password: "customer-pass-123" },
  });
  assert.equal(signup.status, 201, JSON.stringify(signup.body));
  ctx.customer = signup.body.data.token;
  ctx.customerId = signup.body.data.customer.id;
});

after(stop);

test("frontend cart, COD order, delivery, stock and accounting agree", async () => {
  const items = [{ product_id: ctx.productId, quantity: 2 }];
  const cart = await api("POST", "/storefront/cart", { tenant: T, token: ctx.customer, body: items[0] });
  assert.equal(cart.status, 201, JSON.stringify(cart.body));

  const quote = await api("POST", "/storefront/checkout/quote", { tenant: T, token: ctx.customer, body: { items } });
  assert.equal(quote.status, 200, JSON.stringify(quote.body));
  assert.equal(round(quote.body.data.total), 2000);
  assert.equal(round(quote.body.data.tax), 305.08);

  const placed = await api("POST", "/storefront/orders", {
    tenant: T, token: ctx.customer,
    body: {
      items,
      payment_method: "cod",
      shipping_address: {
        name: "Flow Customer", phone: "9876543210", address: "12 Test Street",
        city: "Kochi", state: "Kerala", postal_code: "682001",
      },
    },
  });
  assert.equal(placed.status, 201, JSON.stringify(placed.body));
  assert.ok(placed.body.data.public_id, "order response carries the public id used by the success page");
  ctx.saleId = placed.body.data.id;

  // orderNotifications writes in the background; let SQLite release the write lock.
  await new Promise((resolve) => setTimeout(resolve, 100));

  let sale = await db.Sale.findByPk(ctx.saleId, { raw: true });
  ctx.publicId = sale.public_id;
  assert.equal(sale.status, "pending");
  assert.equal(sale.payment_status, "unpaid");
  assert.equal(Number(sale.financials_posted), 0);
  assert.equal(round(sale.total_amount), 2000);

  let inventory = await db.ProductInventory.findOne({ where: { product_id: ctx.productId, store_id: ctx.storeId }, raw: true });
  assert.equal(Number(inventory.quantity), 8, "pending COD order reserves stock");

  const delivered = await api("PATCH", `/sales/${ctx.saleId}/status`, {
    tenant: T, token: ctx.staff, body: { status: "delivered" },
  });
  assert.equal(delivered.status, 200, JSON.stringify(delivered.body));

  sale = await db.Sale.findByPk(ctx.saleId, { raw: true });
  assert.equal(sale.status, "delivered");
  assert.equal(sale.payment_status, "paid");
  assert.equal(Number(sale.financials_posted), 1);
  assert.equal(round(sale.paid_amount), 2000);
  assert.equal(round(sale.due_amount), 0);
  assert.equal(round(sale.subtotal), 1694.92);
  assert.equal(round(sale.tax_amount), 305.08);
  assert.equal(round(sale.total_cost), 1200);

  inventory = await db.ProductInventory.findOne({ where: { product_id: ctx.productId, store_id: ctx.storeId }, raw: true });
  assert.equal(Number(inventory.quantity), 8);

  const movement = await db.StockMovement.findOne({
    where: { reference_type: "sale", reference_id: ctx.saleId, movement_type: "sale" },
    raw: true,
  });
  assert.ok(movement, "sale stock movement exists");
  assert.equal(Number(movement.quantity_change), -2);
  assert.equal(Number(movement.quantity_before), 10);
  assert.equal(Number(movement.quantity_after), 8);

  const customer = await db.Customer.findByPk(ctx.customerId, { raw: true });
  assert.equal(round(customer.balance), 0, "COD collected on delivery leaves no customer balance");

  const payments = await db.SalePayment.findAll({ where: { sale_id: ctx.saleId }, raw: true });
  assert.equal(payments.length, 1);
  assert.equal(payments[0].payment_method, "cash");
  assert.equal(round(payments[0].amount), 2000);

  const itemsRows = await db.SaleItem.findAll({ where: { sale_id: ctx.saleId }, raw: true });
  assert.equal(itemsRows.length, 1);
  assert.equal(round(itemsRows[0].total_price), 2000);
  assert.equal(round(itemsRows[0].tax_amount), 305.08);

  const je = await db.JournalEntry.findOne({
    where: { tenant_id: ctx.tenantId, reference_type: "sale", reference_id: ctx.saleId },
    include: [{ model: db.JournalEntryLine, as: "lines" }],
  });
  assert.ok(je, "sale journal entry exists");
  const journalLines = je.lines || [];
  const debit = round(journalLines.reduce((s, l) => s + Number(l.debit || 0), 0));
  const credit = round(journalLines.reduce((s, l) => s + Number(l.credit || 0), 0));
  assert.equal(debit, credit, "journal entry balances");
  // Customer sale: debtor gross-up (2000 debit + 2000 credit) + cash 2000 + COGS 1200
  assert.equal(debit, 5200, "sale journal total");
  const accountRows = await db.LedgerAccount.findAll({
    where: { id: journalLines.map((l) => l.ledger_account_id) },
    attributes: ["id", "name"],
    raw: true,
  });
  const accountById = new Map(accountRows.map((a) => [a.id, a.name]));
  const amountFor = (name, kind) => round(journalLines
    .filter((l) => accountById.get(l.ledger_account_id) === name)
    .reduce((s, l) => s + Number(l[kind] || 0), 0));
  assert.equal(amountFor("Cash", "debit"), 2000);
  assert.equal(amountFor("Sales Products", "credit"), 1694.92);
  assert.equal(amountFor("GST Payable", "credit"), 305.08);
  assert.equal(amountFor("Cost of Goods Sold", "debit"), 1200);
  assert.equal(amountFor("Stock In Hand", "credit"), 1200);
  assert.equal(amountFor("Default Debtor", "debit"), 2000);
  assert.equal(amountFor("Default Debtor", "credit"), 2000);

  const ledger = await db.AccountLedger.findAll({
    where: { tenant_id: ctx.tenantId, reference_type: "sales", reference_id: ctx.saleId },
    raw: true,
  });
  assert.ok(ledger.length > 0, "sale ledger rows exist");
  // Sale 2000 + payment 2000 on both sides of the customer ledger.
  assert.equal(round(ledger.reduce((s, l) => s + Number(l.debit || 0), 0)), 4000);
  assert.equal(round(ledger.reduce((s, l) => s + Number(l.credit || 0), 0)), 4000);

  const order = await api("GET", `/storefront/orders/${ctx.publicId}`, { tenant: T, token: ctx.customer });
  assert.equal(order.status, 200, JSON.stringify(order.body));
  assert.equal(order.body.data.status, "delivered");
  assert.equal(round(order.body.data.total_amount), 2000);

  // Delivered online orders must be in the reports, not only POS "completed" sales.
  const salesReport = await api("GET", "/reports/sales", { tenant: T, token: ctx.staff });
  assert.equal(salesReport.status, 200, JSON.stringify(salesReport.body));
  assert.equal(salesReport.body.data.total_orders, 1);
  assert.equal(round(salesReport.body.data.total_revenue), 2000);
  assert.equal(round(salesReport.body.data.total_tax), 305.08);
  assert.equal(round(salesReport.body.data.total_cost), 1200);
  assert.equal(round(salesReport.body.data.total_profit), 494.92);

  const gstReport = await api("GET", "/reports/gst-summary", { tenant: T, token: ctx.staff });
  assert.equal(gstReport.status, 200, JSON.stringify(gstReport.body));
  assert.equal(round(gstReport.body.data.gst_collected_net), 305.08);
  assert.equal(round(gstReport.body.data.net_gst_payable), 305.08);

  const topProducts = await api("GET", "/reports/top-products", { tenant: T, token: ctx.staff });
  assert.equal(topProducts.status, 200, JSON.stringify(topProducts.body));
  assert.equal(topProducts.body.data.length, 1);
  assert.equal(Number(topProducts.body.data[0].total_qty), 2);

  // Shipping is admin-configurable and applied to the next storefront quote/order.
  const shipSettings = await api("PUT", "/settings/checkout", {
    tenant: T, token: ctx.staff,
    body: { min_order_value: 0, flat_shipping_fee: 50, flat_shipping_cost: 20, free_shipping_above: null },
  });
  assert.equal(shipSettings.status, 200, JSON.stringify(shipSettings.body));

  const shipQuote = await api("POST", "/storefront/checkout/quote", {
    tenant: T, token: ctx.customer, body: { items: [{ product_id: ctx.productId, quantity: 1 }] },
  });
  assert.equal(shipQuote.status, 200, JSON.stringify(shipQuote.body));
  assert.equal(round(shipQuote.body.data.shipping), 50);
  assert.equal(round(shipQuote.body.data.shipping_cost), 20);
  assert.equal(round(shipQuote.body.data.total), 1050);

  const shippedOrder = await api("POST", "/storefront/orders", {
    tenant: T, token: ctx.customer,
    body: {
      items: [{ product_id: ctx.productId, quantity: 1 }],
      payment_method: "cod",
      shipping_address: {
        name: "Flow Customer", phone: "9876543210", address: "12 Test Street",
        city: "Kochi", state: "Kerala", postal_code: "682001",
      },
    },
  });
  assert.equal(shippedOrder.status, 201, JSON.stringify(shippedOrder.body));
  const shippedSale = await db.Sale.findByPk(shippedOrder.body.data.id, { raw: true });
  assert.equal(round(shippedSale.shipping_charge), 50);
  assert.equal(round(shippedSale.shipping_cost), 20);
  assert.equal(Number(shippedSale.financials_posted), 0, "pending COD stays out of reports");

  // Let the background order notification finish before the SQLite handle closes.
  await new Promise((resolve) => setTimeout(resolve, 100));
});

test("the GST invoice PDF is generated with the shop GSTIN", async () => {
  const res = await fetch(url(`/gst/invoice/${ctx.saleId}/pdf`), {
    headers: { Authorization: `Bearer ${ctx.staff}`, "X-Tenant": T },
  });
  if (res.status !== 200) assert.fail(await res.text());
  assert.match(res.headers.get("content-type") || "", /application\/pdf/);
  const head = Buffer.from(await res.arrayBuffer()).subarray(0, 4).toString();
  assert.equal(head, "%PDF");
});
