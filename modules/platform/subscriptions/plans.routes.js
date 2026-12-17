"use strict";

const express = require("express");
const router = express.Router();
const asyncHandler = require("../../../utils/asyncHandler");
const validate = require("../../../middleware/validate");
const { requirePlatformPermission } = require("../../../middleware/platformAuth");
const service = require("./subscriptions.service");
const schema = require("./subscriptions.validation");

// /api/v1/platform/plans: subscription templates. A shop keeps its own copy, so these
// screens never change an existing shop's subscription.

router.get("/", requirePlatformPermission("plans", "read"), asyncHandler(async (req, res) => {
  // ?active=1: plans a shop can be put on; ?archived=only|include
  res.json({ success: true, data: await service.listPlans({ activeOnly: req.query.active === "1", archived: req.query.archived }) });
}));

router.post("/", requirePlatformPermission("plans", "update"), validate(schema.createPlan), asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, message: "Plan created", data: await service.createPlan(req.body, req) });
}));

router.patch("/:id", requirePlatformPermission("plans", "update"), validate(schema.updatePlan), asyncHandler(async (req, res) => {
  res.json({ success: true, message: "Plan updated", data: await service.updatePlan(req.params.id, req.body, req) });
}));

// Plans are archived, never deleted (DELETE kept as an alias of archive)
const archive = asyncHandler(async (req, res) => {
  res.json({ success: true, message: "Plan archived", data: await service.archivePlan(req.params.id, req) });
});
router.post("/:id/archive", requirePlatformPermission("plans", "update"), archive);
router.delete("/:id", requirePlatformPermission("plans", "update"), archive);

router.post("/:id/restore", requirePlatformPermission("plans", "update"), asyncHandler(async (req, res) => {
  res.json({ success: true, message: "Plan restored", data: await service.restorePlan(req.params.id, req) });
}));

module.exports = router;
