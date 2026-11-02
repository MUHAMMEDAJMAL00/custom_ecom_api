"use strict";

// The platform module catalogue (task1.md §6). This file is the source of truth:
// scripts/sync-catalogue.js and server start-up upsert it into the `modules` table.
// Key, group, core flag, dependencies and permission prefixes are code contracts and
// only change here. Label, description, sort order and status can be edited on the
// platform Module Catalogue screen.
//
// `permission_modules` are MySkin permission prefixes (permissions.module). Several
// modules share a prefix because MySkin's sidebar does (e.g. Brands uses products:*).
// `is_built: false` = new build, not in MySkin yet; it cannot be selected until built.

const GROUPS = {
  CORE: "Core",
  ESSENTIALS: "Shop essentials",
  CATALOGUE: "Catalogue & stock",
  SALES: "Sales & customers",
  WEBSITE: "Website & content",
  FINANCE: "Finance & accounting",
  MARKETPLACE: "Marketplace",
  INTEGRATIONS: "Payments & integrations",
};

const m = (key, label, group, description, extra = {}) => ({
  key,
  label,
  group,
  description,
  is_core: false,
  default_on: false, // pre-selected for new shops in the wizard
  is_built: true,
  depends_on: [],
  permission_modules: [],
  ...extra,
});

const MODULES = [
  // ── Core: always on, locked (a shop cannot run without these) ────────────────
  m("dashboard", "Dashboard", GROUPS.CORE, "Daily overview of sales, orders and stock.", { is_core: true, permission_modules: ["dashboard"] }),
  m("settings", "Settings", GROUPS.CORE, "Business details, invoice settings and shop modules page.", { is_core: true, permission_modules: ["config"] }),

  // ── Shop essentials: one module per admin screen, on by default, can be switched off.
  // Keys catalog/orders/staff/website keep their old names (existing data and routes).
  m("catalog", "Products", GROUPS.ESSENTIALS, "Product list, prices, images and variants.", { default_on: true, permission_modules: ["products"] }),
  m("categories", "Categories", GROUPS.ESSENTIALS, "Product categories and sub-categories.", { default_on: true, permission_modules: ["categories"] }),
  m("brands", "Brands", GROUPS.ESSENTIALS, "Brand list for products and brand pages.", { default_on: true, depends_on: ["catalog"], permission_modules: ["products"] }),
  m("orders", "Sales history", GROUPS.ESSENTIALS, "All sales and invoices.", { default_on: true, permission_modules: ["sales"] }),
  m("online_orders", "Online orders", GROUPS.ESSENTIALS, "Orders placed on the storefront.", { default_on: true, depends_on: ["orders"], permission_modules: ["sales"] }),
  m("customers", "Customers", GROUPS.ESSENTIALS, "Customer accounts, addresses and loyalty.", { default_on: true, permission_modules: ["customers"] }),
  m("staff", "Users", GROUPS.ESSENTIALS, "Staff user accounts.", { default_on: true, permission_modules: ["users", "permissions"] }),
  m("roles", "Roles & permissions", GROUPS.ESSENTIALS, "Staff roles and what each role may do.", { default_on: true, depends_on: ["staff"], permission_modules: ["roles", "permissions"] }),
  m("branches", "Branches", GROUPS.ESSENTIALS, "Outlets and warehouses of the shop.", { default_on: true, permission_modules: ["stores"] }),
  m("payment_methods", "Payment methods", GROUPS.ESSENTIALS, "Cash, card, UPI and other ways customers pay.", { default_on: true, permission_modules: ["payment_sources"] }),
  m("notifications", "Notifications", GROUPS.ESSENTIALS, "Staff alerts for orders and stock.", { default_on: true, permission_modules: ["notifications"] }),
  m("audit_log", "Audit log", GROUPS.ESSENTIALS, "Record of staff actions.", { default_on: true, permission_modules: ["audit_log"] }),

  m("website", "Theme & colours", GROUPS.WEBSITE, "Storefront colours, buttons and layout template.", { default_on: true, permission_modules: ["home_sections"] }),
  m("home_sections", "Home sections", GROUPS.WEBSITE, "Home page sections and their cards.", { default_on: true, permission_modules: ["home_sections"] }),
  m("home_banners", "Home banners", GROUPS.WEBSITE, "Hero slides on the storefront home page.", { default_on: true, permission_modules: ["banners"] }),

  // ── Optional: exist in MySkin today ────────────────────────────────────────
  m("inventory", "Inventory", GROUPS.CATALOGUE, "Stock levels, movements and batch tracking.", { permission_modules: ["inventory"] }),
  m("units", "Units", GROUPS.CATALOGUE, "Units of measure for products.", { permission_modules: ["units"] }),
  m("taxes", "Tax groups", GROUPS.CATALOGUE, "GST tax groups on products.", { permission_modules: ["taxes"] }),
  m("barcode", "Barcodes", GROUPS.CATALOGUE, "Barcode generation and label printing.", { depends_on: ["catalog"], permission_modules: ["products"] }),
  m("vendors", "Vendors", GROUPS.CATALOGUE, "Suppliers you buy stock from.", { permission_modules: ["vendors"] }),
  m("purchases", "Purchases", GROUPS.CATALOGUE, "Purchase orders and purchase returns.", { depends_on: ["vendors", "inventory"], permission_modules: ["purchases"] }),
  m("wastage", "Wastage & returns", GROUPS.CATALOGUE, "Write off damaged or expired stock.", { depends_on: ["inventory"], permission_modules: ["wastages"] }),

  m("pos", "Point of sale", GROUPS.SALES, "In-store billing screen and cash register.", { depends_on: ["inventory"], permission_modules: ["sales", "cash_register"] }),
  m("quotations", "Quotations", GROUPS.SALES, "Quotes that convert into sales.", { permission_modules: ["quotations"] }),
  m("returns", "Returns", GROUPS.SALES, "Customer return requests and refunds.", { permission_modules: ["returns"] }),
  m("reviews", "Reviews", GROUPS.SALES, "Product ratings and reviews on the storefront.", { permission_modules: ["reviews"] }),
  m("wishlist", "Wishlist", GROUPS.SALES, "Customers can save products for later.", {}),
  m("discounts", "Discounts & offers", GROUPS.SALES, "Coupons, automatic offers and offer strips.", { permission_modules: ["discounts", "offer_strips"] }),
  m("newsletter", "Newsletter", GROUPS.SALES, "Newsletter sign-up on the storefront.", { permission_modules: ["customers"] }),

  m("expenses", "Expenses", GROUPS.FINANCE, "Shop expenses by category.", { permission_modules: ["expenses"] }),
  m("customer_payments", "Customer payments", GROUPS.FINANCE, "Collect payments against customer credit.", { permission_modules: ["customer_payments"] }),
  m("supplier_payments", "Supplier payments", GROUPS.FINANCE, "Pay vendors against purchases.", { depends_on: ["vendors"], permission_modules: ["supplier_payments"] }),
  m("employees", "Employees", GROUPS.FINANCE, "Employee records.", { permission_modules: ["employees"] }),
  m("payroll", "Payroll", GROUPS.FINANCE, "Salary runs and payslips.", { depends_on: ["employees"], permission_modules: ["payroll", "expenses"] }),
  m("accounting", "Accounting", GROUPS.FINANCE, "Chart of accounts, journals, vouchers, notes, assets and ledgers.", {
    permission_modules: ["account_categories", "ledger_accounts", "journal_entries", "contra_vouchers", "credit_notes", "debit_notes", "assets", "recurring_jes"],
  }),
  m("reports", "Reports", GROUPS.FINANCE, "Sales, stock and purchase reports.", { permission_modules: ["reports"] }),
  m("gst", "GST dashboard", GROUPS.FINANCE, "GST summaries and returns data.", { depends_on: ["taxes", "reports"], permission_modules: ["reports"] }),

  m("marketplace", "Marketplace", GROUPS.MARKETPLACE, "Third-party sellers, payouts and settlement.", { permission_modules: ["sellers"] }),

  m("online_payments", "Online payments", GROUPS.INTEGRATIONS, "Razorpay checkout with the shop's own account.", { permission_modules: ["payment_sources"] }),
  m("messaging", "Messaging", GROUPS.INTEGRATIONS, "SMS / WhatsApp through Centrix.", { permission_modules: ["centrix"] }),

  // ── Optional: new builds (not in MySkin) ───────────────────────────────────
  m("cash_on_delivery", "Cash on delivery", GROUPS.SALES, "COD option at checkout.", { is_built: false, depends_on: ["orders"] }),
  m("shipping", "Shipping", GROUPS.SALES, "Shipping zones and rates at checkout.", { is_built: false, depends_on: ["orders"] }),
  m("order_tracking", "Order tracking", GROUPS.SALES, "Courier and tracking numbers for customers.", { is_built: false, depends_on: ["orders"] }),
  m("cms_pages", "CMS pages", GROUPS.WEBSITE, "Editable About, Terms, Privacy and Refund pages.", { is_built: false, depends_on: ["website"] }),
  m("navigation", "Navigation menus", GROUPS.WEBSITE, "Editable header and footer menus.", { is_built: false, depends_on: ["website"] }),
  m("seo", "SEO", GROUPS.WEBSITE, "Meta tags, sitemap and robots.", { is_built: false, depends_on: ["website"] }),
].map((mod, index) => ({ ...mod, sort_order: (index + 1) * 10 }));

const BY_KEY = new Map(MODULES.map((mod) => [mod.key, mod]));
const CORE_KEYS = MODULES.filter((mod) => mod.is_core).map((mod) => mod.key);
/** Modules a new shop starts with (core + default_on). */
const DEFAULT_KEYS = MODULES.filter((mod) => mod.is_core || mod.default_on).map((mod) => mod.key);

module.exports = { GROUPS, MODULES, BY_KEY, CORE_KEYS, DEFAULT_KEYS };
