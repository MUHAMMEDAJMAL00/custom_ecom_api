"use strict";

const express = require("express");
const router = express.Router();
const { authorize } = require("../../middleware/rbac");
const asyncHandler = require("../../utils/asyncHandler");
const { grantablePermissions } = require("../platform/modules/entitlements.service");

// Read-only: the permission catalogue limited to this shop's enabled modules.
// Permissions themselves are global and only change through permissions.catalogue.js.
router.get("/", authorize("permissions", "read"), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await grantablePermissions(req.tenantId) });
}));

module.exports = router;
