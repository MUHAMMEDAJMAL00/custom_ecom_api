"use strict";

const { Op, fn, col } = require("sequelize");
const {
  Sale,
  SaleItem,
  Purchase,
  Product,
  ProductInventory,
  Customer,
  Vendor,
  CashRegister,
  User,
  Unit,
  Return,
  ReturnItem,
} = require("../../database/index");
const { saleNetFigures } = require("../../utils/saleProfit");

const loadReturnsBySale = async (saleIds, store_id) => {
  const map = new Map();
  if (!saleIds.length) return map;
  const rows = await Return.findAll({
    where: {
      sale_id: { [Op.in]: saleIds },
      status: { [Op.in]: ["completed", "approved"] },
      ...(store_id != null ? { store_id } : {}),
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

const localDayKey = (value) => {
  const d = value instanceof Date ? value : new Date(value);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const todayRange = () => {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const end = new Date();
  end.setHours(23, 59, 59, 999);
  return { [Op.between]: [start, end] };
};

const getWeeklyStats = async (store_id) => {
  const now = new Date();
  const fromDate = new Date(now);
  fromDate.setDate(fromDate.getDate() - 6);
  const fStart = new Date(fromDate);
  fStart.setHours(0, 0, 0, 0);
  const tEnd = new Date(now);
  tEnd.setHours(23, 59, 59, 999);

  const saleWhere = {
    financials_posted: 1,
    status: { [Op.ne]: "cancelled" },
    financials_posted_at: { [Op.between]: [fStart, tEnd] },
  };
  if (store_id != null) saleWhere.store_id = store_id;
  const purchWhere = { status: "received", purchase_date: { [Op.between]: [fStart, tEnd] } };
  if (store_id != null) purchWhere.store_id = store_id;

  const [saleRows, purchRows] = await Promise.all([
    Sale.findAll({
      where: saleWhere,
      attributes: ["id", "sale_date", "financials_posted_at", "total_amount", "tax_amount", "discount_amount", "shipping_charge", "shipping_cost", "round_off", "status"],
      include: [{
        model: SaleItem,
        as: "items",
        attributes: [
          "id", "quantity", "total_price", "discount_amount", "tax_amount",
          "purchase_price", "seller_id", "commission_rate", "commission_amount", "seller_earning",
        ],
      }],
    }),
    Purchase.findAll({
      where: purchWhere,
      attributes: [
        [fn("DATE", col("purchase_date")), "day"],
        [fn("SUM", col("total_amount")), "total"],
      ],
      group: [fn("DATE", col("purchase_date"))],
      raw: true,
    }),
  ]);

  const returnsBySale = await loadReturnsBySale(saleRows.map((row) => row.id), store_id);
  const saleMap = {};
  saleRows.forEach(row => {
    const sale = row.toJSON();
    const key = localDayKey(sale.financials_posted_at || sale.sale_date);
    const net = saleNetFigures(sale, returnsBySale.get(sale.id) || []);
    const day = saleMap[key] || { income: 0, profit: 0 };
    day.income += net.netRevenue;
    day.profit += net.profit;
    saleMap[key] = day;
  });
  const purchMap = {};
  purchRows.forEach(r => { purchMap[r.day] = parseFloat(r.total || 0); });

  const stats = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    const key = localDayKey(d);
    const saleData = saleMap[key] || { income: 0, profit: 0 };
    stats.push({
      date: key,
      income: saleData.income,
      expense: purchMap[key] || 0,
      profit: parseFloat(saleData.profit.toFixed(2)),
    });
  }
  return stats;
};

exports.getSummary = async (store_id) => {
  const sid = parseInt(store_id);
  if (!store_id || isNaN(sid)) throw Object.assign(new Error("store_id is required"), { status: 400 });

  const todayWhereSale = {
    financials_posted: 1,
    status: { [Op.ne]: "cancelled" },
    financials_posted_at: todayRange(),
    store_id: sid,
  };

  const todayWherePurch = { status: "received", created_at: todayRange(), store_id: sid };

  const invWhere = { store_id: sid };

  const registerWhere = { status: "open", store_id: sid };

  const [
    todaySales,
    todayPurchases,
    stockValue,
    lowStockItems,
    totalCustomers,
    vendorDues,
    cashRegister,
    weeklyStats,
    recentSales,
    topProducts
  ] = await Promise.all([
    Sale.findAll({
      where: todayWhereSale,
      attributes: ["id", "total_amount", "tax_amount", "discount_amount", "shipping_charge", "shipping_cost", "round_off", "status"],
      include: [{
        model: SaleItem,
        as: "items",
        attributes: [
          "id", "quantity", "total_price", "discount_amount", "tax_amount",
          "purchase_price", "seller_id", "commission_rate", "commission_amount", "seller_earning",
        ],
      }],
    }),
    Purchase.findOne({
      where: todayWherePurch,
      attributes: [
        [fn("COUNT", col("id")), "count"],
        [fn("SUM", col("total_amount")), "total"],
      ],
      raw: true,
    }),
    ProductInventory.findAll({
      where: invWhere,
      include: [{ model: Product, attributes: ["purchase_price"], where: { is_active: 1 } }],
      attributes: ["quantity"],
      raw: true,
    }),
    ProductInventory.findAll({
      where: invWhere,
      include: [{ model: Product, attributes: ["alert_quantity"], where: { is_active: 1, is_service: 0 } }],
      raw: true,
    }),
    Customer.count({ where: { store_id: sid, is_active: 1 } }),
    Vendor.findOne({
      where: { store_id: sid, is_active: 1 },
      attributes: [[fn("SUM", col("balance")), "total_due"]],
      raw: true,
    }),
    CashRegister.findOne({
      where: registerWhere,
      order: [["created_at", "DESC"]],
    }),
    getWeeklyStats(store_id),
    exports.getRecentSales(store_id),
    exports.getTopProducts(store_id, 7)
  ]);

  const totalStockValue = stockValue.reduce((sum, row) => {
    return sum + (parseFloat(row.quantity || 0) * parseFloat(row["Product.purchase_price"] || 0));
  }, 0);

  const lowStockCount = lowStockItems.filter(
    (row) => parseFloat(row.quantity) <= parseFloat(row["Product.alert_quantity"])
  ).length;

  const todayReturnsBySale = await loadReturnsBySale(todaySales.map((s) => s.id), sid);
  const todaySaleRows = todaySales.map((row) => row.toJSON());
  const todayNet = todaySaleRows.map((sale) => saleNetFigures(sale, todayReturnsBySale.get(sale.id) || []));
  const todayTotals = {
    count: todaySaleRows.length,
    total: todayNet.reduce((sum, n) => sum + n.netRevenue, 0),
    cost: todayNet.reduce((sum, n) => sum + n.netCost, 0),
    profit: todayNet.reduce((sum, n) => sum + n.profit, 0),
  };

  return {
    today: {
      sales_count: todayTotals.count,
      sales_total: parseFloat(todayTotals.total.toFixed(2)),
      cost: parseFloat(todayTotals.cost.toFixed(2)),
      profit: parseFloat(todayTotals.profit.toFixed(2)),
      purchases_count: parseInt(todayPurchases?.count || 0),
      purchases_total: parseFloat(todayPurchases?.total || 0),
    },
    inventory: {
      total_stock_value: parseFloat(totalStockValue.toFixed(2)),
      low_stock_products: lowStockCount,
    },
    customers: {
      total: totalCustomers,
    },
    vendors: {
      total_dues: parseFloat(vendorDues?.total_due || 0),
    },
    cash_register: cashRegister
      ? { status: "open", opened_at: cashRegister.opened_at, opening_balance: cashRegister.opening_balance }
      : { status: "closed" },
    weekly_stats: weeklyStats,
    recent_sales: recentSales,
    top_products: topProducts
  };
};

exports.getLowStock = async (store_id) => {
  const invWhere = {};
  if (store_id != null) invWhere.store_id = store_id;

  const items = await ProductInventory.findAll({
    where: invWhere,
    include: [
      {
        model: Product,
        attributes: ["id", "name", "sku", "alert_quantity"],
        where: { is_active: 1, is_service: 0 },
        include: [{ model: Unit, as: "UnitRef", attributes: ["name"] }],
      },
    ],
    raw: true,
  });

  return items
    .filter(
      (row) =>
        parseFloat(row.quantity) <= parseFloat(row["Product.alert_quantity"]),
    )
    .map((row) => ({
      product_id: row["Product.id"],
      name: row["Product.name"],
      sku: row["Product.sku"],
      unit: row["Product.UnitRef.name"] || null,
      current_stock: parseFloat(row.quantity),
      alert_quantity: parseFloat(row["Product.alert_quantity"]),
    }));
};

exports.getTopProducts = async (store_id, days) => {
  const since = new Date();
  since.setDate(since.getDate() - days);

  const saleWhere = {
    financials_posted: 1,
    status: { [Op.ne]: "cancelled" },
    financials_posted_at: { [Op.gte]: since },
  };
  if (store_id != null) saleWhere.store_id = store_id;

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
      const netQty = Math.max(0, sold - (returnedByItem.get(item.id) || 0));
      if (netQty <= 0) continue;
      const key = `${item.product_id}|${item.product_name}`;
      const row = products.get(key) || { product_id: item.product_id, name: item.product_name, total_qty: 0, total_revenue: 0 };
      row.total_qty += netQty;
      row.total_revenue += parseFloat(item.total_price || 0) * (netQty / (sold || 1));
      products.set(key, row);
    }
  }

  return [...products.values()]
    .map((r) => ({ ...r, total_qty: Math.round(r.total_qty * 1000) / 1000, total_revenue: Math.round(r.total_revenue * 100) / 100 }))
    .sort((a, b) => b.total_qty - a.total_qty)
    .slice(0, 10);
};

exports.getRecentSales = async (store_id) => {
  const where = { financials_posted: 1, status: { [Op.ne]: "cancelled" } };
  if (store_id != null) where.store_id = store_id;

  const sales = await Sale.findAll({
    where,
    include: [
      { model: Customer, attributes: ["name", "phone"] },
      {
        model: SaleItem,
        as: "items",
        attributes: [
          "id", "quantity", "total_price", "discount_amount", "tax_amount",
          "purchase_price", "seller_id", "commission_rate", "commission_amount", "seller_earning",
        ],
      },
    ],
    order: [["created_at", "DESC"]],
    limit: 10,
    attributes: [
      "id",
      "invoice_number",
      "total_amount",
      "paid_amount",
      "due_amount",
      "tax_amount",
      "discount_amount",
      "shipping_charge",
      "shipping_cost",
      "round_off",
      "total_cost",
      "created_at",
      "status",
    ],
  });
  const returnsBySale = await loadReturnsBySale(sales.map((s) => s.id), store_id);
  return sales.map(s => {
    const item = s.toJSON();
    const net = saleNetFigures(item, returnsBySale.get(item.id) || []);
    item.total_profit = net.profit;
    item.total_cost = net.netCost;
    item.net_amount = net.netRevenue;
    return item;
  });
};
