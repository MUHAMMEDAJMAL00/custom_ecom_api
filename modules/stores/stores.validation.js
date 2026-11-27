const Joi = require("joi");

const createStore = Joi.object({
  name: Joi.string().max(150).required(),
  code: Joi.string().trim().uppercase().max(20).required(),
  address: Joi.string().allow("", null),
  phone: Joi.string().max(20).allow("", null),
  email: Joi.string().email().max(100).allow("", null),
  gstin: Joi.string().trim().uppercase().pattern(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/).allow("", null)
    .messages({ "string.pattern.base": "GSTIN must be a valid 15-character GSTIN" }),
  currency: Joi.string().max(10).default("INR"),
  timezone: Joi.string().max(50).default("Asia/Kolkata"),
  allow_negative_stock: Joi.number().valid(0, 1).default(0),
});

const updateStore = Joi.object({
  name: Joi.string().max(150),
  address: Joi.string().allow("", null),
  phone: Joi.string().max(20).allow("", null),
  email: Joi.string().email().max(100).allow("", null),
  gstin: Joi.string().trim().uppercase().pattern(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/).allow("", null)
    .messages({ "string.pattern.base": "GSTIN must be a valid 15-character GSTIN" }),
  currency: Joi.string().max(10),
  timezone: Joi.string().max(50),
  is_active: Joi.number().valid(0, 1),
  allow_negative_stock: Joi.number().valid(0, 1),
});

module.exports = { createStore, updateStore };
