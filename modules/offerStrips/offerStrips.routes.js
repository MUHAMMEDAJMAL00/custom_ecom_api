"use strict";

const express = require("express");
const router = express.Router();
const controller = require("./offerStrips.controller");
const { authenticate } = require("../../middleware/auth");
const { authorize } = require("../../middleware/rbac");
const validate = require("../../middleware/validate");
const schema = require("./offerStrips.validation");

router.use(authenticate);

router.get("/", authorize("offer_strips", "read"), controller.getAll);
router.post("/", authorize("offer_strips", "create"), validate(schema.createOfferStrip), controller.create);
router.get("/:id", authorize("offer_strips", "read"), controller.getOne);
router.put("/:id", authorize("offer_strips", "update"), validate(schema.updateOfferStrip), controller.update);
router.delete("/:id", authorize("offer_strips", "delete"), controller.remove);

module.exports = router;
