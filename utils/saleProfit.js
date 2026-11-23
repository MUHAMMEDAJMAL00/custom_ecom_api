"use strict";

const PROFIT_STATUSES = ["completed", "delivered"];

const toNum = (value) => {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : 0;
};

const round2 = (value) => Math.round(value * 100) / 100;

const isProfitRealized = (status) =>
  PROFIT_STATUSES.includes(String(status || "completed").toLowerCase());

const saleFinancialsPosted = (sale) => {
  if (sale.financials_posted === undefined || sale.financials_posted === null) {
    return isProfitRealized(sale.status);
  }
  return Number(sale.financials_posted) === 1;
};

// Platform profit per sale line:
// - own stock: net revenue (ex tax) minus cost of goods
// - seller stock: commission earned, less the tax collected on that line
const linePlatformProfit = (item) => {
  if (item.seller_id != null) return round2(toNum(item.commission_amount) - toNum(item.tax_amount));
  const netRevenue = toNum(item.total_price) - toNum(item.tax_amount);
  const cost = toNum(item.purchase_price) * toNum(item.quantity);
  return round2(netRevenue - cost);
};

// What the platform itself gives up for a line: its own cost, or the seller's
// share that has to be paid out. The seller payable is a platform cost even
// though the goods were never owned by the shop.
const linePlatformCost = (item) => {
  if (item.seller_id != null) return toNum(item.seller_earning);
  return toNum(item.purchase_price) * toNum(item.quantity);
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

const salePlatformCost = (sale) => {
  const items = Array.isArray(sale.items) ? sale.items : [];
  const shipping = toNum(sale.shipping_cost);
  if (!items.length) return round2(toNum(sale.total_cost) + shipping);
  return round2(items.reduce((sum, item) => sum + linePlatformCost(item), 0) + shipping);
};

const salePlatformProfit = (sale) => {
  if (!saleFinancialsPosted(sale)) return 0;

  const items = Array.isArray(sale.items) ? sale.items : [];
  if (!items.length) {
    const netRevenue = toNum(sale.total_amount) - toNum(sale.tax_amount);
    return round2(netRevenue - toNum(sale.total_cost) - toNum(sale.shipping_cost) + toNum(sale.round_off));
  }

  let profit = 0;
  let itemDiscounts = 0;
  for (const item of items) {
    profit += linePlatformProfit(item);
    itemDiscounts += toNum(item.discount_amount);
  }

  const orderDiscounts = Math.max(0, toNum(sale.discount_amount) - itemDiscounts);
  profit -= orderDiscounts;
  // Shipping charge is customer revenue; courier cost is a platform expense.
  profit += toNum(sale.shipping_charge) - toNum(sale.shipping_cost);
  profit += toNum(sale.round_off);

  return round2(profit);
};

// Net figures for a sale after completed returns. `returns` is the list of Return
// instances (with items) for this sale. Used by reports so partial returns do not
// leave the whole sale out of the totals.
const saleNetFigures = (sale, returns = []) => {
  const items = Array.isArray(sale.items) ? sale.items : [];
  if (!items.length) {
    const profit = salePlatformProfit(sale);
    return {
      netRevenue: toNum(sale.total_amount),
      netTax: toNum(sale.tax_amount),
      netCost: round2(toNum(sale.total_amount) - toNum(sale.tax_amount) - profit),
      profit,
      returnFinal: 0,
      returnTax: 0,
    };
  }

  const itemById = new Map(items.map((item) => [item.id, item]));
  const returnedQty = new Map();
  let returnFinal = 0;
  let returnTax = 0;
  let ownReturnCost = 0;

  for (const ret of returns) {
    const gross = toNum(ret.total_amount);
    const fee = toNum(ret.restocking_fee);
    const final = Math.max(0, gross - fee);
    returnFinal += final;
    for (const ri of ret.items || []) {
      const si = itemById.get(ri.sale_item_id);
      if (!si) continue;
      const qty = toNum(ri.quantity);
      const soldQty = toNum(si.quantity) || 1;
      const share = Math.min(qty / soldQty, 1);
      returnTax += toNum(si.tax_amount) * share;
      returnedQty.set(si.id, (returnedQty.get(si.id) || 0) + qty);
      if (si.seller_id == null && Number(ri.restock) !== 0) {
        ownReturnCost += toNum(si.purchase_price) * qty;
      }
    }
  }

  returnFinal = Math.min(returnFinal, toNum(sale.total_amount));
  returnTax = Math.min(returnTax, toNum(sale.tax_amount));

  let ownCost = 0;
  let sellerCost = 0;
  for (const si of items) {
    const soldQty = toNum(si.quantity);
    const returned = returnedQty.get(si.id) || 0;
    const remainingRatio = soldQty > 0 ? Math.max(0, (soldQty - returned) / soldQty) : 1;
    if (si.seller_id != null) {
      const rate = si.commission_rate == null ? null : toNum(si.commission_rate);
      if (rate == null) {
        // Older rows: the stored earning is already net of any completed return.
        sellerCost += toNum(si.seller_earning);
      } else {
        const commission = round2((toNum(si.total_price) * rate) / 100);
        sellerCost += (toNum(si.total_price) - commission) * remainingRatio;
      }
    } else {
      ownCost += toNum(si.purchase_price) * soldQty;
    }
  }
  ownCost = Math.max(0, ownCost - ownReturnCost);

  const netRevenue = round2(toNum(sale.total_amount) - returnFinal);
  const netTax = round2(toNum(sale.tax_amount) - returnTax);
  const netCost = round2(ownCost + sellerCost + toNum(sale.shipping_cost));
  return {
    netRevenue,
    netTax,
    netCost,
    profit: round2(netRevenue - netTax - netCost),
    returnFinal: round2(returnFinal),
    returnTax: round2(returnTax),
  };
};

module.exports = {
  PROFIT_STATUSES,
  isProfitRealized,
  saleFinancialsPosted,
  linePlatformProfit,
  linePlatformCost,
  saleOwnCost,
  salePlatformCost,
  salePlatformProfit,
  saleNetFigures,
};
