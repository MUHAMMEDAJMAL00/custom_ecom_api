"use strict";

// How marketplace commission is decided (one rule everywhere):
//
//   1. Each order line is charged on what the customer pays for that line:
//        line total = unit price × quantity (GST included, before any order coupon)
//   2. Rate = the seller's own commission % if set in admin (Sellers → Edit),
//      otherwise the marketplace default % (Sellers → Commission settings).
//   3. commission = line total × rate / 100;  seller earning = line total − commission
//   4. An order with several products is just several lines: each line uses the rate
//      of the seller who sold it, and the order's commission is the sum of its lines.
//   5. The rate is saved on each line when the order is placed, so changing a rate
//      later never changes past orders or payouts. Returned goods reduce the line.

const env = require("../../config/env");
const configService = require("../config/config.service");
const { currentTenantId } = require("../../utils/tenantContext");

const KEY = "seller_default_commission_pct";
const CACHE_MS = 60 * 1000;
const cache = new Map(); // tenant id -> rate; the setting is per shop

const cacheKey = () => currentTenantId() ?? "platform";

/** Marketplace default commission %: admin setting, else SELLER_DEFAULT_COMMISSION_PCT, else 10. */
async function defaultRate() {
  const key = cacheKey();
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;
  const row = await configService.getConfig(KEY, null);
  const value = row && row.config_value !== null && row.config_value !== "" && !isNaN(parseFloat(row.config_value))
    ? parseFloat(row.config_value)
    : env.marketplace.defaultCommissionRate;
  cache.set(key, { value, expires: Date.now() + CACHE_MS });
  return value;
}

async function setDefaultRate(rate) {
  await configService.setConfig({
    config_key: KEY,
    config_value: String(rate),
    data_type: "number",
    description: "Marketplace commission % for sellers without their own rate",
    store_id: null,
  });
  cache.delete(cacheKey());
  return defaultRate();
}

/** Rate that applies to a seller right now. */
async function rateFor(seller) {
  return seller && seller.commission_rate != null ? parseFloat(seller.commission_rate) : defaultRate();
}

/** Commission split for one order line. */
function split(lineTotal, rate) {
  const gross = parseFloat(lineTotal);
  const commission = Math.round(gross * rate) / 100;
  return { commission_amount: commission, seller_earning: Math.round((gross - commission) * 100) / 100 };
}

module.exports = { defaultRate, setDefaultRate, rateFor, split };
