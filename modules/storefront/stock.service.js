"use strict";

// What the storefront shows as "in stock". One rule, shared with checkout, so a product
// that can be added to the cart can also be ordered:
// - the shop's online store is its first active store (where customers sign up);
// - a store that allows backorders (allow_negative_stock) is never out of stock;
// - service products are never out of stock;
// - otherwise stock is the product's (or variant's) inventory at that store; no row = 0.

const { Op } = require("sequelize");
const { Product, ProductInventory, Store } = require("../../database/index");
const { currentTenantId } = require("../../utils/tenantContext");

/** The online store of the current shop, or null when it has none. */
async function onlineStore() {
  return Store.findOne({
    where: { tenant_id: currentTenantId(), is_active: 1 },
    order: [["id", "ASC"]],
    attributes: ["id", "allow_negative_stock"],
  });
}

/**
 * Stock lookup for some products at a store.
 * Returns { available(productId, variantId) → number | Infinity }.
 */
async function stockFor(productIds, store) {
  const ids = [...new Set(productIds.filter(Boolean))];
  if (!store || store.allow_negative_stock || !ids.length) return { available: () => Infinity, anyVariant: () => Infinity };
  const [services, rows] = await Promise.all([
    Product.findAll({ where: { id: ids, is_service: { [Op.eq]: 1 } }, attributes: ["id"] }),
    ProductInventory.findAll({ where: { product_id: ids, store_id: store.id }, attributes: ["product_id", "variant_id", "quantity"] }),
  ]);
  const unlimited = new Set(services.map((p) => p.id));
  const qty = new Map();
  const variantStock = new Map(); // product id → stock across all its variants
  for (const r of rows) {
    const key = `${r.product_id}:${r.variant_id || 0}`;
    const q = parseFloat(r.quantity || 0);
    qty.set(key, (qty.get(key) || 0) + q);
    if (r.variant_id && q > 0) variantStock.set(r.product_id, (variantStock.get(r.product_id) || 0) + q);
  }
  return {
    available: (productId, variantId) =>
      unlimited.has(productId) ? Infinity : qty.get(`${productId}:${variantId || 0}`) || 0,
    anyVariant: (productId) => (unlimited.has(productId) ? Infinity : variantStock.get(productId) || 0),
  };
}

/**
 * Sets in_stock on each public product (plain object) and on each of its variants.
 * A product with variants is in stock when any variant is. Mutates and returns the list.
 */
async function attachStock(products) {
  const list = products.filter(Boolean);
  if (!list.length) return products;
  const stock = await stockFor(list.map((p) => p.id), await onlineStore());
  for (const p of list) {
    if (Array.isArray(p.variants) && p.variants.length) {
      for (const v of p.variants) v.in_stock = stock.available(p.id, v.id) > 0;
      p.in_stock = p.variants.some((v) => v.in_stock);
    } else {
      // Variants not loaded (home sections): any stocked variant counts
      p.in_stock = stock.available(p.id, null) > 0 || stock.anyVariant(p.id) > 0;
    }
  }
  return products;
}

module.exports = { onlineStore, stockFor, attachStock };
