"use strict";
const { currentShopName, currentTenantId, runWithTenant } = require("../../utils/tenantContext");

// Automatic customer notifications for online orders: placed, confirmed, shipped,
// delivered and cancelled. Each event is sent once per order per channel (SMS and
// email) and recorded in order_notification_logs as sent, failed or skipped.
// Sending runs after the order change is committed and never throws into it.

const { Op } = require("sequelize");
const { Sale, SaleItem, Customer, OrderNotificationLog } = require("../../database/index");
const messaging = require("../../services/messaging.service");

const EVENTS = ["placed", "confirmed", "shipped", "delivered", "cancelled"];

// Status change → event (statuses without an event send nothing)
const STATUS_EVENTS = { confirmed: "confirmed", shipped: "shipped", delivered: "delivered", cancelled: "cancelled" };

const rupees = (n) => `₹${parseFloat(n || 0).toFixed(2)}`;

function compose(event, sale, customer, itemCount) {
  const order = sale.invoice_number;
  const amount = rupees(sale.total_amount);
  const name = customer.name || "there";
  const shop = currentShopName();
  const lines = {
    placed: [`Thank you for shopping with ${shop}! Your order ${order} (${itemCount} item${itemCount === 1 ? "" : "s"}, ${amount}) has been placed.`, "We'll let you know when it ships."],
    confirmed: [`Good news — your ${shop} order ${order} has been confirmed and is being prepared.`],
    shipped: [`Your ${shop} order ${order} is on its way!`, "It should reach you in a few days."],
    delivered: [`Your ${shop} order ${order} has been delivered. We hope you love it!`],
    cancelled: [`Your ${shop} order ${order} has been cancelled.`, "If you paid online, any amount charged will be refunded to your original payment method."],
  };
  const subjects = {
    placed: `Order placed — ${order}`,
    confirmed: `Order confirmed — ${order}`,
    shipped: `Order shipped — ${order}`,
    delivered: `Order delivered — ${order}`,
    cancelled: `Order cancelled — ${order}`,
  };
  return {
    subject: subjects[event],
    text: [`Hi ${name},`, "", ...lines[event], "", `— Team ${shop}`].join("\n"),
    sms: { template: `order_${event}`, vars: { name: customer.name || "Customer", order, amount } },
  };
}

async function sendOne(sale, customer, event, channel, message) {
  const recipient = channel === "email" ? customer.email : customer.phone;
  // Unique (sale_id, event, channel) row claims the send, so concurrent calls can't double-send
  let log;
  try {
    log = await OrderNotificationLog.create({
      sale_id: sale.id, customer_id: customer.id, event, channel, recipient: recipient || null, status: "skipped",
    });
  } catch (err) {
    if (err.name !== "SequelizeUniqueConstraintError") throw err;
    // Already handled — unless it was skipped/failed (e.g. SMTP set up since): then
    // exactly one caller may delete that row and try again
    const prev = await OrderNotificationLog.findOne({ where: { sale_id: sale.id, event, channel } });
    if (!prev || prev.status === "sent") return;
    const removed = await OrderNotificationLog.destroy({ where: { id: prev.id, status: prev.status } });
    if (!removed) return;
    return sendOne(sale, customer, event, channel, message);
  }

  if (!recipient) {
    await log.update({ error: `No ${channel === "email" ? "email address" : "phone number"} on file` });
    return;
  }
  const configured = channel === "email" ? await messaging.emailConfigured() : messaging.smsConfigured(message.sms.template);
  if (!configured) {
    await log.update({ error: `${channel.toUpperCase()} not configured` });
    return;
  }
  try {
    await messaging.send(channel, { name: customer.name, email: customer.email, phone: customer.phone }, message);
    await log.update({ status: "sent" });
  } catch (err) {
    await log.update({ status: "failed", error: String(err.message || err).slice(0, 1000) });
  }
}

/** Sends `event` for an online order to its customer. Safe to call more than once. */
async function notify(saleId, event) {
  if (!EVENTS.includes(event)) return;
  const sale = await Sale.findByPk(saleId, {
    attributes: ["id", "invoice_number", "total_amount", "customer_id", "source"],
    include: [{ model: SaleItem, as: "items", attributes: ["id"] }],
  });
  if (!sale || sale.source !== "online" || !sale.customer_id) return;
  const customer = await Customer.findByPk(sale.customer_id, { attributes: ["id", "name", "email", "phone"] });
  if (!customer) return;

  const message = compose(event, sale, customer, (sale.items || []).length);
  for (const channel of ["email", "sms"]) {
    await sendOne(sale, customer, event, channel, message);
  }
}

/** Fire-and-forget wrapper for request handlers: never delays or fails the caller. */
function notifyInBackground(saleId, event) {
  // setImmediate leaves the request's AsyncLocalStorage; carry the tenant with it so
  // the sale lookup, branding and log rows stay in the right shop.
  const tenantId = currentTenantId();
  const shopName = currentShopName();
  setImmediate(() => {
    runWithTenant(tenantId, () => {
      notify(saleId, event).catch((err) => console.error(`[order-notifications] ${event} for sale ${saleId}:`, err.message));
    }, { shopName });
  });
}

/**
 * Retries recent notifications that were skipped (provider not configured yet) or
 * failed. Called on a timer from server.js.
 */
async function retryUnsent({ withinDays = 3 } = {}) {
  const rows = await OrderNotificationLog.findAll({
    where: {
      // "No email/phone on file" skips are final; provider-not-configured ones are retried
      [Op.or]: [{ status: "failed" }, { status: "skipped", error: { [Op.like]: "%not configured%" } }],
      created_at: { [Op.gte]: new Date(Date.now() - withinDays * 86400_000) },
    },
    attributes: ["sale_id", "event"],
    group: ["sale_id", "event"],
    raw: true,
  });
  for (const { sale_id, event } of rows) {
    await notify(sale_id, event).catch((err) => console.error(`[order-notifications] retry ${event} for sale ${sale_id}:`, err.message));
  }
}

/** Event for a sale status change, or null. */
const eventForStatus = (status) => STATUS_EVENTS[status] || null;

module.exports = { notify, notifyInBackground, retryUnsent, eventForStatus, EVENTS };
