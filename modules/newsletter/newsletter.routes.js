"use strict";

const express = require("express");
const { Op } = require("sequelize");
const router = express.Router();
const { NewsletterSubscriber } = require("../../database/index");
const { authorize } = require("../../middleware/rbac");
const asyncHandler = require("../../utils/asyncHandler");
const { pageParams, pageResult } = require("../../utils/paginate");
const auditLog = require("../auditLog/auditLog.service");

// Newsletter subscribers from the storefront footer form (new admin list; MySkin had none).
// Rows are tenant-scoped by the database hooks. Uses customers:* permissions (task1.md §6.2).

router.get("/", authorize("customers", "read"), asyncHandler(async (req, res) => {
  const paging = pageParams(req.query);
  const where = {};
  if (req.query.search) {
    const term = String(req.query.search).slice(0, 100).replace(/[\\%_]/g, (c) => `\\${c}`);
    where.email = { [Op.like]: `%${term}%` };
  }
  const result = await NewsletterSubscriber.findAndCountAll({ where, order: [["id", "DESC"]], limit: paging.limit, offset: paging.offset });
  res.json({ success: true, ...pageResult(result, paging) });
}));

router.delete("/:id", authorize("customers", "delete"), asyncHandler(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const removed = await NewsletterSubscriber.destroy({ where: { id } });
  if (!removed) return res.status(404).json({ success: false, message: "Subscriber not found" });
  await auditLog.record(req, { module: "customers", action: "delete_subscriber", referenceType: "newsletter_subscriber", referenceId: id });
  res.json({ success: true, message: "Subscriber removed" });
}));

module.exports = router;
