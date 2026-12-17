"use strict";

const express = require("express");
const { Op } = require("sequelize");
const router = express.Router();
const asyncHandler = require("../../utils/asyncHandler");
const settingsService = require("../settings/settings.service");
const { enabledModules } = require("../platform/modules/entitlements.service");
const AppError = require("../../utils/AppError");
const categories = require("../categories/categories.service");
const banners = require("../banners/banners.service");
const homeSections = require("../homeSections/homeSections.service");
const { resolveLayout } = require("../../config/layouts");
const { Product, Category, TenantDomain } = require("../../database/index");

// Public storefront API (tenant resolved from the host): theme, categories, banners,
// home sections (platform versions), plus MySkin's public catalogue reads — products,
// brands, offers, store, reviews, newsletter (catalog.controller.js, tenant-scoped by
// the database hooks). Customer checkout and orders follow with customer accounts.

// Modules the storefront shows or hides features for (screen 25)
const STOREFRONT_FEATURES = [
  "reviews", "wishlist", "marketplace", "discounts", "newsletter", "returns",
  "brands", "online_payments", "cash_on_delivery", "shipping", "order_tracking", "cms_pages", "navigation", "seo", "inventory",
];

// ─── SEO: sitemap + robots (public, per shop) ────────────────────────────────
const xmlEscape = (value) => String(value || "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&apos;");

async function publicBase(req) {
  const primary = await TenantDomain.findOne({
    where: { tenant_id: req.tenantId, verified_at: { [Op.ne]: null } },
    attributes: ["domain"],
    order: [["is_primary", "DESC"], ["id", "ASC"]],
  });
  if (primary?.domain) return `https://${primary.domain}`;
  return `https://${req.tenant.slug}.${env.platform.rootDomain}`;
}

router.get("/sitemap.xml", asyncHandler(async (req, res) => {
  const base = await publicBase(req);
  const [products, categories, pages] = await Promise.all([
    Product.findAll({ where: { tenant_id: req.tenantId, is_active: 1 }, attributes: ["public_id"], raw: true }),
    Category.findAll({ where: { tenant_id: req.tenantId, is_active: 1 }, attributes: ["slug"], raw: true }),
    settingsService.getSetting(req.tenantId, "legal"),
  ]);
  const urls = [
    { loc: `${base}/`, priority: "1.0" },
    { loc: `${base}/catalog`, priority: "0.9" },
    ...categories.map((c) => ({ loc: `${base}/catalog/category/${encodeURIComponent(c.slug)}`, priority: "0.7" })),
    ...products.filter((p) => p.public_id).map((p) => ({ loc: `${base}/catalog/product/${encodeURIComponent(p.public_id)}`, priority: "0.8" })),
    ...Object.keys(pages || {}).map((slug) => ({ loc: `${base}/pages/${encodeURIComponent(slug)}`, priority: "0.3" })),
  ];
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
    .map((u) => `  <url><loc>${xmlEscape(u.loc)}</loc><priority>${u.priority}</priority></url>`)
    .join("\n")}\n</urlset>`;
  res.type("application/xml").send(xml);
}));

router.get("/robots.txt", asyncHandler(async (req, res) => {
  const base = await publicBase(req);
  res.type("text/plain").send(`User-agent: *\nAllow: /\nSitemap: ${base}/sitemap.xml\n`);
}));

// Every public storefront call (catalogue, search, pages...) is limited per shop and IP,
// so the catalogue can't be scraped or hammered cheaply. A normal shopper makes far
// fewer calls. Off in development/test unless RATE_LIMIT_DEV=true, like the login limits.
const env = require("../../config/env");
router.use(require("express-rate-limit")({
  windowMs: 60 * 1000,
  max: parseInt(process.env.STOREFRONT_RATE_LIMIT, 10) || 300,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `sf:${req.tenantId}:${require("express-rate-limit").ipKeyGenerator(req.ip)}`,
  skip: () => !env.isProd && process.env.RATE_LIMIT_DEV !== "true",
  message: { success: false, message: "Too many requests. Please slow down and try again in a minute." },
}));

// ─── GET /api/v1/storefront/bootstrap ────────────────────────────────────────
// One call at app start: tenant profile, theme, layout, enabled features, SEO.
router.get("/bootstrap", asyncHandler(async (req, res) => {
  const t = req.tenant;
  const [theme, seo, modules, content, onlineReady] = await Promise.all([
    settingsService.getSetting(t.id, "theme"),
    settingsService.getSetting(t.id, "seo"),
    enabledModules(t.id),
    homeSections.getSiteContent(t.id, t.layout_template),
    // Online payment shows at checkout only when a Razorpay account is ready for this shop
    require("../payment/payment.service").onlineAvailable(t.id),
  ]);
  // A copy: the module set is cached and shared with access checks
  const features = new Set(modules);
  if (!onlineReady) features.delete("online_payments");
  res.json({
    success: true,
    data: {
      tenant: {
        name: t.name,
        slug: t.slug,
        logo_url: t.logo_url,
        favicon_url: t.favicon_url,
        currency: t.currency,
        locale: t.locale,
        timezone: t.timezone,
        email: t.email,
        phone: t.phone,
      },
      layout_template: resolveLayout(t.layout_template),
      theme,
      features: Object.fromEntries(STOREFRONT_FEATURES.map((key) => [key, features.has(key)])),
      navigation: { header: [], footer: [] },
      seo: { title: seo.title || t.name, description: seo.description || "", keywords: seo.keywords || "" },
      // Sections switched off in Website → Home Sections, and site-wide copy (bar, footer)
      hidden_sections: content.hidden,
      site: content.site,
    },
  });
}));

// ─── GET /api/v1/storefront/theme ────────────────────────────────────────────
// Same response as MySkin's /storefront/theme, so the copied ThemeService works as is.
router.get("/theme", asyncHandler(async (req, res) => {
  res.json({ success: true, data: await settingsService.getSetting(req.tenantId, "theme") });
}));

// ─── Categories (MySkin /storefront/categories, /categories/:slug) ───────────
router.get("/categories", asyncHandler(async (req, res) => {
  res.json({ success: true, data: await categories.getPublicCategoryTree(req.tenantId, req.query.parent_id) });
}));

router.get("/categories/:slug", asyncHandler(async (req, res) => {
  res.json({ success: true, data: await categories.getPublicCategory(req.tenantId, req.params.slug) });
}));

// ─── Banners: active home-page hero slides ───────────────────────────────────
router.get("/banners", asyncHandler(async (req, res) => {
  res.json({ success: true, data: await banners.getActiveBanners(req.tenantId, req.query.placement || "home_hero") });
}));

// ─── Home sections of the shop's layout template, keyed by section_key ───────
router.get("/home-sections", asyncHandler(async (req, res) => {
  res.json({ success: true, data: await homeSections.getPublicSections(req.tenantId, req.tenant.layout_template) });
}));

// ─── GET /api/v1/storefront/pages/:slug — legal pages (screen 34) ────────────
// From tenant_settings.legal until the cms_pages module is built.
router.get("/pages/:slug", asyncHandler(async (req, res) => {
  // The shop's own page wins; otherwise the starter text, so footer links always work
  const { defaultPages } = require("../platform/provisioning/starter.service");
  const t = req.tenant;
  const own = (await settingsService.getSetting(req.tenantId, "legal"))[req.params.slug];
  const page = own || defaultPages(t.name, t.email, t.phone)[req.params.slug];
  if (!page) throw new AppError("Page not found", 404);
  res.json({ success: true, data: { slug: req.params.slug, ...page } });
}));

// ─── MySkin public catalogue (catalog.controller.js) ─────────────────────────
const catalog = require("./catalog.controller");
const requireModule = require("../../middleware/requireModule");
const validate = require("../../middleware/validate");
const rateLimit = require("express-rate-limit");
const schema = require("./storefront.validation");

router.get("/brands", catalog.getBrands);
router.get("/brands/:idOrSlug", catalog.getBrand);
router.get("/products", catalog.getProducts);
router.get("/products/:ref", catalog.getProduct);
router.get("/store", catalog.getStoreInfo);
router.get("/offers", requireModule("discounts"), catalog.getOfferStrips);
router.get("/offers/:code", requireModule("discounts"), catalog.getOffer);
// Ratings & reviews: the reviews module gate applies only to review URLs
const reviewsGate = requireModule("reviews");
router.use(/^\/(products\/[^/]+\/reviews|reviews)(\/|$)/, reviewsGate);
router.use(require("../reviews/reviews.routes").storefront);
const newsletterLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false });
router.post("/newsletter", requireModule("newsletter"), newsletterLimiter, validate(schema.newsletter), catalog.subscribeNewsletter);

// Customer account APIs (login, signup, cart, wishlist, addresses). The matching
// storefront screens are a later phase, but the backend endpoints are live here.
router.use("/customer-auth", require("../customer-auth/customer-auth.routes"));
router.use("/cart", require("../customer-cart/cart.routes"));
router.use("/wishlist", require("../customer-wishlist/wishlist.routes"));
router.use("/addresses", require("../customer-address/address.routes"));

// Customer checkout, orders and returns (screens 30-32). Prices are always
// recalculated by checkout.service; the browser never sends a trusted amount.
const { authenticateCustomer } = require("../../middleware/customerAuth");
// The quote validates coupon codes, so it is capped per customer to stop code guessing
const quoteLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `${req.tenantId}:${req.customer?.id || rateLimit.ipKeyGenerator(req.ip)}`,
  message: { success: false, message: "Too many attempts. Please try again in a few minutes." },
});
router.post("/checkout/quote", authenticateCustomer, quoteLimiter, validate(schema.checkoutQuote), catalog.getCheckoutQuote);
router.post(
  "/payments/razorpay-order",
  authenticateCustomer,
  requireModule("online_payments"),
  validate(schema.razorpayOrder),
  catalog.createRazorpayOrder,
);
router.post(
  "/payments/razorpay-order/:orderId/failed",
  authenticateCustomer,
  requireModule("online_payments"),
  validate(require("../payment/payment.validation").paymentFailure),
  catalog.reportRazorpayFailure,
);
router.post("/orders", authenticateCustomer, quoteLimiter, validate(schema.placeOrder), catalog.placeOrder);
router.get("/orders", authenticateCustomer, catalog.getMyOrders);
router.get("/orders/:id", authenticateCustomer, catalog.getMyOrderById);
router.post("/orders/:id/cancel", authenticateCustomer, validate(schema.cancelOrder), catalog.cancelMyOrder);
router.post("/returns", authenticateCustomer, requireModule("returns"), validate(schema.createReturn), catalog.requestReturn);

module.exports = router;
