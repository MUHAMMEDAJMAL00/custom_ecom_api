"use strict";

const {
  signup,
  login,
  logout,
  getMe,
  updateProfile,
  changePassword,
  refreshToken,
} = require("./customer-auth.service");
const {
  signupSchema,
  loginSchema,
  changePasswordSchema,
  updateProfileSchema,
} = require("./customer-auth.validation");

// ─── POST /api/v1/customer-auth/signup ─────────────────────────────────────────
async function handleSignup(req, res) {
  try {
    const { error, value } = signupSchema.validate(req.body, { abortEarly: false });
    if (error) {
      return res.status(400).json({
        success: false,
        message: "Validation failed",
        errors: error.details.map((d) => d.message),
      });
    }

    const result = await signup(value, req.tenantId);

    return res.status(201).json({
      success: true,
      message: "Account created successfully",
      data: result,
    });
  } catch (err) {
    return res.status(err.status || 500).json({
      success: false,
      message: err.message || "Signup failed",
    });
  }
}

// ─── POST /api/v1/customer-auth/login ──────────────────────────────────────────
async function handleLogin(req, res) {
  try {
    const { error, value } = loginSchema.validate(req.body, { abortEarly: false });
    if (error) {
      return res.status(400).json({
        success: false,
        message: "Validation failed",
        errors: error.details.map((d) => d.message),
      });
    }

    const result = await login(value.email, value.password);

    return res.status(200).json({
      success: true,
      message: "Login successful",
      data: result,
    });
  } catch (err) {
    return res.status(err.status || 500).json({
      success: false,
      message: err.message || "Login failed",
    });
  }
}

// ─── POST /api/v1/customer-auth/logout ─────────────────────────────────────────
async function handleLogout(req, res) {
  try {
    await logout(req.body?.refresh_token || req.headers["x-refresh-token"]);
    return res.status(200).json({
      success: true,
      message: "Logged out successfully",
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: "Logout failed",
    });
  }
}

// ─── GET /api/v1/customer-auth/me ──────────────────────────────────────────────
async function handleMe(req, res) {
  try {
    const customer = await getMe(req.user.id);
    return res.status(200).json({
      success: true,
      data: customer,
    });
  } catch (err) {
    return res.status(err.status || 500).json({
      success: false,
      message: err.message || "Failed to fetch profile",
    });
  }
}

// ─── PATCH /api/v1/customer-auth/me ────────────────────────────────────────────
async function handleUpdateProfile(req, res) {
  try {
    // Unknown keys (id, email, created_at...) are dropped, not rejected
    const { error, value } = updateProfileSchema.validate(req.body, { abortEarly: false, stripUnknown: true });
    if (error) {
      return res.status(400).json({
        success: false,
        message: "Validation failed",
        errors: error.details.map((d) => d.message),
      });
    }

    const customer = await updateProfile(req.user.id, value);

    return res.status(200).json({
      success: true,
      message: "Profile updated successfully",
      data: customer,
    });
  } catch (err) {
    return res.status(err.status || 500).json({
      success: false,
      message: err.message || "Failed to update profile",
    });
  }
}

// ─── POST /api/v1/customer-auth/change-password ────────────────────────────────
async function handleChangePassword(req, res) {
  try {
    const { error, value } = changePasswordSchema.validate(req.body, { abortEarly: false });
    if (error) {
      return res.status(400).json({
        success: false,
        message: "Validation failed",
        errors: error.details.map((d) => d.message),
      });
    }

    const { message, ...fresh } = await changePassword(req.user.id, value.current_password, value.new_password);

    return res.status(200).json({
      success: true,
      message,
      data: fresh, // new token/refresh_token for this device
    });
  } catch (err) {
    return res.status(err.status || 500).json({
      success: false,
      message: err.message || "Failed to change password",
    });
  }
}

// ─── POST /api/v1/customer-auth/refresh ────────────────────────────────────────
async function handleRefresh(req, res) {
  try {
    const rawToken = req.body.refresh_token || req.headers["x-refresh-token"];
    const result = await refreshToken(rawToken);
    return res.status(200).json({ success: true, data: result });
  } catch (err) {
    return res.status(err.status || 500).json({
      success: false,
      message: err.message || "Token refresh failed",
    });
  }
}

module.exports = {
  handleSignup,
  handleLogin,
  handleLogout,
  handleMe,
  handleUpdateProfile,
  handleChangePassword,
  handleRefresh,
};

// ─── Forgot password (public) ─────────────────────────────────────────────────
const passwordReset = require("./password-reset.service");
const { forgotPasswordSchema, verifyResetCodeSchema, resetPasswordSchema } = require("./customer-auth.validation");

function validationError(res, error) {
  return res.status(400).json({
    success: false,
    message: error.details[0].message,
    errors: error.details.map((d) => d.message),
  });
}

// POST /api/v1/customer-auth/forgot-password
async function handleForgotPassword(req, res) {
  try {
    const { error, value } = forgotPasswordSchema.validate(req.body);
    if (error) return validationError(res, error);
    const { channel } = await passwordReset.requestReset(value.identifier, req.ip);
    // Same answer whether or not the account exists
    return res.json({
      success: true,
      message: channel === "email"
        ? "If an account exists for this email, we've sent a 6-digit code to it."
        : "If an account exists for this number, we've sent a 6-digit code by SMS.",
      data: { channel },
    });
  } catch (err) {
    return res.status(err.status || 500).json({ success: false, message: err.message || "Could not start password reset" });
  }
}

// POST /api/v1/customer-auth/verify-reset-code
async function handleVerifyResetCode(req, res) {
  try {
    const { error, value } = verifyResetCodeSchema.validate(req.body);
    if (error) return validationError(res, error);
    const data = await passwordReset.verifyCode(value.identifier, value.code);
    return res.json({ success: true, message: "Code verified", data });
  } catch (err) {
    return res.status(err.status || 500).json({ success: false, message: err.message || "Could not verify code" });
  }
}

// POST /api/v1/customer-auth/reset-password
async function handleResetPassword(req, res) {
  try {
    const { error, value } = resetPasswordSchema.validate(req.body);
    if (error) return validationError(res, error);
    const result = await passwordReset.resetPassword(value.reset_token, value.password);
    return res.json({ success: true, message: result.message });
  } catch (err) {
    return res.status(err.status || 500).json({ success: false, message: err.message || "Could not reset password" });
  }
}

module.exports.handleForgotPassword = handleForgotPassword;
module.exports.handleVerifyResetCode = handleVerifyResetCode;
module.exports.handleResetPassword = handleResetPassword;
