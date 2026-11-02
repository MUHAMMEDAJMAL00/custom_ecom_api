"use strict";

const express = require("express");
const router = express.Router();
const { authenticateCustomer } = require("../../middleware/customerAuth");
const validate = require("../../middleware/validate");
const schema = require("./cart.validation");
const ctrl = require("./cart.controller");

// Customer tokens only: staff/seller ids live in other tables
router.use(authenticateCustomer);

router.get("/", ctrl.getCart);
router.post("/", validate(schema.addItem), ctrl.addToCart);
router.put("/", validate(schema.replaceCart), ctrl.replaceCart);
router.put("/:id", validate(schema.updateItem), ctrl.updateCartItem);
router.delete("/:id", ctrl.removeCartItem);
router.delete("/", ctrl.clearCart);

module.exports = router;
