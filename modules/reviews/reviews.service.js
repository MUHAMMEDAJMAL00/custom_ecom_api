"use strict";

const { Op, fn, col } = require("sequelize");
const {
  ProductReview, ReviewHelpfulVote, Product, Customer, Sale, SaleItem, sequelize,
} = require("../../database/index");
const AppError = require("../../utils/AppError");
const { currentTenantId } = require("../../utils/tenantContext");

// Orders in these states mean the customer has the product
const RECEIVED_STATUSES = ["delivered", "completed", "partial_return", "returned"];

/** "Priya Sharma" → "Priya S." (reviews never show a full name). */
const displayName = (name) => {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "Verified Customer";
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.` : parts[0];
};

const publicReview = (r, votedIds = new Set(), customerId = null) => ({
  id: r.id,
  rating: r.rating,
  title: r.title,
  body: r.body,
  images: r.images || [],
  is_verified: !!r.is_verified,
  helpful_count: r.helpful_count,
  voted_helpful: votedIds.has(r.id),
  mine: customerId != null && r.customer_id === customerId,
  author: displayName(r.Customer?.name),
  created_at: r.created_at || r.createdAt,
  updated_at: r.updated_at || r.updatedAt,
});

/** Online order (received) in which this customer bought the product, if any. */
const purchaseOf = async (customerId, productId) => {
  const line = await SaleItem.findOne({
    where: { product_id: productId },
    include: [{
      model: Sale,
      attributes: ["id"],
      where: { customer_id: customerId, source: "online", status: RECEIVED_STATUSES },
    }],
    attributes: ["id", "sale_id"],
    order: [["id", "DESC"]],
  });
  return line ? line.sale_id : null;
};

/** Recomputes the published rating totals stored on the product (used by product lists). */
const refreshProductRating = async (productId, t) => {
  const [row] = await ProductReview.findAll({
    where: { product_id: productId, status: "published" },
    attributes: [[fn("AVG", col("rating")), "avg"], [fn("COUNT", col("id")), "count"]],
    raw: true,
    transaction: t,
  });
  await Product.update(
    { rating_avg: Math.round((parseFloat(row?.avg) || 0) * 100) / 100, rating_count: parseInt(row?.count, 10) || 0 },
    // hooks:false skips the tenant scope hook, so the tenant is filtered here
    { where: { id: productId, tenant_id: currentTenantId() }, transaction: t, hooks: false },
  );
};

// ─── Storefront ───────────────────────────────────────────────────────────────

const SORTS = {
  helpful: [["helpful_count", "DESC"], ["created_at", "DESC"]],
  newest: [["created_at", "DESC"]],
  highest: [["rating", "DESC"], ["created_at", "DESC"]],
  lowest: [["rating", "ASC"], ["created_at", "DESC"]],
};

/** Summary (average, counts per star) and one page of published reviews. */
const listForProduct = async (productId, { page = 1, limit = 10, sort = "helpful", rating, photos } = {}, customerId = null) => {
  const base = { product_id: productId, status: "published" };
  const counts = await ProductReview.findAll({
    where: base,
    attributes: ["rating", [fn("COUNT", col("id")), "n"]],
    group: ["rating"],
    raw: true,
  });
  const distribution = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  let total = 0;
  let sum = 0;
  for (const c of counts) {
    const n = parseInt(c.n, 10);
    distribution[c.rating] = n;
    total += n;
    sum += n * c.rating;
  }
  const [withText, withPhotos] = await Promise.all([
    ProductReview.count({ where: { ...base, body: { [Op.ne]: null } } }),
    ProductReview.count({ where: { ...base, images: { [Op.ne]: null } } }),
  ]);

  const where = { ...base };
  if (rating) where.rating = parseInt(rating, 10);
  if (photos === "1" || photos === true) where.images = { [Op.ne]: null };
  const size = Math.min(Math.max(parseInt(limit, 10) || 10, 1), 50);
  const pageNum = Math.max(parseInt(page, 10) || 1, 1);
  const { count, rows } = await ProductReview.findAndCountAll({
    where,
    include: [{ model: Customer, attributes: ["name"] }],
    order: SORTS[sort] || SORTS.helpful,
    limit: size,
    offset: (pageNum - 1) * size,
  });

  let voted = new Set();
  if (customerId && rows.length) {
    const votes = await ReviewHelpfulVote.findAll({
      where: { customer_id: customerId, review_id: rows.map((r) => r.id) },
      attributes: ["review_id"],
      raw: true,
    });
    voted = new Set(votes.map((v) => v.review_id));
  }

  return {
    summary: {
      average: total ? Math.round((sum / total) * 10) / 10 : 0,
      ratings: total,
      reviews: withText,
      with_photos: withPhotos,
      distribution,
    },
    total: count,
    page: pageNum,
    total_pages: Math.ceil(count / size),
    data: rows.map((r) => publicReview(r, voted, customerId)),
  };
};

/** Whether this customer can review the product, and their existing review. */
const eligibility = async (customerId, productId) => {
  const [saleId, mine] = await Promise.all([
    purchaseOf(customerId, productId),
    ProductReview.findOne({ where: { product_id: productId, customer_id: customerId }, include: [{ model: Customer, attributes: ["name"] }] }),
  ]);
  return {
    can_review: !!saleId,
    verified_buyer: !!saleId,
    review: mine ? { ...publicReview(mine, new Set(), customerId), status: mine.status } : null,
  };
};

/** Creates or updates the customer's review. Only customers who received the product can review. */
const upsertReview = async (customerId, productId, { rating, title, body, images }) => {
  const product = await Product.findOne({ where: { id: productId, is_active: 1 }, attributes: ["id"] });
  if (!product) throw new AppError("Product not found", 404);
  const saleId = await purchaseOf(customerId, productId);
  if (!saleId) throw new AppError("You can review products once your order has been delivered", 403);

  return sequelize.transaction(async (t) => {
    const existing = await ProductReview.findOne({ where: { product_id: productId, customer_id: customerId }, transaction: t, lock: t.LOCK.UPDATE });
    const fields = { rating, title: title || null, body: body || null, images: images || [], sale_id: saleId, is_verified: 1 };
    let review;
    if (existing) {
      // An edited review that an admin hid stays hidden
      review = await existing.update(fields, { transaction: t });
    } else {
      review = await ProductReview.create({ ...fields, product_id: productId, customer_id: customerId, status: "published" }, { transaction: t });
    }
    await refreshProductRating(productId, t);
    return review;
  });
};

const deleteOwnReview = async (customerId, productId) => {
  return sequelize.transaction(async (t) => {
    const n = await ProductReview.destroy({ where: { product_id: productId, customer_id: customerId }, transaction: t });
    if (!n) throw new AppError("Review not found", 404);
    await refreshProductRating(productId, t);
    return { message: "Review deleted" };
  });
};

/** Marks a review helpful (or takes the vote back). Customers can't vote on their own review. */
const toggleHelpful = async (customerId, reviewId) => {
  return sequelize.transaction(async (t) => {
    const review = await ProductReview.findOne({ where: { id: reviewId, status: "published" }, transaction: t, lock: t.LOCK.UPDATE });
    if (!review) throw new AppError("Review not found", 404);
    if (review.customer_id === customerId) throw new AppError("You can't vote on your own review", 400);
    const removed = await ReviewHelpfulVote.destroy({ where: { review_id: reviewId, customer_id: customerId }, transaction: t });
    if (!removed) await ReviewHelpfulVote.create({ review_id: reviewId, customer_id: customerId }, { transaction: t });
    const helpful_count = await ReviewHelpfulVote.count({ where: { review_id: reviewId }, transaction: t });
    await review.update({ helpful_count }, { transaction: t });
    return { helpful_count, voted_helpful: !removed };
  });
};

/**
 * Products the customer has received but not reviewed yet (newest delivery first),
 * used for the "How was it?" review prompt. Only orders from the last 90 days.
 */
const pendingForCustomer = async (customerId, limit = 6) => {
  const since = new Date(Date.now() - 90 * 86400_000);
  const lines = await SaleItem.findAll({
    attributes: ["product_id", "product_name", "sale_id"],
    include: [
      {
        model: Sale,
        attributes: ["id", "invoice_number", "sale_date"],
        where: { customer_id: customerId, source: "online", status: RECEIVED_STATUSES, sale_date: { [Op.gte]: since } },
      },
      { model: Product, attributes: ["id", "public_id", "name", "image_url", "is_active"], required: true, where: { is_active: 1 } },
    ],
    order: [[Sale, "sale_date", "DESC"]],
  });
  const reviewed = new Set((await ProductReview.findAll({
    where: { customer_id: customerId, product_id: [...new Set(lines.map((l) => l.product_id))] },
    attributes: ["product_id"],
    raw: true,
  })).map((r) => r.product_id));

  const seen = new Set();
  const out = [];
  for (const l of lines) {
    if (reviewed.has(l.product_id) || seen.has(l.product_id)) continue;
    seen.add(l.product_id);
    out.push({
      product_id: l.product_id,
      public_id: l.Product?.public_id,
      name: l.Product?.name || l.product_name,
      image_url: l.Product?.image_url || null,
      order_number: l.Sale?.invoice_number,
      ordered_at: l.Sale?.sale_date,
    });
    if (out.length >= limit) break;
  }
  return out;
};

// ─── Admin ────────────────────────────────────────────────────────────────────

const adminList = async ({ page = 1, limit = 20, status, rating, search, product_id } = {}) => {
  const where = {};
  if (status) where.status = status;
  if (rating) where.rating = parseInt(rating, 10);
  if (product_id) where.product_id = parseInt(product_id, 10);
  if (search) {
    where[Op.or] = [
      { title: { [Op.like]: `%${search}%` } },
      { body: { [Op.like]: `%${search}%` } },
      { "$Product.name$": { [Op.like]: `%${search}%` } },
      { "$Customer.name$": { [Op.like]: `%${search}%` } },
    ];
  }
  const size = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 100);
  const pageNum = Math.max(parseInt(page, 10) || 1, 1);
  const { count, rows } = await ProductReview.findAndCountAll({
    where,
    include: [
      { model: Product, attributes: ["id", "public_id", "name", "image_url"] },
      { model: Customer, attributes: ["id", "name", "email", "phone"] },
    ],
    order: [["created_at", "DESC"]],
    limit: size,
    offset: (pageNum - 1) * size,
    subQuery: false,
  });
  const [published, hidden] = await Promise.all([
    ProductReview.count({ where: { status: "published" } }),
    ProductReview.count({ where: { status: "hidden" } }),
  ]);
  return { total: count, page: pageNum, limit: size, total_pages: Math.ceil(count / size), counts: { published, hidden }, data: rows };
};

const setStatus = async (id, status) => {
  return sequelize.transaction(async (t) => {
    const review = await ProductReview.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!review) throw new AppError("Review not found", 404);
    await review.update({ status }, { transaction: t });
    await refreshProductRating(review.product_id, t);
    return review;
  });
};

const adminDelete = async (id) => {
  return sequelize.transaction(async (t) => {
    const review = await ProductReview.findByPk(id, { transaction: t });
    if (!review) throw new AppError("Review not found", 404);
    await ReviewHelpfulVote.destroy({ where: { review_id: id }, transaction: t });
    await review.destroy({ transaction: t });
    await refreshProductRating(review.product_id, t);
    return { message: "Review deleted" };
  });
};

module.exports = {
  listForProduct, eligibility, upsertReview, deleteOwnReview, toggleHelpful, pendingForCustomer,
  adminList, setStatus, adminDelete, refreshProductRating,
};
