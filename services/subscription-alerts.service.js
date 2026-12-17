"use strict";

const { Op } = require("sequelize");
const { TenantSubscription, Tenant, SubscriptionNotification } = require("../database/index");
const { TENANT_STATUS } = require("../config/constants");
const env = require("../config/env");
const mail = require("./mail.service");
const { daysLeft, statusOf, blockedFrom } = require("../modules/platform/subscriptions/status");

// Reminder emails to a shop before and when its plan ends (docs/subscriptions-plan.md).
// Each reminder (7, 3, 1 days before, and 0 = ended) goes once; last_alert_days records it.
// Any change by Super Admin clears last_alert_days, so a new end date starts again.
// Every attempt is logged in subscription_notifications (sent / failed / skipped), and the
// same hourly check logs status changes (Active → Grace → Closed) as status_changed events.

const STAGES = [7, 3, 1, 0];
const HOUR = 60 * 60 * 1000;

/** The reminder due now (7, 3, 1 or 0), or null. */
function stageFor(left) {
  if (left === null) return null;
  if (left <= 0) return 0;
  return [...STAGES].reverse().find((stage) => stage > 0 && left <= stage) ?? null;
}

const { dateText } = require("../modules/platform/subscriptions/dates");

function message(shop, sub, stage) {
  const end = dateText(sub.ends_at);
  const closes = blockedFrom(sub);
  if (stage === 0) {
    const closed = statusOf(sub) === "expired";
    return {
      subject: closed ? `${shop.name}: your plan has ended` : `${shop.name}: your plan ended on ${end}`,
      text: [
        `Hello,`,
        ``,
        `The ${sub.plan_name} plan for ${shop.name} ended on ${end}.`,
        closed
          ? `Your online shop and admin are now closed until the plan is renewed.`
          : `Your shop keeps working until ${dateText(closes)}. After that the online shop and admin close until the plan is renewed.`,
        ``,
        `Please contact us to renew.`,
      ].join("\n"),
    };
  }
  return {
    subject: `${shop.name}: your plan ends in ${stage} day${stage === 1 ? "" : "s"}`,
    text: [
      `Hello,`,
      ``,
      `The ${sub.plan_name} plan for ${shop.name} ends on ${end}.`,
      sub.grace_days
        ? `If it is not renewed, the online shop and admin close on ${dateText(closes)}.`
        : `If it is not renewed, the online shop and admin close on that day.`,
      ``,
      `Please contact us to renew.`,
    ].join("\n"),
  };
}

/** Logs a status_changed event for every shop whose status moved since the last check. */
async function syncStatuses(now = new Date()) {
  const { syncStatus } = require("../modules/platform/subscriptions/subscriptions.service");
  const subs = await TenantSubscription.findAll({
    include: [{ model: Tenant, attributes: ["id"], where: { status: { [Op.ne]: TENANT_STATUS.DELETED } }, required: true }],
  });
  let changed = 0;
  for (const sub of subs) {
    if (await syncStatus(sub, null, undefined, now)) changed += 1;
  }
  return changed;
}

/** Sends every reminder that is due. Returns how many were sent or attempted. */
async function runOnce(now = new Date()) {
  await syncStatuses(now);
  const subs = await TenantSubscription.findAll({
    where: { ends_at: { [Op.ne]: null }, cancelled_at: null },
    include: [{ model: Tenant, attributes: ["id", "name", "email", "status"], where: { status: TENANT_STATUS.ACTIVE }, required: true }],
  });
  let count = 0;
  for (const sub of subs) {
    const stage = stageFor(daysLeft(sub, now));
    if (stage === null) continue;
    if (sub.last_alert_days !== null && sub.last_alert_days <= stage) continue; // already sent
    const shop = sub.Tenant;
    const msg = message(shop, sub, stage);
    let result = { sent: false, reason: "The shop has no email address" };
    if (shop.email) {
      // Platform account, not the shop's own SMTP: this message is from the platform
      result = await mail.send({ to: shop.email, ...msg });
      if (!result.sent) console.warn(`[subscription-alerts] ${shop.name}: email not sent (${result.reason})`);
    }
    await SubscriptionNotification.create({
      tenant_id: sub.tenant_id,
      subscription_id: sub.id,
      kind: stage === 0 ? "ended" : `reminder_${stage}`,
      channel: "email",
      recipient: shop.email || null,
      subject: msg.subject,
      status: result.sent ? "sent" : (shop.email ? "failed" : "skipped"),
      error: result.sent ? null : String(result.reason || "").slice(0, 300),
    });
    await sub.update({ last_alert_days: stage });
    count += 1;
  }
  return count;
}

let timer = null;

/** Checks every hour while the API runs (first check one minute after start). */
function start() {
  if (timer || env.node_env === "test") return;
  const tick = () => runOnce().catch((err) => console.error("[subscription-alerts]", err.message));
  setTimeout(tick, 60 * 1000).unref();
  timer = setInterval(tick, HOUR);
  timer.unref();
}

module.exports = { runOnce, start, stageFor, syncStatuses };
