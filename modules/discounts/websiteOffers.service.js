"use strict";

// Website → Offers is a view of the discounts table (one source of truth with the
// Discounts page). This module turns discounts into what the storefront shows and
// picks the auto-apply offer (no coupon code) a cart gets at checkout.

const { Op } = require("sequelize");
const { Discount, OfferProduct, Store, Sale } = require("../../database/index");
const { getAutoApplyDiscounts, attachTargets } = require("./discount.service");

/** Online customers belong to the first active store (see customer-auth getDefaultStore). */
const getOnlineStoreId = async () => {
  const store = await Store.findOne({ where: { is_active: 1 }, order: [["id", "ASC"]], attributes: ["id"] });
  return store ? store.id : null;
};

const money = (n) => `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const valueText = (value, type) => (type === "flat" ? `${money(value)} OFF` : `${Number(value || 0)}% OFF`);

/** Default storefront wording, used for any website field the admin left blank. */
const defaultText = (d, target) => {
  let title;
  switch (d.discount_type) {
    case "flat": title = valueText(d.discount_value, "flat"); break;
    case "percent": title = valueText(d.discount_value, "percent"); break;
    case "bogo": title = `Buy ${d.bogo_buy_qty || 1} Get ${d.bogo_get_qty || 1} Free`; break;
    case "free_item": title = "Free Gift"; break;
    case "bundle": title = `Bundle: ${valueText(d.discount_value, d.discount_value_type)}`; break;
    case "min_qty": title = `Buy ${d.min_qty || 1}+: ${valueText(d.discount_value, d.discount_value_type)}`; break;
    default: title = valueText(d.discount_value, d.discount_value_type);
  }
  const on = target && target.name ? `On ${target.name}` : target && target.type === "products" ? "On selected products" : null;
  const highlight = d.code ? `Code: ${d.code}` : on || "Applied automatically";
  const minOrder = parseFloat(d.min_order_amount) > 0 ? `On orders above ${money(d.min_order_amount)}` : null;
  const note = d.web_note || (d.code && on) || minOrder || d.description || d.name;
  return { title, highlight, note };
};

const liveWhere = () => {
  const now = new Date();
  return {
    is_active: 1,
    show_on_website: 1,
    [Op.and]: [
      { [Op.or]: [{ start_date: null }, { start_date: { [Op.lte]: now } }] },
      { [Op.or]: [{ end_date: null }, { end_date: { [Op.gte]: now } }] },
      { [Op.or]: [{ usage_limit: null }, { usage_count: { [Op.lt]: Discount.sequelize.col("usage_limit") } }] },
    ],
  };
};

/**
 * Active, currently valid discounts marked "show on website", in display order.
 * Each comes back with `product_ids` (internal, for matching) — strip it before sending.
 */
const loadLiveOffers = async () => {
  const store_id = await getOnlineStoreId();
  if (!store_id) return [];
  const rows = await Discount.findAll({
    where: { store_id, ...liveWhere() },
    include: [{ model: OfferProduct, as: "OfferProducts", attributes: ["product_id"], required: false }],
    order: [["web_sort_order", "ASC"], ["id", "ASC"]],
  });
  const plain = rows.map((r) => r.get({ plain: true }));
  await attachTargets(plain);
  return plain.map((d) => {
    const text = defaultText(d, d.target);
    // Assigned products (one or many); none = whole order / category
    const productIds = d.target.type === "product" ? [d.target.id]
      : d.target.type === "products" ? d.target.products.map((p) => p.id) : [];
    // Where a click on the offer leads: the product, the category, or the offer's own product list
    const target = d.target.type === "product"
      ? { type: "product", name: d.target.name, public_id: d.target.public_id }
      : d.target.type === "category"
        ? { type: "category", name: d.target.name, slug: d.target.slug }
        : { type: d.target.type === "products" ? "products" : "all" };
    return {
      public_id: d.public_id,
      icon: d.web_icon || "bi-tag",
      badge: d.web_badge || null,
      title: d.web_title || text.title,
      highlight: d.web_highlight || text.highlight,
      note: d.web_note || text.note,
      code: d.code || null,
      discount_type: d.discount_type,
      target,
      // internal: used by offersForProduct, never sent to the browser
      _match: {
        category_id: d.target.type === "category" ? d.target.id : null,
        product_ids: productIds,
      },
    };
  });
};

const publicShape = ({ _match, ...offer }) => offer;

/** Storefront offer strips (home, category and product pages). */
const listWebsiteOffers = async () => (await loadLiveOffers()).map(publicShape);

/** Offers that can apply to this product: whole-order offers, its category, or the product itself. */
const offersForProduct = async (product) => {
  const offers = await loadLiveOffers();
  return offers
    .filter(({ _match: m }) => {
      if (m.category_id) return m.category_id === product.category_id;
      if (m.product_ids.length) return m.product_ids.includes(product.id);
      return true;
    })
    .map(publicShape);
};

/**
 * A live offer by public_id with the product filter for its offer page:
 * { offer, filter: { product_ids } | { category_id } | {} (everything) }, or null.
 */
const findOfferPage = async (public_id) => {
  const offer = (await loadLiveOffers()).find((o) => o.public_id === public_id);
  if (!offer) return null;
  const m = offer._match;
  const filter = m.product_ids.length ? { product_ids: m.product_ids }
    : m.category_id ? { category_id: m.category_id }
      : {};
  return { offer: publicShape(offer), filter };
};

/**
 * Best auto-apply offer (no coupon code) for these priced checkout lines, or null.
 * One offer per order; per-customer limits are respected.
 */
const bestAutoOffer = async ({ store_id, customer_id, customer_group = "all", lines }) => {
  const cart_total = lines.reduce((s, l) => s + l.unit_price * l.quantity, 0);
  const results = await getAutoApplyDiscounts(store_id, {
    cart_total,
    customer_group,
    items: lines.map((l) => ({ product_id: l.product_id, category_id: l.category_id, quantity: l.quantity, unit_price: l.unit_price })),
  });
  const candidates = results.filter((r) => r.discount_amount > 0).sort((a, b) => b.discount_amount - a.discount_amount);
  for (const r of candidates) {
    const discount = await Discount.findByPk(r.discount_id, { attributes: ["id", "per_customer_limit"] });
    if (discount && discount.per_customer_limit != null && customer_id) {
      const used = await Sale.count({ where: { discount_id: discount.id, customer_id, status: { [Op.ne]: "cancelled" } } });
      if (used >= discount.per_customer_limit) continue;
    }
    return r;
  }
  return null;
};

module.exports = { getOnlineStoreId, listWebsiteOffers, offersForProduct, findOfferPage, bestAutoOffer };
