"use strict";

const express = require("express");
const router = express.Router();
const { authorize } = require("../../middleware/rbac");
const asyncHandler = require("../../utils/asyncHandler");
const { getModules } = require("../platform/tenants/tenants.service");

// Screen 13: what the platform enabled for this shop. Read only — there is no write
// route on the tenant side; only the Super Admin changes entitlements.
router.get("/", authorize("config", "read"), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await getModules(req.tenantId) });
}));

module.exports = router;
