"use strict";

const express = require("express");
const router = express.Router();
const {
  handleSignup,
  handleLogin,
  handleLogout,
  handleMe,
  handleUpdateProfile,
  handleChangePassword,
  handleRefresh,
  handleForgotPassword,
  handleVerifyResetCode,
  handleResetPassword,
} = require("./customer-auth.controller");
const { authenticateCustomer } = require("../../middleware/customerAuth");
const rateLimit = require("express-rate-limit");
const env = require("../../config/env");
const { refreshCookie } = require("../../middleware/refreshCookie");

router.use(refreshCookie("customer"));

// Per-IP limits on the password-reset endpoints (per-account limits live in the service)
const resetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many attempts. Please try again in 15 minutes." },
});

// Brute-force / credential-stuffing protection (per IP)
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { success: false, message: "Too many login attempts. Please try again in 15 minutes." },
  skip: () => !env.isProd && process.env.RATE_LIMIT_DEV !== "true",
});
const signupLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many sign-ups from this network. Please try again later." },
  // Local test runs create many accounts; limits apply in production (or with RATE_LIMIT_DEV=true)
  skip: () => !env.isProd && process.env.RATE_LIMIT_DEV !== "true",
});
const refreshLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 60, standardHeaders: true, legacyHeaders: false });

// Public routes — no token needed
router.post("/signup", signupLimiter, handleSignup);
router.post("/login", loginLimiter, handleLogin);
router.post("/refresh", refreshLimiter, handleRefresh);
router.post("/forgot-password", resetLimiter, handleForgotPassword);
router.post("/verify-reset-code", resetLimiter, handleVerifyResetCode);
router.post("/reset-password", resetLimiter, handleResetPassword);

// Protected routes — token required
// Customer tokens only: staff/seller ids live in other tables
const customerOnly = [authenticateCustomer];
router.post("/logout", ...customerOnly, handleLogout);
router.get("/me", ...customerOnly, handleMe);
router.patch("/me", ...customerOnly, handleUpdateProfile);
router.post("/change-password", ...customerOnly, handleChangePassword);

module.exports = router;
