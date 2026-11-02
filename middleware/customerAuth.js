"use strict";

const { AUDIENCES } = require("../config/constants");
const { verifyToken, passwordVersion, bearer } = require("../utils/tokens");

const CACHE_MS = 30 * 1000;
const cache = new Map();

async function loadCustomer(tenantId, id) {
  const key = `${tenantId}:${id}`;
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;

  const { Customer } = require("../database/index");
  const row = await Customer.findOne({
    where: { id, tenant_id: tenantId, is_active: 1 },
    attributes: ["id", "name", "email", "is_active", "password_changed_at"],
  });
  const value = row
    ? { id: row.id, name: row.name, email: row.email, active: !!row.is_active, pv: passwordVersion(row) }
    : null;
  cache.set(key, { value, expires: Date.now() + CACHE_MS });
  return value;
}

function forgetCustomer(tenantId, id) {
  cache.delete(`${tenantId}:${id}`);
}

/** Storefront customer authentication. A customer token only works on its own shop. */
async function authenticateCustomer(req, res, next) {
  const deny = (message) => res.status(401).json({ success: false, message });
  try {
    const token = bearer(req);
    if (!token) return deny("Access denied. No token provided.");

    const decoded = verifyToken(token, AUDIENCES.CUSTOMER);
    if (!decoded.id || decoded.role !== "customer" || !decoded.tenant_id) {
      return deny("Invalid token payload.");
    }
    if (decoded.tenant_id !== req.tenantId) {
      return deny("Invalid token for this shop. Please login again.");
    }

    const customer = await loadCustomer(req.tenantId, decoded.id);
    if (!customer || !customer.active || (customer.pv && decoded.pv !== customer.pv)) {
      return deny("Session expired. Please login again.");
    }

    req.user = decoded;
    req.customer = customer;
    next();
  } catch (err) {
    if (err.name === "TokenExpiredError") return deny("Session expired. Please login again.");
    if (err.name === "JsonWebTokenError") return deny("Invalid token. Please login again.");
    next(err);
  }
}

/**
 * Same checks as authenticateCustomer, but a missing or invalid token is simply a
 * guest. Used by public pages that personalise their answer (review votes).
 */
async function optionalCustomer(req, _res, next) {
  const token = bearer(req);
  if (!token) return next();
  try {
    const decoded = verifyToken(token, AUDIENCES.CUSTOMER);
    if (
      decoded.id &&
      decoded.role === "customer" &&
      decoded.tenant_id === req.tenantId
    ) {
      const customer = await loadCustomer(req.tenantId, decoded.id);
      if (customer && customer.active && (!customer.pv || customer.pv === decoded.pv)) {
        req.user = decoded;
        req.customer = customer;
        req.customerId = decoded.id;
      }
    }
  } catch {
    // Guest: an expired or foreign token never personalises the response
  }
  return next();
}

module.exports = { authenticateCustomer, optionalCustomer, forgetCustomer };
