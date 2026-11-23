"use strict";

const express = require("express");
const router = express.Router();
const asyncHandler = require("../../utils/asyncHandler");
const { resolveTenant } = require("../../middleware/resolveTenant");
const { authenticate } = require("../../middleware/auth");
const requireModule = require("../../middleware/requireModule");
const requireStore = require("../../middleware/requireStore");
const clampPaging = require("../../middleware/clampPaging");
const { stripTenant } = require("../../middleware/tenantBody");
const { runWithTenant } = require("../../utils/tenantContext");

// ─── Platform (Super Admin) — never tenant-resolved ───────────────────────────
router.use("/platform", require("../../modules/platform/platform.routes"));

// ─── Everything below belongs to one tenant, resolved from the host ──────────
// ─── Razorpay webhook: Razorpay calls the API host, so the tenant comes from the path.
// The handler verifies the body with that shop's webhook secret and runs everything
// inside the shop's tenant context; a signature for shop A can never mark shop B paid.
router.post(
  "/webhooks/razorpay/:tenantKey",
  asyncHandler(async (req, res) => {
    const { Tenant } = require("../../database/index");
    const key = String(req.params.tenantKey || "").trim().toLowerCase();
    const tenant = await Tenant.findOne({
      where: { slug: key, status: "active" },
      attributes: ["id", "name", "slug"],
      raw: true,
    });
    if (!tenant) {
      return res.status(404).json({ success: false, message: "Shop not found" });
    }
    await runWithTenant(
      tenant.id,
      () => require("../../modules/storefront/catalog.controller").razorpayWebhook(req, res),
      { shopName: tenant.name },
    );
  }),
);

router.use(resolveTenant, stripTenant, clampPaging);

// Public storefront
router.use("/storefront", require("../../modules/storefront/storefront.routes"));

// Staff auth
router.use("/auth", require("../../modules/auth/auth.routes"));

// Tenant Admin — order on every mount: authenticate → requireModule → (route) authorize
// moduleKey: one key, or an array = any of these modules (shared lookups)
const admin = (moduleKey) => [authenticate, requireModule(moduleKey)];
// Branch-scoped money screens: a user with no branch must not get the all-branches view
const branchAdmin = (moduleKey) => [...admin(moduleKey), requireStore];

router.use("/users", ...admin("staff"), require("../../modules/users/users.routes"));
router.use("/roles", ...admin(["roles", "staff"]), require("../../modules/roles/roles.routes"));
router.use("/permissions", ...admin(["roles", "staff"]), require("../../modules/permissions/permissions.routes"));
router.use("/stores", ...admin("branches"), require("../../modules/stores/stores.routes"));
router.use("/categories", ...admin(["categories", "catalog"]), require("../../modules/categories/categories.routes"));
router.use("/banners", ...admin("home_banners"), require("../../modules/banners/banners.routes"));
router.use("/home-sections", ...admin(["home_sections", "website"]), require("../../modules/homeSections/homeSections.routes"));
router.use("/audit-log", ...admin("audit_log"), require("../../modules/auditLog/auditLog.routes"));
router.use("/modules", ...admin("settings"), require("../../modules/tenantModules/tenantModules.routes"));
// Settings sections check their own module (theme → website, payments → online_payments, ...)
router.use("/settings", authenticate, require("../../modules/settings/settings.routes"));

// ─── MySkin business modules (copied; tenant scope via database/tenantScope.js) ───
const r = (file) => require(`../../modules/${file}`);
router.use("/config", ...admin("settings"), r("config/config.routes"));
router.use("/products", ...admin("catalog"), r("products/products.routes"));
router.use("/brands", ...admin("brands"), r("brands/brands.routes"));
router.use("/barcode", ...admin("catalog"), r("barcode/barcode.routes"));
router.use("/offer-strips", ...admin("discounts"), r("offerStrips/offerStrips.routes"));
router.use("/discounts", ...admin("discounts"), r("discounts/discounts.routes"));
router.use("/reviews", ...admin("reviews"), r("reviews/reviews.routes").admin);
router.use("/sellers", ...admin("marketplace"), r("sellers/sellers.routes").adminSellers);
// Seller Centre: public signup/login and the seller's own portal (seller tokens, not staff)
router.use("/seller-auth", requireModule("marketplace"), r("sellers/sellers.routes").sellerAuthRouter);
router.use("/seller", requireModule("marketplace"), r("sellers/sellers.routes").sellerPortal);
router.use("/inventory", ...admin("inventory"), r("inventory/inventory.routes"));
router.use("/vendors", ...admin("vendors"), r("vendors/vendors.routes"));
router.use("/customers", ...admin("customers"), r("customers/customers.routes"));
router.use("/account-ledger", ...admin("customers"), r("accountLedger/accountLedger.routes"));
router.use("/employees", ...admin("employees"), r("employees/employees.routes"));
router.use("/sales", ...admin(["orders", "online_orders", "pos"]), r("sales/sales.routes"));
router.use("/quotations", ...admin("quotations"), r("quotations/quotations.routes"));
router.use("/returns", ...admin("returns"), r("returns/returns.routes"));
router.use("/purchases", ...admin("purchases"), r("purchases/purchases.routes"));
router.use("/purchase-returns", ...admin("purchases"), r("purchaseReturns/purchaseReturns.routes"));
router.use("/vendor-returns", ...admin("purchases"), r("vendorReturns/vendorReturns.routes"));
router.use("/wastages", ...admin("wastage"), r("wastage/wastage.routes"));
router.use("/units", ...admin(["units", "catalog"]), r("units/units.routes"));
router.use("/taxes", ...admin(["taxes", "catalog"]), r("taxes/tax-group.routes"));
router.use("/cash", ...admin("pos"), r("cash/cash.routes"));
router.use("/reports", ...branchAdmin("reports"), r("reports/reports.routes"));
router.use("/gst", ...branchAdmin("gst"), r("gst/gst.routes"));
router.use("/dashboard", ...branchAdmin("dashboard"), r("dashboard/dashboard.routes"));
router.use("/notifications", ...admin("notifications"), r("notifications/notifications.routes"));
router.use("/customer-payments", ...admin("customer_payments"), r("customerPayments/customerPayments.routes"));
router.use("/supplier-payments", ...admin("supplier_payments"), r("supplierPayments/supplierPayments.routes"));
router.use("/expenses", ...branchAdmin("expenses"), r("expenses/expenses.routes"));
router.use("/payroll", ...branchAdmin("payroll"), r("payroll/payroll.routes"));
router.use("/payment-sources", ...admin(["payment_methods", "online_payments"]), r("paymentSources/paymentSources.routes"));
router.use("/newsletter-subscribers", ...admin("newsletter"), r("newsletter/newsletter.routes"));
router.use("/centrix", ...admin("messaging"), r("centrix/centrix.routes"));
for (const [path, file] of [
  ["/chart-of-accounts", "chartOfAccounts/chartOfAccounts.routes"],
  ["/journal-entries", "journalEntries/journalEntries.routes"],
  ["/contra-vouchers", "contraVouchers/contraVouchers.routes"],
  ["/credit-notes", "creditNotes/creditNotes.routes"],
  ["/debit-notes", "debitNotes/debitNotes.routes"],
  ["/assets", "assets/assets.routes"],
  ["/recurring-jes", "recurringJE/recurringJE.routes"],
]) router.use(path, ...branchAdmin("accounting"), r(file));

module.exports = router;
