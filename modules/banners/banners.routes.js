"use strict";

const express = require("express");
const router = express.Router();
const service = require("./banners.service");
const schema = require("./banners.validation");
const validate = require("../../middleware/validate");
const { authorize } = require("../../middleware/rbac");
const asyncHandler = require("../../utils/asyncHandler");
const auditLog = require("../auditLog/auditLog.service");
const { uploadBannerImage, uploadedUrl } = require("../../middleware/upload");

// Website banners are marketing content, gated by their own banners:* permissions.

const id = (req) => parseInt(req.params.id, 10);
/** MySkin list shape: paged results spread at the top level ({ success, total, ..., data }). */
const sendList = (res, result) => res.json(Array.isArray(result) ? { success: true, data: result } : { success: true, ...result });


// MySkin POST /banners/upload-image → { url } under uploads/<tenant>/banners
router.post("/upload-image", authorize("banners", "create"), uploadBannerImage, (req, res) => {
  if (!req.file) return res.status(400).json({ success: false, message: "No image uploaded" });
  res.json({ success: true, data: { url: uploadedUrl(req, "banners") } });
});

router.get("/", authorize("banners", "read"), asyncHandler(async (req, res) => {
  sendList(res, await service.getAllBanners(req.tenantId, req.query));
}));

router.get("/:id", authorize("banners", "read"), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.getBannerById(req.tenantId, id(req)) });
}));

router.post("/", authorize("banners", "create"), validate(schema.createBanner), asyncHandler(async (req, res) => {
  const banner = await service.createBanner(req.tenantId, req.body);
  await auditLog.record(req, { module: "banners", action: "create", referenceType: "banner", referenceId: banner.id, newValues: req.body });
  res.status(201).json({ success: true, message: "Banner created", data: banner });
}));

router.put("/:id", authorize("banners", "update"), validate(schema.updateBanner), asyncHandler(async (req, res) => {
  const banner = await service.updateBanner(req.tenantId, id(req), req.body);
  await auditLog.record(req, { module: "banners", action: "update", referenceType: "banner", referenceId: banner.id, newValues: req.body });
  res.json({ success: true, message: "Banner updated", data: banner });
}));

router.delete("/:id", authorize("banners", "delete"), asyncHandler(async (req, res) => {
  const result = await service.deleteBanner(req.tenantId, id(req));
  await auditLog.record(req, { module: "banners", action: "delete", referenceType: "banner", referenceId: id(req) });
  res.json({ success: true, message: result.message });
}));

module.exports = router;
