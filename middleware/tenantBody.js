"use strict";

/**
 * tenant_id always comes from the resolved request, never from the client.
 * stripTenant runs on every tenant route; injectTenant puts the resolved tenant into
 * the body for Joi schemas copied from MySkin that expect it (like injectStore).
 */
const stripTenant = (req, res, next) => {
  if (req.body && typeof req.body === "object" && "tenant_id" in req.body) {
    const { tenant_id, ...rest } = req.body;
    req.body = rest;
  }
  next();
};

const injectTenant = (req, res, next) => {
  req.body = { ...(req.body || {}), tenant_id: req.tenantId };
  next();
};

/** Puts the caller's branch into req.body.store_id (MySkin injectStore). */
const injectStore = (req, res, next) => {
  if (req.storeId) req.body = { ...req.body, store_id: req.storeId };
  next();
};

/** Drops store_id from the body: for updates, where moving a record between branches is not allowed. */
const stripStore = (req, res, next) => {
  if (req.body && "store_id" in req.body) {
    const { store_id, ...rest } = req.body;
    req.body = rest;
  }
  next();
};

module.exports = { stripTenant, injectTenant, injectStore, stripStore };
