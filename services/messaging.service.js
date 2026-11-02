"use strict";

// Customer-facing messaging for password-reset codes and order notifications.
//   email — any SMTP account (nodemailer)
//   sms   — MSG91 Flow API (DLT-approved templates; one template per message type)
//
// MSG91 templates receive named variables. Create each flow in MSG91 with these
// variable names: otp → ##otp##; order messages → ##name##, ##order##, ##amount##.

const env = require("../config/env");
const mail = require("./mail.service");
const { currentTenantId } = require("../utils/tenantContext");

const MSG91_FLOW_URL = "https://control.msg91.com/api/v5/flow/";

// Email goes through mail.service: it prefers the shop's own SMTP settings and
// falls back to the platform account, and never throws (returns { sent, reason }).
async function emailConfigured() {
  if (process.env.NODE_ENV === "test") return true;
  if (env.mail.host && env.mail.from) return true;
  const tenantId = currentTenantId();
  if (!tenantId) return false;
  const settings = require("../modules/settings/settings.service");
  const own = await settings.getSetting(tenantId, "smtp", { reveal: true });
  return !!(own.host && own.from);
}
const smsConfigured = (template) => !!(env.msg91.authKey && env.msg91.templates[template]);

/** "91XXXXXXXXXX" for a 10-digit Indian mobile number, as MSG91 expects. */
function toMsg91Mobile(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 12 && digits.startsWith("91")) return digits;
  return null;
}

async function sendEmail(to, { subject, text }) {
  if (!to.email) throw new Error("No email address on file");
  const result = await mail.send({ tenantId: currentTenantId(), to: to.email, subject, text });
  if (!result.sent) throw new Error(result.reason || "Email could not be sent");
}

async function sendSms(to, { template, vars }) {
  if (!smsConfigured(template)) {
    throw new Error(`SMS is not configured (set MSG91_AUTH_KEY and the MSG91 template id for "${template}")`);
  }
  const mobile = toMsg91Mobile(to.phone);
  if (!mobile) throw new Error("No valid mobile number on file");

  const res = await fetch(MSG91_FLOW_URL, {
    method: "POST",
    headers: { authkey: env.msg91.authKey, "Content-Type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      template_id: env.msg91.templates[template],
      short_url: "0",
      recipients: [{ mobiles: mobile, ...vars }],
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.type === "error") {
    throw new Error(`MSG91: ${body.message || res.statusText}`);
  }
}

/**
 * @param {"sms"|"email"} channel
 * @param {{ name?: string, phone?: string, email?: string }} to
 * @param {{ subject: string, text: string, sms: { template: string, vars: object } }} message
 *   subject/text are used for email; sms.template is a key of env.msg91.templates.
 */
async function send(channel, to, message) {
  if (channel === "email") return sendEmail(to, message);
  if (channel === "sms") return sendSms(to, message.sms);
  throw new Error(`Unknown channel ${channel}`);
}

module.exports = { send, emailConfigured, smsConfigured };
