"use strict";

// Email for invites and shop notifications (MySkin services/messaging.service.js, email part).
// A shop with its own SMTP settings (tenant_settings.smtp) sends from its own account;
// otherwise the platform account from .env is used. Sending never throws: the result
// says whether it was sent, so callers can show "email not sent — copy the link".

const nodemailer = require("nodemailer");
const env = require("../config/env");

// Test runs capture messages here instead of sending them
const outbox = [];

function platformConfig() {
  return env.mail.host && env.mail.from ? env.mail : null;
}

async function configFor(tenantId) {
  if (tenantId) {
    const settings = require("../modules/settings/settings.service");
    const own = await settings.getSetting(tenantId, "smtp", { reveal: true });
    if (own.host && own.from) return own;
  }
  if (process.env.NODE_ENV === "test") return { from: "Platform <no-reply@platform.test>" };
  return platformConfig();
}

function transportFor(config) {
  if (process.env.NODE_ENV === "test") return nodemailer.createTransport({ jsonTransport: true });
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: config.user ? { user: config.user, pass: config.pass } : undefined,
  });
}

/**
 * @param {{ tenantId?: number, to: string, subject: string, text: string, attachments?: Array<{ filename: string, content: Buffer }> }} message
 * @returns {Promise<{ sent: boolean, reason?: string }>}
 */
async function send({ tenantId = null, to, subject, text, attachments }) {
  if (!to) return { sent: false, reason: "No email address" };
  try {
    const config = await configFor(tenantId);
    if (!config) return { sent: false, reason: "Email is not configured (set PLATFORM_SMTP_HOST and PLATFORM_MAIL_FROM)" };
    await transportFor(config).sendMail({ from: config.from, to, subject, text, ...(attachments?.length ? { attachments } : {}) });
    if (process.env.NODE_ENV === "test") outbox.push({ tenantId, to, subject, text, ...(attachments?.length ? { attachments: attachments.map((a) => a.filename) } : {}) });
    return { sent: true };
  } catch (err) {
    console.error("[Mail] send failed:", err.message);
    return { sent: false, reason: err.message };
  }
}

// ─── Messages ────────────────────────────────────────────────────────────────

function ownerInviteMessage({ shopName, ownerName, username, inviteUrl, loginUrl, expiresInDays }) {
  if (inviteUrl) {
    return {
      subject: `Your shop ${shopName} is ready`,
      text: [
        `Hello ${ownerName},`,
        "",
        `Your online shop "${shopName}" has been created.`,
        `Set your password and sign in here (the link works for ${expiresInDays} days):`,
        inviteUrl,
        "",
        `Your username: ${username}`,
      ].join("\n"),
    };
  }
  return {
    subject: `Your shop ${shopName} is ready`,
    text: [
      `Hello ${ownerName},`,
      "",
      `Your online shop "${shopName}" has been created.`,
      `Sign in at ${loginUrl} with username ${username} and the temporary password you were given.`,
      "You will be asked to choose a new password.",
    ].join("\n"),
  };
}

module.exports = { send, ownerInviteMessage, outbox };
