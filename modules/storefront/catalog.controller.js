"use strict";
const { currentShopName, currentTenantId } = require("../../utils/tenantContext");

const categoryService = require("../categories/categories.service");
const productService = require("../products/products.service");
const salesService = require("../sales/sales.service");
const checkoutService = require("./checkout.service");
const brandsService = require("../brands/brands.service");
const bannersService = require("../banners/banners.service");
const websiteOffers = require("../discounts/websiteOffers.service");
const orderNotifications = require("../order-notifications/order-notifications.service");
const returnsService = require("../returns/returns.service");
const {
  Customer,
  Store,
  Sale,
  SaleItem,
  SalePayment,
  ProductVariant,
  User,
  Role,
  Discount,
  NewsletterSubscriber,
  Category,
  Product,
} = require("../../database/index");
const { Op } = require("sequelize");
const AppError = require("../../utils/AppError");
const paymentService = require("../payment/payment.service");
const stockService = require("./stock.service");
const { parsePublicRef } = require("../../utils/publicId");

// Public list endpoints never return more than this many rows per page
const MAX_PAGE_SIZE = 100;
const pageSize = (limit) => Math.min(Math.max(parseInt(limit, 10) || 20, 1), MAX_PAGE_SIZE);

// Variant fields safe to show shoppers (no cost price)
const PUBLIC_VARIANT_FIELDS = ["id", "product_id", "variant_name", "selling_price", "mrp", "quantity", "unit", "sku", "image_url"];

// Order lines carry their product's public_id so the storefront can link to it
const ORDER_INCLUDE = [
  { model: SaleItem, as: "items", required: false, include: [{ model: Product, attributes: ["id", "public_id"], required: false }] },
  { model: SalePayment, as: "payments", required: false },
];

// The storefront addresses categories by slug and products/orders by public_id, never by numeric id.
const findActiveCategoryId = async (slug) => {
  const category = slug ? await Category.findOne({ where: { slug: String(slug).trim(), is_active: 1 }, attributes: ["id"] }) : null;
  return category ? category.id : null;
};

const findMyOrder = (req, attributes) =>
  Sale.findOne({
    where: { public_id: parsePublicRef(req.params.id) || "", customer_id: req.user.id, source: "online" },
    ...(attributes ? { attributes } : { include: ORDER_INCLUDE }),
  });

// ─── Categories (public) ──────────────────────────────────────────────────────
const getCategories = async (req, res, next) => {
  try {
    const { page, limit = 20, search } = req.query;
    // parent: slug of the parent category
    let parent_id;
    if (req.query.parent) {
      parent_id = await findActiveCategoryId(req.query.parent);
      if (!parent_id) return res.json({ success: true, data: [] });
    }
    const result = await categoryService.getAllCategories({
      page, limit, search, parent_id,
      is_active: 1,
      filterByStore: false,
    });
    if (Array.isArray(result)) {
      res.json({ success: true, data: result });
    } else {
      res.json({ success: true, ...result });
    }
  } catch (err) { next(err); }
};

const getCategory = async (req, res, next) => {
  try {
    const id = await findActiveCategoryId(req.params.slug);
    if (!id) return res.status(404).json({ success: false, message: "Category not found" });
    const category = await categoryService.getCategoryById(id);
    if (!category.is_active) {
      return res.status(404).json({ success: false, message: "Category not found" });
    }
    res.json({ success: true, data: category });
  } catch (err) { next(err); }
};

// ─── Brands (public) ─────────────────────────────────────────────────────────
const getBrands = async (req, res, next) => {
  try {
    res.json({ success: true, data: await brandsService.getActiveBrands() });
  } catch (err) { next(err); }
};

const getBrand = async (req, res, next) => {
  try {
    const brand = await brandsService.findActiveByIdOrSlug(req.params.idOrSlug);
    if (!brand) return res.status(404).json({ success: false, message: "Brand not found" });
    res.json({ success: true, data: brand });
  } catch (err) { next(err); }
};

// ─── Banners (public) ────────────────────────────────────────────────────────
/** Active home-page hero slides, managed in the admin app (website banners). */
const getBanners = async (req, res, next) => {
  try {
    const placement = req.query.placement || "home_hero";
    res.json({ success: true, data: await bannersService.getActiveBanners(placement) });
  } catch (err) { next(err); }
};

// ─── Website offers (public) ─────────────────────────────────────────────────
/** Active, currently valid discounts marked "show on website" (Discounts / Website → Offers). */
const getOfferStrips = async (req, res, next) => {
  try {
    res.json({ success: true, data: await websiteOffers.listWebsiteOffers() });
  } catch (err) { next(err); }
};

// ─── Home page sections (public) ─────────────────────────────────────────────
/** Admin-managed home page copy and cards, keyed by section (deals, packs, luxe, ...). */
const getHomeSections = async (req, res, next) => {
  try {
    res.json({ success: true, data: await require("../homeSections/homeSections.service").getPublicSections() });
  } catch (err) { next(err); }
};

/** Website colours and button style set in the admin app (Website → Theme). */
const getTheme = async (req, res, next) => {
  try {
    res.json({ success: true, data: await require("../homeSections/theme").getTheme() });
  } catch (err) { next(err); }
};

// ─── Products (public, with sort) ─────────────────────────────────────────────
const getProducts = async (req, res, next) => {
  try {
    const { page = 1, search, sort, min_price, max_price } = req.query;
    const limit = pageSize(req.query.limit);
    const empty = () => res.json({ success: true, total: 0, page: Number(page), limit: Number(limit), total_pages: 0, data: [] });
    // category: category slug
    let category_id;
    if (req.query.category) {
      category_id = await findActiveCategoryId(req.query.category);
      if (!category_id) return empty();
    }
    // offer: a website offer's public_id — lists the products that offer applies to
    let product_ids;
    let offer;
    if (req.query.offer) {
      const offerPage = await websiteOffers.findOfferPage(String(req.query.offer));
      if (!offerPage) return empty();
      offer = offerPage.offer;
      product_ids = offerPage.filter.product_ids;
      if (offerPage.filter.category_id) category_id = offerPage.filter.category_id;
    }
    // brand: numeric id or slug (brand pages use the slug)
    // brands: comma-separated slugs for the catalogue filter sidebar
    let brand_id;
    let brand_ids;
    if (req.query.brands) {
      const refs = String(req.query.brands).split(",").map((b) => b.trim()).filter(Boolean).slice(0, 30);
      const brands = await Promise.all(refs.map((ref) => brandsService.findActiveByIdOrSlug(ref)));
      brand_ids = brands.filter(Boolean).map((brand) => brand.id);
      if (!brand_ids.length) return empty();
    } else if (req.query.brand) {
      const brand = await brandsService.findActiveByIdOrSlug(req.query.brand);
      if (!brand) return empty();
      brand_id = brand.id;
    }
    const result = await productService.getAllProducts({
      page, limit, search, category_id, brand_id, brand_ids, product_ids, min_price, max_price, sort,
      is_active: 1,
      filterByStore: false,
      publicCatalog: true,
    });
    let data = result.data || result;

    // Load variants for all products
    if (data.length) {
      const productIds = data.map((p) => p.id);
      const variants = await ProductVariant.findAll({
        where: { product_id: productIds, is_active: 1 },
        attributes: PUBLIC_VARIANT_FIELDS,
      });
      const variantMap = {};
      variants.forEach((v) => {
        if (!variantMap[v.product_id]) variantMap[v.product_id] = [];
        variantMap[v.product_id].push(v);
      });
      data = data.map((p) => {
        const { Variants, ...plain } = productService.toPublicProduct(p);
        return { ...plain, variants: (variantMap[p.id] || []).map((v) => v.toJSON()) };
      });
      await stockService.attachStock(data);
    }

    res.json({ success: true, total: result.total || data.length, page: Number(page), limit: Number(limit), total_pages: Math.ceil((result.total || data.length) / Number(limit)), data, ...(offer ? { offer } : {}) });
  } catch (err) { next(err); }
};

const getProduct = async (req, res, next) => {
  try {
    const id = await productService.findIdByPublicRef(req.params.ref);
    if (!id) return res.status(404).json({ success: false, message: "Product not found" });
    const product = await productService.getProductById(id);
    if (!(await productService.isPubliclyVisible(product))) {
      return res.status(404).json({ success: false, message: "Product not found" });
    }
    const { Variants, ...prod } = productService.toPublicProduct(product);
    const variants = await ProductVariant.findAll({
      where: { product_id: prod.id, is_active: 1 },
      attributes: PUBLIC_VARIANT_FIELDS,
    });
    prod.variants = (variants || []).map((v) => v.toJSON());
    await stockService.attachStock([prod]);
    prod.offers = await websiteOffers.offersForProduct(product);
    res.json({ success: true, data: prod });
  } catch (err) { next(err); }
};

// Staff user that online orders are recorded under (sales.user_id → users.id).
// Cached per shop: one shop's staff id must never be used for another shop's order.
const onlineOrderUsers = new Map();
const onlineOrderUserId = async () => {
  const tenantId = currentTenantId();
  const cached = onlineOrderUsers.get(tenantId);
  if (cached) return cached;
  const configured = parseInt(process.env.ONLINE_ORDER_USER_ID, 10);
  const user = configured
    ? await User.findOne({ where: { id: configured, is_active: 1 }, attributes: ["id"] })
    : await User.findOne({
        where: { is_active: 1 },
        include: [{ model: Role, attributes: [], where: { name: ["super_admin", "admin", "owner"] } }],
        order: [["id", "ASC"]],
        attributes: ["id"],
      });
  if (!user) throw new AppError("Online ordering is not set up: no active admin user found", 500);
  onlineOrderUsers.set(tenantId, user.id);
  return user.id;
};

// Loads the signed-in customer and checks they can order online.
const loadCheckoutCustomer = async (req, res) => {
  const customer = await Customer.findByPk(req.user.id, {
    attributes: ["id", "store_id", "name", "phone", "email", "customer_group"],
  });
  if (!customer) {
    res.status(404).json({ success: false, message: "Customer not found" });
    return null;
  }
  if (!customer.store_id) {
    res.status(400).json({ success: false, message: "No store assigned to your account" });
    return null;
  }
  return customer;
};

// ─── Checkout quote: server-calculated prices, coupon and total ────────────────
const getCheckoutQuote = async (req, res, next) => {
  try {
    const customer = await loadCheckoutCustomer(req, res);
    if (!customer) return;
    const result = await checkoutService.quote({ customer, items: req.body.items, coupon_code: req.body.coupon_code });
    res.json({ success: true, data: result });
  } catch (err) { next(err); }
};

// Delivery address the customer picked, trimmed to the fields the sale stores
const shippingSnapshot = (a) => ({
  name: a.name.trim(),
  phone: a.phone.trim(),
  address: a.address.trim(),
  city: a.city.trim(),
  state: a.state.trim(),
  postal_code: a.postal_code.trim(),
  country: (a.country || "India").trim(),
});

// ─── Place Order (authenticated customer) ─────────────────────────────────────
const placeOrder = async (req, res, next) => {
  let claimedPayment = null;
  try {
    const customer = await loadCheckoutCustomer(req, res);
    if (!customer) return;

    const { items, payment_method, notes, coupon_code, shipping_address } = req.body;

    // Prices, coupon and total come from the server; any totals in the body are ignored.
    const priced = await checkoutService.quote({ customer, items, coupon_code });

    const isOnline = payment_method === "online";
    if (isOnline) {
      // Same payment sent twice (double click, retry): answer with the order it already made
      const existing = await paymentService.orderForRepeatedCallback({ customer, body: req.body });
      if (existing) return res.status(200).json({ success: true, data: existing, duplicate: true });
      claimedPayment = await paymentService.claimPayment({ customer, body: req.body, amount: priced.total });
    }

    const payments = isOnline
      ? [{
          payment_method: "upi",
          amount: priced.total,
          reference_number: claimedPayment.razorpay_payment_id || null,
          notes: claimedPayment.is_mock ? "Test payment (mock mode)" : `Razorpay order ${claimedPayment.razorpay_order_id}`,
        }]
      : []; // COD has not paid anything yet; the cash payment is recorded on delivery

    const saleData = {
      store_id: customer.store_id,
      customer_id: customer.id,
      items: priced.lines.map((l) => ({
        product_id: l.product_id,
        variant_id: l.variant_id,
        quantity: l.quantity,
        unit_price: l.unit_price,
        tax_rate: l.tax_rate,
      })),
      payments,
      // Paid online orders are confirmed (not yet delivered); COD waits for confirmation
      status: isOnline ? "confirmed" : "pending",
      source: "online",
      discount_type: "none",
      discount_value: 0,
      promo_discount_id: priced.coupon ? priced.coupon.discount_id : null,
      promo_code: priced.coupon ? priced.coupon.code : null,
      shipping_charge: priced.shipping,
      shipping_cost: priced.shipping_cost,
      shipping_address: shippingSnapshot(shipping_address),
      notes: notes || null,
    };

    // sales.user_id references staff users, not customers: record online orders under
    // the configured online-order user (or the first active admin).
    const result = await salesService.createSale(saleData, await onlineOrderUserId(), { trustedPrices: true });
    if (claimedPayment) await paymentService.linkToOrder(claimedPayment, result.id);
    orderNotifications.notifyInBackground(result.id, "placed");
    res.status(201).json({ success: true, data: result });
  } catch (err) {
    // The order failed after the payment was claimed: free the row and refund the customer
    if (claimedPayment) await paymentService.refundUnfulfilled(claimedPayment, err.message);
    next(err);
  }
};

// ─── Razorpay order creation (modules/payment) ────────────────────────────────
const createRazorpayOrder = async (req, res, next) => {
  try {
    const customer = await loadCheckoutCustomer(req, res);
    if (!customer) return;
    // Charge the server-calculated total for these items/coupon, never a client amount.
    const { total, lines } = await checkoutService.quote({ customer, items: req.body.items, coupon_code: req.body.coupon_code });
    // Refuse before taking money: the order itself would fail on stock after payment
    await checkoutService.assertInStock(customer.store_id, lines);
    const data = await paymentService.startPayment({ customer, items: req.body.items, couponCode: req.body.coupon_code, total, shop: req.tenant });
    res.json({ success: true, data });
  } catch (err) { next(err); }
};

// Checkout failed or was closed in the browser: recorded, never marks anything paid
const reportRazorpayFailure = async (req, res, next) => {
  try {
    const customer = await loadCheckoutCustomer(req, res);
    if (!customer) return;
    const data = await paymentService.reportFailure({
      customer,
      orderId: req.params.orderId,
      kind: req.body.kind,
      code: req.body.code,
      description: req.body.description,
      paymentId: req.body.payment_id,
    });
    res.json({ success: true, data });
  } catch (err) { next(err); }
};

// ─── Cancel My Order (authenticated customer) ─────────────────────────────────
const CUSTOMER_CANCELLABLE = ["pending", "confirmed"];

const cancelMyOrder = async (req, res, next) => {
  try {
    const sale = await findMyOrder(req, ["id", "store_id", "status"]);
    if (!sale) return res.status(404).json({ success: false, message: "Order not found" });
    if (!CUSTOMER_CANCELLABLE.includes(sale.status)) {
      return res.status(400).json({ success: false, message: "This order can no longer be cancelled. Please contact support." });
    }
    const reason = (req.body?.reason || "").trim();
    const result = await salesService.updateSaleStatus(
      sale.id, "cancelled", await onlineOrderUserId(), sale.store_id,
      `Cancelled by customer${reason ? `: ${reason}` : ""}`,
    );
    res.json({ success: true, data: result });
  } catch (err) { next(err); }
};

// ─── Get My Orders (authenticated customer) ──────────────────────────────────
const getMyOrders = async (req, res, next) => {
  try {
    const { page = 1, status } = req.query;
    const limit = pageSize(req.query.limit);
    const where = { customer_id: req.user.id, source: "online" };
    if (status) where.status = status;

    const { count, rows } = await Sale.findAndCountAll({
      where,
      include: ORDER_INCLUDE,
      order: [["created_at", "DESC"]],
      limit,
      offset: (Math.max(parseInt(page, 10) || 1, 1) - 1) * limit,
      distinct: true,
    });

    res.json({ success: true, total: count, page: parseInt(page, 10) || 1, limit, total_pages: Math.ceil(count / limit), data: rows });
  } catch (err) { next(err); }
};

// ─── Get Single Order (authenticated customer) ─────────────────────────────
const getMyOrderById = async (req, res, next) => {
  try {
    const sale = await findMyOrder(req);
    if (!sale) {
      return res.status(404).json({ success: false, message: "Order not found" });
    }
    res.json({ success: true, data: sale });
  } catch (err) { next(err); }
};

// ─── Request Return (authenticated customer) ─────────────────────────────────
const requestReturn = async (req, res, next) => {
  try {
    const { order_id, items, notes } = req.body;
    // order_id is the order's public_id
    const sale = await findMyOrder({ params: { id: order_id }, user: req.user }, ["id"]);
    if (!sale) return res.status(404).json({ success: false, message: "Order not found" });
    const result = await returnsService.requestCustomerReturn({
      customer_id: req.user.id,
      sale_id: sale.id,
      items,
      notes,
      user_id: await onlineOrderUserId(),
    });
    res.status(201).json({ success: true, data: result });
  } catch (err) { next(err); }
};

// ─── Public coupon lookup (shows offer banners only while the code really works) ──
const getOffer = async (req, res, next) => {
  try {
    const now = new Date();
    const discount = await Discount.findOne({
      where: {
        code: String(req.params.code || "").trim().toUpperCase(),
        is_active: 1,
        [Op.and]: [
          { [Op.or]: [{ start_date: null }, { start_date: { [Op.lte]: now } }] },
          { [Op.or]: [{ end_date: null }, { end_date: { [Op.gte]: now } }] },
        ],
      },
      attributes: ["code", "name", "discount_type", "discount_value", "min_order_amount", "usage_limit", "usage_count"],
    });
    if (!discount || (discount.usage_limit != null && discount.usage_count >= discount.usage_limit)) {
      return res.status(404).json({ success: false, message: "Offer not available" });
    }
    const { usage_limit, usage_count, ...offer } = discount.get({ plain: true });
    res.json({ success: true, data: offer });
  } catch (err) { next(err); }
};

// ─── Newsletter sign-up (public) ───────────────────────────────────────────────
const subscribeNewsletter = async (req, res, next) => {
  try {
    const email = req.body.email;
    await NewsletterSubscriber.findOrCreate({ where: { email }, defaults: { email, source: "website_footer" } });
    // Same answer for new and existing addresses
    res.status(201).json({ success: true, message: `Thanks for subscribing to ${currentShopName()}!` });
  } catch (err) { next(err); }
};

// ─── Store Info (public) ──────────────────────────────────────────────────────
const getStoreInfo = async (req, res, next) => {
  try {
    const store = await Store.findOne({
      where: { is_active: 1 },
      attributes: ["id", "name", "code", "currency", "address", "phone", "email"],
      order: [["id", "ASC"]],
    });
    if (!store) {
      return res.status(404).json({ success: false, message: "No active store found" });
    }
    res.json({ success: true, data: store });
  } catch (err) { next(err); }
};

module.exports = {
  getCategories, getCategory, getBrands, getBrand, getBanners, getOfferStrips, getHomeSections, getTheme, getProducts, getProduct,
  getCheckoutQuote, placeOrder, getMyOrders, getMyOrderById, cancelMyOrder,
  createRazorpayOrder, reportRazorpayFailure, requestReturn, getStoreInfo, getOffer, subscribeNewsletter,
};
