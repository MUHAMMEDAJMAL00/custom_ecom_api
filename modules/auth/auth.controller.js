"use strict";

const asyncHandler = require("../../utils/asyncHandler");
const service = require("./auth.service");

const refreshTokenOf = (req) => req.body?.refresh_token || req.headers["x-refresh-token"];

// ─── POST /api/v1/auth/login ──────────────────────────────────────────────────
const handleLogin = asyncHandler(async (req, res) => {
  const data = await service.login(req.tenant, req.body.username, req.body.password);
  res.json({ success: true, message: "Login successful", data });
});

// ─── POST /api/v1/auth/logout ─────────────────────────────────────────────────
const handleLogout = asyncHandler(async (req, res) => {
  // The access token expires on its own; the device's refresh token is revoked now
  await service.logout(req.tenant, refreshTokenOf(req));
  res.json({ success: true, message: "Logged out successfully" });
});

// ─── GET /api/v1/auth/me ──────────────────────────────────────────────────────
const handleMe = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.me(req.tenant, req.user.id) });
});

// ─── POST /api/v1/auth/change-password ────────────────────────────────────────
const handleChangePassword = asyncHandler(async (req, res) => {
  const { message, ...fresh } = await service.changePassword(req.tenant, req.user.id, req.body.current_password, req.body.new_password);
  res.json({ success: true, message, data: fresh }); // new token/refresh_token for this device
});

// ─── POST /api/v1/auth/refresh ────────────────────────────────────────────────
const handleRefresh = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.refresh(req.tenant, refreshTokenOf(req)) });
});

// ─── POST /api/v1/auth/accept-invite ──────────────────────────────────────────
const handleAcceptInvite = asyncHandler(async (req, res) => {
  const data = await service.acceptInvite(req.tenant, req.body.token, req.body.new_password);
  res.json({ success: true, message: "Password set. Welcome!", data });
});

module.exports = { handleLogin, handleLogout, handleMe, handleChangePassword, handleRefresh, handleAcceptInvite };
