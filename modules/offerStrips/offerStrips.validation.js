"use strict";

const Joi = require("joi");

const base = {
  icon: Joi.string().trim().max(60).allow("", null),
  badge: Joi.string().trim().max(20).allow("", null),
  title: Joi.string().trim().max(80),
  highlight: Joi.string().trim().max(80).allow("", null),
  note: Joi.string().trim().max(120).allow("", null),
  code: Joi.string().trim().max(50).allow("", null),
  sort_order: Joi.number().integer().min(0).max(100000),
  is_active: Joi.number().valid(0, 1),
};

const createOfferStrip = Joi.object({ ...base, title: base.title.required() });
const updateOfferStrip = Joi.object(base).min(1);

module.exports = { createOfferStrip, updateOfferStrip };
