"use strict";

const asyncHandler = require("../../../utils/asyncHandler");
const service = require("./platform-auth.service");
const audit = require("../audit/platform-audit.service");

// ─── POST /api/v1/platform/auth/login ─────────────────────────────────────────
const login = asyncHandler(async (req, res) => {
  try {
    const { user, session } = await service.login(req.body.email, req.body.password);
    await audit.record(req, { action: "platform.login", entityType: "platform_user", entityId: user.id, actorId: user.id });
    res.json({ success: true, message: "Login successful", data: session });
  } catch (err) {
    if (err.status === 401) await audit.record(req, { action: "platform.login_failed", newValues: { email: req.body.email } });
    throw err;
  }
});

// ─── POST /api/v1/platform/auth/refresh ───────────────────────────────────────
const refresh = asyncHandler(async (req, res) => {
  const data = await service.refresh(req.body?.refresh_token || req.headers["x-refresh-token"]);
  res.json({ success: true, data });
});

// ─── POST /api/v1/platform/auth/logout ────────────────────────────────────────
const logout = asyncHandler(async (req, res) => {
  await service.logout(req.body?.refresh_token || req.headers["x-refresh-token"]);
  res.json({ success: true, message: "Logged out successfully" });
});

// ─── GET /api/v1/platform/auth/me ─────────────────────────────────────────────
const me = asyncHandler(async (req, res) => {
  const user = await service.me(req.platformUser.id);
  res.json({
    success: true,
    data: {
      ...user,
      role_label: req.platformUser.role_label,
      permissions: req.platformUser.permissions,
    },
  });
});

// ─── POST /api/v1/platform/auth/change-password ───────────────────────────────
const changePassword = asyncHandler(async (req, res) => {
  const data = await service.changePassword(req.platformUser.id, req.body.current_password, req.body.new_password);
  res.json({ success: true, message: "Password changed", data });
});

module.exports = { login, refresh, logout, me, changePassword };
