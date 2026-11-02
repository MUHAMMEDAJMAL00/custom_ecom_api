const Joi = require("joi");

const username = Joi.string().trim().pattern(/^[A-Za-z0-9._-]+$/).min(3).max(50)
  .messages({ "string.pattern.base": "Username may contain letters, numbers, dot, underscore and hyphen" });

const createUser = Joi.object({
  name: Joi.string().trim().min(2).max(100).required(),
  username: username.required(),
  email: Joi.string().trim().email().max(100).allow("", null),
  phone: Joi.string().trim().max(20).allow("", null),
  password: Joi.string().min(8).max(255).required(),
  must_change_password: Joi.boolean().default(true),
  role_id: Joi.number().integer().positive().required(),
  store_ids: Joi.array().items(Joi.number().integer().positive()).max(100).default([]),
  primary_store_id: Joi.number().integer().positive(),
});

const updateUser = Joi.object({
  name: Joi.string().trim().min(2).max(100),
  username,
  email: Joi.string().trim().email().max(100).allow("", null),
  phone: Joi.string().trim().max(20).allow("", null),
  password: Joi.string().min(8).max(255),
  role_id: Joi.number().integer().positive(),
  is_active: Joi.number().valid(0, 1),
  store_ids: Joi.array().items(Joi.number().integer().positive()).max(100),
  primary_store_id: Joi.number().integer().positive(),
}).min(1);

const resetPassword = Joi.object({
  new_password: Joi.string().min(8).max(255).required(),
});

const assignStore = Joi.object({
  store_id: Joi.number().integer().positive().required(),
  is_primary: Joi.boolean().default(false),
});

module.exports = { resetPassword, assignStore, createUser, updateUser };
