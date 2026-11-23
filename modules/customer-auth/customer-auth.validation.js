const Joi = require("joi");

// New customer passwords: 8+ characters and not one of the most common passwords.
// Login and "current password" accept any length, so older 6-character passwords
// keep working until the customer changes them.
const COMMON_PASSWORDS = new Set([
  "12345678", "123456789", "1234567890", "password", "password1", "password123", "qwerty123",
  "qwertyuiop", "11111111", "00000000", "abcd1234", "iloveyou", "admin123", "welcome1",
  "sunshine", "princess", "football", "baseball", "letmein1", "1q2w3e4r", "asdfghjk", "zxcvbnm1",
]);
const newPassword = (label = "Password") =>
  Joi.string().min(8).max(128).required()
    .custom((value, helpers) => (COMMON_PASSWORDS.has(value.toLowerCase()) ? helpers.error("password.common") : value))
    .messages({
      "string.empty": `${label} is required`,
      "string.min": `${label} must be at least 8 characters`,
      "any.required": `${label} is required`,
      "password.common": "This password is too common. Choose a harder one.",
    });

const signupSchema = Joi.object({
  name: Joi.string().min(2).max(150).required().messages({
    "string.empty": "Name is required",
    "string.min": "Name must be at least 2 characters",
    "any.required": "Name is required",
  }),
  email: Joi.string().email().required().messages({
    "string.email": "Please provide a valid email address",
    "string.empty": "Email is required",
    "any.required": "Email is required",
  }),
  phone: Joi.string()
    .pattern(/^[0-9+\-\s()]{7,20}$/)
    .optional()
    .allow("")
    .messages({
      "string.pattern.base": "Please provide a valid phone number",
    }),
  password: newPassword(),
  confirm_password: Joi.string().valid(Joi.ref("password")).required().messages({
    "any.only": "Passwords do not match",
    "any.required": "Please confirm your password",
  }),
});

const loginSchema = Joi.object({
  email: Joi.string().email().required().messages({
    "string.email": "Please provide a valid email address",
    "string.empty": "Email is required",
    "any.required": "Email is required",
  }),
  password: Joi.string().max(128).required().messages({
    "string.empty": "Password is required",
    "any.required": "Password is required",
  }),
});

const changePasswordSchema = Joi.object({
  current_password: Joi.string().max(128).required().messages({
    "string.empty": "Current password is required",
    "any.required": "Current password is required",
  }),
  new_password: newPassword("New password"),
  confirm_password: Joi.string().valid(Joi.ref("new_password")).required().messages({
    "any.only": "Passwords do not match",
    "any.required": "Please confirm your new password",
  }),
});

const updateProfileSchema = Joi.object({
  name: Joi.string().min(2).max(150).optional(),
  phone: Joi.string()
    .pattern(/^[0-9+\-\s()]{7,20}$/)
    .optional()
    .allow("", null),
  address: Joi.string().max(500).optional().allow("", null),
  city: Joi.string().max(100).optional().allow("", null),
  state: Joi.string().max(100).optional().allow("", null),
  country: Joi.string().max(100).optional().allow("", null),
  postal_code: Joi.string().max(20).optional().allow("", null),
}).min(1).messages({
  "object.min": "At least one field must be provided for update",
});

// Forgot password: email address or 10-digit mobile number
const identifier = Joi.alternatives()
  .try(Joi.string().trim().email(), Joi.string().trim().pattern(/^[0-9+\-\s()]{10,20}$/))
  .required()
  .messages({
    "alternatives.match": "Enter your registered email address or mobile number",
    "any.required": "Enter your registered email address or mobile number",
  });

const forgotPasswordSchema = Joi.object({ identifier });

const verifyResetCodeSchema = Joi.object({
  identifier,
  code: Joi.string().trim().pattern(/^\d{6}$/).required().messages({
    "string.pattern.base": "Enter the 6-digit code",
    "any.required": "Enter the 6-digit code",
  }),
});

const resetPasswordSchema = Joi.object({
  reset_token: Joi.string().hex().length(64).required().messages({ "any.required": "Reset session missing. Please start again." }),
  password: newPassword(),
  confirm_password: Joi.string().valid(Joi.ref("password")).required().messages({
    "any.only": "Passwords do not match",
    "any.required": "Please confirm your password",
  }),
});

module.exports = {
  signupSchema,
  loginSchema,
  changePasswordSchema,
  updateProfileSchema,
  forgotPasswordSchema,
  verifyResetCodeSchema,
  resetPasswordSchema,
};
