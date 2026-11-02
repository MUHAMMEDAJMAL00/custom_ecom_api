"use strict";

const express = require("express");
const router = express.Router();
const { authorize } = require("../../middleware/rbac");
const controller = require("./auditLog.controller");

// MySkin audit log API (screen: Audit Log), tenant-scoped by the database hooks.
router.get("/", authorize("audit_log", "read"), controller.getAll);
router.get("/modules", authorize("audit_log", "read"), controller.getModules);
router.get("/:id", authorize("audit_log", "read"), controller.getOne);

module.exports = router;
