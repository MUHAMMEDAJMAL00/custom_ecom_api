"use strict";

const express = require("express");
const router = express.Router();
const { authenticateCustomer } = require("../../middleware/customerAuth");
const validate = require("../../middleware/validate");
const schema = require("./address.validation");
const ctrl = require("./address.controller");

// Customer tokens only: staff/seller ids live in other tables
router.use(authenticateCustomer);

router.get("/", ctrl.getAddresses);
router.post("/", validate(schema.createAddress), ctrl.addAddress);
router.put("/:id", validate(schema.updateAddress), ctrl.updateAddress);
router.delete("/:id", ctrl.deleteAddress);

module.exports = router;
