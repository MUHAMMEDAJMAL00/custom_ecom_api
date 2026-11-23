"use strict";

const Joi = require("joi");

const text = (max) => Joi.string().trim().max(max).allow("", null);
// Internal path (/catalog/...), page anchor (#value), full web link, or a phone/email action
const link = Joi.string().trim().max(300).pattern(/^(\/|#|https?:\/\/|mailto:|tel:)/i).allow("", null)
  .messages({ "string.pattern.base": "Link must start with /, #, https://, mailto: or tel:" });

const updateSection = Joi.object({
  eyebrow: text(80),
  title: text(120),
  subtitle: text(200),
  highlight: text(120),
  cta_label: text(40),
  image_url: text(500),
  link_url: link,
  category_id: Joi.number().integer().positive().allow(null),
  sort_order: Joi.number().integer().min(0).max(100000),
  is_active: Joi.number().valid(0, 1),
}).min(1);

const itemFields = {
  eyebrow: text(80),
  title: Joi.string().trim().max(120),
  subtitle: text(200),
  icon: text(60),
  image_url: text(500),
  style: Joi.string().valid("round", "wide", "model").allow("", null),
  tint: Joi.string().trim().pattern(/^#[0-9a-fA-F]{3,8}$/).allow("", null)
    .messages({ "string.pattern.base": "Tint must be a colour like #fde3e3" }),
  link_url: link,
  category_id: Joi.number().integer().positive().allow(null),
  product_id: Joi.number().integer().positive().allow(null),
  sort_order: Joi.number().integer().min(0).max(100000),
  is_active: Joi.number().valid(0, 1),
};

const createItem = Joi.object({ ...itemFields, title: itemFields.title.required() });
const updateItem = Joi.object(itemFields).min(1);

module.exports = { updateSection, createItem, updateItem };
