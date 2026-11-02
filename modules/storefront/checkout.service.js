"use strict";

// Server-side pricing for storefront checkout. The browser only sends product ids,
// variant ids, quantities and an optional coupon code; every price, discount and total
// is resolved here so client-side values can never change what a customer is charged.

const { Op } = require("sequelize");
const { Product, ProductVariant, StoreProductPrice, Discount, Sale } = require("../../database/index");
const { calculateItem } = require("../sales/sales.service");
const { isPubliclyVisible } = require("../products/products.service");
const { validateDiscountCode } = require("../discounts/discount.service");
const { bestAutoOffer } = require("../discounts/websiteOffers.service");
const AppError = require("../../utils/AppError");

const round2 = (n) => Math.round(n * 100) / 100;

/** Resolves each requested item to its live product/variant price and tax. */
const priceLines = async (store_id, items) => {
  const lines = [];
  for (const item of items) {
    const product = await Product.findOne({
      where: { id: item.product_id, is_active: 1 },
      attributes: ["id", "name", "category_id", "seller_id", "selling_price", "tax_rate", "tax_included", "image_url"],
    });
    if (!product || !(await isPubliclyVisible({ ...product.get(), is_active: 1 }))) {
      throw new AppError(`Product ${item.product_id} is no longer available`, 400);
    }

    let variant = null;
    if (item.variant_id) {
      variant = await ProductVariant.findOne({
        where: { id: item.variant_id, product_id: product.id, is_active: 1 },
        attributes: ["id", "variant_name", "selling_price"],
      });
      if (!variant) throw new AppError(`The selected option for ${product.name} is no longer available`, 400);
    }

    let unit_price = parseFloat(product.selling_price);
    if (variant) {
      unit_price = parseFloat(variant.selling_price);
    } else {
      const storePrice = await StoreProductPrice.findOne({ where: { store_id, product_id: product.id } });
      if (storePrice) unit_price = parseFloat(storePrice.price);
    }

    const quantity = parseFloat(item.quantity);
    const tax_rate = parseFloat(product.tax_rate || 0);
    const { tax_amount, total_price, base_price } = calculateItem({
      unit_price,
      quantity,
      tax_rate,
      tax_included: product.tax_included,
    });

    lines.push({
      product_id: product.id,
      variant_id: variant ? variant.id : null,
      category_id: product.category_id,
      seller_id: product.seller_id || null,
      name: variant ? variant.variant_name : product.name,
      image_url: product.image_url,
      quantity,
      unit_price,
      tax_rate,
      tax_included: product.tax_included,
      base_price,
      tax_amount,
      line_total: total_price,
    });
  }
  return lines;
};

/** Validates a coupon for this customer and cart; returns the redemption or throws. */
const resolveCoupon = async ({ store_id, customer_id, code, lines }) => {
  const cart_total = lines.reduce((s, l) => s + l.unit_price * l.quantity, 0);
  const result = await validateDiscountCode({
    store_id,
    code,
    cart_total,
    customer_id,
    items: lines.map((l) => ({
      product_id: l.product_id,
      category_id: l.category_id,
      quantity: l.quantity,
      unit_price: l.unit_price,
    })),
  });

  if (!(result.discount_amount > 0)) {
    // e.g. free-item offers, which need a cashier to add the item at the counter
    throw new AppError("This coupon doesn't apply to the items in your cart", 400);
  }

  const discount = await Discount.findByPk(result.discount_id, { attributes: ["id", "per_customer_limit"] });
  if (discount && discount.per_customer_limit != null) {
    const used = await Sale.count({
      where: { discount_id: discount.id, customer_id, status: { [Op.ne]: "cancelled" } },
    });
    if (used >= discount.per_customer_limit) {
      throw new AppError("You have already used this coupon the maximum number of times", 400);
    }
  }

  return result;
};

/**
 * Prices a cart exactly as sales.service.createSale will record it:
 * total = round(Σ base − coupon + Σ tax + shipping).
 * One offer per order: the coupon the customer typed, otherwise the best auto offer
 * (a discount without a code, e.g. 10% off a product) that this cart qualifies for.
 */
const quote = async ({ customer, items, coupon_code }) => {
  if (!Array.isArray(items) || !items.length) throw new AppError("Your cart is empty", 400);

  const lines = await priceLines(customer.store_id, items);
  const subtotal = lines.reduce((s, l) => s + l.base_price, 0);
  const tax = lines.reduce((s, l) => s + l.tax_amount, 0);
  const shipping = 0;

  let coupon = null;
  let couponDiscount = 0;
  const code = (coupon_code || "").trim();
  if (code) {
    const redemption = await resolveCoupon({ store_id: customer.store_id, customer_id: customer.id, code, lines });
    couponDiscount = Math.min(redemption.discount_amount, subtotal);
    coupon = { discount_id: redemption.discount_id, code: redemption.code, name: redemption.name, discount: round2(couponDiscount), auto: false };
  } else {
    const offer = await bestAutoOffer({ store_id: customer.store_id, customer_id: customer.id, lines });
    if (offer) {
      couponDiscount = Math.min(offer.discount_amount, subtotal);
      coupon = { discount_id: offer.discount_id, code: null, name: offer.name, discount: round2(couponDiscount), auto: true };
    }
  }

  const raw = subtotal - couponDiscount + tax + shipping;
  const total = Math.round(raw);

  return {
    lines,
    subtotal: round2(subtotal),
    tax: round2(tax),
    shipping,
    coupon,
    discount: round2(couponDiscount),
    round_off: round2(total - raw),
    total,
  };
};

module.exports = { quote, priceLines };
