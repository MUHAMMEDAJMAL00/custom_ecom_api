"use strict";

// Calendar dates for billing in the business's time zone, not the server's. The admin saves
// "16 Dec" as Indian midnight (18:30 UTC on 15 Dec); a server running on UTC would otherwise
// print 15 Dec on invoices and emails. Set BILLING_TIMEZONE to change it.

const TIME_ZONE = process.env.BILLING_TIMEZONE || "Asia/Kolkata";

/** YYYY-MM-DD of a date in the billing time zone. */
function ymd(value = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(value));
  const get = (type) => parts.find((p) => p.type === type).value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Human date in the billing time zone, e.g. "16 December 2026". A bare YYYY-MM-DD is shown as is. */
function dateText(value, { month = "long" } = {}) {
  if (!value) return "";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? new Date(`${value}T12:00:00Z`) : new Date(value);
  const zone = /^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? "UTC" : TIME_ZONE;
  return date.toLocaleDateString("en-IN", { day: "numeric", month, year: "numeric", timeZone: zone });
}

module.exports = { TIME_ZONE, ymd, dateText };
