"use strict";

// Everything a signed-in seller can see or change. Every query is scoped to the
// seller's own id — sellers never see other sellers' (or the platform's) data.

// Seller portal (not mounted yet). Raw queries below filter by seller_id, and a seller
// belongs to one tenant, so they stay inside it.
const { Op, QueryTypes } = require("sequelize");
const {
  Product, ProductInventory, StockMovement, SaleItem, Sale, SellerPayout, Category, Brand, sequelize,
} = require("../../database/index");
const productService = require("../products/products.service");
const AppError = require("../../utils/AppError");
const commission = require("./commission");

// Order statuses that count as real sales; cancelled/returned orders earn nothing
const COUNTED_STATUSES = ["completed", "pending", "confirmed", "processing", "shipped", "delivered", "partial_return"];
// Lines become payable once the order is completed/delivered. Partly returned orders
// stay payable: returns reduce the returned lines' seller_earning (returns.service).
const PAYABLE_STATUSES = ["completed", "delivered", "partial_return"];

const num = (v) => Math.round(parseFloat(v || 0) * 100) / 100;

async function ownProduct(sellerId, productId) {
  const product = await Product.findOne({ where: { id: productId, seller_id: sellerId } });
  if (!product) throw new AppError("Product not found", 404);
  return product;
}

async function dashboard(sellerId) {
  const [products] = await sequelize.query(
    "SELECT COUNT(*) total, SUM(is_active = 1) active FROM products WHERE seller_id = :sellerId",
    { replacements: { sellerId }, type: QueryTypes.SELECT },
  );
  const [sales] = await sequelize.query(
    `SELECT COUNT(DISTINCT si.sale_id) orders, COALESCE(SUM(si.quantity), 0) units,
            COALESCE(SUM(si.total_price), 0) gross, COALESCE(SUM(si.commission_amount), 0) commission,
            COALESCE(SUM(si.seller_earning), 0) earnings
       FROM sale_items si JOIN sales s ON s.id = si.sale_id AND s.deleted_at IS NULL
      WHERE si.seller_id = :sellerId AND s.status IN (:counted)`,
    { replacements: { sellerId, counted: COUNTED_STATUSES }, type: QueryTypes.SELECT },
  );
  const [settlement] = await sequelize.query(
    `SELECT
        COALESCE(SUM(CASE WHEN p.status = 'paid' THEN si.seller_earning END), 0) paid,
        COALESCE(SUM(CASE WHEN p.status = 'pending' THEN si.seller_earning END), 0) in_payout,
        COALESCE(SUM(CASE WHEN si.payout_id IS NULL AND s.status IN (:payable) THEN si.seller_earning END), 0) ready
       FROM sale_items si
       JOIN sales s ON s.id = si.sale_id AND s.deleted_at IS NULL
       LEFT JOIN seller_payouts p ON p.id = si.payout_id
      WHERE si.seller_id = :sellerId`,
    { replacements: { sellerId, payable: PAYABLE_STATUSES }, type: QueryTypes.SELECT },
  );
  const recent = await orders(sellerId, { page: 1, limit: 5 });

  return {
    products: { total: Number(products.total || 0), active: Number(products.active || 0) },
    sales: {
      orders: Number(sales.orders),
      units: num(sales.units),
      gross: num(sales.gross),
      commission: num(sales.commission),
      earnings: num(sales.earnings),
    },
    settlement: { paid: num(settlement.paid), in_payout: num(settlement.in_payout), ready_for_payout: num(settlement.ready) },
    recent_orders: recent.data,
    // Rate on new orders (past order lines keep the rate they were sold at)
    commission_rate: await commission.rateFor(await require("../../database/index").Seller.findByPk(sellerId, { attributes: ["commission_rate"] })),
  };
}

async function listProducts(sellerId, { page = 1, limit = 20, search, is_active } = {}) {
  const where = { seller_id: sellerId };
  if (search) where.name = { [Op.like]: `%${search}%` };
  if (is_active !== undefined && is_active !== "") where.is_active = parseInt(is_active, 10);
  const { count, rows } = await Product.findAndCountAll({
    where,
    include: [
      { model: Category, attributes: ["id", "name"] },
      { model: Brand, as: "BrandRef", attributes: ["id", "name"], required: false },
      { model: ProductInventory, attributes: ["quantity", "store_id"], required: false },
    ],
    distinct: true,
    order: [["created_at", "DESC"]],
    limit: parseInt(limit, 10),
    offset: (parseInt(page, 10) - 1) * parseInt(limit, 10),
  });
  return {
    total: count,
    page: parseInt(page, 10),
    limit: parseInt(limit, 10),
    total_pages: Math.ceil(count / limit),
    data: rows.map((p) => {
      const plain = p.get({ plain: true });
      plain.stock = (plain.ProductInventories || []).reduce((s, i) => s + parseFloat(i.quantity || 0), 0);
      return plain;
    }),
  };
}

async function getProduct(sellerId, productId) {
  await ownProduct(sellerId, productId);
  return productService.getProductById(productId);
}

async function createProduct(seller, data) {
  if (!seller.store_id) throw new AppError("Your seller account has no store assigned. Contact support.", 400);
  return productService.createProduct({ ...data, seller_id: seller.id, store_id: seller.store_id });
}

async function updateProduct(sellerId, productId, data, userId) {
  await ownProduct(sellerId, productId);
  const changes = { ...data };
  delete changes.seller_id;
  delete changes.store_id;
  return productService.updateProduct(productId, changes, userId);
}

async function deactivateProduct(sellerId, productId) {
  const product = await ownProduct(sellerId, productId);
  await product.update({ is_active: 0 });
  return { message: "Product deactivated" };
}

/** Sets the on-hand quantity for a seller product in the seller's store, with a stock movement. */
async function setStock(seller, productId, quantity) {
  await ownProduct(seller.id, productId);
  return sequelize.transaction(async (t) => {
    const [inventory] = await ProductInventory.findOrCreate({
      where: { product_id: productId, store_id: seller.store_id, variant_id: null },
      defaults: { quantity: 0, reserved_quantity: 0 },
      transaction: t,
      lock: t.LOCK.UPDATE,
    });
    const before = parseFloat(inventory.quantity);
    await inventory.update({ quantity }, { transaction: t });
    await StockMovement.create({
      product_id: productId,
      store_id: seller.store_id,
      movement_type: "adjustment",
      reference_type: "seller_stock",
      reference_id: seller.id,
      quantity_before: before,
      quantity_change: quantity - before,
      quantity_after: quantity,
      notes: `Stock set by seller ${seller.business_name}`,
    }, { transaction: t });
    return { product_id: Number(productId), quantity };
  });
}

/** Sale lines for the seller's products. Customer details are limited to name and city. */
async function orders(sellerId, { page = 1, limit = 20, status } = {}) {
  const saleWhere = {};
  if (status) saleWhere.status = status;
  const { count, rows } = await SaleItem.findAndCountAll({
    where: { seller_id: sellerId },
    include: [
      {
        model: Sale,
        where: saleWhere,
        attributes: ["id", "invoice_number", "sale_date", "status", "source"],
        include: [{ association: "Customer", attributes: ["name", "city"], required: false }],
      },
      { model: SellerPayout, as: "Payout", attributes: ["id", "payout_number", "status"], required: false },
    ],
    attributes: [
      "id", "sale_id", "product_id", "product_name", "quantity", "unit_price", "total_price",
      "commission_rate", "commission_amount", "seller_earning", "payout_id",
    ],
    order: [[Sale, "sale_date", "DESC"], ["id", "DESC"]],
    limit: parseInt(limit, 10),
    offset: (parseInt(page, 10) - 1) * parseInt(limit, 10),
  });
  return { total: count, page: parseInt(page, 10), limit: parseInt(limit, 10), total_pages: Math.ceil(count / limit), data: rows };
}

async function payouts(sellerId) {
  return SellerPayout.findAll({ where: { seller_id: sellerId }, order: [["created_at", "DESC"]] });
}

module.exports = {
  COUNTED_STATUSES, PAYABLE_STATUSES,
  dashboard, listProducts, getProduct, createProduct, updateProduct, deactivateProduct, setStock, orders, payouts,
};
