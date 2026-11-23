"use strict";
const { uploadedUrl } = require("../../middleware/upload");

const sellerAuth = require("./seller-auth.service");
const portal = require("./seller-portal.service");
const admin = require("./sellers.service");
const { Seller } = require("../../database/index");

const wrap = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (err) {
    next(err);
  }
};

// ─── Seller auth (/seller-auth) ───────────────────────────────────────────────
const signup = wrap(async (req, res) => {
  const seller = await sellerAuth.signup(req.body);
  res.status(201).json({
    success: true,
    message: "Application received. You can sign in once an admin approves your account.",
    data: seller,
  });
});

const login = wrap(async (req, res) => {
  res.json({ success: true, data: await sellerAuth.login(req.body) });
});

const me = wrap(async (req, res) => {
  res.json({ success: true, data: sellerAuth.publicProfile(req.sellerAccount) });
});

const updateMe = wrap(async (req, res) => {
  res.json({ success: true, data: await sellerAuth.updateProfile(req.seller.id, req.body) });
});

const changePassword = wrap(async (req, res) => {
  res.json({ success: true, ...(await sellerAuth.changePassword(req.seller.id, req.body)) });
});

// ─── Seller portal (/seller) — always scoped to req.seller ────────────────────
const dashboard = wrap(async (req, res) => {
  res.json({ success: true, data: await portal.dashboard(req.seller.id) });
});

const listProducts = wrap(async (req, res) => {
  res.json({ success: true, ...(await portal.listProducts(req.seller.id, req.query)) });
});

const getProduct = wrap(async (req, res) => {
  res.json({ success: true, data: await portal.getProduct(req.seller.id, req.params.id) });
});

const createProduct = wrap(async (req, res) => {
  res.status(201).json({ success: true, data: await portal.createProduct(req.seller, req.body) });
});

const updateProduct = wrap(async (req, res) => {
  res.json({ success: true, data: await portal.updateProduct(req.seller.id, req.params.id, req.body, null) });
});

const deactivateProduct = wrap(async (req, res) => {
  res.json({ success: true, ...(await portal.deactivateProduct(req.seller.id, req.params.id)) });
});

const setStock = wrap(async (req, res) => {
  res.json({ success: true, data: await portal.setStock(req.seller, req.params.id, req.body.quantity) });
});

const uploadProductImage = (req, res) => {
  const { uploadProductImage: upload } = require("../../middleware/upload");
  upload(req, res, (err) => {
    if (err) return res.status(400).json({ success: false, message: err.message });
    if (!req.file) return res.status(400).json({ success: false, message: "No image file uploaded" });
    res.json({ success: true, data: { url: uploadedUrl(req, "products") } });
  });
};

const myOrders = wrap(async (req, res) => {
  res.json({ success: true, ...(await portal.orders(req.seller.id, req.query)) });
});

const myPayouts = wrap(async (req, res) => {
  res.json({ success: true, data: await portal.payouts(req.seller.id) });
});

// ─── Admin (/sellers) ─────────────────────────────────────────────────────────
const adminList = wrap(async (req, res) => {
  res.json({ success: true, ...(await admin.list(req.query)) });
});
const adminDetail = wrap(async (req, res) => {
  res.json({ success: true, data: await admin.detail(req.params.id) });
});
const adminUpdate = wrap(async (req, res) => {
  res.json({ success: true, data: await admin.update(req.params.id, req.body) });
});
const approve = wrap(async (req, res) => {
  res.json({ success: true, data: await admin.approve(req.params.id, req.user.id) });
});
const reject = wrap(async (req, res) => {
  res.json({ success: true, data: await admin.reject(req.params.id, req.body.reason) });
});
const suspend = wrap(async (req, res) => {
  res.json({ success: true, data: await admin.suspend(req.params.id, req.body.reason) });
});
const reactivate = wrap(async (req, res) => {
  res.json({ success: true, data: await admin.reactivate(req.params.id, req.user.id) });
});
const approvePayoutDetails = wrap(async (req, res) => {
  res.json({ success: true, data: await admin.decidePayoutDetails(req.params.id, true) });
});
const rejectPayoutDetails = wrap(async (req, res) => {
  res.json({ success: true, data: await admin.decidePayoutDetails(req.params.id, false) });
});
const previewPayout = wrap(async (req, res) => {
  const periodTo = req.query.period_to || new Date().toISOString().slice(0, 10);
  res.json({ success: true, data: await admin.previewPayout(req.params.id, periodTo) });
});
const createPayout = wrap(async (req, res) => {
  res.status(201).json({ success: true, data: await admin.createPayout(req.params.id, req.body, req.user.id) });
});
const listPayouts = wrap(async (req, res) => {
  res.json({ success: true, ...(await admin.listPayouts(req.query)) });
});
const getPayout = wrap(async (req, res) => {
  res.json({ success: true, data: await admin.getPayout(req.params.payoutId) });
});
const markPaid = wrap(async (req, res) => {
  res.json({ success: true, data: await admin.markPaid(req.params.payoutId, req.body, req.user?.id) });
});
const cancelPayout = wrap(async (req, res) => {
  res.json({ success: true, data: await admin.cancelPayout(req.params.payoutId) });
});
const settlementReport = wrap(async (req, res) => {
  const to = req.query.to || new Date().toISOString().slice(0, 10);
  const from = req.query.from || `${to.slice(0, 8)}01`;
  res.json({ success: true, data: await admin.settlementReport({ from, to }) });
});

module.exports = {
  signup, login, me, updateMe, changePassword,
  dashboard, listProducts, getProduct, createProduct, updateProduct, deactivateProduct, setStock,
  uploadProductImage, myOrders, myPayouts,
  adminList, adminDetail, adminUpdate, approve, reject, suspend, reactivate, approvePayoutDetails, rejectPayoutDetails,
  previewPayout, createPayout, listPayouts, getPayout, markPaid, cancelPayout, settlementReport,
};
