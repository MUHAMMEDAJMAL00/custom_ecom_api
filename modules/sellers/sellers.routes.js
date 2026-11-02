"use strict";

// Three routers:
//   sellerAuthRouter  → /seller-auth   public signup/login + own profile
//   sellerPortal      → /seller        approved sellers, scoped to their own data
//   adminSellers      → /sellers       staff with sellers:* permissions

const express = require("express");
const rateLimit = require("express-rate-limit");
const c = require("./sellers.controller");
const schema = require("./sellers.validation");
const validate = require("../../middleware/validate");
const { authenticate, requireRole } = require("../../middleware/auth");
const { authorize } = require("../../middleware/rbac");
const { requireApprovedSeller } = require("../../middleware/seller");

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many attempts. Please try again in 15 minutes." },
});

// ─── /seller-auth ─────────────────────────────────────────────────────────────
const sellerAuthRouter = express.Router();
sellerAuthRouter.post("/signup", authLimiter, validate(schema.signup), c.signup);
sellerAuthRouter.post("/login", authLimiter, validate(schema.login), c.login);
sellerAuthRouter.get("/me", authenticate, requireRole("seller"), c.me);
sellerAuthRouter.patch("/me", authenticate, requireApprovedSeller, validate(schema.updateProfile), c.updateMe);
sellerAuthRouter.post("/change-password", authenticate, requireApprovedSeller, validate(schema.changePassword), c.changePassword);

// ─── /seller ──────────────────────────────────────────────────────────────────
const sellerPortal = express.Router();
sellerPortal.use(authenticate, requireApprovedSeller);
sellerPortal.get("/dashboard", c.dashboard);
sellerPortal.get("/products", c.listProducts);
sellerPortal.post("/products/upload-image", c.uploadProductImage);
sellerPortal.post("/products", validate(schema.sellerProduct), c.createProduct);
sellerPortal.get("/products/:id", c.getProduct);
sellerPortal.put("/products/:id", validate(schema.sellerProductUpdate), c.updateProduct);
sellerPortal.delete("/products/:id", c.deactivateProduct);
sellerPortal.put("/products/:id/stock", validate(schema.setStock), c.setStock);
sellerPortal.get("/orders", c.myOrders);
sellerPortal.get("/payouts", c.myPayouts);

// ─── /sellers (admin) ─────────────────────────────────────────────────────────
const adminSellers = express.Router();
adminSellers.use(authenticate);
adminSellers.get("/payouts", authorize("sellers", "read"), c.listPayouts);
adminSellers.get("/payouts/:payoutId", authorize("sellers", "read"), c.getPayout);
adminSellers.patch("/payouts/:payoutId/mark-paid", authorize("sellers", "update"), validate(schema.markPaid), c.markPaid);
adminSellers.patch("/payouts/:payoutId/cancel", authorize("sellers", "update"), c.cancelPayout);
adminSellers.get("/reports/settlement", authorize("sellers", "read"), c.settlementReport);
// Marketplace default commission % (sellers without their own rate)
const commission = require("./commission");
const Joi = require("joi");
adminSellers.get("/settings/commission", authorize("sellers", "read"), async (req, res, next) => {
  try { res.json({ success: true, data: { default_rate: await commission.defaultRate() } }); } catch (err) { next(err); }
});
adminSellers.put("/settings/commission", authorize("sellers", "update"),
  validate(Joi.object({ default_rate: Joi.number().precision(2).min(0).max(100).required() })),
  async (req, res, next) => {
    try { res.json({ success: true, data: { default_rate: await commission.setDefaultRate(req.body.default_rate) } }); } catch (err) { next(err); }
  });
adminSellers.get("/", authorize("sellers", "read"), c.adminList);
adminSellers.get("/:id", authorize("sellers", "read"), c.adminDetail);
adminSellers.put("/:id", authorize("sellers", "update"), validate(schema.adminUpdate), c.adminUpdate);
adminSellers.patch("/:id/approve", authorize("sellers", "update"), c.approve);
adminSellers.patch("/:id/reject", authorize("sellers", "update"), validate(schema.reject), c.reject);
adminSellers.patch("/:id/suspend", authorize("sellers", "update"), validate(schema.suspend), c.suspend);
adminSellers.patch("/:id/reactivate", authorize("sellers", "update"), c.reactivate);
adminSellers.get("/:id/payout-preview", authorize("sellers", "read"), c.previewPayout);
adminSellers.post("/:id/payouts", authorize("sellers", "create"), validate(schema.createPayout), c.createPayout);

module.exports = { sellerAuthRouter, sellerPortal, adminSellers };
