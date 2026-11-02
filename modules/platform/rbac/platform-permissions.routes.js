"use strict";

const express = require("express");
const router = express.Router();
const service = require("./platform-roles.service");
const asyncHandler = require("../../../utils/asyncHandler");
const { requirePlatformPermission } = require("../../../middleware/platformAuth");

router.get("/", requirePlatformPermission("platform_roles", "read"), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.listPermissions() });
}));

module.exports = router;
