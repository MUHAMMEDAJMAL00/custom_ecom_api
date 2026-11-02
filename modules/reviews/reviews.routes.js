"use strict";
const { uploadedUrl } = require("../../middleware/upload");

const express = require("express");
const Joi = require("joi");
const rateLimit = require("express-rate-limit");
const service = require("./reviews.service");
const productService = require("../products/products.service");
const { authenticate } = require("../../middleware/auth");
const { authenticateCustomer, optionalCustomer } = require("../../middleware/customerAuth");
const { authorize } = require("../../middleware/rbac");
const validate = require("../../middleware/validate");

const handle = (fn) => async (req, res, next) => {
  try { await fn(req, res); } catch (err) { next(err); }
};

// Public review lists also tell a signed-in customer which reviews they voted on
// (optionalCustomer validates the customer audience and tenant, when a token is sent).

const reviewSchema = Joi.object({
  rating: Joi.number().integer().min(1).max(5).required(),
  title: Joi.string().trim().max(120).allow("", null),
  body: Joi.string().trim().max(3000).allow("", null),
  images: Joi.array().items(Joi.string().trim().pattern(/^\/uploads\/reviews\/[\w.-]+$/)).max(3).default([]),
});

// :ref is the product public_id (or older "<slug>-<public_id>"); sets req.productId
const productRef = async (req, res, next) => {
  try {
    req.productId = await productService.findIdByPublicRef(req.params.ref);
    if (!req.productId) return res.status(404).json({ success: false, message: "Product not found" });
    next();
  } catch (err) { next(err); }
};

const writeLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false });
const customerOnly = [authenticateCustomer];

// ─── Storefront: /storefront/... ──────────────────────────────────────────────
const storefront = express.Router();

storefront.get("/products/:ref/reviews", productRef, optionalCustomer, handle(async (req, res) => {
  res.json({ success: true, ...(await service.listForProduct(req.productId, req.query, req.customerId)) });
}));

// Received products still waiting for a review (the "How was it?" prompt)
storefront.get("/reviews/pending", ...customerOnly, handle(async (req, res) => {
  res.json({ success: true, data: await service.pendingForCustomer(req.user.id) });
}));

storefront.get("/products/:ref/reviews/mine", ...customerOnly, productRef, handle(async (req, res) => {
  res.json({ success: true, data: await service.eligibility(req.user.id, req.productId) });
}));

storefront.post("/products/:ref/reviews", ...customerOnly, writeLimiter, productRef, validate(reviewSchema), handle(async (req, res) => {
  const review = await service.upsertReview(req.user.id, req.productId, req.body);
  res.status(201).json({ success: true, data: { id: review.id, status: review.status } });
}));

storefront.delete("/products/:ref/reviews", ...customerOnly, productRef, handle(async (req, res) => {
  res.json({ success: true, ...(await service.deleteOwnReview(req.user.id, req.productId)) });
}));

storefront.post("/reviews/:reviewId/helpful", ...customerOnly, writeLimiter, handle(async (req, res) => {
  res.json({ success: true, data: await service.toggleHelpful(req.user.id, req.params.reviewId) });
}));

storefront.post("/reviews/upload-image", ...customerOnly, writeLimiter, (req, res, next) => {
  const { uploadReviewImage } = require("../../middleware/upload");
  uploadReviewImage(req, res, (err) => {
    if (err) return next(err);
    if (!req.file) return res.status(400).json({ success: false, message: "No image file uploaded" });
    res.json({ success: true, data: { url: uploadedUrl(req, "reviews") } });
  });
});

// ─── Admin: /reviews ──────────────────────────────────────────────────────────
const admin = express.Router();
admin.use(authenticate);

admin.get("/", authorize("reviews", "read"), handle(async (req, res) => {
  res.json({ success: true, ...(await service.adminList(req.query)) });
}));

admin.patch("/:id/status", authorize("reviews", "update"),
  validate(Joi.object({ status: Joi.string().valid("published", "hidden").required() })),
  handle(async (req, res) => {
    res.json({ success: true, data: await service.setStatus(req.params.id, req.body.status) });
  }));

admin.delete("/:id", authorize("reviews", "delete"), handle(async (req, res) => {
  res.json({ success: true, ...(await service.adminDelete(req.params.id)) });
}));

module.exports = { storefront, admin };
