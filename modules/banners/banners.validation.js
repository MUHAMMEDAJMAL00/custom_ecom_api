"use strict";

const Joi = require("joi");

const base = {
  placement: Joi.string().trim().max(40),
  eyebrow: Joi.string().trim().max(80).allow("", null),
  title: Joi.string().trim().max(120),
  title_line2: Joi.string().trim().max(120).allow("", null),
  text: Joi.string().trim().max(255).allow("", null),
  cta_label: Joi.string().trim().max(60).allow("", null),
  script: Joi.string().trim().max(60).allow("", null),
  image_url: Joi.string().max(2000).allow("", null),
  products_image_url: Joi.string().max(2000).allow("", null),
  category_id: Joi.number().integer().positive().allow(null),
  link_url: Joi.string().trim().max(500).allow("", null),
  sort_order: Joi.number().integer().min(0).max(100000),
  is_active: Joi.number().valid(0, 1),
};

const createBanner = Joi.object({
  ...base,
  title: base.title.required(),
  placement: base.placement.default("home_hero"),
});

const updateBanner = Joi.object(base).min(1);

module.exports = { createBanner, updateBanner };
