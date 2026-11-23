"use strict";

const express = require("express");
const router = express.Router();
const controller = require("./cash.controller");
const { authenticate } = require("../../middleware/auth");
const { authorize } = require("../../middleware/rbac");
const validate = require("../../middleware/validate");
const schema = require("./cash.validation");

router.use(authenticate);

router.get("/", authorize("cash_register", "read"), controller.getAll);
router.get("/active", authorize("cash_register", "read"), controller.getActive);
router.get("/daily", authorize("cash_register", "read"), controller.dailySummary);
router.get("/suggested-opening", authorize("cash_register", "read"), controller.suggestedOpening);
router.get("/shift-summary", authorize("cash_register", "read"), controller.shiftSummary);
router.get("/:id", authorize("cash_register", "read"), controller.getOne);
router.post(
  "/open",
  authorize("cash_register", "update"),
  validate(schema.openRegister),
  controller.open,
);
router.post(
  "/:id/close",
  authorize("cash_register", "update"),
  validate(schema.closeRegister),
  controller.close,
);
router.post(
  "/:id/movement",
  authorize("cash_register", "update"),
  validate(schema.cashMovement),
  controller.movement,
);
router.post(
  "/:id/petty-cash",
  authorize("cash_register", "update"),
  validate(schema.pettyCash),
  controller.pettyCash,
);

module.exports = router;
