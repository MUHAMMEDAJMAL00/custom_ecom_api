"use strict";

const Joi = require("joi");

// Only these fields can be set by the customer; customer_id always comes from the token
const fields = {
  name: Joi.string().trim().min(2).max(150),
  phone: Joi.string().trim().pattern(/^[0-9+\-\s]{7,20}$/)
    .messages({ "string.pattern.base": "Enter a valid phone number" }),
  address_type: Joi.string().trim().valid("Home", "Work", "Other"),
  full_address: Joi.string().trim().min(5).max(500),
  street: Joi.string().trim().max(200).allow("", null),
  city: Joi.string().trim().min(2).max(100),
  state: Joi.string().trim().min(2).max(100),
  country: Joi.string().trim().max(100),
  postal_code: Joi.string().trim().pattern(/^[0-9]{6}$/)
    .messages({ "string.pattern.base": "PIN code must be 6 digits" }),
  is_default: Joi.number().valid(0, 1),
};

const createAddress = Joi.object({
  ...fields,
  name: fields.name.required(),
  phone: fields.phone.required(),
  full_address: fields.full_address.required(),
  city: fields.city.required(),
  state: fields.state.required(),
  postal_code: fields.postal_code.required(),
  address_type: fields.address_type.default("Home"),
  country: fields.country.default("India"),
  is_default: fields.is_default.default(0),
});

const updateAddress = Joi.object(fields).min(1);

module.exports = { createAddress, updateAddress };
