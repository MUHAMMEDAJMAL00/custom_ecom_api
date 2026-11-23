const Joi = require("joi");

const createReturn = Joi.object({
  sale_id: Joi.number().integer().required(),
  store_id: Joi.number().integer().optional(), // ignored: taken from the token
  customer_id: Joi.number().integer().allow(null), // ignored: taken from the sale
  return_reason: Joi.string().allow("", null),
  restocking_fee: Joi.number().precision(2).min(0).max(999999.99).default(0),
  refund_method: Joi.string()
    .valid("cash", "card", "upi", "bank", "credit", "loyalty_points")
    .required(),
  notes: Joi.string().allow("", null),
  items: Joi.array()
    .items(
      Joi.object({
        sale_item_id: Joi.number().integer().required(),
        // product/name/price come from the sale item; kept optional for older clients
        product_id: Joi.number().integer(),
        variant_id: Joi.number().integer().allow(null),
        product_name: Joi.string().allow("", null),
        quantity: Joi.number().precision(3).min(0.001).required(),
        unit_price: Joi.number().precision(2).min(0),
        restock: Joi.number().valid(0, 1).default(1),
      }),
    )
    .min(1)
    .required()
    // One return line per sale item: duplicate ids would bypass the quantity check
    // (and could refund/claw back more than the item earned).
    .unique((a, b) => a.sale_item_id === b.sale_item_id),
});

const approveRequest = Joi.object({
  refund_method: Joi.string().valid("original", "credit", "bank", "upi", "cash").required(),
  restocking_fee: Joi.number().precision(2).min(0).max(999999.99).default(0),
  restock: Joi.boolean().default(true),
  notes: Joi.string().max(1000).allow("", null),
});

const rejectRequest = Joi.object({
  reason: Joi.string().trim().min(3).max(500).required(),
});

module.exports = { createReturn, approveRequest, rejectRequest };
