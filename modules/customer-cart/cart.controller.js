"use strict";

const { CustomerCart, Product, ProductVariant, sequelize } = require("../../database/index");

// Products are restricted to the shop the request belongs to, so a foreign cart row
// (for example one written before the ownership check existed) can never leak data.
const cartInclude = (tenantId) => [
  {
    model: Product,
    attributes: ["id", "public_id", "name", "selling_price", "image_url", "tax_rate", "tax_included", "mrp"],
    where: { tenant_id: tenantId },
  },
  { model: ProductVariant, attributes: ["id", "variant_name", "selling_price", "mrp", "image_url"], required: false },
];

/** A cart may only reference an active product of this shop and one of its variants. */
async function validProduct(tenantId, productId, variantId = null) {
  const product = await Product.findOne({
    where: { id: productId, tenant_id: tenantId, is_active: 1 },
    attributes: ["id"],
  });
  if (!product) return false;
  if (!variantId) return true;
  const variant = await ProductVariant.findOne({
    where: { id: variantId, product_id: productId, tenant_id: tenantId },
    attributes: ["id"],
  });
  return !!variant;
}

const getCart = async (req, res, next) => {
  try {
    const items = await CustomerCart.findAll({
      where: { customer_id: req.user.id },
      include: cartInclude(req.tenantId),
      order: [["created_at", "DESC"]],
    });
    res.json({ success: true, data: items });
  } catch (err) { next(err); }
};

const addToCart = async (req, res, next) => {
  try {
    const { product_id, variant_id, quantity } = req.body;
    if (!(await validProduct(req.tenantId, product_id, variant_id || null))) {
      return res.status(404).json({ success: false, message: "Product not found" });
    }
    const [item, created] = await CustomerCart.findOrCreate({
      where: { customer_id: req.user.id, product_id, variant_id: variant_id || null },
      defaults: { customer_id: req.user.id, product_id, variant_id: variant_id || null, quantity },
    });
    if (!created) {
      item.quantity = Math.min(parseFloat(item.quantity) + quantity, 100);
      await item.save();
    }
    res.status(201).json({ success: true, data: item });
  } catch (err) { next(err); }
};

const updateCartItem = async (req, res, next) => {
  try {
    const item = await CustomerCart.findOne({ where: { id: req.params.id, customer_id: req.user.id } });
    if (!item) return res.status(404).json({ success: false, message: "Item not found" });
    item.quantity = req.body.quantity;
    await item.save();
    res.json({ success: true, data: item });
  } catch (err) { next(err); }
};

// Replaces the saved cart with the browser's cart (one row per product/variant)
const replaceCart = async (req, res, next) => {
  try {
    const merged = new Map();
    for (const i of req.body.items) {
      if (!(await validProduct(req.tenantId, i.product_id, i.variant_id || null))) {
        return res.status(404).json({ success: false, message: "A product in the cart was not found" });
      }
      const key = `${i.product_id}:${i.variant_id || ""}`;
      const prev = merged.get(key);
      merged.set(key, { ...i, quantity: Math.min((prev ? prev.quantity : 0) + i.quantity, 100) });
    }
    await sequelize.transaction(async (t) => {
      await CustomerCart.destroy({ where: { customer_id: req.user.id }, transaction: t });
      if (merged.size) {
        await CustomerCart.bulkCreate(
          [...merged.values()].map((i) => ({
            customer_id: req.user.id,
            product_id: i.product_id,
            variant_id: i.variant_id || null,
            quantity: i.quantity,
          })),
          { transaction: t },
        );
      }
    });
    return getCart(req, res, next);
  } catch (err) { next(err); }
};

const removeCartItem = async (req, res, next) => {
  try {
    await CustomerCart.destroy({ where: { id: req.params.id, customer_id: req.user.id } });
    res.json({ success: true, message: "Item removed" });
  } catch (err) { next(err); }
};

const clearCart = async (req, res, next) => {
  try {
    await CustomerCart.destroy({ where: { customer_id: req.user.id } });
    res.json({ success: true, message: "Cart cleared" });
  } catch (err) { next(err); }
};

module.exports = { getCart, addToCart, updateCartItem, replaceCart, removeCartItem, clearCart };
