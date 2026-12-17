"use strict";

const express = require("express");
const { authorize } = require("../../middleware/rbac");
const { requirePlatformPermission } = require("../../middleware/platformAuth");
const validate = require("../../middleware/validate");
const ctrl = require("./payment.controller");
const schema = require("./payment.validation");

// Shop admin: /api/v1/online-payments (mounted with authenticate + online_payments module).
// Every query runs in the shop's tenant scope, so one shop never sees another's payments.
const shop = express.Router();
shop.get("/status", authorize("config", "read"), ctrl.shopStatus);
shop.get("/transactions", authorize("sales", "read"), ctrl.shopTransactions);

// Super Admin: /api/v1/platform/payments
const platform = express.Router();
platform.get("/settings", requirePlatformPermission("payments", "read"), ctrl.platformSettings);
platform.put("/settings", requirePlatformPermission("payments", "update"), validate(schema.gatewaySettings), ctrl.updatePlatformSettings);
platform.post("/settings/check", requirePlatformPermission("payments", "update"), ctrl.checkPlatformKeys);
platform.get("/transactions", requirePlatformPermission("payments", "read"), ctrl.platformTransactions);

module.exports = { shop, platform };
