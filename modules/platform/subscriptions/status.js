"use strict";

// Subscription status rules, with no database access, so request middleware can use them.
// Status is worked out from the dates every time, so it can never go stale:
// cancelled → expired (after end + grace) → grace (after end) → trial → active.

const DAY = 86400000;
/** Days before the end date when the shop is warned. */
const ENDING_SOON_DAYS = 7;

const addDays = (date, days) => new Date(new Date(date).getTime() + days * DAY);

function statusOf(sub, now = new Date()) {
  if (!sub) return "none";
  if (sub.cancelled_at) return "cancelled";
  if (sub.ends_at) {
    const end = new Date(sub.ends_at);
    if (now > addDays(end, sub.grace_days || 0)) return "expired";
    if (now > end) return "grace";
  }
  if (sub.trial_ends_at && now < new Date(sub.trial_ends_at)) return "trial";
  return "active";
}

/** Whole days until the end date (negative once passed), or null with no end date. */
function daysLeft(sub, now = new Date()) {
  if (!sub || !sub.ends_at) return null;
  return Math.ceil((new Date(sub.ends_at).getTime() - now.getTime()) / DAY);
}

/** True while the shop may be used. A shop without a subscription row is not blocked. */
const isUsable = (sub, now = new Date()) => !sub || ["active", "trial", "grace"].includes(statusOf(sub, now));

/** Last day the shop works (end date + grace days), or null with no end date. */
function blockedFrom(sub) {
  if (!sub || !sub.ends_at) return null;
  return addDays(sub.ends_at, sub.grace_days || 0);
}

function present(sub, now = new Date()) {
  if (!sub) return null;
  const json = typeof sub.toJSON === "function" ? sub.toJSON() : { ...sub };
  const left = daysLeft(json, now);
  const status = statusOf(json, now);
  const blockAt = blockedFrom(json);
  return {
    ...json,
    price: Number(json.price),
    status,
    days_left: left,
    ending_soon: (status === "active" || status === "trial") && left !== null && left <= ENDING_SOON_DAYS,
    // Grace: days until the shop is closed
    grace_days_left: status === "grace" && blockAt ? Math.max(0, Math.ceil((blockAt.getTime() - now.getTime()) / DAY)) : null,
    blocked_from: blockAt ? blockAt.toISOString() : null,
  };
}

module.exports = { DAY, ENDING_SOON_DAYS, addDays, statusOf, daysLeft, isUsable, blockedFrom, present };
