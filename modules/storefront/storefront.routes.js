"use strict";

const express = require("express");
const router = express.Router();
const asyncHandler = require("../../utils/asyncHandler");
const settingsService = require("../settings/settings.service");
const { enabledModules } = require("../platform/modules/entitlements.service");
const AppError = require("../../utils/AppError");
const categories = require("../categories/categories.service");
const banners = require("../banners/banners.service");
const homeSections = require("../homeSections/homeSections.service");

// Public storefront API (tenant resolved from the host): theme, categories, banners,
// home sections (platform versions), plus MySkin's public catalogue reads — products,
// brands, offers, store, reviews, newsletter (catalog.controller.js, tenant-scoped by
// the database hooks). Customer checkout and orders follow with customer accounts.

// Modules the storefront shows or hides features for (screen 25)
const STOREFRONT_FEATURES = [
  "reviews", "wishlist", "marketplace", "discounts", "newsletter", "returns",
  "brands", "online_payments", "cash_on_delivery", "shipping", "order_tracking", "cms_pages", "navigation", "seo", "inventory",
];

// ─── GET /api/v1/storefront/bootstrap ────────────────────────────────────────
// One call at app start: tenant profile, theme, layout, enabled features, SEO.
router.get("/bootstrap", asyncHandler(async (req, res) => {
  const t = req.tenant;
  const [theme, seo, modules] = await Promise.all([
    settingsService.getSetting(t.id, "theme"),
    settingsService.getSetting(t.id, "seo"),
    enabledModules(t.id),
  ]);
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
      layout_template: t.layout_template,
      theme,
      features: Object.fromEntries(STOREFRONT_FEATURES.map((key) => [key, modules.has(key)])),
      navigation: { header: [], footer: [] },
      seo: { title: seo.title || t.name, description: seo.description || "", keywords: seo.keywords || "" },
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
  res.json({ success: true, data: await categories.getAllCategories(req.tenantId, { parent_id: req.query.parent_id }) });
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
  const page = (await settingsService.getSetting(req.tenantId, "legal"))[req.params.slug];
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
router.post("/checkout/quote", authenticateCustomer, validate(schema.checkoutQuote), catalog.getCheckoutQuote);
router.post(
  "/payments/razorpay-order",
  authenticateCustomer,
  requireModule("online_payments"),
  validate(schema.razorpayOrder),
  catalog.createRazorpayOrder,
);
router.post("/orders", authenticateCustomer, validate(schema.placeOrder), catalog.placeOrder);
router.get("/orders", authenticateCustomer, catalog.getMyOrders);
router.get("/orders/:id", authenticateCustomer, catalog.getMyOrderById);
router.post("/orders/:id/cancel", authenticateCustomer, validate(schema.cancelOrder), catalog.cancelMyOrder);
router.post("/returns", authenticateCustomer, requireModule("returns"), validate(schema.createReturn), catalog.requestReturn);

module.exports = router;
