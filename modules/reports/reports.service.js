"use strict";

const {
  Sale,
  SaleItem,
  Purchase,
  PurchaseItem,
  Return,
  ReturnItem,
  PurchaseReturn,
  PurchaseReturnItem,
  VendorReturn,
  Product,
  Customer,
  Vendor,
  Store,
  Unit,
  ProductInventory,
  JournalEntry,
  JournalEntryLine,
  LedgerAccount,
  AccountCategory,
  sequelize,
} = require("../../database/index");
const { Op, fn, col, literal } = require("sequelize");
const { localDate, dayBounds } = require("../../utils/tenantDate");
const {
  saleNetFigures,
} = require("../../utils/saleProfit");

// List reports stop here instead of loading every row of a big catalogue
const REPORT_ROW_CAP = 5000;

// ─── Date Filter Helper ───────────────────────────────────────────────────────
const dateFilter = (from, to, field = "created_at") => {
  const filter = {};
  if (from || to) {
    filter[field] = {};
    if (from) filter[field][Op.gte] = from;
    if (to) filter[field][Op.lte] = to + "T23:59:59";
  }
  return filter;
};

// Completed returns grouped by sale, for reports that show net figures after returns.
const loadReturnsBySale = async (saleIds, store_id) => {
  const map = new Map();
  if (!saleIds.length) return map;
  const rows = await Return.findAll({
    where: {
      sale_id: { [Op.in]: saleIds },
      status: { [Op.in]: ["completed", "approved"] },
      ...(store_id ? { store_id } : {}),
    },
    include: [{ model: ReturnItem, as: "items" }],
  });
  for (const row of rows) {
    const list = map.get(row.sale_id) || [];
    list.push(row);
    map.set(row.sale_id, list);
  }
  return map;
};
const getSalesSummary = async ({ store_id, from, to }) => {
  const where = {
    financials_posted: 1,
    status: { [Op.ne]: "cancelled" },
    ...dateFilter(from, to, "financials_posted_at"),
  };
  if (store_id) where.store_id = store_id;

  const sales = await Sale.findAll({
    where,
    include: [
      { model: Customer, attributes: ["id", "name", "phone"], required: false },
      {
        model: SaleItem,
        as: "items",
        required: false,
        attributes: [
          "id", "quantity", "total_price", "discount_amount", "tax_amount",
          "purchase_price", "seller_id", "commission_rate", "commission_amount", "seller_earning",
        ],
      },
    ],
  });

  const returnsBySale = await loadReturnsBySale(sales.map((s) => s.id), store_id);
  const rows = sales.map((sale) => {
    const json = sale.toJSON ? sale.toJSON() : sale;
    const returns = returnsBySale.get(json.id) || [];
    const creditReturned = returns
      .filter((r) => r.refund_method === "credit")
      .reduce((sum, r) => sum + Math.max(0, parseFloat(r.total_amount || 0) - parseFloat(r.restocking_fee || 0)), 0);
    return {
      json,
      net: saleNetFigures(json, returns),
      netDue: Math.max(0, parseFloat(json.due_amount || 0) - creditReturned),
    };
  });

  const total_sales    = rows.length;
  const total_revenue  = parseFloat(rows.reduce((s, r) => s + r.net.netRevenue, 0).toFixed(2));
  const total_tax      = parseFloat(rows.reduce((s, r) => s + r.net.netTax, 0).toFixed(2));
  const total_discount = rows.reduce((s, r) => s + parseFloat(r.json.discount_amount || 0), 0);
  const total_due      = parseFloat(rows.reduce((s, r) => s + r.netDue, 0).toFixed(2));
  const total_cost     = parseFloat(rows.reduce((s, r) => s + r.net.netCost, 0).toFixed(2));
  const total_profit   = parseFloat(rows.reduce((s, r) => s + r.net.profit, 0).toFixed(2));

  return {
    total_sales, total_orders: total_sales, total_revenue, total_tax, total_discount, total_due, total_cost, total_profit,
    sales: rows.map(({ json, net, netDue }) => ({
      id: json.id,
      invoice_number: json.invoice_number,
      total_amount: json.total_amount,
      net_amount: net.netRevenue,
      return_amount: net.returnFinal,
      shipping_charge: json.shipping_charge,
      shipping_cost: json.shipping_cost,
      paid_amount: json.paid_amount,
      due_amount: netDue,
      status: json.status,
      sale_date: json.sale_date,
      posting_date: json.financials_posted_at || json.sale_date,
      total_profit: net.profit,
      Customer: json.Customer || null,
    })),
  };
};

// ─── 2. Purchase Summary ──────────────────────────────────────────────────────
const getPurchaseSummary = async ({ store_id, from, to }) => {
  const where = { status: "received", ...dateFilter(from, to, "purchase_date") };
  if (store_id) where.store_id = store_id;

  const purchases = await Purchase.findAll({
    where,
    include: [{ model: Vendor, attributes: ["id", "name", "company"], required: false }],
  });

  const returnWhere = {
    status: { [Op.in]: ["approved", "completed"] },
    ...dateFilter(from, to, "return_date"),
  };
  if (store_id) returnWhere.store_id = store_id;
  const purchaseReturns = await PurchaseReturn.findAll({
    where: returnWhere,
    attributes: ["total_amount", "tax_amount"],
  });

  const total_purchases = purchases.length;
  const total_returns = purchaseReturns.reduce((s, x) => s + parseFloat(x.total_amount || 0), 0);
  const total_cost  = Math.max(0, purchases.reduce((s, x) => s + parseFloat(x.total_amount || 0), 0) - total_returns);
  const total_paid  = purchases.reduce((s, x) => s + parseFloat(x.paid_amount || 0),  0);
  const total_due   = Math.max(0, purchases.reduce((s, x) => s + parseFloat(x.due_amount || 0), 0) - total_returns);

  return {
    total_purchases,
    total_returns: parseFloat(total_returns.toFixed(2)),
    total_cost: parseFloat(total_cost.toFixed(2)),
    total_paid,
    total_due: parseFloat(total_due.toFixed(2)),
    purchases,
  };
};

// ─── 3. Profit & Loss (from Journal Entries — full picture) ───────────────────
const getProfitLoss = async ({ store_id, from, to }) => {
  const jeWhere = {};
  if (from || to) {
    jeWhere.date = {};
    if (from) jeWhere.date[Op.gte] = new Date(from);
    if (to)   jeWhere.date[Op.lte] = new Date(new Date(to).setHours(23, 59, 59, 999));
  }
  if (store_id) jeWhere.store_id = parseInt(store_id);

  // Fetch all JE lines for the period, joined to account + category
  const lines = await JournalEntryLine.findAll({
    include: [
      {
        model: JournalEntry,
        where:    jeWhere,
        required: true,
        attributes: [],
      },
      {
        model: LedgerAccount,
        as:       "ledger_account",
        required: true,
        attributes: ["id", "name"],
        include: [{
          model:    AccountCategory,
          as:       "category",
          required: true,
          attributes: ["name", "group"],
        }],
      },
    ],
    attributes: ["debit", "credit"],
  });

  let revenue  = 0;
  let expenses = 0;
  const revenueBreakdown  = {};
  const expenseBreakdown  = {};

  for (const line of lines) {
    const group   = line.ledger_account?.category?.group;
    const accName = line.ledger_account?.name;
    const debit   = parseFloat(line.debit  || 0);
    const credit  = parseFloat(line.credit || 0);

    if (group === "Income") {
      const net = credit - debit; // credit-normal accounts
      revenue  += net;
      revenueBreakdown[accName] = (revenueBreakdown[accName] || 0) + net;
    } else if (group === "Expenditure") {
      const net = debit - credit; // debit-normal accounts
      expenses += net;
      expenseBreakdown[accName] = (expenseBreakdown[accName] || 0) + net;
    }
  }

  const round = (v) => Math.round(v * 100) / 100;

  return {
    revenue:    round(revenue),
    expenses:   round(expenses),
    net_profit: round(revenue - expenses),
    revenue_breakdown: Object.entries(revenueBreakdown)
      .map(([name, amount]) => ({ name, amount: round(amount) }))
      .sort((a, b) => b.amount - a.amount),
    expense_breakdown: Object.entries(expenseBreakdown)
      .map(([name, amount]) => ({ name, amount: round(amount) }))
      .sort((a, b) => b.amount - a.amount),
  };
};

// ─── 4. Top Selling Products ──────────────────────────────────────────────────
const getTopProducts = async ({ store_id, from, to, limit = 10 }) => {
  const saleWhere = {
    financials_posted: 1,
    status: { [Op.ne]: "cancelled" },
    ...dateFilter(from, to, "financials_posted_at"),
  };
  if (store_id) saleWhere.store_id = store_id;

  const sales = await Sale.findAll({
    where: saleWhere,
    attributes: ["id"],
    include: [{
      model: SaleItem,
      as: "items",
      required: false,
      attributes: ["id", "product_id", "product_name", "quantity", "total_price"],
    }],
  });
  const returnsBySale = await loadReturnsBySale(sales.map((s) => s.id), store_id);
  const returnedByItem = new Map();
  for (const list of returnsBySale.values()) {
    for (const ret of list) {
      for (const ri of ret.items || []) {
        returnedByItem.set(ri.sale_item_id, (returnedByItem.get(ri.sale_item_id) || 0) + parseFloat(ri.quantity || 0));
      }
    }
  }

  const products = new Map();
  for (const sale of sales) {
    for (const item of sale.items || []) {
      const sold = parseFloat(item.quantity || 0);
      const returned = returnedByItem.get(item.id) || 0;
      const netQty = Math.max(0, sold - returned);
      if (netQty <= 0) continue;
      const key = `${item.product_id}|${item.product_name}`;
      const row = products.get(key) || { product_id: item.product_id, product_name: item.product_name, total_qty: 0, total_revenue: 0 };
      row.total_qty += netQty;
      row.total_revenue += parseFloat(item.total_price || 0) * (netQty / (sold || 1));
      products.set(key, row);
    }
  }

  return [...products.values()]
    .map((r) => ({ ...r, total_qty: Math.round(r.total_qty * 1000) / 1000, total_revenue: Math.round(r.total_revenue * 100) / 100 }))
    .sort((a, b) => b.total_qty - a.total_qty)
    .slice(0, Math.min(Math.max(parseInt(limit, 10) || 10, 1), 100));
};

// ─── 5. Top Customers ─────────────────────────────────────────────────────────
const getTopCustomers = async ({ store_id, from, to, limit = 10 }) => {
  const where = {
    financials_posted: 1,
    status: { [Op.ne]: "cancelled" },
    customer_id: { [Op.ne]: null },
    ...dateFilter(from, to, "financials_posted_at"),
  };
  if (store_id) where.store_id = store_id;

  const sales = await Sale.findAll({
    where,
    attributes: ["id", "customer_id", "total_amount", "tax_amount", "shipping_cost"],
    include: [
      { model: Customer, attributes: ["id", "name", "phone"], required: true },
      {
        model: SaleItem,
        as: "items",
        required: false,
        attributes: [
          "id", "quantity", "total_price", "discount_amount", "tax_amount",
          "purchase_price", "seller_id", "commission_rate", "commission_amount", "seller_earning",
        ],
      },
    ],
  });
  const returnsBySale = await loadReturnsBySale(sales.map((s) => s.id), store_id);

  const customers = new Map();
  for (const sale of sales) {
    const net = saleNetFigures(sale.toJSON(), returnsBySale.get(sale.id) || []);
    const row = customers.get(sale.customer_id) || {
      customer_id: sale.customer_id,
      total_orders: 0,
      total_spent: 0,
      Customer: sale.Customer,
    };
    row.total_orders += 1;
    row.total_spent += net.netRevenue;
    customers.set(sale.customer_id, row);
  }

  return [...customers.values()]
    .map((r) => ({ ...r, total_spent: Math.round(r.total_spent * 100) / 100 }))
    .filter((r) => r.total_spent > 0)
    .sort((a, b) => b.total_spent - a.total_spent)
    .slice(0, Math.min(Math.max(parseInt(limit, 10) || 10, 1), 100));
};

// ─── 6. Inventory Report ──────────────────────────────────────────────────────
const getInventoryReport = async ({ store_id }) => {
  const where = store_id ? { store_id } : {};
  return ProductInventory.findAll({
    where,
    include: [
      { model: Product, where: { is_active: 1 }, attributes: ["id", "name", "sku", "alert_quantity", "selling_price", "purchase_price"],
        include: [{ model: Unit, as: "UnitRef", attributes: ["name"] }] },
      { model: Store,   attributes: ["id", "name", "code"] },
    ],
    order: [[Product, "name", "ASC"]],
    limit: REPORT_ROW_CAP,
  });
};

// ─── 7. Low Stock Report ──────────────────────────────────────────────────────
const getLowStockReport = async ({ store_id }) => {
  const where = store_id ? { store_id } : {};
  // Filter in SQL so only low rows come back, not the whole inventory
  return ProductInventory.findAll({
    where: { ...where, [Op.and]: [literal("`ProductInventory`.`quantity` <= `Product`.`alert_quantity`")] },
    include: [
      { model: Product, where: { is_active: 1 }, attributes: ["id", "name", "sku", "alert_quantity"],
        include: [{ model: Unit, as: "UnitRef", attributes: ["name"] }] },
      { model: Store,   attributes: ["id", "name", "code"] },
    ],
    limit: REPORT_ROW_CAP,
  });
};

// ─── 8. Returns Report ────────────────────────────────────────────────────────
const getReturnsReport = async ({ store_id, from, to }) => {
  const where = {
    status: { [Op.in]: ["completed", "approved"] },
    ...dateFilter(from, to),
  };
  if (store_id) where.store_id = store_id;

  const [salesReturns, purchaseReturns, vendorReturns] = await Promise.all([
    Return.findAll({ where }),
    PurchaseReturn.findAll({
      where: {
        status: { [Op.in]: ["approved", "completed"] },
        ...dateFilter(from, to, "return_date"),
        ...(store_id ? { store_id } : {}),
      },
    }),
    VendorReturn.findAll({ where: { ...dateFilter(from, to, "return_date"), ...(store_id ? { store_id } : {}) } }),
  ]);

  const sales_returns_total    = salesReturns.reduce((s, x) => s + parseFloat(x.total_amount || 0), 0);
  const purchase_returns_total = purchaseReturns.reduce((s, x) => s + parseFloat(x.total_amount || 0), 0);
  const vendor_returns_total   = vendorReturns.reduce((s, x) => s + parseFloat(x.refund_amount || 0), 0);

  return {
    total_returns:         salesReturns.length + purchaseReturns.length + vendorReturns.length,
    sales_returns_count:   salesReturns.length,
    sales_returns_total,
    purchase_returns_count: purchaseReturns.length,
    purchase_returns_total,
    vendor_returns_count:  vendorReturns.length,
    vendor_returns_total,
    total_refund:          sales_returns_total + purchase_returns_total + vendor_returns_total,
    sales_returns:         salesReturns,
    purchase_returns:      purchaseReturns,
    vendor_returns:        vendorReturns,
  };
};

// ─── 9. Vendor Purchase Report ────────────────────────────────────────────────
const getVendorReport = async ({ store_id, from, to }) => {
  const where = { status: "received", ...dateFilter(from, to, "purchase_date") };
  if (store_id) where.store_id = store_id;

  const rows = await Purchase.findAll({
    attributes: [
      "vendor_id",
      [fn("COUNT", col("Purchase.id")), "total_purchases"],
      [fn("SUM", col("total_amount")), "total_amount"],
      [fn("SUM", col("paid_amount")),  "total_paid"],
      [fn("SUM", col("due_amount")),   "total_due"],
    ],
    where,
    include: [{ model: Vendor, attributes: ["id", "name", "company"], required: true }],
    group: ["vendor_id"],
    order: [[literal("total_amount"), "DESC"]],
    raw:   false,
  });

  const returnWhere = {
    status: { [Op.in]: ["approved", "completed"] },
    ...dateFilter(from, to, "return_date"),
    vendor_id: { [Op.in]: rows.map((r) => r.vendor_id) },
  };
  if (store_id) returnWhere.store_id = store_id;
  const returnRows = await PurchaseReturn.findAll({
    where: returnWhere,
    attributes: ["vendor_id", [fn("SUM", col("total_amount")), "total"]],
    group: ["vendor_id"],
    raw: true,
  });
  const returnedByVendor = new Map(returnRows.map((r) => [r.vendor_id, parseFloat(r.total || 0)]));

  return rows
    .map((row) => {
      const data = row.toJSON();
      const returned = returnedByVendor.get(data.vendor_id) || 0;
      return {
        ...data,
        total_returns: Math.round(returned * 100) / 100,
        total_amount: Math.round(Math.max(0, parseFloat(data.total_amount || 0) - returned) * 100) / 100,
        total_due: Math.round(Math.max(0, parseFloat(data.total_due || 0) - returned) * 100) / 100,
      };
    })
    .sort((a, b) => b.total_amount - a.total_amount);
};

// ─── 10. Daily Summary ────────────────────────────────────────────────────────
const getDailySummary = async ({ store_id, date, timezone }) => {
  // The day runs midnight to midnight in the shop's time zone, not the server's
  const ymd = /^\d{4}-\d{2}-\d{2}$/.test(String(date || "")) ? String(date) : localDate(new Date(), timezone);
  const { start: from, end: to } = dayBounds(ymd, timezone);

  const saleWhere = {
    financials_posted: 1,
    status: { [Op.ne]: "cancelled" },
    financials_posted_at: { [Op.between]: [from, to] },
  };
  const purWhere  = { status: "received",   purchase_date: { [Op.between]: [from, to] } };
  const retWhere  = { status: { [Op.in]: ["completed", "approved"] }, created_at: { [Op.between]: [from, to] } };

  if (store_id) {
    saleWhere.store_id = store_id;
    purWhere.store_id  = store_id;
    retWhere.store_id  = store_id;
  }

  const [sales, purchases, returns] = await Promise.all([
    Sale.findAll({
      where: saleWhere,
      include: [{
        model: SaleItem,
        as: "items",
        required: false,
        attributes: [
          "id", "quantity", "total_price", "discount_amount", "tax_amount",
          "purchase_price", "seller_id", "commission_rate", "commission_amount", "seller_earning",
        ],
      }],
    }),
    Purchase.findAll({ where: purWhere }),
    Return.findAll({ where: retWhere }),
  ]);

  const returnsBySale = await loadReturnsBySale(sales.map((s) => s.id), store_id);
  const net = sales.map((sale) => saleNetFigures(sale.toJSON(), returnsBySale.get(sale.id) || []));
  const revenue = net.reduce((s, n) => s + n.netRevenue, 0);
  const tax     = net.reduce((s, n) => s + n.netTax, 0);
  const cost    = net.reduce((s, n) => s + n.netCost, 0);
  const profit  = net.reduce((s, n) => s + n.profit, 0);

  return {
    date: ymd,
    sales: {
      count: sales.length,
      revenue: parseFloat(revenue.toFixed(2)),
      tax: parseFloat(tax.toFixed(2)),
      cost: parseFloat(cost.toFixed(2)),
      profit: parseFloat(profit.toFixed(2)),
    },
    purchases: { count: purchases.length, cost: purchases.reduce((s, x) => s + parseFloat(x.total_amount), 0) },
    returns:   { count: returns.length,   refund:  returns.reduce((s, x) => s + parseFloat(x.total_amount), 0) },
  };
};

// ─── 11. Trial Balance ────────────────────────────────────────────────────────
const getTrialBalance = async ({ store_id }) => {
  const sid = parseInt(store_id);
  // If no store context, return empty balanced result rather than crashing
  if (!sid || isNaN(sid)) {
    return { rows: [], total_debit: 0, total_credit: 0, balanced: true, warning: "No store context. Please ensure you are assigned to a store." };
  }

  const accounts = await LedgerAccount.findAll({
    where:   { store_id: sid },
    include: [{ model: AccountCategory, as: "category", attributes: ["name", "group"] }],
    order:   [["name", "ASC"]],
  });

  // Aggregate JE lines per account in one query
  const jeSums = await JournalEntryLine.findAll({
    attributes: [
      "ledger_account_id",
      [fn("SUM", col("debit")),  "total_debit"],
      [fn("SUM", col("credit")), "total_credit"],
    ],
    where:   { ledger_account_id: accounts.map((a) => a.id) },
    group:   ["ledger_account_id"],
    raw:     true,
  });

  const sumMap = {};
  jeSums.forEach((s) => {
    sumMap[s.ledger_account_id] = {
      total_debit:  parseFloat(s.total_debit  || 0),
      total_credit: parseFloat(s.total_credit || 0),
    };
  });

  const rows = accounts
    .map((acc) => {
      const sums        = sumMap[acc.id] || { total_debit: 0, total_credit: 0 };
      const totalDebit  = sums.total_debit;
      const totalCredit = sums.total_credit;
      const balance     = totalDebit - totalCredit;

      return {
        account_id:      acc.id,
        name:            acc.name,
        category:        acc.category?.name,
        group:           acc.category?.group,
        opening_balance: Math.round(parseFloat(acc.opening_balance || 0) * 100) / 100,
        total_debit:     Math.round(totalDebit * 100) / 100,
        total_credit:    Math.round(totalCredit * 100) / 100,
        debit_balance:  Math.round(Math.max(0,  balance) * 100) / 100,
        credit_balance: Math.round(Math.max(0, -balance) * 100) / 100,
      };
    })
    .filter((r) => r.total_debit > 0 || r.total_credit > 0 || r.opening_balance !== 0);

  const totalDebitBal  = rows.reduce((s, r) => s + r.debit_balance,  0);
  const totalCreditBal = rows.reduce((s, r) => s + r.credit_balance, 0);

  return {
    rows,
    total_debit:  Math.round(totalDebitBal  * 100) / 100,
    total_credit: Math.round(totalCreditBal * 100) / 100,
    balanced:     Math.abs(totalDebitBal - totalCreditBal) < 0.01,
  };
};

// ─── 12. Balance Sheet ────────────────────────────────────────────────────────
const getBalanceSheet = async ({ store_id }) => {
  const sid = parseInt(store_id);
  if (!sid || isNaN(sid)) {
    return {
      assets:      { items: [], total: 0 },
      liabilities: { items: [], total: 0 },
      equity:      { items: [], total: 0 },
      total_liabilities_equity: 0,
      balanced: true,
      warning: "No store context. Please ensure you are assigned to a store.",
    };
  }

  const accounts = await LedgerAccount.findAll({
    where:   { store_id: sid },
    include: [{ model: AccountCategory, as: "category", attributes: ["name", "group"] }],
  });

  const jeSums = await JournalEntryLine.findAll({
    attributes: [
      "ledger_account_id",
      [fn("SUM", col("debit")),  "total_debit"],
      [fn("SUM", col("credit")), "total_credit"],
    ],
    where: { ledger_account_id: accounts.map((a) => a.id) },
    group: ["ledger_account_id"],
    raw:   true,
  });

  const sumMap = {};
  jeSums.forEach((s) => {
    sumMap[s.ledger_account_id] = {
      total_debit:  parseFloat(s.total_debit  || 0),
      total_credit: parseFloat(s.total_credit || 0),
    };
  });

  const assets      = [];
  const liabilities = [];
  const equity      = [];

  let netProfit = 0;

  for (const acc of accounts) {
    const sums = sumMap[acc.id] || { total_debit: 0, total_credit: 0 };
    const raw  = sums.total_debit - sums.total_credit;
    const group   = acc.category?.group;
    if (!group) continue;

    if (group === "Income" || group === "Expenditure") {
      netProfit -= raw;
      continue;
    }

    const balance = Math.round((group === "Asset" ? raw : -raw) * 100) / 100;
    const row     = { name: acc.name, category: acc.category?.name, balance };
    if (group === "Asset")         assets.push(row);
    else if (group === "Liability") liabilities.push(row);
    else if (group === "Equity")    equity.push(row);
  }

  const round = (v) => Math.round(v * 100) / 100;
  netProfit = round(netProfit);

  if (netProfit !== 0) {
    equity.push({
      name:     netProfit > 0 ? "Retained Earnings (Profit)" : "Retained Earnings (Loss)",
      category: "Retained Earnings",
      balance:  netProfit,
    });
  }

  const totalAssets = round(assets.reduce((s, r)      => s + r.balance, 0));
  const totalLiab   = round(liabilities.reduce((s, r) => s + r.balance, 0));
  const totalEquity = round(equity.reduce((s, r)       => s + r.balance, 0));

  return {
    assets:      { items: assets,      total: totalAssets },
    liabilities: { items: liabilities, total: totalLiab   },
    equity:      { items: equity,      total: totalEquity  },
    total_liabilities_equity: round(totalLiab + totalEquity),
    balanced: Math.abs(totalAssets - (totalLiab + totalEquity)) < 0.01,
  };
};

// ─── 13. AR Aging (Accounts Receivable) ──────────────────────────────────────
const getARaging = async ({ store_id }) => {
  const where = {
    due_amount: { [Op.gt]: 0 },
    financials_posted: 1,
    status: { [Op.ne]: "cancelled" },
  };
  if (store_id) where.store_id = parseInt(store_id);

  const sales = await Sale.findAll({
    where,
    include: [{ model: Customer, attributes: ["id", "name", "phone"], required: false }],
    order:   [["sale_date", "DESC"]],
  });

  const creditReturns = await Return.findAll({
    where: {
      sale_id: { [Op.in]: sales.map((s) => s.id) },
      status: { [Op.in]: ["completed", "approved"] },
      refund_method: "credit",
    },
    attributes: ["sale_id", "total_amount", "restocking_fee"],
  });
  const creditedBySale = new Map();
  for (const r of creditReturns) {
    const credited = Math.max(0, parseFloat(r.total_amount || 0) - parseFloat(r.restocking_fee || 0));
    creditedBySale.set(r.sale_id, (creditedBySale.get(r.sale_id) || 0) + credited);
  }

  const today = new Date();
  const buckets = { current: 0, days_1_30: 0, days_31_60: 0, days_61_90: 0, over_90: 0 };

  const rows = [];
  for (const s of sales) {
    const daysOverdue = Math.floor((today - new Date(s.sale_date)) / 86400000);
    const due = Math.max(0, parseFloat(s.due_amount) - (creditedBySale.get(s.id) || 0));
    if (due <= 0) continue;
    let bucket;
    if      (daysOverdue <= 0)  { bucket = "current";    buckets.current    += due; }
    else if (daysOverdue <= 30) { bucket = "1-30 days";  buckets.days_1_30  += due; }
    else if (daysOverdue <= 60) { bucket = "31-60 days"; buckets.days_31_60 += due; }
    else if (daysOverdue <= 90) { bucket = "61-90 days"; buckets.days_61_90 += due; }
    else                        { bucket = "90+ days";   buckets.over_90    += due; }

    rows.push({
      sale_id:        s.id,
      invoice_number: s.invoice_number,
      customer:       s.Customer ? { id: s.Customer.id, name: s.Customer.name, phone: s.Customer.phone } : null,
      sale_date:      s.sale_date,
      due_amount:     due,
      days_overdue:   daysOverdue,
      bucket,
    });
  }

  const round     = (v) => Math.round(v * 100) / 100;
  const total_due = round(Object.values(buckets).reduce((a, b) => a + b, 0));
  Object.keys(buckets).forEach((k) => { buckets[k] = round(buckets[k]); });

  return { summary: buckets, total_due, rows };
};

// ─── 14. AP Aging (Accounts Payable) ─────────────────────────────────────────
const getAPaging = async ({ store_id }) => {
  const where = { due_amount: { [Op.gt]: 0 }, status: "received" };
  if (store_id) where.store_id = parseInt(store_id);

  const purchases = await Purchase.findAll({
    where,
    include: [{ model: Vendor, attributes: ["id", "name", "company"], required: false }],
    order:   [["purchase_date", "DESC"]],
  });

  const returnRows = await PurchaseReturn.findAll({
    where: {
      purchase_id: { [Op.in]: purchases.map((p) => p.id) },
      status: { [Op.in]: ["approved", "completed"] },
    },
    attributes: ["purchase_id", "total_amount"],
  });
  const returnedByPurchase = new Map();
  for (const r of returnRows) {
    returnedByPurchase.set(r.purchase_id, (returnedByPurchase.get(r.purchase_id) || 0) + parseFloat(r.total_amount || 0));
  }

  const today = new Date();
  const buckets = { current: 0, days_1_30: 0, days_31_60: 0, days_61_90: 0, over_90: 0 };

  const rows = [];
  for (const p of purchases) {
    const daysOverdue = Math.floor((today - new Date(p.purchase_date)) / 86400000);
    const due = Math.max(0, parseFloat(p.due_amount) - (returnedByPurchase.get(p.id) || 0));
    if (due <= 0) continue;
    let bucket;
    if      (daysOverdue <= 0)  { bucket = "current";    buckets.current    += due; }
    else if (daysOverdue <= 30) { bucket = "1-30 days";  buckets.days_1_30  += due; }
    else if (daysOverdue <= 60) { bucket = "31-60 days"; buckets.days_31_60 += due; }
    else if (daysOverdue <= 90) { bucket = "61-90 days"; buckets.days_61_90 += due; }
    else                        { bucket = "90+ days";   buckets.over_90    += due; }

    rows.push({
      purchase_id:     p.id,
      purchase_number: p.purchase_number,
      vendor:          p.Vendor ? { id: p.Vendor.id, name: p.Vendor.name, company: p.Vendor.company } : null,
      purchase_date:   p.purchase_date,
      due_amount:      due,
      days_overdue:    daysOverdue,
      bucket,
    });
  }

  const round     = (v) => Math.round(v * 100) / 100;
  const total_due = round(Object.values(buckets).reduce((a, b) => a + b, 0));
  Object.keys(buckets).forEach((k) => { buckets[k] = round(buckets[k]); });

  return { summary: buckets, total_due, rows };
};

// ─── GST Summary ──────────────────────────────────────────────────────────────
const getGstSummary = async ({ store_id, from, to }) => {
  const saleWhere = {
    financials_posted: 1,
    status: { [Op.ne]: "cancelled" },
    ...dateFilter(from, to, "financials_posted_at"),
  };
  if (store_id) saleWhere.store_id = store_id;

  const purchWhere = { status: "received", ...dateFilter(from, to, "purchase_date") };
  if (store_id) purchWhere.store_id = store_id;

  const returnWhere = {
    status: { [Op.in]: ["completed", "approved"] },
    ...dateFilter(from, to, "created_at"),
  };
  if (store_id) returnWhere.store_id = store_id;

  const purchaseReturnWhere = {
    status: { [Op.in]: ["approved", "completed"] },
    ...dateFilter(from, to, "return_date"),
  };
  if (store_id) purchaseReturnWhere.store_id = store_id;

  const [sales, purchases, returnItems, purchaseReturns] = await Promise.all([
    Sale.findAll({ where: saleWhere, attributes: ["tax_amount", "total_amount", "subtotal"] }),
    Purchase.findAll({ where: purchWhere, attributes: ["tax_amount", "total_amount", "subtotal"] }),
    ReturnItem.findAll({
      attributes: ["quantity"],
      include: [
        { model: Return, required: true, where: returnWhere, attributes: [] },
        { model: SaleItem, required: true, attributes: ["tax_amount", "quantity"] },
      ],
    }),
    PurchaseReturn.findAll({ where: purchaseReturnWhere, attributes: ["tax_amount"] }),
  ]);

  const gst_collected = sales.reduce((s, x) => s + parseFloat(x.tax_amount || 0), 0);
  const gst_input     = purchases.reduce((s, x) => s + parseFloat(x.tax_amount || 0), 0);
  const gst_sales_returns = returnItems.reduce((s, r) => {
    const soldQty = parseFloat(r.SaleItem?.quantity || 0);
    const tax = parseFloat(r.SaleItem?.tax_amount || 0);
    return soldQty > 0 ? s + (tax * parseFloat(r.quantity || 0)) / soldQty : s;
  }, 0);
  const gst_purchase_returns = purchaseReturns.reduce((s, x) => s + parseFloat(x.tax_amount || 0), 0);

  const round = (v) => Math.round(v * 100) / 100;
  const gst_collected_net = gst_collected - gst_sales_returns;
  const gst_input_net     = gst_input - gst_purchase_returns;
  const net_gst = gst_collected_net - gst_input_net;

  return {
    period: { from: from || null, to: to || null },
    gst_collected:          round(gst_collected),
    gst_on_sales_returns:   round(gst_sales_returns),
    gst_collected_net:      round(gst_collected_net),
    gst_input_credit:       round(gst_input),
    gst_on_purchase_returns: round(gst_purchase_returns),
    gst_input_credit_net:   round(gst_input_net),
    net_gst_payable:        round(Math.max(0, net_gst)),
    refundable_gst:         round(Math.max(0, -net_gst)),
    total_sales:            sales.length,
    total_purchases:        purchases.length,
  };
};

module.exports = {
  getSalesSummary,
  getPurchaseSummary,
  getProfitLoss,
  getTopProducts,
  getTopCustomers,
  getInventoryReport,
  getLowStockReport,
  getReturnsReport,
  getVendorReport,
  getDailySummary,
  getTrialBalance,
  getBalanceSheet,
  getARaging,
  getAPaging,
  getGstSummary,
};
