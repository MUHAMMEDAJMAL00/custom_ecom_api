const Joi = require("joi");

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
  password: Joi.string().min(6).max(128).required().messages({
    "string.empty": "Password is required",
    "string.min": "Password must be at least 6 characters",
    "any.required": "Password is required",
  }),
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
  password: Joi.string().min(6).required().messages({
    "string.empty": "Password is required",
    "string.min": "Password must be at least 6 characters",
    "any.required": "Password is required",
  }),
});

const changePasswordSchema = Joi.object({
  current_password: Joi.string().min(6).required().messages({
    "string.empty": "Current password is required",
    "any.required": "Current password is required",
  }),
  new_password: Joi.string().min(6).max(128).required().messages({
    "string.empty": "New password is required",
    "string.min": "New password must be at least 6 characters",
    "any.required": "New password is required",
  }),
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
  password: Joi.string().min(6).max(128).required().messages({
    "string.min": "Password must be at least 6 characters",
    "any.required": "Password is required",
  }),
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
