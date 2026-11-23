"use strict";

const express = require("express");
const rateLimit = require("express-rate-limit");
const router = express.Router();
const controller = require("./auth.controller");
const schema = require("./auth.validation");
const validate = require("../../middleware/validate");
const { authenticate } = require("../../middleware/auth");
const { refreshCookie } = require("../../middleware/refreshCookie");

router.use(refreshCookie("staff"));

// Brute-force protection, counted per shop and IP
const limiter = (max) => rateLimit({
  windowMs: 15 * 60 * 1000,
  max,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `${req.tenantId}:${rateLimit.ipKeyGenerator(req.ip)}`,
  message: { success: false, message: "Too many attempts. Please try again in 15 minutes." },
});

// Public routes — no token needed (the tenant is already resolved)
router.post("/login", limiter(10), validate(schema.loginSchema), controller.handleLogin);
router.post("/accept-invite", limiter(10), validate(schema.acceptInviteSchema), controller.handleAcceptInvite);
router.post("/refresh", controller.handleRefresh);

// Protected routes — token required
router.post("/logout", authenticate, controller.handleLogout);
router.get("/me", authenticate, controller.handleMe);
router.post("/change-password", authenticate, validate(schema.changePasswordSchema), controller.handleChangePassword);

module.exports = router;
