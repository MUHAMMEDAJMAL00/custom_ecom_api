"use strict";

const express = require("express");
const router = express.Router();
const service = require("./homeSections.service");
const schema = require("./homeSections.validation");
const validate = require("../../middleware/validate");
const { authorize } = require("../../middleware/rbac");
const asyncHandler = require("../../utils/asyncHandler");
const settingsService = require("../settings/settings.service");
const { schema: themeSchema } = require("../settings/theme");
const auditLog = require("../auditLog/auditLog.service");
const { uploadBannerImage, uploadedUrl } = require("../../middleware/upload");

// Home page content (Website → Home Sections). The theme is stored in tenant settings
// (/settings/theme); /home-sections/theme keeps MySkin's admin API for the Theme screen.

router.post("/upload-image", authorize("home_sections", "update"), uploadBannerImage, (req, res) => {
  if (!req.file) return res.status(400).json({ success: false, message: "No image uploaded" });
  res.json({ success: true, data: { url: uploadedUrl(req, "banners") } });
});

router.get("/theme", authorize("home_sections", "read"), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await settingsService.getSetting(req.tenantId, "theme") });
}));

router.put("/theme", authorize("home_sections", "update"), validate(themeSchema), asyncHandler(async (req, res) => {
  const theme = await settingsService.putSetting(req.tenantId, "theme", req.body);
  await auditLog.record(req, { module: "home_sections", action: "update_theme", newValues: theme });
  res.json({ success: true, message: "Theme saved", data: theme });
}));

router.get("/", authorize("home_sections", "read"), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.getAllSections(req.tenantId, req.tenant.layout_template) });
}));

router.put("/items/:id", authorize("home_sections", "update"), validate(schema.updateItem), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.updateItem(req.tenantId, parseInt(req.params.id, 10), req.body) });
}));

router.delete("/items/:id", authorize("home_sections", "delete"), asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await service.deleteItem(req.tenantId, parseInt(req.params.id, 10))) });
}));

router.put("/:key", authorize("home_sections", "update"), validate(schema.updateSection), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.updateSection(req.tenantId, req.params.key, req.body) });
}));

router.post("/:key/items", authorize("home_sections", "create"), validate(schema.createItem), asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await service.createItem(req.tenantId, req.params.key, req.body) });
}));

module.exports = router;
