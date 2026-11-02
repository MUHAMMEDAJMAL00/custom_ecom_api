"use strict";

const PROFIT_STATUSES = ["completed", "delivered"];

const toNum = (value) => {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : 0;
};

const round2 = (value) => Math.round(value * 100) / 100;

const isProfitRealized = (status) =>
  PROFIT_STATUSES.includes(String(status || "completed").toLowerCase());

// Platform profit per sale line:
// - own stock: net revenue (ex tax) minus cost of goods
// - seller stock: platform commission only (seller keeps the rest)
const linePlatformProfit = (item) => {
  if (item.seller_id != null) return toNum(item.commission_amount);
  const netRevenue = toNum(item.total_price) - toNum(item.tax_amount);
  const cost = toNum(item.purchase_price) * toNum(item.quantity);
  return round2(netRevenue - cost);
};

const saleOwnCost = (sale) => {
  const items = Array.isArray(sale.items) ? sale.items : [];
  return round2(
    items.reduce((sum, item) => {
      if (item.seller_id != null) return sum;
      return sum + toNum(item.purchase_price) * toNum(item.quantity);
    }, 0)
  );
};

const salePlatformProfit = (sale) => {
  if (!isProfitRealized(sale.status)) return 0;

  const items = Array.isArray(sale.items) ? sale.items : [];
  if (!items.length) {
    const netRevenue = toNum(sale.total_amount) - toNum(sale.tax_amount);
    return round2(
      netRevenue -
        toNum(sale.total_cost) -
        toNum(sale.shipping_charge) +
        toNum(sale.round_off)
    );
  }

  let profit = 0;
  let itemDiscounts = 0;
  for (const item of items) {
    profit += linePlatformProfit(item);
    itemDiscounts += toNum(item.discount_amount);
  }

  const orderDiscounts = Math.max(0, toNum(sale.discount_amount) - itemDiscounts);
  profit -= orderDiscounts;
  profit += toNum(sale.round_off);

  return round2(profit);
};

module.exports = {
  PROFIT_STATUSES,
  isProfitRealized,
  linePlatformProfit,
  saleOwnCost,
  salePlatformProfit,
};
