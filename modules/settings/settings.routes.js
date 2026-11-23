"use strict";

const express = require("express");
const Joi = require("joi");
const router = express.Router();
const { Tenant } = require("../../database/index");
const { layoutTemplate, resolveLayout } = require("../../config/layouts");
const settingsService = require("./settings.service");
const { schema: themeSchema } = require("./theme");
const validate = require("../../middleware/validate");
const requireModule = require("../../middleware/requireModule");
const { authorize } = require("../../middleware/rbac");
const { forgetTenant } = require("../../middleware/resolveTenant");
const asyncHandler = require("../../utils/asyncHandler");
const auditLog = require("../auditLog/auditLog.service");
const { ensureTemplateSections } = require("../homeSections/homeSections.service");
const mail = require("../../services/mail.service");

// Tenant Admin settings (screens 12 and 17). Each URL maps to one tenant_settings key.

// ─── Theme and layout (screen 12) ────────────────────────────────────────────
const themeBody = Joi.object({
  theme: themeSchema.required(),
  layout_template: layoutTemplate(),
});

router.get("/theme", requireModule("website"), authorize("home_sections", "read"), asyncHandler(async (req, res) => {
  const theme = await settingsService.getSetting(req.tenantId, "theme");
  res.json({ success: true, data: { theme, layout_template: resolveLayout(req.tenant.layout_template) } });
}));

router.put("/theme", requireModule("website"), authorize("home_sections", "update"), validate(themeBody), asyncHandler(async (req, res) => {
  const theme = await settingsService.putSetting(req.tenantId, "theme", req.body.theme);
  let layout = req.tenant.layout_template;
  if (req.body.layout_template && req.body.layout_template !== layout) {
    await Tenant.update({ layout_template: req.body.layout_template }, { where: { id: req.tenantId } });
    layout = req.body.layout_template;
    await ensureTemplateSections(req.tenantId, layout);
    forgetTenant(req.tenantId);
  }
  await auditLog.record(req, { module: "home_sections", action: "update_theme", newValues: { theme, layout_template: layout } });
  res.json({ success: true, message: "Theme saved", data: { theme, layout_template: layout } });
}));

// ─── Other settings: URL → setting key, module, permission ───────────────────
const SECTIONS = [
  { path: "branding", key: "branding", module: "settings", permission: "config" },
  { path: "seo", key: "seo", module: "settings", permission: "config" },
  { path: "checkout", key: "checkout", module: "settings", permission: "config" },
  { path: "legal", key: "legal", module: "website", permission: "home_sections" },
  { path: "payments", key: "razorpay", module: "online_payments", permission: "config" },
  { path: "email", key: "smtp", module: "settings", permission: "config" },
  { path: "messaging", key: "centrix", module: "messaging", permission: "config" },
];

for (const section of SECTIONS) {
  router.get(`/${section.path}`, requireModule(section.module), authorize(section.permission, "read"), asyncHandler(async (req, res) => {
    res.json({ success: true, data: await settingsService.getSetting(req.tenantId, section.key) });
  }));

  router.put(`/${section.path}`, requireModule(section.module), authorize(section.permission, "update"), asyncHandler(async (req, res) => {
    const saved = await settingsService.putSetting(req.tenantId, section.key, req.body);
    await auditLog.record(req, { module: "config", action: `update_${section.path}`, newValues: saved }); // secrets are masked
    res.json({ success: true, message: "Settings saved", data: saved });
  }));
}

// ─── POST /settings/email/test — sends a test email with the shop's email settings ──
router.post("/email/test", requireModule("settings"), authorize("config", "update"), validate(Joi.object({ to: Joi.string().trim().email().required() })), asyncHandler(async (req, res) => {
  const result = await mail.send({
    tenantId: req.tenantId,
    to: req.body.to,
    subject: `Test email from ${req.tenant.name}`,
    text: "Your shop's email settings work.",
  });
  res.status(result.sent ? 200 : 422).json({ success: result.sent, message: result.sent ? "Test email sent" : result.reason });
}));

module.exports = router;
