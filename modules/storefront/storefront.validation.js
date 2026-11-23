"use strict";

const Joi = require("joi");

// Cart lines as the browser sends them. Price/tax fields are accepted for backward
// compatibility but ignored — checkout.service prices every line on the server.
const cartItems = Joi.array()
  .items(
    Joi.object({
      product_id: Joi.number().integer().required(),
      variant_id: Joi.number().integer().allow(null),
      quantity: Joi.number().integer().min(1).max(1000).required(),
      unit_price: Joi.number().precision(2).min(0),
      tax_rate: Joi.number().precision(2).min(0).max(100),
      tax_included: Joi.number().valid(0, 1),
      discount_type: Joi.string().valid("none", "flat", "percent"),
      discount_value: Joi.number().precision(2).min(0),
    }),
  )
  .min(1)
  .max(100)
  .required();

const couponCode = Joi.string().trim().max(50).allow("", null);

const checkoutQuote = Joi.object({
  items: cartItems,
  coupon_code: couponCode,
});

const razorpayOrder = Joi.object({
  items: cartItems,
  coupon_code: couponCode,
  currency: Joi.string().valid("INR").default("INR"),
  receipt: Joi.string().max(40).allow("", null),
});

const placeOrder = Joi.object({
  items: cartItems,
  coupon_code: couponCode,
  // Delivery address snapshot; required so every online order can be shipped
  shipping_address: Joi.object({
    name: Joi.string().trim().min(2).max(100).required(),
    phone: Joi.string().trim().pattern(/^[0-9+\-\s]{7,20}$/).required()
      .messages({ "string.pattern.base": "Enter a valid phone number for delivery" }),
    address: Joi.string().trim().min(5).max(500).required(),
    city: Joi.string().trim().min(2).max(100).required(),
    state: Joi.string().trim().min(2).max(100).required(),
    postal_code: Joi.string().trim().pattern(/^[0-9]{6}$/).required()
      .messages({ "string.pattern.base": "PIN code must be 6 digits" }),
    country: Joi.string().trim().max(60).allow("", null).default("India"),
  }).required(),
  // Customers can only pay on delivery or online through Razorpay
  payment_method: Joi.string().valid("online", "cod").default("cod"),
  razorpay_payment_id: Joi.string().max(64).allow("", null),
  razorpay_order_id: Joi.string().max(64).allow("", null),
  razorpay_signature: Joi.string().max(256).allow("", null),
  notes: Joi.string().max(1000).allow("", null),
});

const cancelOrder = Joi.object({
  reason: Joi.string().trim().max(500).allow("", null),
});

const sameReturnLine = (a, b) => {
  if (a.sale_item_id != null || b.sale_item_id != null) {
    return a.sale_item_id != null && a.sale_item_id === b.sale_item_id;
  }
  return a.product_id === b.product_id && (a.variant_id ?? null) === (b.variant_id ?? null);
};

const createReturn = Joi.object({
  order_id: Joi.string().trim().max(64).required(), // order public_id
  items: Joi.array()
    .items(
      Joi.object({
        sale_item_id: Joi.number().integer(),
        product_id: Joi.number().integer(),
        variant_id: Joi.number().integer().allow(null),
        quantity: Joi.number().precision(3).min(0.001).required(),
        reason: Joi.string().max(500).allow("", null),
      }).or("sale_item_id", "product_id"),
    )
    .min(1)
    .required()
    // A customer may not send the same line twice to exceed the returnable quantity.
    .unique(sameReturnLine),
  notes: Joi.string().allow("", null).max(1000),
});

const newsletter = Joi.object({
  email: Joi.string().trim().lowercase().email().max(150).required(),
});

module.exports = { checkoutQuote, razorpayOrder, placeOrder, cancelOrder, createReturn, newsletter };
