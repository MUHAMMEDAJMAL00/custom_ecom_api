"use strict";

const express = require("express");
const router = express.Router();
const asyncHandler = require("../../utils/asyncHandler");
const {
  authenticatePlatform,
  requirePlatformPermission,
  requirePlatformRole,
} = require("../../middleware/platformAuth");
const { PLATFORM_ROLES } = require("../../config/constants");
const dashboard = require("./dashboard/dashboard.service");
const audit = require("./audit/platform-audit.service");

// /api/v1/platform/* — Super Admin console. Never tenant-resolved; platform tokens only.

router.use("/auth", require("./auth/platform-auth.routes"));

// Public deployment facts the admin app shows (shop addresses are <slug>.<root_domain>).
// The API owns this value, so the admin never shows a different domain than it creates.
router.get("/config", (req, res) => {
  res.json({ success: true, data: { root_domain: require("../../config/env").platform.rootDomain } });
});

router.use(authenticatePlatform);

router.get("/dashboard", requirePlatformPermission("dashboard", "read"), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await dashboard.overview() });
}));

const ownerOnly = requirePlatformRole(PLATFORM_ROLES.OWNER);

router.use("/tenants", require("./tenants/tenants.routes"));
router.use("/modules", require("./modules/modules.routes").router);
router.use("/plans", require("./subscriptions/plans.routes"));
router.use("/billing", require("./subscriptions/billing.routes"));
router.use("/payments", require("../payment/payment.routes").platform);

// User and RBAC management are locked to the Super Admin role. Permission
// checks alone are not enough here: a custom role with users/roles permissions
// could otherwise grant itself more access (privilege escalation).
router.use("/users", ownerOnly, require("./users/platform-users.routes"));
router.use("/roles", ownerOnly, require("./rbac/platform-roles.routes"));
router.use("/permissions", ownerOnly, require("./rbac/platform-permissions.routes"));

router.get("/audit-logs", requirePlatformPermission("audit_log", "read"), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await audit.list(req.query) });
}));

module.exports = router;
