"use strict";

const sequelize = require("../config/database");
require("./tenantScope").install(sequelize);

// --- Platform -------------------------------------------------------------------
const PlatformUser = require("../modules/platform/users/platform_user.model")(sequelize);
const PlatformRefreshToken = require("../modules/platform/users/platform_refresh_token.model")(sequelize);
const Tenant = require("../modules/platform/tenants/tenant.model")(sequelize);
const TenantDomain = require("../modules/platform/tenants/tenant_domain.model")(sequelize);
const PlatformModule = require("../modules/platform/modules/platform_module.model")(sequelize);
const TenantModule = require("../modules/platform/modules/tenant_module.model")(sequelize);
const TenantSetting = require("../modules/settings/tenant_setting.model")(sequelize);
const ProvisioningRun = require("../modules/platform/provisioning/provisioning_run.model")(sequelize);
const PlatformAuditLog = require("../modules/platform/audit/platform_audit_log.model")(sequelize);
const PlatformRole = require("../modules/platform/rbac/platform_role.model")(sequelize);
const PlatformPermission = require("../modules/platform/rbac/platform_permission.model")(sequelize);
const PlatformRolePermission = require("../modules/platform/rbac/platform_role_permission.model")(sequelize);
const Plan = require("../modules/platform/subscriptions/plan.model")(sequelize);
const TenantSubscription = require("../modules/platform/subscriptions/tenant_subscription.model")(sequelize);
const SubscriptionEvent = require("../modules/platform/subscriptions/subscription_event.model")(sequelize);
const SubscriptionPayment = require("../modules/platform/subscriptions/subscription_payment.model")(sequelize);
const SubscriptionInvoice = require("../modules/platform/subscriptions/subscription_invoice.model")(sequelize);
const SubscriptionNotification = require("../modules/platform/subscriptions/subscription_notification.model")(sequelize);
const InvoiceSequence = require("../modules/platform/subscriptions/invoice_sequence.model")(sequelize);
const PlatformSetting = require("../modules/platform/subscriptions/platform_setting.model")(sequelize);

// --- Tenant core (MySkin tables + tenant_id) ------------------------------------
const Store = require("../modules/stores/stores.model")(sequelize);
const Role = require("../modules/roles/roles.model")(sequelize);
const Permission = require("../modules/permissions/permissions.model")(sequelize);
const RolePermission = require("../modules/roles/role_permissions.model")(sequelize);
const User = require("../modules/users/users.model")(sequelize);
const UserStoreAssign = require("../modules/users/user_store_assignments.model")(sequelize);
const RefreshToken = require("../modules/auth/refresh_token.model")(sequelize);
const AuditLog = require("../modules/auditLog/audit_log.model")(sequelize);

// --- Catalog & website ----------------------------------------------------------
const Category = require("../modules/categories/categories.model")(sequelize);
const Banner = require("../modules/banners/banners.model")(sequelize);
const { HomeSection, HomeSectionItem } = require("../modules/homeSections/home_section.model")(sequelize);

// --- Accounting (chart of accounts) ---------------------------------------------
const AccountCategory = require("../modules/accounting/account_category.model")(sequelize);
const LedgerAccount = require("../modules/accounting/ledger_account.model")(sequelize);
const LedgerAccountMapping = require("../modules/accounting/ledger_account_mapping.model")(sequelize);

// --- MySkin business modules (tenant_id added; see database/tenantScope.js) -----
const AppConfig = require("../modules/config/app_config.model")(sequelize);
const Product = require("../modules/products/products.model")(sequelize);
const ProductBarcode = require("../modules/products/product_barcodes.model")(sequelize);
const ProductInventory = require("../modules/inventory/product_inventory.model")(sequelize);
const ProductBatch = require("../modules/inventory/product_batches.model")(sequelize);
const StockMovement = require("../modules/inventory/stock_movements.model")(sequelize);
const Vendor = require("../modules/vendors/vendors.model")(sequelize);
const Customer = require("../modules/customers/customers.model")(sequelize);
const LoyaltyTransaction = require("../modules/customers/loyalty_transactions.model")(sequelize);
const Sale = require("../modules/sales/sales.model")(sequelize);
const SaleItem = require("../modules/sales/sale_items.model")(sequelize);
const SalePayment = require("../modules/sales/sale_payments.model")(sequelize);
const Quotation = require("../modules/quotations/quotations.model")(sequelize);
const QuotationItem = require("../modules/quotations/quotation_items.model")(sequelize);
const Purchase = require("../modules/purchases/purchases.model")(sequelize);
const PurchaseItem = require("../modules/purchases/purchase_items.model")(sequelize);
const PurchasePayment = require("../modules/purchases/purchase_payments.model")(sequelize);
const Return = require("../modules/returns/returns.model")(sequelize);
const ReturnItem = require("../modules/returns/return_items.model")(sequelize);
const CashRegister = require("../modules/cash/cash_register.model")(sequelize);
const CashMovement = require("../modules/cash/cash_movement.model")(sequelize);
const Notification = require("../modules/notifications/notifications.model")(sequelize);
const CustomerPayment = require("../modules/customerPayments/customer_payments.model")(sequelize);
const SupplierPayment = require("../modules/supplierPayments/supplier_payments.model")(sequelize);
const Wastage = require("../modules/wastage/wastage.model")(sequelize);
const VendorReturn = require("../modules/vendorReturns/vendor_returns.model")(sequelize);
const QuotationVersion = require("../modules/quotations/quotation_version.model")(sequelize);
const StoreProductPrice = require("../modules/products/store_product_price.model")(sequelize);
const Discount = require("../modules/discounts/discounts.model")(sequelize);
const DiscountTier = require("../modules/discounts/discount_tier.model")(sequelize);
const OfferProduct = require("../modules/discounts/offer_product.model")(sequelize);
const OfferConflict = require("../modules/discounts/offer_conflict.model")(sequelize);
const OfferAuditLog = require("../modules/discounts/offer_audit_log.model")(sequelize);
const ExpenseCategory = require("../modules/expenses/expense_category.model")(sequelize);
const Expense = require("../modules/expenses/expenses.model")(sequelize);
const Unit = require("../modules/units/units.model")(sequelize);
const UomValue = require("../modules/units/uom_value.model")(sequelize);
const TaxGroup = require("../modules/taxes/tax_group.model")(sequelize);
const ProductVariant = require("../modules/products/product_variant.model")(sequelize);
const BarcodeChangeLog = require("../modules/products/barcode_change_log.model")(sequelize);
const AccountLedger = require("../modules/accountLedger/account_ledger.model")(sequelize);
const PurchaseReturn = require("../modules/purchaseReturns/purchase_returns.model")(sequelize);
const PurchaseReturnItem = require("../modules/purchaseReturns/purchase_return_items.model")(sequelize);
const Employee = require("../modules/employees/employees.model")(sequelize);
const SalaryPayment = require("../modules/employees/salary_payment.model")(sequelize);
const JournalEntry = require("../modules/journalEntries/journal_entry.model")(sequelize);
const JournalEntryLine = require("../modules/journalEntries/journal_entry_line.model")(sequelize);
const ContraVoucher = require("../modules/contraVouchers/contra_voucher.model")(sequelize);
const CreditNote = require("../modules/creditNotes/credit_note.model")(sequelize);
const CreditNoteLine = require("../modules/creditNotes/credit_note_line.model")(sequelize);
const DebitNote = require("../modules/debitNotes/debit_note.model")(sequelize);
const DebitNoteLine = require("../modules/debitNotes/debit_note_line.model")(sequelize);
const Asset = require("../modules/assets/asset.model")(sequelize);
const PayrollRun = require("../modules/payroll/payroll_run.model")(sequelize);
const PayrollRunLine = require("../modules/payroll/payroll_run_line.model")(sequelize);
const PayrollAdvance = require("../modules/payroll/payroll_advance.model")(sequelize);
const PaymentSource = require("../modules/paymentSources/payment_source.model")(sequelize);
const RecurringJE = require("../modules/recurringJE/recurring_je.model")(sequelize);
const RecurringJELine = require("../modules/recurringJE/recurring_je_line.model")(sequelize);
const CustomerRefreshToken = require("../modules/customer-auth/customer_refresh_token.model")(sequelize);
const CustomerCart = require("../modules/customer-cart/cart.model")(sequelize);
const CustomerWishlist = require("../modules/customer-wishlist/wishlist.model")(sequelize);
const CustomerAddress = require("../modules/customer-address/address.model")(sequelize);
const CustomerPasswordReset = require("../modules/customer-auth/customer_password_reset.model")(sequelize);
const Brand = require("../modules/brands/brands.model")(sequelize);
const OfferStrip = require("../modules/offerStrips/offer_strips.model")(sequelize);
const { ProductReview, ReviewHelpfulVote } = require("../modules/reviews/review.model")(sequelize);
const Seller = require("../modules/sellers/seller.model")(sequelize);
const SellerPayout = require("../modules/sellers/seller_payout.model")(sequelize);
const SellerClawback = require("../modules/sellers/seller_clawback.model")(sequelize);
const OrderNotificationLog = require("../modules/order-notifications/order_notification_log.model")(sequelize);
const RazorpayOrder = require("../modules/storefront/razorpay_order.model")(sequelize);
const PaymentWebhookEvent = require("../modules/payment/payment_webhook_event.model")(sequelize);
const PaymentCustomer = require("../modules/payment/payment_customer.model")(sequelize);
const NewsletterSubscriber = require("../modules/storefront/newsletter_subscriber.model")(sequelize);

const models = {
  PlatformUser,
  PlatformRefreshToken,
  Tenant,
  TenantDomain,
  PlatformModule,
  TenantModule,
  TenantSetting,
  ProvisioningRun,
  PlatformAuditLog,
  PlatformRole,
  PlatformPermission,
  PlatformRolePermission,
  Store,
  Role,
  Permission,
  RolePermission,
  User,
  UserStoreAssign,
  RefreshToken,
  AuditLog,
  Category,
  Banner,
  HomeSection,
  HomeSectionItem,
  AccountCategory,
  LedgerAccount,
  LedgerAccountMapping,
  AppConfig,
  Product,
  ProductBarcode,
  ProductInventory,
  ProductBatch,
  StockMovement,
  Vendor,
  Customer,
  LoyaltyTransaction,
  Sale,
  SaleItem,
  SalePayment,
  Quotation,
  QuotationItem,
  Purchase,
  PurchaseItem,
  PurchasePayment,
  Return,
  ReturnItem,
  CashRegister,
  CashMovement,
  Notification,
  CustomerPayment,
  SupplierPayment,
  Wastage,
  VendorReturn,
  QuotationVersion,
  StoreProductPrice,
  Discount,
  DiscountTier,
  OfferProduct,
  OfferConflict,
  OfferAuditLog,
  ExpenseCategory,
  Expense,
  Unit,
  UomValue,
  TaxGroup,
  ProductVariant,
  BarcodeChangeLog,
  AccountLedger,
  PurchaseReturn,
  PurchaseReturnItem,
  Employee,
  SalaryPayment,
  JournalEntry,
  JournalEntryLine,
  ContraVoucher,
  CreditNote,
  CreditNoteLine,
  DebitNote,
  DebitNoteLine,
  Asset,
  PayrollRun,
  PayrollRunLine,
  PayrollAdvance,
  PaymentSource,
  RecurringJE,
  RecurringJELine,
  CustomerRefreshToken,
  CustomerCart,
  CustomerWishlist,
  CustomerAddress,
  CustomerPasswordReset,
  Brand,
  OfferStrip,
  ProductReview,
  ReviewHelpfulVote,
  Seller,
  SellerPayout,
  SellerClawback,
  OrderNotificationLog,
  RazorpayOrder,
  PaymentWebhookEvent,
  PaymentCustomer,
  NewsletterSubscriber,
  Plan,
  TenantSubscription,
  SubscriptionEvent,
  SubscriptionPayment,
  SubscriptionInvoice,
  SubscriptionNotification,
  InvoiceSequence,
  PlatformSetting,
};

Object.values(models).forEach((model) => {
  if (typeof model.associate === "function") model.associate(models);
});

module.exports = { sequelize, ...models };
