"use strict";

const { Op } = require("sequelize");
const {
  sequelize, Plan, TenantSubscription, SubscriptionEvent, SubscriptionPayment, SubscriptionInvoice, SubscriptionNotification, PlatformUser, Tenant,
} = require("../../../database/index");
const { TENANT_STATUS } = require("../../../config/constants");
const AppError = require("../../../utils/AppError");
const { randomToken } = require("../../../utils/secrets");
const audit = require("../audit/platform-audit.service");
const mail = require("../../../services/mail.service");
const invoices = require("./invoices.service");
const billingSettings = require("./billing-settings.service");
const { ymd } = require("./dates");

// Shop subscriptions (docs/subscriptions-plan.md). Plans are templates only: a shop's
// subscription is its own copy, so changing a plan never touches existing shops.

const { addDays, statusOf, daysLeft, isUsable, present } = require("./status");

/** Months in one billing period; lifetime has no end date. */
const CYCLE_MONTHS = { monthly: 1, quarterly: 3, half_yearly: 6, yearly: 12, lifetime: null };
const BILLING_CYCLES = Object.keys(CYCLE_MONTHS);
const PAYMENT_METHODS = ["cash", "upi", "bank", "card", "other"];

const addMonths = (date, months) => {
  const d = new Date(date);
  const day = d.getDate();
  d.setMonth(d.getMonth() + months);
  if (d.getDate() < day) d.setDate(0); // 31 Jan + 1 month = 28/29 Feb, not 3 Mar
  return d;
};

/** End of one period that starts at `from`, or null for lifetime. */
function periodEnd(from, cycle) {
  const months = CYCLE_MONTHS[cycle];
  return months ? addMonths(from, months) : null;
}

// ─── Plans (templates) ───────────────────────────────────────────────────────

/**
 * activeOnly: plans a shop can be put on now (active, not archived).
 * archived: "include" = all plans, "only" = archived ones; default hides archived plans.
 */
async function listPlans({ activeOnly = false, archived } = {}) {
  const where = {};
  if (activeOnly) Object.assign(where, { is_active: true, archived_at: null });
  else if (archived === "only") where.archived_at = { [Op.ne]: null };
  else if (archived !== "include") where.archived_at = null;
  return Plan.findAll({ where, order: [["sort_order", "ASC"], ["id", "ASC"]] });
}

async function planOr404(id) {
  const where = /^[a-f0-9]{32}$/i.test(String(id)) ? { public_id: String(id).toLowerCase() } : { id: parseInt(id, 10) || 0 };
  const plan = await Plan.findOne({ where });
  if (!plan) throw new AppError("Plan not found", 404);
  return plan;
}

/** Only one plan can be the default; setting one clears the others. */
async function clearOtherDefaults(keepId, transaction) {
  await Plan.update({ is_default: false }, { where: { is_default: true, id: { [Op.ne]: keepId } }, transaction });
}

/** The default plan must be pickable, or new shops would quietly start on Free. */
function checkDefault(values) {
  if (values.is_default && values.is_active === false) {
    throw new AppError("The default plan must be active. Tick Active, or choose another default plan.", 400);
  }
}

async function createPlan(data, req) {
  checkDefault({ is_active: true, ...data });
  const plan = await sequelize.transaction(async (transaction) => {
    const row = await Plan.create({ ...data, public_id: randomToken(16) }, { transaction });
    if (row.is_default) await clearOtherDefaults(row.id, transaction);
    return row;
  });
  await audit.record(req, { action: "plan.create", entityType: "plan", entityId: plan.id, newValues: data });
  return plan;
}

async function updatePlan(id, data, req) {
  const plan = await planOr404(id);
  if (plan.archived_at && (data.is_default || data.is_active)) {
    throw new AppError("Restore this plan before making it active or the default.", 409);
  }
  checkDefault({ is_default: plan.is_default, is_active: plan.is_active, ...data });
  const old = plan.toJSON();
  await sequelize.transaction(async (transaction) => {
    await plan.update(data, { transaction });
    if (plan.is_default) await clearOtherDefaults(plan.id, transaction);
  });
  await audit.record(req, { action: "plan.update", entityType: "plan", entityId: plan.id, oldValues: old, newValues: data });
  return plan;
}

/**
 * Plans are archived, never deleted, so shops and invoices that name a plan keep making
 * sense. An archived plan is hidden from pickers and can be restored.
 */
async function archivePlan(id, req) {
  const plan = await planOr404(id);
  if (plan.archived_at) throw new AppError("This plan is already archived.", 409);
  await plan.update({ archived_at: new Date(), is_active: false, is_default: false });
  await audit.record(req, { action: "plan.archive", entityType: "plan", entityId: plan.id, oldValues: { name: plan.name } });
  return plan;
}

async function restorePlan(id, req) {
  const plan = await planOr404(id);
  if (!plan.archived_at) throw new AppError("This plan is not archived.", 409);
  await plan.update({ archived_at: null, is_active: true });
  await audit.record(req, { action: "plan.restore", entityType: "plan", entityId: plan.id, newValues: { name: plan.name } });
  return plan;
}

/** A plan a shop may be put on now (not archived). */
async function usablePlanOr404(id) {
  const plan = await planOr404(id);
  if (plan.archived_at) throw new AppError(`The ${plan.name} plan is archived. Restore it first or pick another plan.`, 409);
  return plan;
}

// ─── A shop's subscription ───────────────────────────────────────────────────

/** Subscription values for a fresh start from `plan` at `from` (null plan = Free, no end). */
function freshValues(plan, from = new Date()) {
  if (!plan) {
    return { plan_id: null, plan_name: "Free", price: 0, billing_cycle: "lifetime", grace_days: 0, starts_at: from, trial_ends_at: null, ends_at: null };
  }
  const trialEnds = plan.trial_days > 0 ? addDays(from, plan.trial_days) : null;
  return {
    plan_id: plan.id,
    plan_name: plan.name,
    price: plan.price,
    billing_cycle: plan.billing_cycle,
    grace_days: plan.grace_days,
    starts_at: from,
    trial_ends_at: trialEnds,
    // A trial ends the first period; a payment then extends it by one cycle
    ends_at: trialEnds || periodEnd(from, plan.billing_cycle),
  };
}

const BILL_TO = ["bill_to_name", "bill_to_gstin", "bill_to_address", "bill_to_state_code"];
const TRACKED = ["plan_id", "plan_name", "price", "billing_cycle", "grace_days", "starts_at", "trial_ends_at", "ends_at", "cancelled_at", "notes", ...BILL_TO];
const snapshot = (sub) => Object.fromEntries(TRACKED.map((k) => [k, sub[k] instanceof Date ? sub[k].toISOString() : sub[k] ?? null]));

async function logEvent(sub, action, req, { old = null, extra = {} } = {}, transaction) {
  await SubscriptionEvent.create({
    tenant_id: sub.tenant_id,
    subscription_id: sub.id,
    action,
    old_values: old,
    new_values: snapshot(sub),
    platform_user_id: req?.platformUser?.id || null,
    ...extra,
  }, { transaction });
  await audit.record(req, { action: `subscription.${action}`, tenantId: sub.tenant_id, entityType: "tenant_subscription", entityId: sub.id, oldValues: old, newValues: { ...snapshot(sub), ...extra } }, { transaction });
}

const STATUS_TEXT = { active: "Active", trial: "Trial", grace: "Grace period", expired: "Closed (plan ended)", cancelled: "Cancelled" };

/**
 * Logs a status_changed event when the status worked out from the dates differs from
 * the one last recorded (by a Super Admin action or by the hourly check). The first
 * time a subscription is seen, the status is only recorded.
 */
async function syncStatus(sub, req, transaction, now = new Date()) {
  const status = statusOf(sub, now);
  if (sub.last_status === status) return false;
  const previous = sub.last_status;
  await sub.update({ last_status: status }, { transaction, hooks: false });
  if (!previous) return false;
  await SubscriptionEvent.create({
    tenant_id: sub.tenant_id,
    subscription_id: sub.id,
    action: "status_changed",
    note: `${STATUS_TEXT[previous] || previous} → ${STATUS_TEXT[status] || status}`,
    old_values: { status: previous },
    new_values: { status },
    platform_user_id: req?.platformUser?.id || null,
  }, { transaction });
  await audit.record(req || null, { action: "subscription.status_changed", tenantId: sub.tenant_id, entityType: "tenant_subscription", entityId: sub.id, oldValues: { status: previous }, newValues: { status } }, { transaction });
  return true;
}

/**
 * Starts a new shop's subscription inside the provisioning transaction.
 * `choice` = { plan_id?, ...overrides }; without a plan the default plan is used.
 */
async function startForTenant(tenantId, choice = {}, req, transaction) {
  const existing = await TenantSubscription.findOne({ where: { tenant_id: tenantId }, transaction });
  if (existing) return existing; // a retried provisioning run keeps the first one
  let plan = null;
  if (choice.plan_id) plan = await usablePlanOr404(choice.plan_id);
  else plan = await Plan.findOne({ where: { is_default: true, is_active: true, archived_at: null }, transaction });
  const values = { ...freshValues(plan), ...pickOverrides(choice) };
  const sub = await TenantSubscription.create({ tenant_id: tenantId, ...values }, { transaction });
  sub.last_status = statusOf(sub);
  await sub.save({ transaction });
  await logEvent(sub, "created", req, {}, transaction);
  return sub;
}

/** Fields Super Admin may set by hand on one shop's subscription. */
function pickOverrides(data = {}) {
  const out = {};
  for (const key of ["plan_name", "price", "billing_cycle", "grace_days", "starts_at", "trial_ends_at", "ends_at", "notes", ...BILL_TO]) {
    if (data[key] !== undefined) out[key] = data[key];
  }
  return out;
}

async function tenantOr404(tenantId) {
  const tenant = await Tenant.findByPk(tenantId, { attributes: ["id", "name", "slug", "status"] });
  if (!tenant || tenant.status === TENANT_STATUS.DELETED) throw new AppError("Shop not found", 404);
  return tenant;
}

/** The shop's subscription, created as Free/no end date if an older shop has none. */
async function subscriptionFor(tenantId, req) {
  await tenantOr404(tenantId);
  let sub = await TenantSubscription.findOne({ where: { tenant_id: tenantId } });
  if (!sub) {
    sub = await sequelize.transaction(async (transaction) => {
      const row = await TenantSubscription.create({ tenant_id: tenantId, ...freshValues(null), last_status: "active" }, { transaction });
      await logEvent(row, "created", req, {}, transaction);
      return row;
    });
  }
  return sub;
}

async function getForTenant(tenantId, req) {
  const sub = await subscriptionFor(tenantId, req);
  const events = await SubscriptionEvent.findAll({
    where: { subscription_id: sub.id },
    include: [{ model: PlatformUser, attributes: ["id", "name", "email"] }],
    order: [["created_at", "DESC"], ["id", "DESC"]],
    limit: 200,
  });
  const [payments, invoiceList, notifications, settings] = await Promise.all([
    SubscriptionPayment.findAll({
      where: { subscription_id: sub.id },
      include: [
        { model: PlatformUser, as: "recorder", attributes: ["id", "name"] },
        { model: SubscriptionInvoice, as: "invoice", attributes: ["public_id", "invoice_number", "status", "total"] },
      ],
      order: [["paid_on", "DESC"], ["id", "DESC"]],
      limit: 200,
    }),
    invoices.listForTenant(tenantId),
    SubscriptionNotification.findAll({ where: { subscription_id: sub.id }, order: [["created_at", "DESC"], ["id", "DESC"]], limit: 100 }),
    billingSettings.get(),
  ]);
  return {
    subscription: present(sub),
    events,
    payments,
    invoices: invoiceList,
    notifications,
    // What the payment form needs to suggest an amount with GST
    billing: { gst_enabled: settings.gst_enabled, gst_rate: Number(settings.gst_rate), prices_include_gst: settings.prices_include_gst },
    billing_cycles: BILLING_CYCLES,
    payment_methods: PAYMENT_METHODS,
  };
}

async function change(tenantId, req, action, mutate, extra, after) {
  const sub = await subscriptionFor(tenantId, req);
  const old = snapshot(sub);
  let result;
  await sequelize.transaction(async (transaction) => {
    result = await mutate(sub, transaction);
    // Any change may move the end date, so reminders start again
    sub.last_alert_days = null;
    await sub.save({ transaction });
    await logEvent(sub, action, req, { old, extra: extra ? extra(sub, result) : {} }, transaction);
    await syncStatus(sub, req, transaction);
  });
  // The shop's cached record carries its subscription: drop it so opening/closing applies at once
  require("../../../middleware/resolveTenant").forgetTenant(tenantId);
  if (after) await after(sub, result);
  return getForTenant(tenantId, req);
}

/** Custom edit: any field, for this shop only. */
async function edit(tenantId, data, req) {
  const values = pickOverrides(data);
  if (values.ends_at && values.starts_at && new Date(values.ends_at) < new Date(values.starts_at)) {
    throw new AppError("The end date cannot be before the start date.", 400);
  }
  return change(tenantId, req, "edited", (sub) => {
    sub.set(values);
    if (data.plan_id !== undefined) sub.plan_id = data.plan_id || null;
  });
}

/** Adds time to the end date (from today if it has already passed). */
async function extend(tenantId, { months = 0, days = 0, note }, req) {
  if (!months && !days) throw new AppError("Give months or days to extend by.", 400);
  return change(tenantId, req, "extended", (sub) => {
    if (!sub.ends_at) throw new AppError("This subscription has no end date, so it cannot be extended. Set an end date first.", 409);
    const now = new Date();
    const base = new Date(sub.ends_at) > now ? new Date(sub.ends_at) : now;
    sub.ends_at = addDays(addMonths(base, months), days);
    sub.cancelled_at = null;
  }, () => ({ note: note || `+${months ? `${months} month(s)` : ""}${months && days ? " " : ""}${days ? `${days} day(s)` : ""}` }));
}

/** Restarts from today with a plan's fresh values (the current plan when none is given). */
async function reset(tenantId, { plan_id, note } = {}, req) {
  return change(tenantId, req, "reset", async (sub) => {
    const plan = plan_id ? await usablePlanOr404(plan_id) : (sub.plan_id ? await Plan.findByPk(sub.plan_id) : null);
    if (plan) {
      sub.set({ ...freshValues(plan), cancelled_at: null });
      return;
    }
    // No template to copy: restart the shop's own values from today
    const now = new Date();
    sub.set({ starts_at: now, trial_ends_at: null, ends_at: periodEnd(now, sub.billing_cycle), cancelled_at: null });
  }, () => ({ note: note || null }));
}

/**
 * Records a manual payment (the total received, GST included), saves it in
 * subscription_payments and issues its GST invoice. `extend_months` (or one billing
 * cycle with extend=true) moves the end date. The invoice is emailed to the shop when
 * Billing settings say so.
 */
async function recordPayment(tenantId, data, req) {
  // Joi turns "2026-12-16" into UTC midnight, so take its UTC day; the default is today in India
  const paidOn = data.paid_on ? new Date(data.paid_on).toISOString().slice(0, 10) : ymd(new Date());
  return change(tenantId, req, "payment", async (sub, transaction) => {
    const months = data.extend_months || (data.extend ? CYCLE_MONTHS[sub.billing_cycle] : 0);
    let period = null;
    const endsBefore = sub.ends_at;
    if (months) {
      if (!sub.ends_at) throw new AppError("This subscription has no end date. Record the payment without extending, or set an end date first.", 409);
      const now = new Date();
      const base = new Date(sub.ends_at) > now ? new Date(sub.ends_at) : now;
      sub.ends_at = addMonths(base, months);
      sub.trial_ends_at = null; // paid: the trial is over
      sub.cancelled_at = null;
      period = { from: base, to: addDays(sub.ends_at, -1) };
    }
    const payment = await SubscriptionPayment.create({
      public_id: randomToken(16),
      tenant_id: sub.tenant_id,
      subscription_id: sub.id,
      amount: data.amount,
      method: data.method,
      reference: data.reference || null,
      paid_on: paidOn,
      note: data.note || null,
      extended_months: months || 0,
      ends_before: months ? endsBefore : null,
      ends_after: months ? sub.ends_at : null,
      status: "received",
      recorded_by: req?.platformUser?.id || null,
    }, { transaction });
    const invoice = Number(data.amount) > 0 && data.invoice !== false
      ? await invoices.issueForPayment(payment, sub, period, transaction)
      : null;
    return { payment, invoice };
  }, (sub, { invoice }) => ({
    amount: data.amount,
    method: data.method,
    reference: data.reference || null,
    paid_on: paidOn,
    note: [data.note, invoice ? `Invoice ${invoice.invoice_number}` : null].filter(Boolean).join(" · ") || null,
  }), async (sub, { invoice }) => {
    if (invoice) await emailInvoice(sub, invoice);
  });
}

/** Emails an invoice PDF to the shop and logs the attempt. Never throws. */
async function emailInvoice(sub, invoice, { force = false } = {}) {
  try {
    const settings = await billingSettings.get();
    if (!force && !settings.email_invoices) return null;
    const tenant = await Tenant.findByPk(sub.tenant_id, { attributes: ["name", "email"] });
    const subject = `Invoice ${invoice.invoice_number} from ${settings.company_name || "us"}`;
    let result = { sent: false, reason: "The shop has no email address" };
    if (tenant?.email) {
      const pdf = await invoices.renderPdf(invoice, settings);
      result = await mail.send({
        to: tenant.email,
        subject,
        text: [
          "Hello,",
          "",
          `Thank you for your payment for ${tenant.name}.`,
          `Invoice ${invoice.invoice_number} for Rs. ${Number(invoice.total).toFixed(2)} is attached.`,
          "",
          settings.company_name || "",
        ].join("\n"),
        attachments: [{ filename: `invoice-${invoice.invoice_number.replace(/[^A-Za-z0-9-]+/g, "_")}.pdf`, content: pdf }],
      });
    }
    return SubscriptionNotification.create({
      tenant_id: sub.tenant_id,
      subscription_id: sub.id,
      kind: "invoice",
      channel: "email",
      recipient: tenant?.email || null,
      subject,
      status: result.sent ? "sent" : (tenant?.email ? "failed" : "skipped"),
      error: result.sent ? null : String(result.reason || "").slice(0, 300),
    });
  } catch (err) {
    console.error("[subscriptions] invoice email failed:", err.message);
    return null;
  }
}

/**
 * Cancels an invoice (its number stays used), voids its payment and takes back the time
 * that payment added. If nothing moved the end date since, it goes back exactly to what it
 * was before the payment; otherwise the payment's months are taken off the current end date.
 */
async function cancelInvoice(invoicePublicId, reason, req) {
  const invoice = await invoices.invoiceOr404(invoicePublicId);
  if (invoice.status === "cancelled") throw new AppError("This invoice is already cancelled.", 409);
  let note = `Invoice ${invoice.invoice_number} cancelled${reason ? `: ${reason}` : ""}`;
  await change(invoice.tenant_id, req, "invoice_cancelled", async (sub, transaction) => {
    await invoice.update({ status: "cancelled", cancelled_at: new Date(), cancel_reason: reason || null }, { transaction });
    const payment = invoice.payment_id ? await SubscriptionPayment.findByPk(invoice.payment_id, { transaction }) : null;
    if (!payment) return;
    await payment.update({ status: "void" }, { transaction });
    if (!payment.extended_months || !sub.ends_at) return;
    const untouched = payment.ends_after && new Date(payment.ends_after).getTime() === new Date(sub.ends_at).getTime();
    sub.ends_at = untouched ? payment.ends_before : addMonths(sub.ends_at, -payment.extended_months);
    note += untouched
      ? `. End date put back to before the payment.`
      : `. ${payment.extended_months} month(s) taken off the end date.`;
  }, () => ({ amount: invoice.total, note }));
  return invoices.present(await invoice.reload());
}

/** Sends an invoice to the shop again (Super Admin "Email" button). */
async function resendInvoice(tenantId, invoicePublicId) {
  const invoice = await invoices.invoiceOr404(invoicePublicId, tenantId);
  const sub = await TenantSubscription.findOne({ where: { tenant_id: tenantId } });
  const log = await emailInvoice(sub, invoice, { force: true });
  if (!log || log.status !== "sent") throw new AppError(`Email not sent: ${log?.error || "unknown error"}`, 502);
  return log;
}

async function cancel(tenantId, { note } = {}, req) {
  return change(tenantId, req, "cancelled", (sub) => {
    if (sub.cancelled_at) throw new AppError("This subscription is already cancelled.", 409);
    sub.cancelled_at = new Date();
  }, () => ({ note: note || null }));
}

async function reactivate(tenantId, { note } = {}, req) {
  return change(tenantId, req, "reactivated", (sub) => {
    if (!sub.cancelled_at) throw new AppError("This subscription is not cancelled.", 409);
    sub.cancelled_at = null;
  }, () => ({ note: note || null }));
}

module.exports = {
  BILLING_CYCLES,
  PAYMENT_METHODS,
  statusOf,
  daysLeft,
  isUsable,
  present,
  periodEnd,
  listPlans,
  createPlan,
  updatePlan,
  archivePlan,
  restorePlan,
  startForTenant,
  syncStatus,
  resendInvoice,
  cancelInvoice,
  getForTenant,
  edit,
  extend,
  reset,
  recordPayment,
  cancel,
  reactivate,
};
