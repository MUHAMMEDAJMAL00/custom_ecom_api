"use strict";

const { AsyncLocalStorage } = require("async_hooks");

// The tenant of the current request, available to any code it calls (services,
// Sequelize hooks) without passing tenantId around. Set by resolveTenant.

const storage = new AsyncLocalStorage();

/** Runs fn (and everything async it starts) inside the tenant's context. */
function runWithTenant(tenantId, fn, { shopName = null } = {}) {
  return storage.run({ tenantId, shopName }, fn);
}

/** Tenant id of the current request, or null outside a tenant request (platform, jobs). */
function currentTenantId() {
  return storage.getStore()?.tenantId ?? null;
}

/** The current shop's display name, for customer emails, SMS and invoices. */
function currentShopName() {
  return storage.getStore()?.shopName || "our shop";
}

/** Runs fn with no tenant scope — for platform code that must see every tenant. */
function runUnscoped(fn) {
  return storage.run({ tenantId: null }, fn);
}

module.exports = { runWithTenant, currentTenantId, currentShopName, runUnscoped };
