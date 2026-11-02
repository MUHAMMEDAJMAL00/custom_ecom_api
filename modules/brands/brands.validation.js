"use strict";

const Joi = require("joi");

const base = {
  name: Joi.string().trim().max(100),
  slug: Joi.string().trim().max(120).pattern(/^[a-z0-9-]+$/).allow("", null),
  logo_url: Joi.string().max(2000).allow("", null),
  description: Joi.string().max(2000).allow("", null),
  sort_order: Joi.number().integer().min(0).max(100000),
  is_active: Joi.number().valid(0, 1),
};

const createBrand = Joi.object({ ...base, name: base.name.required() });
const updateBrand = Joi.object(base).min(1);

module.exports = { createBrand, updateBrand };
