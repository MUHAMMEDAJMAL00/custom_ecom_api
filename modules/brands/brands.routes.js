"use strict";

const express = require("express");
const router = express.Router();
const controller = require("./brands.controller");
const { authenticate } = require("../../middleware/auth");
const { authorize } = require("../../middleware/rbac");
const validate = require("../../middleware/validate");
const schema = require("./brands.validation");

// Brands are part of the catalogue, so they use the products permissions.
router.use(authenticate);

router.post("/upload-logo", authorize("products", "create"), controller.uploadLogo);
router.get("/", authorize("products", "read"), controller.getAll);
router.post("/", authorize("products", "create"), validate(schema.createBrand), controller.create);
router.get("/:id", authorize("products", "read"), controller.getOne);
router.put("/:id", authorize("products", "update"), validate(schema.updateBrand), controller.update);
router.delete("/:id", authorize("products", "delete"), controller.remove);

module.exports = router;
