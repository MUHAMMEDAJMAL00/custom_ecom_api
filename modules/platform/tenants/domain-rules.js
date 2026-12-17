"use strict";

const env = require("../../../config/env");
const { TENANT_STATUS, RESERVED_SLUGS } = require("../../../config/constants");
const { Tenant, TenantDomain } = require("../../../database/index");

// Shared rules for shop addresses, used by the create wizard and the Domains screen.

// Same shape as a shop slug: 3–40 lowercase letters, numbers or hyphens.
const SUBDOMAIN_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;

/** "electronics" → "electronics.<PLATFORM_ROOT_DOMAIN>" */
const platformHost = (label) => `${label}.${env.platform.rootDomain}`;

/** True for the root domain itself or any name under it. */
const isUnderPlatform = (host) => host === env.platform.rootDomain || host.endsWith(`.${env.platform.rootDomain}`);

/** Why a subdomain label cannot be used (format only), or null. */
function subdomainFormatProblem(label) {
  if (!SUBDOMAIN_PATTERN.test(label)) return "Use 3–40 lowercase letters, numbers or hyphens, not starting or ending with a hyphen.";
  if (RESERVED_SLUGS.includes(label)) return "This name is reserved.";
  return null;
}

/**
 * A deleted shop keeps its rows for the purge window, but never its addresses.
 * Frees `host` if only a deleted shop holds it, so another shop can take it.
 * Returns true when the host is free afterwards.
 */
async function releaseIfHeldByDeletedShop(host, transaction) {
  const row = await TenantDomain.findOne({
    where: { domain: host },
    include: [{ model: Tenant, attributes: ["id", "status"] }],
    transaction,
  });
  if (!row) return true;
  if (row.Tenant && row.Tenant.status !== TENANT_STATUS.DELETED) return false;
  await row.destroy({ transaction });
  return true;
}

/** "This domain is already connected to <shop>." for a host a live shop holds. */
async function takenMessage(host, transaction) {
  const row = await TenantDomain.findOne({
    where: { domain: host },
    include: [{ model: Tenant, attributes: ["name", "slug"] }],
    transaction,
  });
  const shop = row && row.Tenant ? `${row.Tenant.name} (${row.Tenant.slug})` : "another shop";
  return `${host} is already connected to ${shop}. Remove it there first.`;
}

module.exports = { SUBDOMAIN_PATTERN, platformHost, isUnderPlatform, subdomainFormatProblem, releaseIfHeldByDeletedShop, takenMessage };
