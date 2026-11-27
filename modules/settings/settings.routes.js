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
const { uploadTenantImage, uploadedUrl } = require("../../middleware/upload");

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

// ─── Business profile (shop admin) ───────────────────────────────────────────
const optionalText = (max) => Joi.string().trim().max(max).allow("", null);
const businessBody = Joi.object({
  name: Joi.string().trim().min(2).max(150),
  legal_name: optionalText(200),
  gstin: Joi.string().trim().uppercase().pattern(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/).allow("", null)
    .messages({ "string.pattern.base": "GSTIN must be a valid 15-character GSTIN" }),
  email: Joi.string().trim().email().max(150),
  phone: optionalText(20),
  currency: Joi.string().trim().uppercase().length(3),
  timezone: Joi.string().trim().max(50),
  locale: Joi.string().trim().max(10),
  logo_url: optionalText(500),
  favicon_url: optionalText(500),
  address: optionalText(500),
}).min(1);

router.get("/business", requireModule("settings"), authorize("config", "read"), asyncHandler(async (req, res) => {
  const tenant = await Tenant.findByPk(req.tenantId, {
    attributes: ["name", "legal_name", "gstin", "email", "phone", "currency", "timezone", "locale", "logo_url", "favicon_url"],
  });
  const branding = await settingsService.getSetting(req.tenantId, "branding");
  res.json({ success: true, data: { ...tenant.toJSON(), address: branding.address || null } });
}));

router.put("/business", requireModule("settings"), authorize("config", "update"), validate(businessBody), asyncHandler(async (req, res) => {
  const body = req.body;
  const tenantFields = ["name", "legal_name", "gstin", "email", "phone", "currency", "timezone", "locale", "logo_url", "favicon_url"];
  const changes = {};
  for (const field of tenantFields) if (body[field] !== undefined) changes[field] = body[field];
  if (body.email) changes.email = body.email.toLowerCase();

  if (Object.keys(changes).length) await Tenant.update(changes, { where: { id: req.tenantId } });

  const brandingKeys = ["legal_name", "gstin", "email", "phone", "logo_url", "favicon_url", "address"];
  if (brandingKeys.some((key) => body[key] !== undefined)) {
    const current = await settingsService.getSetting(req.tenantId, "branding");
    const branding = { ...current };
    for (const key of brandingKeys) if (body[key] !== undefined) branding[key] = body[key];
    await settingsService.putSetting(req.tenantId, "branding", branding);
  }

  forgetTenant(req.tenantId);
  const tenant = await Tenant.findByPk(req.tenantId, {
    attributes: ["name", "legal_name", "gstin", "email", "phone", "currency", "timezone", "locale", "logo_url", "favicon_url"],
  });
  const branding = await settingsService.getSetting(req.tenantId, "branding");
  await auditLog.record(req, { module: "settings", action: "update_business", newValues: changes });
  res.json({ success: true, message: "Business profile saved", data: { ...tenant.toJSON(), address: branding.address || null } });
}));

router.post("/business/image", requireModule("settings"), authorize("config", "update"), uploadTenantImage, (req, res) => {
  if (!req.file) return res.status(400).json({ success: false, message: "Choose an image file" });
  res.json({ success: true, data: { url: uploadedUrl(req, "branding") } });
});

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
