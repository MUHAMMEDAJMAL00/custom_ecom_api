"use strict";

const Joi = require("joi");

const quantity = Joi.number().integer().min(1).max(100);

const addItem = Joi.object({
  product_id: Joi.number().integer().positive().required(),
  variant_id: Joi.number().integer().positive().allow(null),
  quantity: quantity.default(1),
});

const updateItem = Joi.object({
  quantity: quantity.required(),
});

// Whole-cart replace, used by the storefront to keep the server copy in sync
const replaceCart = Joi.object({
  items: Joi.array().items(addItem).max(100).required(),
});

module.exports = { addItem, updateItem, replaceCart };
