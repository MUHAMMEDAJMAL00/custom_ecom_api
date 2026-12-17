"use strict";

// Shop subscriptions, phase 1 (docs/subscriptions-plan.md): plans are templates, each shop
// has its own copy started when the shop is created, and Super Admin can edit, extend,
// reset, record payments, cancel and reactivate it.
// Run: npm test

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { DEFAULT_KEYS } = require("../modules/platform/modules/catalogue");
const { start, stop, api, url, PLATFORM_OWNER } = require("./helpers");
const { statusOf, daysLeft } = require("../modules/platform/subscriptions/subscriptions.service");

let token;
const ids = {};
const DAY = 86400000;

const wizard = (slug, subscription) => ({
  profile: { name: `${slug} shop`, slug, email: `${slug}@example.com` },
  design: { layout_template: "classic", theme: { primary: "#123456" } },
  modules: [...DEFAULT_KEYS],
  owner: { name: "Owner", email: `${slug}-owner@example.com`, mode: "invite" },
  ...(subscription ? { subscription } : {}),
});

const createShop = async (slug, subscription) => {
  const res = await api("POST", "/platform/tenants", { token, body: wizard(slug, subscription) });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  ids[slug] = res.body.data.tenant.public_id;
  return res;
};

const sub = async (slug) => (await api("GET", `/platform/tenants/${ids[slug]}/subscription`, { token })).body.data;
const call = (method, slug, path, body) => api(method, `/platform/tenants/${ids[slug]}/subscription${path}`, { token, body });

before(async () => {
  await start();
  token = (await api("POST", "/platform/auth/login", { body: PLATFORM_OWNER })).body.data.token;
});
after(stop);

test("status comes from the dates", () => {
  const now = new Date("2027-01-10T00:00:00Z");
  const at = (d) => new Date(now.getTime() + d * DAY);
  assert.equal(statusOf({ ends_at: null }, now), "active");
  assert.equal(statusOf({ ends_at: at(5), trial_ends_at: at(5) }, now), "trial");
  assert.equal(statusOf({ ends_at: at(-1), grace_days: 3 }, now), "grace");
  assert.equal(statusOf({ ends_at: at(-4), grace_days: 3 }, now), "expired");
  assert.equal(statusOf({ ends_at: at(30), cancelled_at: at(-1) }, now), "cancelled");
  assert.equal(daysLeft({ ends_at: at(3) }, now), 3);
  assert.equal(daysLeft({ ends_at: null }, now), null);
});

test("without plans a new shop gets Free with no end date", async () => {
  await createShop("freebie");
  const { subscription, events } = await sub("freebie");
  assert.equal(subscription.plan_name, "Free");
  assert.equal(subscription.ends_at, null);
  assert.equal(subscription.status, "active");
  assert.equal(events[0].action, "created");
});

test("plans are templates: a shop starts from the default plan and keeps its own copy", async () => {
  const pro = await api("POST", "/platform/plans", { token, body: { name: "Pro", price: 999, billing_cycle: "monthly", trial_days: 14, grace_days: 3, is_default: true } });
  assert.equal(pro.status, 201, JSON.stringify(pro.body));
  const basic = await api("POST", "/platform/plans", { token, body: { name: "Basic", price: 499, billing_cycle: "yearly", is_default: true } });
  const plans = (await api("GET", "/platform/plans", { token })).body.data;
  assert.equal(plans.filter((p) => p.is_default).length, 1, "only one default plan");
  await api("PATCH", `/platform/plans/${pro.body.data.public_id}`, { token, body: { is_default: true } });

  await createShop("trialshop");
  const { subscription } = await sub("trialshop");
  assert.equal(subscription.plan_name, "Pro");
  assert.equal(subscription.status, "trial");
  assert.equal(subscription.days_left, 14);
  assert.equal(subscription.grace_days, 3);

  // Editing the template does not touch the shop
  await api("PATCH", `/platform/plans/${pro.body.data.public_id}`, { token, body: { price: 1500 } });
  assert.equal((await sub("trialshop")).subscription.price, 999);

  // The wizard can pick another plan and override its values
  await createShop("yearly", { plan_id: basic.body.data.public_id, price: 399 });
  const yearly = (await sub("yearly")).subscription;
  assert.equal(yearly.plan_name, "Basic");
  assert.equal(yearly.price, 399);
  assert.ok(yearly.days_left >= 365 && yearly.days_left <= 366);
});

test("Super Admin can edit, extend, record a payment, reset, cancel and reactivate", async () => {
  const end = new Date(Date.now() + 10 * DAY).toISOString();
  const edited = await call("PUT", "trialshop", "", { price: 750, ends_at: end, trial_ends_at: null, notes: "Special deal" });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  assert.equal(edited.body.data.subscription.price, 750);
  assert.equal(edited.body.data.subscription.status, "active");
  assert.equal(edited.body.data.subscription.ending_soon, false);

  const extended = await call("POST", "trialshop", "/extend", { days: 5 });
  assert.equal(extended.body.data.subscription.days_left, 15);

  const paid = await call("POST", "trialshop", "/payments", { amount: 750, method: "upi", reference: "UPI123", extend: true });
  assert.equal(paid.status, 201, JSON.stringify(paid.body));
  const afterPay = paid.body.data;
  assert.ok(afterPay.subscription.days_left > 40, "one monthly cycle added");
  const payment = afterPay.events.find((e) => e.action === "payment");
  assert.equal(Number(payment.amount), 750);
  assert.equal(payment.method, "upi");
  assert.equal(payment.reference, "UPI123");

  const cancelled = await call("POST", "trialshop", "/cancel", { note: "Closed" });
  assert.equal(cancelled.body.data.subscription.status, "cancelled");
  assert.equal((await call("POST", "trialshop", "/cancel", {})).status, 409);
  const back = await call("POST", "trialshop", "/reactivate", {});
  assert.equal(back.body.data.subscription.status, "active");

  const reset = await call("POST", "trialshop", "/reset", {});
  assert.equal(reset.body.data.subscription.status, "trial", "reset restarts from the Pro plan, with its trial");
  assert.equal(reset.body.data.subscription.price, 1500, "reset copies the template's current values");

  const actions = reset.body.data.events.map((e) => e.action);
  for (const a of ["created", "edited", "extended", "payment", "cancelled", "reactivated", "reset"]) assert.ok(actions.includes(a), a);
});

test("an end date in the past moves the shop to grace, then expired", async () => {
  await call("PUT", "trialshop", "", { trial_ends_at: null, grace_days: 3, ends_at: new Date(Date.now() - 1 * DAY).toISOString() });
  assert.equal((await sub("trialshop")).subscription.status, "grace");
  await call("PUT", "trialshop", "", { ends_at: new Date(Date.now() - 5 * DAY).toISOString() });
  assert.equal((await sub("trialshop")).subscription.status, "expired");
  // Extending an expired shop counts from today
  const ext = await call("POST", "trialshop", "/extend", { months: 1 });
  assert.equal(ext.body.data.subscription.status, "active");
  assert.ok(ext.body.data.subscription.days_left >= 28);
});

test("a shop with no end date cannot be extended until it has one", async () => {
  const res = await call("POST", "freebie", "/extend", { months: 1 });
  assert.equal(res.status, 409);
});

test("plans are archived, not deleted, and shops on them are unchanged", async () => {
  const plans = (await api("GET", "/platform/plans", { token })).body.data;
  const basic = plans.find((p) => p.name === "Basic");
  const del = await api("DELETE", `/platform/plans/${basic.public_id}`, { token });
  assert.equal(del.status, 200);
  assert.ok(del.body.data.archived_at, "DELETE archives");
  const yearly = (await sub("yearly")).subscription;
  assert.equal(yearly.plan_name, "Basic");
  assert.equal(yearly.plan_id, basic.id, "the shop still points at the archived plan");

  const visible = (await api("GET", "/platform/plans", { token })).body.data.map((p) => p.name);
  assert.ok(!visible.includes("Basic"), "archived plans are hidden");
  assert.ok(!(await api("GET", "/platform/plans?active=1", { token })).body.data.some((p) => p.name === "Basic"));
  const archived = (await api("GET", "/platform/plans?archived=only", { token })).body.data;
  assert.deepEqual(archived.map((p) => p.name), ["Basic"]);
  assert.equal((await call("POST", "yearly", "/reset", { plan_id: basic.public_id })).status, 409, "an archived plan cannot be picked");

  const restored = await api("POST", `/platform/plans/${basic.public_id}/restore`, { token });
  assert.equal(restored.status, 200);
  assert.equal(restored.body.data.archived_at, null);
  assert.equal((await api("POST", `/platform/plans/${basic.public_id}/archive`, { token })).status, 200);
});

test("subscription and plan screens need a platform login", async () => {
  assert.equal((await api("GET", "/platform/plans")).status, 401);
  assert.equal((await api("GET", `/platform/tenants/${ids.freebie}/subscription`)).status, 401);
});

// ─── Phase 2: blocking, the shop's own view, reminders, dashboard ───────────

const shopGet = (slug, path, token) => api("GET", path, { tenant: slug, token });

test("an ended plan closes the storefront and the shop admin, but sign-in and My plan stay open", async () => {
  const res = await api("POST", "/platform/tenants", {
    token,
    body: { ...wizard("closing"), owner: { name: "Owner", email: "closing-owner@example.com", mode: "password", password: "closing-owner-pass" } },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  ids.closing = res.body.data.tenant.public_id;
  const username = res.body.data.invite.username;
  ids.closingUser = username;
  const login = await api("POST", "/auth/login", { tenant: "closing", body: { username, password: "closing-owner-pass" } });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const staff = login.body.data.token;

  // Open while active and during grace
  assert.equal((await shopGet("closing", "/storefront/bootstrap")).status, 200);
  await call("PUT", "closing", "", { trial_ends_at: null, grace_days: 2, ends_at: new Date(Date.now() - 1 * DAY).toISOString() });
  assert.equal((await shopGet("closing", "/storefront/bootstrap")).status, 200, "grace keeps the shop open");
  const graceView = (await shopGet("closing", "/subscription", staff)).body.data.subscription;
  assert.equal(graceView.status, "grace");
  assert.equal(graceView.grace_days_left, 1);

  // Past the grace days: closed
  await call("PUT", "closing", "", { ends_at: new Date(Date.now() - 3 * DAY).toISOString() });
  const shut = await shopGet("closing", "/storefront/bootstrap");
  assert.equal(shut.status, 402);
  assert.equal(shut.body.code, "subscription_expired");
  assert.match(shut.body.message, /temporarily unavailable/);
  const adminCall = await shopGet("closing", "/products", staff);
  assert.equal(adminCall.status, 402);
  assert.match(adminCall.body.message, /plan has ended/);

  const mine = await shopGet("closing", "/subscription", staff);
  assert.equal(mine.status, 200, "My plan stays readable");
  assert.equal(mine.body.data.subscription.status, "expired");
  assert.equal((await api("POST", "/auth/login", { tenant: "closing", body: { username, password: "closing-owner-pass" } })).status, 200, "sign-in stays open");

  // Payment recorded and extended: open again at once
  await call("POST", "closing", "/payments", { amount: 999, method: "cash", extend_months: 1 });
  assert.equal((await shopGet("closing", "/storefront/bootstrap")).status, 200);
  assert.equal((await shopGet("closing", "/products", staff)).status, 200);

  // Cancelled: closed; reactivated: open
  await call("POST", "closing", "/cancel", {});
  assert.equal((await shopGet("closing", "/storefront/bootstrap")).status, 402);
  await call("POST", "closing", "/reactivate", {});
  assert.equal((await shopGet("closing", "/storefront/bootstrap")).status, 200);

  const payments = (await shopGet("closing", "/subscription", staff)).body.data.payments;
  assert.equal(payments.length, 1);
  assert.equal(Number(payments[0].amount), 999);
});

test("reminder emails go once each: 7, 3, 1 days before and when the plan ends", async () => {
  const { runOnce, stageFor } = require("../services/subscription-alerts.service");
  const { outbox } = require("../services/mail.service");
  assert.equal(stageFor(10), null);
  assert.equal(stageFor(6), 7);
  assert.equal(stageFor(2), 3);
  assert.equal(stageFor(1), 1);
  assert.equal(stageFor(-4), 0);

  // Only this shop is due: the others end far away, have no end date, or are cancelled
  await call("PUT", "closing", "", { ends_at: new Date(Date.now() + 2.5 * DAY).toISOString() });
  for (const slug of ["trialshop", "yearly"]) {
    await call("PUT", slug, "", { ends_at: new Date(Date.now() + 200 * DAY).toISOString(), trial_ends_at: null });
  }
  const mailsTo = () => outbox.filter((m) => m.to === "closing@example.com");
  const before = mailsTo().length;
  await runOnce();
  assert.equal(mailsTo().length, before + 1);
  assert.match(mailsTo().at(-1).subject, /ends in 3 days/);
  await runOnce();
  assert.equal(mailsTo().length, before + 1, "the same reminder is not sent twice");

  await call("PUT", "closing", "", { ends_at: new Date(Date.now() - 1 * DAY).toISOString() });
  await runOnce();
  assert.equal(mailsTo().length, before + 2, "a changed end date starts the reminders again");
  assert.match(mailsTo().at(-1).subject, /ended/);
});

test("the platform dashboard counts plans that need attention", async () => {
  const dash = (await api("GET", "/platform/dashboard", { token })).body.data;
  assert.ok(dash.subscriptions, JSON.stringify(dash));
  assert.equal(dash.subscriptions.counts.grace, 1);
  assert.ok(dash.subscriptions.attention.some((s) => s.slug === "closing" && s.status === "grace"));
});

// ─── Phase 3: billing settings, payments, GST invoices, notification and status logs ───

const { financialYear, computeTax } = require("../modules/platform/subscriptions/invoices.service");

test("GST is worked back from the amount received; financial years start in April", () => {
  assert.equal(financialYear("2026-12-16"), "2026-27");
  assert.equal(financialYear("2027-03-31"), "2026-27");
  assert.equal(financialYear("2027-04-01"), "2027-28");
  const intra = computeTax(1180, { gstEnabled: true, rate: 18, interstate: false });
  assert.deepEqual(intra, { taxable_amount: 1000, gst_rate: 18, cgst: 90, sgst: 90, igst: 0, total: 1180 });
  const inter = computeTax(1180, { gstEnabled: true, rate: 18, interstate: true });
  assert.equal(inter.igst, 180);
  assert.equal(inter.cgst, 0);
  const odd = computeTax(999, { gstEnabled: true, rate: 18, interstate: false });
  assert.equal(odd.taxable_amount + odd.cgst + odd.sgst, 999, "parts always add up to the total");
  assert.equal(computeTax(500, { gstEnabled: false, rate: 18 }).taxable_amount, 500);
});

test("billing settings are set by Super Admin and validated", async () => {
  const empty = (await api("GET", "/platform/billing/settings", { token })).body.data;
  assert.equal(empty.settings.gst_rate, 18, "18% by default");
  assert.equal(empty.states["32"], "Kerala");
  const bad = await api("PUT", "/platform/billing/settings", { token, body: { gstin: "nope" } });
  assert.equal(bad.status, 400);
  const saved = await api("PUT", "/platform/billing/settings", {
    token,
    body: { company_name: "Cod Mentor", legal_name: "Cod Mentor Pvt Ltd", gstin: "32ABCDE1234F1Z5", state_code: "32", address: "Kochi", invoice_prefix: "CM-", sac_code: "998314" },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.data.settings.invoice_prefix, "CM-");
  assert.equal(saved.body.data.settings.gst_rate, 18, "unchanged keys are kept");
  assert.equal((await api("GET", "/platform/billing/settings")).status, 401);
});

test("a payment is saved, gets a numbered GST invoice, and the PDF downloads", async () => {
  const fy = financialYear(new Date());
  await call("PUT", "yearly", "", { bill_to_name: "Yearly Traders", bill_to_gstin: "32AAAAA0000A1Z5", bill_to_address: "MG Road" });
  const paid = await call("POST", "yearly", "/payments", { amount: 1180, method: "bank", reference: "NEFT1", extend: true });
  assert.equal(paid.status, 201, JSON.stringify(paid.body));
  const { payments, invoices: list, notifications } = paid.body.data;
  assert.equal(payments.length, 1);
  assert.equal(payments[0].extended_months, 12);
  const inv = list[0];
  // Earlier tests already used numbers in this year (one serial per financial year)
  assert.match(inv.invoice_number, new RegExp(`^CM-${fy}/\\d{4}$`));
  const serial = Number(inv.invoice_number.split("/")[1]);
  assert.equal(inv.taxable_amount, 1000);
  assert.equal(inv.cgst, 90);
  assert.equal(inv.sgst, 90);
  assert.equal(inv.is_interstate, false);
  assert.equal(inv.buyer.name, "Yearly Traders");
  assert.equal(inv.seller.gstin, "32ABCDE1234F1Z5");
  assert.equal(payments[0].invoice.invoice_number, inv.invoice_number);
  assert.equal(notifications[0].kind, "invoice");
  assert.equal(notifications[0].status, "sent");

  // Another state: IGST; numbers go up by one
  await call("PUT", "yearly", "", { bill_to_gstin: "29AAAAA0000A1Z5" });
  const second = (await call("POST", "yearly", "/payments", { amount: 590, method: "upi" })).body.data.invoices[0];
  assert.equal(second.invoice_number, `CM-${fy}/${String(serial + 1).padStart(4, "0")}`);
  assert.equal(second.is_interstate, true);
  assert.equal(second.igst, 90);

  const pdf = await fetch(url(`/platform/tenants/${ids.yearly}/subscription/invoices/${inv.public_id}/pdf`), { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get("content-type"), "application/pdf");
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString(), "%PDF");

  // Platform invoice list and cancelling
  const all = (await api("GET", "/platform/billing/invoices", { token })).body.data;
  assert.ok(all.items.some((i) => i.invoice_number === inv.invoice_number && i.Tenant.slug === "yearly"));
  const cancelled = await api("POST", `/platform/billing/invoices/${second.public_id}/cancel`, { token, body: { reason: "Wrong amount" } });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
  assert.equal(cancelled.body.data.status, "cancelled");
  const after = await sub("yearly");
  assert.equal(after.payments.find((p) => p.invoice?.invoice_number === second.invoice_number).status, "void");
});

test("the shop owner sees its own invoices and can download only those", async () => {
  const login = await api("POST", "/auth/login", { tenant: "closing", body: { username: ids.closingUser, password: "closing-owner-pass" } });
  const staff = login.body.data?.token;
  assert.ok(staff, JSON.stringify(login.body));
  await call("POST", "closing", "/payments", { amount: 236, method: "cash" });
  const mine = (await api("GET", "/subscription", { tenant: "closing", token: staff })).body.data;
  assert.ok(mine.invoices.length >= 1);
  const own = await fetch(url(`/subscription/invoices/${mine.invoices[0].public_id}/pdf`), { headers: { Authorization: `Bearer ${staff}`, "X-Tenant": "closing" } });
  assert.equal(own.status, 200);
  const other = (await sub("yearly")).invoices[0];
  const theirs = await fetch(url(`/subscription/invoices/${other.public_id}/pdf`), { headers: { Authorization: `Bearer ${staff}`, "X-Tenant": "closing" } });
  assert.equal(theirs.status, 404, "another shop's invoice is not found");
});

test("reminders are logged, and status changes are logged once", async () => {
  const { runOnce } = require("../services/subscription-alerts.service");
  // Ends in 2.5 days: one reminder, logged
  await call("PUT", "freebie", "", { ends_at: new Date(Date.now() + 2.5 * DAY).toISOString(), grace_days: 0 });
  await runOnce();
  const data = await sub("freebie");
  const reminder = data.notifications.find((n) => n.kind === "reminder_3");
  assert.ok(reminder, JSON.stringify(data.notifications));
  assert.equal(reminder.status, "sent");
  assert.equal(reminder.recipient, "freebie@example.com");

  // Super Admin moves the end date into the past: Active → Closed is logged with the edit
  await call("PUT", "freebie", "", { ends_at: new Date(Date.now() - 1 * DAY).toISOString() });
  let changes = (await sub("freebie")).events.filter((e) => e.action === "status_changed");
  assert.equal(changes.length, 1);
  assert.match(changes[0].note, /Active → Closed/);

  // The hourly check logs a change that only time made, once
  const { TenantSubscription, Tenant } = require("./helpers").db;
  const shop = await Tenant.findOne({ where: { slug: "freebie" } });
  const row = await TenantSubscription.findOne({ where: { tenant_id: shop.id } });
  await row.update({ last_status: "active" });
  await runOnce();
  await runOnce();
  changes = (await sub("freebie")).events.filter((e) => e.action === "status_changed");
  assert.equal(changes.length, 2);
});

test("the shops list shows each shop's plan", async () => {
  const list = (await api("GET", "/platform/tenants?limit=100", { token })).body.data;
  const rows = Array.isArray(list) ? list : list.data;
  const yearly = rows.find((t) => t.slug === "yearly");
  assert.ok(yearly?.subscription, JSON.stringify(yearly));
  assert.equal(yearly.subscription.plan_name, "Basic");
  assert.ok(["active", "trial", "grace", "expired", "cancelled"].includes(yearly.subscription.status));
});

test("the default plan must be active", async () => {
  const bad = await api("POST", "/platform/plans", { token, body: { name: "Hidden default", price: 1, billing_cycle: "monthly", is_default: true, is_active: false } });
  assert.equal(bad.status, 400);
  const plans = (await api("GET", "/platform/plans", { token })).body.data;
  const def = plans.find((p) => p.is_default);
  assert.equal((await api("PATCH", `/platform/plans/${def.public_id}`, { token, body: { is_active: false } })).status, 400);
});

test("billing dates use Indian time, not the server's", () => {
  const { ymd, dateText } = require("../modules/platform/subscriptions/dates");
  // 16 Dec 00:00 in India is 15 Dec 18:30 UTC
  assert.equal(ymd("2026-12-15T18:30:00.000Z"), "2026-12-16");
  assert.match(dateText("2026-12-15T18:30:00.000Z"), /16 December 2026/);
  assert.match(dateText("2026-12-16"), /16 December 2026/);
  assert.equal(financialYear("2027-03-31T18:30:00.000Z"), "2027-28", "1 April in India starts the new year");
});

test("cancelling an invoice takes back the time its payment added", async () => {
  const end = new Date(Date.now() + 10 * DAY);
  await call("PUT", "trialshop", "", { ends_at: end.toISOString(), trial_ends_at: null, billing_cycle: "monthly" });
  const paid = (await call("POST", "trialshop", "/payments", { amount: 1180, method: "upi", extend: true })).body.data;
  assert.ok(paid.subscription.days_left > 35);
  const inv = paid.invoices[0];

  // Nothing changed since: back exactly to the old end date
  const res = await api("POST", `/platform/billing/invoices/${inv.public_id}/cancel`, { token, body: { reason: "Bounced cheque" } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  let view = await sub("trialshop");
  assert.equal(new Date(view.subscription.ends_at).getTime(), end.getTime());
  const event = view.events.find((e) => e.action === "invoice_cancelled");
  assert.match(event.note, /put back/);

  // Extended again after the payment: the payment's months come off the current end date
  const paid2 = (await call("POST", "trialshop", "/payments", { amount: 1180, method: "upi", extend_months: 2 })).body.data;
  await call("POST", "trialshop", "/extend", { days: 5 });
  const before = new Date((await sub("trialshop")).subscription.ends_at);
  await api("POST", `/platform/billing/invoices/${paid2.invoices[0].public_id}/cancel`, { token, body: { reason: "Refunded" } });
  view = await sub("trialshop");
  const after = new Date(view.subscription.ends_at);
  const daysBack = Math.round((before - after) / DAY);
  assert.ok(daysBack >= 58 && daysBack <= 62, `about 2 months taken back, got ${daysBack} days`);
  assert.match(view.events.find((e) => e.action === "invoice_cancelled").note, /2 month\(s\) taken off/);
});
