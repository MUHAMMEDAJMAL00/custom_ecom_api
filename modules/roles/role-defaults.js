"use strict";

const { TENANT_ROLES } = require("../../config/constants");

// Default permissions of the system roles, from MySkin seeders/05-role-permissions.js
// (admin = all, manager = all but structure changes, cashier → staff).

const MANAGER_EXCLUDE = [
  "stores:create", "stores:update", "stores:delete",
  "roles:create", "roles:update", "roles:delete",
  "permissions:create", "permissions:update", "permissions:delete",
  "users:delete",
];

const STAFF_ALLOW = [
  "products:read", "categories:read", "inventory:read", "units:read",
  "customers:create", "customers:read", "customers:update",
  "sales:create", "sales:read", "quotations:create", "quotations:read",
  "returns:create", "returns:read",
  "discounts:read",
  "customer_payments:create", "customer_payments:read",
  "vendors:read",
  "config:read", "cash_register:read", "cash_register:update", "dashboard:read", "payment_sources:read",
  "notifications:read", "notifications:update",
];

const SYSTEM_ROLES = [
  { name: TENANT_ROLES.OWNER, description: "Shop owner: full access to the shop" },
  { name: TENANT_ROLES.ADMIN, description: "Full access to the shop" },
  { name: TENANT_ROLES.MANAGER, description: "Manage shop operations" },
  { name: TENANT_ROLES.STAFF, description: "Process sales and view stock" },
];

/** Permission rows (from `grantable`) that a system role gets by default. */
function defaultPermissionsFor(roleName, grantable) {
  const key = (p) => `${p.module}:${p.action}`;
  switch (roleName) {
    case TENANT_ROLES.OWNER:
    case TENANT_ROLES.ADMIN:
      return grantable;
    case TENANT_ROLES.MANAGER:
      return grantable.filter((p) => !MANAGER_EXCLUDE.includes(key(p)));
    case TENANT_ROLES.STAFF:
      return grantable.filter((p) => STAFF_ALLOW.includes(key(p)));
    default:
      return [];
  }
}

/** Owner and Admin pass every permission check inside their own tenant. */
const isFullAccessRole = (roleName) =>
  [TENANT_ROLES.OWNER, TENANT_ROLES.ADMIN].includes((roleName || "").toLowerCase());

module.exports = { SYSTEM_ROLES, defaultPermissionsFor, isFullAccessRole };
