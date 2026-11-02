"use strict";

const express = require("express");
const router = express.Router();
const { authenticateCustomer } = require("../../middleware/customerAuth");
const validate = require("../../middleware/validate");
const schema = require("./wishlist.validation");
const ctrl = require("./wishlist.controller");

// Customer tokens only: staff/seller ids live in other tables
router.use(authenticateCustomer);

router.get("/", ctrl.getWishlist);
router.post("/", validate(schema.addItem), ctrl.addToWishlist);
router.put("/", validate(schema.replaceWishlist), ctrl.replaceWishlist);
router.delete("/product/:productId", ctrl.removeWishlistProduct);
router.delete("/:id", ctrl.removeWishlistItem);
router.delete("/", ctrl.clearWishlist);

module.exports = router;
