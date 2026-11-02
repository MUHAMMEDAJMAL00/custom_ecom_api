"use strict";

// Admin-side marketplace management: seller approval lifecycle, commission rates,
// payouts (settling a seller's payable sale lines) and the settlement report.

const { Op, QueryTypes } = require("sequelize");
const { currentTenantId } = require("../../utils/tenantContext");
const { Seller, SellerPayout, SaleItem, Sale, sequelize } = require("../../database/index");
const { PAYABLE_STATUSES, COUNTED_STATUSES } = require("./seller-portal.service");
const { publicProfile } = require("./seller-auth.service");
const env = require("../../config/env");
const commission = require("./commission");
const AppError = require("../../utils/AppError");

const num = (v) => Math.round(parseFloat(v || 0) * 100) / 100;

async function getSeller(id) {
  const seller = await Seller.findByPk(id);
  if (!seller) throw new AppError("Seller not found", 404);
  return seller;
}

async function list({ page = 1, limit = 20, search, status } = {}) {
  const where = {};
  if (status) where.status = status;
  if (search) {
    where[Op.or] = [
      { business_name: { [Op.like]: `%${search}%` } },
      { owner_name: { [Op.like]: `%${search}%` } },
      { email: { [Op.like]: `%${search}%` } },
      { phone: { [Op.like]: `%${search}%` } },
    ];
  }
  const { count, rows } = await Seller.findAndCountAll({
    where,
    order: [["created_at", "DESC"]],
    limit: parseInt(limit, 10),
    offset: (parseInt(page, 10) - 1) * parseInt(limit, 10),
  });
  return {
    total: count,
    page: parseInt(page, 10),
    limit: parseInt(limit, 10),
    total_pages: Math.ceil(count / limit),
    default_commission_rate: await commission.defaultRate(),
    data: rows.map(publicProfile),
  };
}

async function detail(id) {
  const seller = await getSeller(id);
  const [stats] = await sequelize.query(
    `SELECT (SELECT COUNT(*) FROM products WHERE seller_id = :id) products,
            COUNT(DISTINCT si.sale_id) orders,
            COALESCE(SUM(si.total_price), 0) gross,
            COALESCE(SUM(si.commission_amount), 0) commission,
            COALESCE(SUM(si.seller_earning), 0) earnings
       FROM sale_items si JOIN sales s ON s.id = si.sale_id AND s.deleted_at IS NULL
      WHERE si.seller_id = :id AND s.status IN (:counted)`,
    { replacements: { id, counted: COUNTED_STATUSES }, type: QueryTypes.SELECT },
  );
  return {
    ...publicProfile(seller),
    effective_commission_rate: num(await commission.rateFor(seller)),
    stats: {
      products: Number(stats.products),
      orders: Number(stats.orders),
      gross: num(stats.gross),
      commission: num(stats.commission),
      earnings: num(stats.earnings),
    },
  };
}

async function update(id, data) {
  const seller = await getSeller(id);
  await seller.update(data);
  return detail(id);
}

async function approve(id, adminId) {
  const seller = await getSeller(id);
  if (seller.status === "approved") throw new AppError("Seller is already approved", 400);
  await seller.update({ status: "approved", approved_by: adminId, approved_at: new Date(), rejection_reason: null });
  return detail(id);
}

async function reject(id, reason) {
  const seller = await getSeller(id);
  if (seller.status !== "pending") throw new AppError("Only pending applications can be rejected", 400);
  await seller.update({ status: "rejected", rejection_reason: reason });
  return detail(id);
}

async function suspend(id, reason) {
  const seller = await getSeller(id);
  if (seller.status !== "approved") throw new AppError("Only approved sellers can be suspended", 400);
  await seller.update({ status: "suspended", rejection_reason: reason || null });
  return detail(id);
}

async function reactivate(id, adminId) {
  const seller = await getSeller(id);
  if (seller.status !== "suspended") throw new AppError("Only suspended sellers can be reactivated", 400);
  await seller.update({ status: "approved", approved_by: adminId, approved_at: new Date(), rejection_reason: null });
  return detail(id);
}

// ─── Payouts ──────────────────────────────────────────────────────────────────

/** Unsettled, payable lines for a seller up to (and including) a date. */
const payableLineWhere = (sellerId, periodTo) => ({
  where: { seller_id: sellerId, payout_id: null },
  include: [{
    model: Sale,
    attributes: ["id", "invoice_number", "sale_date", "status"],
    where: { status: PAYABLE_STATUSES, sale_date: { [Op.lte]: periodTo } },
  }],
});

const endOfDay = (dateStr) => {
  const d = new Date(dateStr);
  d.setHours(23, 59, 59, 999);
  return d;
};

async function previewPayout(sellerId, periodTo) {
  await getSeller(sellerId);
  const lines = await SaleItem.findAll({
    ...payableLineWhere(sellerId, endOfDay(periodTo)),
    attributes: ["id", "sale_id", "product_name", "quantity", "total_price", "commission_amount", "seller_earning"],
    order: [[Sale, "sale_date", "ASC"]],
  });
  return {
    period_to: periodTo,
    line_count: lines.length,
    gross_sales: num(lines.reduce((s, l) => s + parseFloat(l.total_price), 0)),
    commission_amount: num(lines.reduce((s, l) => s + parseFloat(l.commission_amount), 0)),
    net_payable: num(lines.reduce((s, l) => s + parseFloat(l.seller_earning), 0)),
    lines,
  };
}

async function nextPayoutNumber(t) {
  const prefix = `PO-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}`;
  const last = await SellerPayout.findOne({
    where: { payout_number: { [Op.like]: `${prefix}-%` } },
    order: [["id", "DESC"]],
    lock: t.LOCK.UPDATE,
    transaction: t,
  });
  const seq = last ? parseInt(last.payout_number.split("-").pop(), 10) + 1 : 1;
  return `${prefix}-${String(seq).padStart(4, "0")}`;
}

/** Bundles every payable, unsettled line up to period_to into a pending payout. */
async function createPayout(sellerId, { period_to, notes }, adminId) {
  const seller = await getSeller(sellerId);
  return sequelize.transaction(async (t) => {
    const lines = await SaleItem.findAll({
      ...payableLineWhere(seller.id, endOfDay(period_to)),
      attributes: ["id", "total_price", "commission_amount", "seller_earning"],
      lock: t.LOCK.UPDATE,
      transaction: t,
    });
    if (!lines.length) throw new AppError("Nothing to pay out for this period", 400);

    const firstSale = await Sale.findOne({
      where: { id: lines.map((l) => l.Sale.id) },
      order: [["sale_date", "ASC"]],
      attributes: ["sale_date"],
      transaction: t,
    });
    const payout = await SellerPayout.create({
      seller_id: seller.id,
      payout_number: await nextPayoutNumber(t),
      period_from: firstSale ? firstSale.sale_date : null,
      period_to,
      line_count: lines.length,
      gross_sales: num(lines.reduce((s, l) => s + parseFloat(l.total_price), 0)),
      commission_amount: num(lines.reduce((s, l) => s + parseFloat(l.commission_amount), 0)),
      net_payable: num(lines.reduce((s, l) => s + parseFloat(l.seller_earning), 0)),
      status: "pending",
      notes: notes || null,
      created_by: adminId,
    }, { transaction: t });
    await SaleItem.update({ payout_id: payout.id }, { where: { id: lines.map((l) => l.id) }, transaction: t });
    return payout;
  });
}

async function getPayout(id) {
  const payout = await SellerPayout.findByPk(id, {
    include: [
      { model: Seller, attributes: ["id", "business_name", "bank_account_name", "bank_account_number", "bank_ifsc", "upi_id"] },
      {
        model: SaleItem,
        as: "items",
        attributes: ["id", "product_name", "quantity", "total_price", "commission_rate", "commission_amount", "seller_earning"],
        include: [{ model: Sale, attributes: ["id", "invoice_number", "sale_date"] }],
      },
    ],
  });
  if (!payout) throw new AppError("Payout not found", 404);
  return payout;
}

async function listPayouts({ page = 1, limit = 20, seller_id, status } = {}) {
  const where = {};
  if (seller_id) where.seller_id = parseInt(seller_id, 10);
  if (status) where.status = status;
  const { count, rows } = await SellerPayout.findAndCountAll({
    where,
    include: [{ model: Seller, attributes: ["id", "business_name"] }],
    order: [["created_at", "DESC"]],
    limit: parseInt(limit, 10),
    offset: (parseInt(page, 10) - 1) * parseInt(limit, 10),
  });
  return { total: count, page: parseInt(page, 10), limit: parseInt(limit, 10), total_pages: Math.ceil(count / limit), data: rows };
}

async function markPaid(id, { payment_method, payment_reference, notes }) {
  await sequelize.transaction(async (t) => {
    const payout = await SellerPayout.findByPk(id, { lock: t.LOCK.UPDATE, transaction: t });
    if (!payout) throw new AppError("Payout not found", 404);
    if (payout.status !== "pending") throw new AppError(`Payout is already ${payout.status}`, 400);
    // Lines may have been reduced by returns since the payout was created
    const lines = await SaleItem.findAll({
      where: { payout_id: payout.id },
      attributes: ["commission_amount", "seller_earning"],
      transaction: t,
    });
    await payout.update({
      status: "paid",
      payment_method,
      payment_reference: payment_reference || null,
      paid_at: new Date(),
      notes: notes || payout.notes,
      commission_amount: num(lines.reduce((s, l) => s + parseFloat(l.commission_amount), 0)),
      net_payable: num(lines.reduce((s, l) => s + parseFloat(l.seller_earning), 0)),
    }, { transaction: t });
  });
  return getPayout(id);
}

/** Cancels a pending payout and releases its lines for a future payout. */
async function cancelPayout(id) {
  return sequelize.transaction(async (t) => {
    const payout = await SellerPayout.findByPk(id, { lock: t.LOCK.UPDATE, transaction: t });
    if (!payout) throw new AppError("Payout not found", 404);
    if (payout.status !== "pending") throw new AppError("Only pending payouts can be cancelled", 400);
    await SaleItem.update({ payout_id: null }, { where: { payout_id: payout.id }, transaction: t });
    await payout.update({ status: "cancelled" }, { transaction: t });
    return payout;
  });
}

/** Per-seller settlement summary for sales between two dates (inclusive). */
async function settlementReport({ from, to }) {
  const rows = await sequelize.query(
    `SELECT sl.id seller_id, sl.business_name, sl.status,
            COUNT(DISTINCT si.sale_id) orders,
            COALESCE(SUM(si.total_price), 0) gross,
            COALESCE(SUM(si.commission_amount), 0) commission,
            COALESCE(SUM(si.seller_earning), 0) earnings,
            COALESCE(SUM(CASE WHEN p.status = 'paid' THEN si.seller_earning END), 0) paid,
            COALESCE(SUM(CASE WHEN p.status = 'pending' THEN si.seller_earning END), 0) in_payout,
            COALESCE(SUM(CASE WHEN si.payout_id IS NULL AND s.status IN (:payable) THEN si.seller_earning END), 0) unsettled
       FROM sellers sl
       JOIN sale_items si ON si.seller_id = sl.id
       JOIN sales s ON s.id = si.sale_id AND s.deleted_at IS NULL AND s.status IN (:counted)
       LEFT JOIN seller_payouts p ON p.id = si.payout_id
      WHERE s.sale_date BETWEEN :from AND :to AND sl.tenant_id = :tenantId AND s.tenant_id = :tenantId
      GROUP BY sl.id, sl.business_name, sl.status
      ORDER BY gross DESC`,
    {
      // Raw SQL is not covered by the tenant hooks (database/tenantScope.js): filter here
      replacements: { tenantId: currentTenantId(), from: new Date(from), to: endOfDay(to), payable: PAYABLE_STATUSES, counted: COUNTED_STATUSES },
      type: QueryTypes.SELECT,
    },
  );
  const data = rows.map((r) => ({
    seller_id: r.seller_id,
    business_name: r.business_name,
    status: r.status,
    orders: Number(r.orders),
    gross: num(r.gross),
    commission: num(r.commission),
    earnings: num(r.earnings),
    paid: num(r.paid),
    in_payout: num(r.in_payout),
    unsettled: num(r.unsettled),
  }));
  const totals = data.reduce(
    (t, r) => {
      for (const k of ["gross", "commission", "earnings", "paid", "in_payout", "unsettled"]) t[k] = num(t[k] + r[k]);
      t.orders += r.orders;
      return t;
    },
    { orders: 0, gross: 0, commission: 0, earnings: 0, paid: 0, in_payout: 0, unsettled: 0 },
  );
  return { from, to, data, totals };
}

module.exports = {
  list, detail, update, approve, reject, suspend, reactivate,
  previewPayout, createPayout, getPayout, listPayouts, markPaid, cancelPayout, settlementReport,
};
