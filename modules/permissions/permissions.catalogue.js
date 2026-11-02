"use strict";

// Global permission catalogue: MySkin's seeders/02-permissions.js plus the prefixes its
// later migrations and nav-config.ts use (reviews, taxes, wastages, sellers,
// home_sections, payment_sources). Synced into `permissions` by sync-catalogue.

const CRUD = ["create", "read", "update", "delete"];

const ACTIONS = {
  stores: CRUD,
  users: CRUD,
  roles: CRUD,
  permissions: CRUD,
  categories: CRUD,
  products: CRUD,
  inventory: CRUD,
  units: CRUD,
  taxes: CRUD,
  vendors: CRUD,
  customers: CRUD,
  sales: CRUD,
  purchases: CRUD,
  quotations: CRUD,
  returns: CRUD,
  wastages: CRUD,
  expenses: CRUD,
  discounts: CRUD,
  offer_strips: CRUD,
  banners: CRUD,
  home_sections: CRUD,
  reviews: CRUD,
  sellers: CRUD,
  payment_sources: CRUD,
  customer_payments: CRUD,
  supplier_payments: CRUD,
  notifications: CRUD,
  account_categories: CRUD,
  ledger_accounts: CRUD,
  journal_entries: CRUD,
  contra_vouchers: CRUD,
  credit_notes: CRUD,
  debit_notes: CRUD,
  assets: CRUD,
  payroll: CRUD,
  employees: CRUD,
  recurring_jes: CRUD,
  audit_log: ["read"],
  reports: ["read"],
  dashboard: ["read"],
  config: ["read", "update"],
  centrix: ["read", "create"],
  cash_register: ["read", "update"],
};

const PERMISSIONS = Object.entries(ACTIONS).flatMap(([module, actions]) =>
  actions.map((action) => ({ module, action, description: `${action} ${module.replace(/_/g, " ")}` })),
);

module.exports = { ACTIONS, PERMISSIONS };
