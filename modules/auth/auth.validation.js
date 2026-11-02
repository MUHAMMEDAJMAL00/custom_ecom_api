const Joi = require("joi");

const loginSchema = Joi.object({
  username: Joi.string().trim().min(3).max(100).required().messages({
    "string.empty": "Username is required",
    "string.min": "Username must be at least 3 characters",
    "any.required": "Username is required",
  }),
  password: Joi.string().min(6).max(255).required().messages({
    "string.empty": "Password is required",
    "string.min": "Password must be at least 6 characters",
    "any.required": "Password is required",
  }),
});

const newPassword = Joi.string().min(8).max(255).required().messages({
  "string.empty": "New password is required",
  "string.min": "New password must be at least 8 characters",
  "any.required": "New password is required",
});

const confirmPassword = Joi.string().valid(Joi.ref("new_password")).required().messages({
  "any.only": "Passwords do not match",
  "any.required": "Please confirm your new password",
});

const changePasswordSchema = Joi.object({
  current_password: Joi.string().required().messages({
    "string.empty": "Current password is required",
    "any.required": "Current password is required",
  }),
  new_password: newPassword,
  confirm_password: confirmPassword,
});

const acceptInviteSchema = Joi.object({
  token: Joi.string().hex().length(64).required().messages({ "string.length": "Invalid invite link" }),
  new_password: newPassword,
  confirm_password: confirmPassword,
});

module.exports = { loginSchema, changePasswordSchema, acceptInviteSchema };
