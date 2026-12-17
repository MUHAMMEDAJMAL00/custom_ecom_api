"use strict";

const PDFDocument = require("pdfkit");
const { Op } = require("sequelize");
const { SubscriptionInvoice, InvoiceSequence, Tenant } = require("../../../database/index");
const AppError = require("../../../utils/AppError");
const { randomToken } = require("../../../utils/secrets");
const billingSettings = require("./billing-settings.service");
const { stateName, stateFromGstin } = require("./gst-states");
const { numberToWords } = require("../../gst/print.service");
const { ymd, dateText: billingDate } = require("./dates");

// GST tax invoices for subscription payments (docs/subscriptions-plan.md, phase 3).
// - Numbered per financial year: <prefix><FY>/<serial>, e.g. INV-2026-27/0001, restarting each April.
// - The amount received includes GST; the taxable value is worked back from it.
// - Same state as the seller (or unknown) = CGST + SGST; another state = IGST.
// - Seller and buyer details are copied in when issued, so an invoice never changes later.
// - Cancelling lives in subscriptions.service.js (cancelInvoice): it also takes back the time.

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const dateOnly = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d)) ? String(d) : ymd(d));

/** Indian financial year of a date, e.g. 2026-12-16 → "2026-27", 2027-02-01 → "2026-27". */
function financialYear(date) {
  const [year, month] = dateOnly(date).split("-").map(Number);
  const start = month >= 4 ? year : year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

/** Splits a GST-inclusive total into taxable value and tax. */
function computeTax(total, { gstEnabled, rate, interstate }) {
  total = round2(total);
  if (!gstEnabled || !rate) {
    return { taxable_amount: total, gst_rate: 0, cgst: 0, sgst: 0, igst: 0, total };
  }
  const taxable = round2((total * 100) / (100 + Number(rate)));
  const tax = round2(total - taxable);
  if (interstate) return { taxable_amount: taxable, gst_rate: Number(rate), cgst: 0, sgst: 0, igst: tax, total };
  const cgst = round2(tax / 2);
  return { taxable_amount: taxable, gst_rate: Number(rate), cgst, sgst: round2(tax - cgst), igst: 0, total };
}

/** Next invoice number for the financial year; must run inside the issuing transaction. */
async function nextNumber(fy, settings, transaction) {
  let seq = await InvoiceSequence.findByPk(fy, { transaction, lock: transaction.LOCK.UPDATE });
  if (!seq) seq = await InvoiceSequence.create({ financial_year: fy, last_number: 0 }, { transaction });
  seq.last_number += 1;
  await seq.save({ transaction });
  const digits = Math.min(Math.max(parseInt(settings.invoice_number_digits, 10) || 4, 1), 10);
  return `${settings.invoice_prefix || ""}${fy}/${String(seq.last_number).padStart(digits, "0")}`;
}

function sellerFrom(settings) {
  return {
    name: settings.company_name || settings.legal_name || "",
    legal_name: settings.legal_name || settings.company_name || "",
    gstin: settings.gstin || "",
    pan: settings.pan || "",
    address: settings.address || "",
    state_code: settings.state_code || stateFromGstin(settings.gstin) || "",
    state: stateName(settings.state_code || stateFromGstin(settings.gstin)) || "",
    email: settings.email || "",
    phone: settings.phone || "",
    website: settings.website || "",
  };
}

function buyerFrom(tenant, sub) {
  const gstin = sub.bill_to_gstin || tenant.gstin || "";
  const stateCode = sub.bill_to_state_code || stateFromGstin(gstin) || "";
  return {
    name: sub.bill_to_name || tenant.legal_name || tenant.name,
    shop: tenant.name,
    gstin,
    address: sub.bill_to_address || "",
    state_code: stateCode,
    state: stateName(stateCode) || "",
    email: tenant.email || "",
    phone: tenant.phone || "",
  };
}

/**
 * Issues the invoice for a payment, inside the caller's transaction.
 * `period` = { from, to } the dates the payment covers (optional).
 */
async function issueForPayment(payment, sub, period, transaction) {
  const settings = await billingSettings.get();
  const tenant = await Tenant.findByPk(sub.tenant_id, { attributes: ["id", "name", "legal_name", "gstin", "email", "phone"], transaction });
  const seller = sellerFrom(settings);
  const buyer = buyerFrom(tenant, sub);
  // Unknown buyer state: treated as the seller's state (CGST + SGST)
  const placeOfSupply = buyer.state_code || seller.state_code || null;
  const interstate = Boolean(seller.state_code && placeOfSupply && seller.state_code !== placeOfSupply);
  const tax = computeTax(payment.amount, { gstEnabled: settings.gst_enabled, rate: settings.gst_rate, interstate });
  const issueDate = payment.paid_on || dateOnly(new Date());
  const fy = financialYear(issueDate);
  const cycle = sub.billing_cycle === "lifetime" ? "" : ` (${sub.billing_cycle.replace("_", "-")})`;
  return SubscriptionInvoice.create({
    public_id: randomToken(16),
    tenant_id: sub.tenant_id,
    subscription_id: sub.id,
    payment_id: payment.id,
    invoice_number: await nextNumber(fy, settings, transaction),
    financial_year: fy,
    issue_date: issueDate,
    seller,
    buyer,
    description: `${settings.service_description || "Subscription"}: ${sub.plan_name} plan${cycle}`.slice(0, 300),
    sac_code: settings.sac_code || null,
    period_from: period?.from ? dateOnly(period.from) : null,
    period_to: period?.to ? dateOnly(period.to) : null,
    place_of_supply: placeOfSupply,
    is_interstate: interstate,
    ...tax,
    status: "issued",
  }, { transaction });
}

const asJson = (v) => (typeof v === "string" ? JSON.parse(v) : v || {});

function present(invoice) {
  const json = typeof invoice.toJSON === "function" ? invoice.toJSON() : { ...invoice };
  json.seller = asJson(json.seller);
  json.buyer = asJson(json.buyer);
  for (const key of ["taxable_amount", "gst_rate", "cgst", "sgst", "igst", "total"]) json[key] = Number(json[key]);
  return json;
}

async function listForTenant(tenantId) {
  const rows = await SubscriptionInvoice.findAll({ where: { tenant_id: tenantId }, order: [["issue_date", "DESC"], ["id", "DESC"]], limit: 200 });
  return rows.map(present);
}

/** All invoices, newest first, for the platform Invoices page. */
async function listAll({ q, from, to, status, page = 1, limit = 50 } = {}) {
  const where = {};
  if (status) where.status = status;
  if (from || to) where.issue_date = { ...(from ? { [Op.gte]: from } : {}), ...(to ? { [Op.lte]: to } : {}) };
  if (q) where.invoice_number = { [Op.like]: `%${q}%` };
  limit = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200);
  page = Math.max(parseInt(page, 10) || 1, 1);
  const { rows, count } = await SubscriptionInvoice.findAndCountAll({
    where,
    include: [{ model: Tenant, attributes: ["name", "slug", "public_id"] }],
    order: [["issue_date", "DESC"], ["id", "DESC"]],
    limit,
    offset: (page - 1) * limit,
  });
  const issued = rows.filter((r) => r.status === "issued");
  return {
    items: rows.map(present),
    total: count,
    page,
    limit,
    page_totals: {
      taxable: round2(issued.reduce((s, r) => s + Number(r.taxable_amount), 0)),
      gst: round2(issued.reduce((s, r) => s + Number(r.cgst) + Number(r.sgst) + Number(r.igst), 0)),
      total: round2(issued.reduce((s, r) => s + Number(r.total), 0)),
    },
  };
}

/** One invoice by public_id; `tenantId` limits it to that shop (shop owner downloads). */
async function invoiceOr404(publicId, tenantId = null) {
  const where = { public_id: String(publicId || "").toLowerCase() };
  if (tenantId) where.tenant_id = tenantId;
  const invoice = await SubscriptionInvoice.findOne({ where });
  if (!invoice) throw new AppError("Invoice not found", 404);
  return invoice;
}

// ─── PDF ─────────────────────────────────────────────────────────────────────

const money = (n) => `Rs. ${Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dateText = (d) => billingDate(d, { month: "short" });

/** Renders the invoice as an A4 PDF and resolves with its bytes. */
function renderPdf(invoiceRow, settings = {}) {
  const inv = present(invoiceRow);
  const { seller, buyer } = inv;
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 40, size: "A4", info: { Title: `Invoice ${inv.invoice_number}` } });
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const L = 40;
    const R = 555;
    const W = R - L;
    const line = () => { doc.moveTo(L, doc.y).lineTo(R, doc.y).strokeColor("#cccccc").stroke(); doc.moveDown(0.4); };
    const hasGst = inv.gst_rate > 0;

    // Title + status
    doc.font("Helvetica-Bold").fontSize(16).fillColor("#000").text(hasGst ? "TAX INVOICE" : "INVOICE", L, 40, { width: W, align: "center" });
    if (inv.status === "cancelled") doc.fontSize(10).fillColor("#c0392b").text("CANCELLED", { width: W, align: "center" }).fillColor("#000");
    doc.moveDown(0.6);

    // Seller
    const top = doc.y;
    doc.font("Helvetica-Bold").fontSize(12).text(seller.name || "", L, top, { width: 300 });
    doc.font("Helvetica").fontSize(9);
    if (seller.legal_name && seller.legal_name !== seller.name) doc.text(seller.legal_name, { width: 300 });
    if (seller.address) doc.text(seller.address, { width: 300 });
    if (seller.state) doc.text(`State: ${seller.state} (${seller.state_code})`, { width: 300 });
    if (seller.gstin) doc.text(`GSTIN: ${seller.gstin}`, { width: 300 });
    if (seller.pan) doc.text(`PAN: ${seller.pan}`, { width: 300 });
    const contact = [seller.phone, seller.email, seller.website].filter(Boolean).join("  |  ");
    if (contact) doc.text(contact, { width: 300 });
    const sellerBottom = doc.y;

    // Invoice details (right)
    const rows = [
      ["Invoice No", inv.invoice_number],
      ["Invoice Date", dateText(inv.issue_date)],
      ...(inv.place_of_supply ? [["Place of Supply", `${buyer.state || ""} (${inv.place_of_supply})`.trim()]] : []),
      ...(inv.sac_code ? [["SAC", inv.sac_code]] : []),
    ];
    let y = top;
    for (const [k, v] of rows) {
      doc.font("Helvetica-Bold").fontSize(9).text(k, 360, y, { width: 85 });
      doc.font("Helvetica").text(v, 445, y, { width: 110 });
      y = doc.y + 2;
    }
    doc.y = Math.max(sellerBottom, y) + 8;
    doc.x = L;
    line();

    // Buyer
    doc.font("Helvetica-Bold").fontSize(9).text("Bill To", L);
    doc.font("Helvetica-Bold").fontSize(10).text(buyer.name || "", L);
    doc.font("Helvetica").fontSize(9);
    if (buyer.shop && buyer.shop !== buyer.name) doc.text(`Shop: ${buyer.shop}`);
    if (buyer.address) doc.text(buyer.address, { width: 300 });
    if (buyer.state) doc.text(`State: ${buyer.state} (${buyer.state_code})`);
    if (buyer.gstin) doc.text(`GSTIN: ${buyer.gstin}`);
    const buyerContact = [buyer.phone, buyer.email].filter(Boolean).join("  |  ");
    if (buyerContact) doc.text(buyerContact);
    doc.moveDown(0.6);
    line();

    // Item table
    const col = { no: L, desc: L + 25, sac: 330, amount: 455 };
    let ty = doc.y;
    doc.font("Helvetica-Bold").fontSize(9);
    doc.text("#", col.no, ty, { width: 20 });
    doc.text("Description", col.desc, ty, { width: 290 });
    doc.text("SAC", col.sac, ty, { width: 80 });
    doc.text("Taxable value", col.amount, ty, { width: R - col.amount, align: "right" });
    doc.moveDown(0.4);
    line();
    ty = doc.y;
    doc.font("Helvetica").fontSize(9);
    doc.text("1", col.no, ty, { width: 20 });
    const period = inv.period_from && inv.period_to ? `\nPeriod: ${dateText(inv.period_from)} to ${dateText(inv.period_to)}` : "";
    doc.text(`${inv.description}${period}`, col.desc, ty, { width: 290 });
    const descBottom = doc.y;
    doc.text(inv.sac_code || "-", col.sac, ty, { width: 80 });
    doc.text(money(inv.taxable_amount), col.amount, ty, { width: R - col.amount, align: "right" });
    doc.y = descBottom + 6;
    doc.x = L;
    line();

    // Totals
    const totals = [["Taxable value", money(inv.taxable_amount)]];
    if (inv.igst) totals.push([`IGST @ ${inv.gst_rate}%`, money(inv.igst)]);
    if (inv.cgst || inv.sgst) {
      totals.push([`CGST @ ${inv.gst_rate / 2}%`, money(inv.cgst)]);
      totals.push([`SGST @ ${inv.gst_rate / 2}%`, money(inv.sgst)]);
    }
    for (const [k, v] of totals) {
      const ry = doc.y;
      doc.font("Helvetica").fontSize(9).text(k, 330, ry, { width: 120 });
      doc.text(v, col.amount, ry, { width: R - col.amount, align: "right" });
      doc.moveDown(0.2);
    }
    const gy = doc.y + 2;
    doc.font("Helvetica-Bold").fontSize(11).text("Total", 330, gy, { width: 120 });
    doc.text(money(inv.total), col.amount - 20, gy, { width: R - col.amount + 20, align: "right" });
    doc.x = L;
    doc.moveDown(0.6);
    doc.font("Helvetica").fontSize(9).text(`Amount in words: ${numberToWords(inv.total)}`, L, doc.y, { width: W });
    if (hasGst) doc.text(`Tax under reverse charge: No`, { width: W });
    doc.moveDown(0.6);
    line();

    // Payment + notes
    if (settings.payment_details) {
      doc.font("Helvetica-Bold").fontSize(9).text("Payment details", L);
      doc.font("Helvetica").text(settings.payment_details, { width: W });
      doc.moveDown(0.5);
    }
    if (inv.status === "cancelled" && inv.cancel_reason) {
      doc.font("Helvetica-Bold").fillColor("#c0392b").text(`Cancelled: ${inv.cancel_reason}`, { width: W }).fillColor("#000");
      doc.moveDown(0.5);
    }
    if (settings.invoice_notes) doc.font("Helvetica").fontSize(8).fillColor("#555").text(settings.invoice_notes, { width: W });
    doc.fillColor("#000").font("Helvetica-Bold").fontSize(9).text(`For ${seller.legal_name || seller.name}`, L, doc.y + 30, { width: W, align: "right" });
    doc.font("Helvetica").fontSize(8).text("Authorised signatory", { width: W, align: "right" });

    doc.end();
  });
}

/** Sends the PDF as a download. */
async function sendPdf(res, invoice) {
  const pdf = await renderPdf(invoice, await billingSettings.get());
  const name = invoice.invoice_number.replace(/[^A-Za-z0-9-]+/g, "_");
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="invoice-${name}.pdf"`);
  res.setHeader("Content-Length", pdf.length);
  res.end(pdf);
}

module.exports = {
  financialYear,
  computeTax,
  issueForPayment,
  listForTenant,
  listAll,
  invoiceOr404,
  renderPdf,
  sendPdf,
  present,
};
