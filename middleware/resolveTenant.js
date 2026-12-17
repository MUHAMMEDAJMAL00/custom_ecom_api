"use strict";

const { Op } = require("sequelize");
const env = require("../config/env");
const { TENANT_STATUS } = require("../config/constants");
const AppError = require("../utils/AppError");
const { runWithTenant } = require("../utils/tenantContext");
const subscriptionStatus = require("../modules/platform/subscriptions/status");

// Finds the tenant for a request before any tenant data is touched (task1.md §7.2).
// Production: from the Host header, via verified tenant_domains rows only.
// Development/test: X-Tenant header or ?tenant=<slug> may pick the tenant instead.
// Production: the same, but only on the shared admin hosts listed in ADMIN_HOSTS.
// The only place that knows how a tenant is located, so a database-per-tenant
// option can be added here later without touching the modules.

const CACHE_MS = 60 * 1000;
const hostCache = new Map(); // host -> { tenantId, expires }
const tenantCache = new Map(); // tenantId -> { tenant, expires }

const TENANT_ATTRIBUTES = ["id", "public_id", "name", "slug", "status", "currency", "timezone", "locale", "layout_template", "logo_url", "favicon_url", "email", "phone"];

function cached(map, key) {
  const hit = map.get(key);
  return hit && hit.expires > Date.now() ? hit : null;
}

// X-Forwarded-Host is client-controlled unless the proxy overwrites it, so it is only read
// when the deployment says so. nginx should pass the real host as Host ($host).
const TRUST_FORWARDED_HOST = process.env.TRUST_FORWARDED_HOST === "true";

/** Host without port, lowercased, or null. */
function hostOf(req) {
  const header = (TRUST_FORWARDED_HOST && req.headers["x-forwarded-host"]) || req.headers.host || "";
  const raw = header.split(",")[0].trim().toLowerCase();
  return raw.replace(/:\d+$/, "") || null;
}

async function tenantIdForHost(host) {
  if (!host) return null;
  const hit = cached(hostCache, host);
  if (hit) return hit.tenantId;
  const { TenantDomain } = require("../database/index");
  const row = await TenantDomain.findOne({
    where: { domain: host, verified_at: { [Op.ne]: null } },
    attributes: ["tenant_id"],
    raw: true,
  });
  const tenantId = row ? row.tenant_id : null;
  hostCache.set(host, { tenantId, expires: Date.now() + CACHE_MS });
  return tenantId;
}

async function tenantIdForSlug(slug) {
  const { Tenant } = require("../database/index");
  // A deleted shop's slug can be reused, so skip deleted rows and prefer the newest
  const row = await Tenant.findOne({
    where: { slug: String(slug).toLowerCase(), status: { [Op.ne]: TENANT_STATUS.DELETED } },
    attributes: ["id"],
    order: [["id", "DESC"]],
    raw: true,
  });
  return row ? row.id : null;
}

async function loadTenant(tenantId) {
  const hit = cached(tenantCache, tenantId);
  if (hit) return hit.tenant;
  const { Tenant, TenantSubscription } = require("../database/index");
  const tenant = await Tenant.findByPk(tenantId, { attributes: TENANT_ATTRIBUTES, raw: true });
  if (tenant) {
    // Cached with the shop; status is worked out per request from the dates
    tenant.subscription = await TenantSubscription.findOne({
      where: { tenant_id: tenantId },
      attributes: ["ends_at", "grace_days", "trial_ends_at", "cancelled_at"],
      raw: true,
    });
  }
  tenantCache.set(tenantId, { tenant, expires: Date.now() + CACHE_MS });
  return tenant;
}

/** Call after a tenant's status, profile or domains change. */
function forgetTenant(tenantId) {
  if (tenantId) tenantCache.delete(tenantId);
  else tenantCache.clear();
  hostCache.clear();
}

/** The tenant row for a request (no status check), or null. */
async function findTenantForRequest(req) {
  let tenantId = null;
  // Shared admin host: one address manages every shop, so the shop comes from the request
  const canPick = env.platform.allowTenantHeader || env.platform.adminHosts.includes(hostOf(req));
  const picked = canPick && (req.headers["x-tenant"] || req.query.tenant);
  if (picked) tenantId = await tenantIdForSlug(picked);
  else tenantId = await tenantIdForHost(hostOf(req));
  return tenantId ? loadTenant(tenantId) : null;
}

/** Throws the storefront/admin "shop unavailable" errors (screen 36). */
function assertUsable(tenant) {
  if (!tenant || tenant.status === TENANT_STATUS.DELETED) {
    throw new AppError("There is no shop at this address.", 404, "tenant_not_found");
  }
  if (tenant.status === TENANT_STATUS.SUSPENDED) {
    throw new AppError("This shop is temporarily unavailable. Please check back later.", 423, "tenant_suspended");
  }
  if (tenant.status !== TENANT_STATUS.ACTIVE) {
    throw new AppError("This shop is being set up.", 503, "tenant_not_ready");
  }
}

// While a shop's plan has ended, staff can still sign in and read their own subscription
// (the admin then shows "Your plan has ended"); everything else is closed.
const OPEN_WHEN_ENDED = [/^\/auth(\/|$)/, /^\/subscription(\/|$)/];

/** Throws 402 subscription_expired once the subscription has ended (after grace) or was cancelled. */
function assertSubscription(req, tenant) {
  if (subscriptionStatus.isUsable(tenant.subscription)) return;
  if (OPEN_WHEN_ENDED.some((rule) => rule.test(req.path))) return;
  const storefront = req.path.startsWith("/storefront") || req.path.startsWith("/seller");
  throw new AppError(
    storefront
      ? "This shop is temporarily unavailable. Please check back later."
      : "Your plan has ended. Contact the platform team to renew it.",
    402,
    "subscription_expired",
  );
}

async function resolveTenant(req, res, next) {
  try {
    const tenant = await findTenantForRequest(req);
    assertUsable(tenant);
    assertSubscription(req, tenant);
    req.tenant = tenant;
    req.tenantId = tenant.id;
  } catch (err) {
    return next(err);
  }
  // Everything after this runs in the tenant's context (database/tenantScope.js)
  runWithTenant(req.tenantId, () => next(), { shopName: req.tenant.name });
}

module.exports = { resolveTenant, forgetTenant, findTenantForRequest, hostOf };
