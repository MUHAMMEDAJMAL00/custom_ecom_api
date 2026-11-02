"use strict";

const Joi = require("joi");

const addItem = Joi.object({
  product_id: Joi.number().integer().positive().required(),
});

// Whole-wishlist replace, used by the storefront to keep the server copy in sync
const replaceWishlist = Joi.object({
  product_ids: Joi.array().items(Joi.number().integer().positive()).max(200).required(),
});

module.exports = { addItem, replaceWishlist };
