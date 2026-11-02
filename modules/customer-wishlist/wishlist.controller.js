"use strict";

const { CustomerWishlist, Product, sequelize } = require("../../database/index");

// Products are restricted to the shop the request belongs to (defence in depth).
const wishlistInclude = (tenantId) => [
  {
    model: Product,
    attributes: ["id", "public_id", "name", "selling_price", "image_url", "tax_rate", "tax_included", "mrp"],
    where: { tenant_id: tenantId },
  },
];

/** A wishlist may only reference an active product of this shop. */
async function validProduct(tenantId, productId) {
  return !!(await Product.findOne({
    where: { id: productId, tenant_id: tenantId, is_active: 1 },
    attributes: ["id"],
  }));
}

const getWishlist = async (req, res, next) => {
  try {
    const items = await CustomerWishlist.findAll({
      where: { customer_id: req.user.id },
      include: wishlistInclude(req.tenantId),
      order: [["created_at", "DESC"]],
    });
    res.json({ success: true, data: items });
  } catch (err) { next(err); }
};

const addToWishlist = async (req, res, next) => {
  try {
    const { product_id } = req.body;
    if (!(await validProduct(req.tenantId, product_id))) {
      return res.status(404).json({ success: false, message: "Product not found" });
    }
    const [item] = await CustomerWishlist.findOrCreate({
      where: { customer_id: req.user.id, product_id },
      defaults: { customer_id: req.user.id, product_id },
    });
    res.status(201).json({ success: true, data: item });
  } catch (err) { next(err); }
};

// Replaces the saved wishlist with the browser's list of product ids
const replaceWishlist = async (req, res, next) => {
  try {
    const ids = [...new Set(req.body.product_ids)];
    for (const productId of ids) {
      if (!(await validProduct(req.tenantId, productId))) {
        return res.status(404).json({ success: false, message: "A product in the wishlist was not found" });
      }
    }
    await sequelize.transaction(async (t) => {
      await CustomerWishlist.destroy({ where: { customer_id: req.user.id }, transaction: t });
      if (ids.length) {
        await CustomerWishlist.bulkCreate(
          ids.map((product_id) => ({ customer_id: req.user.id, product_id })),
          { transaction: t },
        );
      }
    });
    return getWishlist(req, res, next);
  } catch (err) { next(err); }
};

const removeWishlistItem = async (req, res, next) => {
  try {
    await CustomerWishlist.destroy({ where: { id: req.params.id, customer_id: req.user.id } });
    res.json({ success: true, message: "Item removed" });
  } catch (err) { next(err); }
};

const removeWishlistProduct = async (req, res, next) => {
  try {
    await CustomerWishlist.destroy({ where: { product_id: req.params.productId, customer_id: req.user.id } });
    res.json({ success: true, message: "Item removed" });
  } catch (err) { next(err); }
};

const clearWishlist = async (req, res, next) => {
  try {
    await CustomerWishlist.destroy({ where: { customer_id: req.user.id } });
    res.json({ success: true, message: "Wishlist cleared" });
  } catch (err) { next(err); }
};

module.exports = { getWishlist, addToWishlist, replaceWishlist, removeWishlistItem, removeWishlistProduct, clearWishlist };
