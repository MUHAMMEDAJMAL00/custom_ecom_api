"use strict";
const { currentShopName, currentTenantId } = require("../../utils/tenantContext");

const crypto = require("crypto");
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
  RazorpayOrder,
  Discount,
  NewsletterSubscriber,
  Category,
  Product,
} = require("../../database/index");
const { Op } = require("sequelize");
const AppError = require("../../utils/AppError");
const razorpay = require("./razorpay.service");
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
        return { ...plain, variants: variantMap[p.id] || [] };
      });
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
    prod.variants = variants || [];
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

// Fingerprint of the cart a Razorpay order was opened for
const cartHash = (items, coupon_code) => {
  const lines = (items || [])
    .map((i) => [Number(i.product_id), i.variant_id ? Number(i.variant_id) : null, Number(i.quantity)])
    .sort((a, b) => a[0] - b[0] || (a[1] || 0) - (b[1] || 0));
  const code = (coupon_code || "").trim().toUpperCase();
  return crypto.createHash("sha256").update(JSON.stringify({ lines, code })).digest("hex");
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

/**
 * Confirms an online payment really paid for this cart, and claims it so it can never
 * pay for another order. Returns the claimed RazorpayOrder row.
 */
const claimOnlinePayment = async ({ customer, body, amount }) => {
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = body;
  if (!razorpay_order_id) throw new AppError("Payment details are missing", 400);

  const rzpOrder = await RazorpayOrder.findOne({ where: { razorpay_order_id, customer_id: customer.id } });
  if (!rzpOrder) throw new AppError("Payment not recognised", 400);
  if (rzpOrder.status === "used") throw new AppError("This payment has already been used for an order", 409);
  if (rzpOrder.cart_hash !== cartHash(body.items, body.coupon_code) || rzpOrder.amount !== Math.round(amount * 100)) {
    throw new AppError("Your cart changed after payment. Please contact support with your payment id.", 409);
  }

  let paymentId = null;
  let payment = null;
  if (rzpOrder.is_mock) {
    if (!razorpay.mockAllowed()) throw new AppError("Payment not recognised", 400);
  } else {
    if (!razorpay_payment_id || !razorpay_signature) throw new AppError("Payment details are missing", 400);
    if (!(await razorpay.verifyCheckoutSignature(razorpay_order_id, razorpay_payment_id, razorpay_signature))) {
      throw new AppError("Payment verification failed", 400);
    }
    payment = await razorpay.fetchPayment(razorpay_payment_id);
    if (payment.order_id !== razorpay_order_id
      || Number(payment.amount) !== rzpOrder.amount
      || !["captured", "authorized"].includes(payment.status)) {
      throw new AppError("Payment was not completed", 400);
    }
    paymentId = razorpay_payment_id;
  }

  // Single use: only one request can move the row out of created/captured
  const [claimed] = await RazorpayOrder.update(
    { status: "used", razorpay_payment_id: paymentId },
    { where: { id: rzpOrder.id, status: ["created", "captured"] } },
  );
  if (!claimed) throw new AppError("This payment has already been used for an order", 409);

  // An authorized payment is only a hold: capture it so it settles (and can be refunded)
  if (payment && payment.status === "authorized") {
    try {
      await razorpay.capturePayment(paymentId, rzpOrder.amount);
    } catch (err) {
      // Not captured: let the customer retry with the same payment
      await RazorpayOrder.update({ status: "created" }, { where: { id: rzpOrder.id, sale_id: null } }).catch(() => {});
      throw err;
    }
  }
  rzpOrder.razorpay_payment_id = paymentId;
  return rzpOrder;
};

// The order could not be created after the customer paid: give the money back now
// instead of leaving it for support. Failures are logged and the row stays "captured".
const refundUnfulfilledPayment = async (rzpOrder, reason) => {
  if (!rzpOrder || rzpOrder.is_mock || !rzpOrder.razorpay_payment_id) return;
  try {
    await razorpay.refundPayment(rzpOrder.razorpay_payment_id, rzpOrder.amount);
    await RazorpayOrder.update({ status: "refunded" }, { where: { id: rzpOrder.id, sale_id: null } });
  } catch (err) {
    console.error(`[checkout] auto-refund failed for payment ${rzpOrder.razorpay_payment_id} (${reason}): ${err.message}`);
  }
};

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
      claimedPayment = await claimOnlinePayment({ customer, body: req.body, amount: priced.total });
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
    if (claimedPayment) await claimedPayment.update({ sale_id: result.id });
    orderNotifications.notifyInBackground(result.id, "placed");
    res.status(201).json({ success: true, data: result });
  } catch (err) {
    // The order failed after the payment was claimed: free the row and refund the customer
    if (claimedPayment) {
      await RazorpayOrder.update({ status: "captured" }, { where: { id: claimedPayment.id, sale_id: null } }).catch(() => {});
      await refundUnfulfilledPayment(claimedPayment, err.message);
    }
    next(err);
  }
};

// ─── Razorpay Order Creation ──────────────────────────────────────────────────
const createRazorpayOrder = async (req, res, next) => {
  try {
    const customer = await loadCheckoutCustomer(req, res);
    if (!customer) return;
    // Charge the server-calculated total for these items/coupon, never a client amount.
    const { total } = await checkoutService.quote({ customer, items: req.body.items, coupon_code: req.body.coupon_code });
    if (!total || total <= 0) {
      return res.status(400).json({ success: false, message: "Invalid amount" });
    }
    const amount = Math.round(total * 100);
    const currency = "INR";

    let orderId;
    let isMock = false;
    if (await razorpay.isConfigured()) {
      const order = await razorpay.createOrder({ amount, currency, receipt: `c${customer.id}_${Date.now()}` });
      orderId = order.id;
    } else if (razorpay.mockAllowed()) {
      orderId = `mock_order_${customer.id}_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
      isMock = true;
    } else {
      return res.status(503).json({ success: false, message: "Online payment is not available right now. Please choose Cash on Delivery." });
    }

    await RazorpayOrder.create({
      razorpay_order_id: orderId,
      customer_id: customer.id,
      store_id: customer.store_id,
      amount,
      cart_hash: cartHash(req.body.items, req.body.coupon_code),
      is_mock: isMock ? 1 : 0,
    });

    // The browser opens Razorpay Checkout with this public key id (never the secret)
    res.json({ success: true, data: { id: orderId, amount, currency, mock: isMock, key: isMock ? null : await razorpay.keyId() } });
  } catch (err) { next(err); }
};

// ─── Razorpay webhook: records payments captured without an order ─────────────
// If the customer closes the browser after paying, the payment shows up here as
// "captured" with no sale_id, so support can find and refund or fulfil it.
const razorpayWebhook = async (req, res) => {
  if (!(await razorpay.verifyWebhookSignature(req.rawBody, req.headers["x-razorpay-signature"]))) {
    return res.status(400).json({ success: false, message: "Invalid signature" });
  }
  const payment = req.body?.payload?.payment?.entity;
  if (req.body?.event === "payment.captured" && payment?.order_id) {
    await RazorpayOrder.update(
      { status: "captured", razorpay_payment_id: payment.id },
      { where: { razorpay_order_id: payment.order_id, status: "created" } },
    ).catch((err) => console.error(`[razorpay-webhook] order ${payment.order_id}: ${err.message}`));
  }
  res.json({ success: true });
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
  createRazorpayOrder, razorpayWebhook, requestReturn, getStoreInfo, getOffer, subscribeNewsletter,
};
