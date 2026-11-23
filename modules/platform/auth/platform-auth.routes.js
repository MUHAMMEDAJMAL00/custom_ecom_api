"use strict";

const express = require("express");
const rateLimit = require("express-rate-limit");
const router = express.Router();
const controller = require("./platform-auth.controller");
const schema = require("./platform-auth.validation");
const validate = require("../../../middleware/validate");
const { authenticatePlatform } = require("../../../middleware/platformAuth");
const { refreshCookie } = require("../../../middleware/refreshCookie");

router.use(refreshCookie("platform"));

// Brute-force protection (same settings as MySkin's staff login)
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { success: false, message: "Too many login attempts. Please try again in 15 minutes." },
});

router.post("/login", loginLimiter, validate(schema.login), controller.login);
router.post("/refresh", controller.refresh);
router.post("/logout", controller.logout);
router.get("/me", authenticatePlatform, controller.me);
router.post("/change-password", authenticatePlatform, validate(schema.changePassword), controller.changePassword);

module.exports = router;
