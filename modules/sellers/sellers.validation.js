"use strict";

const Joi = require("joi");

const phone = Joi.string().trim().pattern(/^[0-9+\-\s()]{10,20}$/).messages({
  "string.pattern.base": "Enter a valid mobile number",
});
const gst = Joi.string().trim().uppercase().pattern(/^[0-9A-Z]{15}$/).allow("", null).messages({
  "string.pattern.base": "GSTIN must be 15 letters/digits",
});
const pan = Joi.string().trim().uppercase().pattern(/^[A-Z]{5}[0-9]{4}[A-Z]$/).allow("", null).messages({
  "string.pattern.base": "Enter a valid PAN (e.g. ABCDE1234F)",
});
const ifsc = Joi.string().trim().uppercase().pattern(/^[A-Z]{4}0[A-Z0-9]{6}$/).allow("", null).messages({
  "string.pattern.base": "Enter a valid IFSC code",
});

const profileFields = {
  business_name: Joi.string().trim().min(2).max(150),
  owner_name: Joi.string().trim().min(2).max(150),
  phone,
  gst_number: gst,
  pan_number: pan,
  address: Joi.string().trim().max(500).allow("", null),
  city: Joi.string().trim().max(100).allow("", null),
  state: Joi.string().trim().max(100).allow("", null),
  postal_code: Joi.string().trim().max(20).allow("", null),
  bank_account_name: Joi.string().trim().max(150).allow("", null),
  bank_account_number: Joi.string().trim().pattern(/^\d{6,20}$/).allow("", null).messages({
    "string.pattern.base": "Bank account number must be 6–20 digits",
  }),
  bank_ifsc: ifsc,
  upi_id: Joi.string().trim().max(100).pattern(/^[\w.-]+@[\w.-]+$/).allow("", null).messages({
    "string.pattern.base": "Enter a valid UPI ID (e.g. name@bank)",
  }),
};

const signup = Joi.object({
  ...profileFields,
  business_name: profileFields.business_name.required(),
  owner_name: profileFields.owner_name.required(),
  phone: phone.required(),
  email: Joi.string().trim().lowercase().email().max(150).required(),
  password: Joi.string().min(8).max(128).required().messages({ "string.min": "Password must be at least 8 characters" }),
  confirm_password: Joi.string().valid(Joi.ref("password")).required().messages({ "any.only": "Passwords do not match" }),
});

const login = Joi.object({
  email: Joi.string().trim().lowercase().email().required(),
  password: Joi.string().required(),
});

// Sellers may edit contact/bank details; business identity changes go through admin
const updateProfile = Joi.object({
  phone,
  address: profileFields.address,
  city: profileFields.city,
  state: profileFields.state,
  postal_code: profileFields.postal_code,
  bank_account_name: profileFields.bank_account_name,
  bank_account_number: profileFields.bank_account_number,
  bank_ifsc: profileFields.bank_ifsc,
  upi_id: profileFields.upi_id,
  // Required when any payout (bank/UPI) detail changes
  current_password: Joi.string().max(128),
}).min(1);

const changePassword = Joi.object({
  current_password: Joi.string().required(),
  new_password: Joi.string().min(8).max(128).required(),
  confirm_password: Joi.string().valid(Joi.ref("new_password")).required().messages({ "any.only": "Passwords do not match" }),
});

// Seller-owned product: catalogue fields only — store, seller and status are set by the server
const sellerProduct = Joi.object({
  name: Joi.string().trim().max(200).required(),
  sku: Joi.string().trim().max(100).pattern(/^[A-Z0-9_-]+$/i).required(),
  category_id: Joi.number().integer().allow(null),
  brand_id: Joi.number().integer().allow(null),
  description: Joi.string().max(5000).allow("", null),
  unit_value: Joi.string().max(20).allow("", null),
  selling_price: Joi.number().precision(2).min(1).required(),
  mrp: Joi.number().precision(2).min(0).allow(null),
  purchase_price: Joi.number().precision(2).min(0).default(0),
  tax_rate: Joi.number().precision(2).min(0).max(28).default(18),
  tax_included: Joi.number().valid(0, 1).default(1),
  hsn_code: Joi.string().max(20).allow("", null),
  image_url: Joi.string().max(2000).allow("", null),
  is_active: Joi.number().valid(0, 1),
});
// Edits change only the fields sent: no defaults (they would overwrite tax/cost data),
// and the cost price is never changed from the seller form.
const sellerProductUpdate = Joi.object({
  name: Joi.string().trim().max(200),
  sku: Joi.string().trim().max(100).pattern(/^[A-Z0-9_-]+$/i),
  category_id: Joi.number().integer().allow(null),
  brand_id: Joi.number().integer().allow(null),
  description: Joi.string().max(5000).allow("", null),
  unit_value: Joi.string().max(20).allow("", null),
  selling_price: Joi.number().precision(2).min(1),
  mrp: Joi.number().precision(2).min(0).allow(null),
  tax_rate: Joi.number().precision(2).min(0).max(28),
  tax_included: Joi.number().valid(0, 1),
  hsn_code: Joi.string().max(20).allow("", null),
  image_url: Joi.string().max(2000).allow("", null),
  is_active: Joi.number().valid(0, 1),
}).min(1);

const setStock = Joi.object({ quantity: Joi.number().integer().min(0).max(1000000).required() });

// Admin
const adminUpdate = Joi.object({
  ...profileFields,
  commission_rate: Joi.number().precision(2).min(0).max(100).allow(null),
  store_id: Joi.number().integer().allow(null),
}).min(1);
const reject = Joi.object({ reason: Joi.string().trim().min(3).max(1000).required() });
const suspend = Joi.object({ reason: Joi.string().trim().max(1000).allow("", null) });
const createPayout = Joi.object({
  period_to: Joi.date().iso().max("now").required(),
  notes: Joi.string().max(1000).allow("", null),
});
const markPaid = Joi.object({
  payment_method: Joi.string().valid("bank_transfer", "upi", "cheque", "cash").required(),
  payment_reference: Joi.string().trim().max(100).allow("", null),
  notes: Joi.string().max(1000).allow("", null),
});

module.exports = {
  signup, login, updateProfile, changePassword,
  sellerProduct, sellerProductUpdate, setStock,
  adminUpdate, reject, suspend, createPayout, markPaid,
};
