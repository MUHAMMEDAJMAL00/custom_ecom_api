"use strict";

const express = require("express");
const router = express.Router();
const service = require("./categories.service");
const schema = require("./categories.validation");
const validate = require("../../middleware/validate");
const { authorize } = require("../../middleware/rbac");
const asyncHandler = require("../../utils/asyncHandler");
const auditLog = require("../auditLog/auditLog.service");

const id = (req) => parseInt(req.params.id, 10);
/** MySkin list shape: paged results spread at the top level ({ success, total, ..., data }). */
const sendList = (res, result) => res.json(Array.isArray(result) ? { success: true, data: result } : { success: true, ...result });


router.get("/", authorize("categories", "read"), asyncHandler(async (req, res) => {
  sendList(res, await service.getAllCategories(req.tenantId, req.query));
}));

router.get("/:id", authorize("categories", "read"), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.getCategoryById(req.tenantId, id(req)) });
}));

router.post("/", authorize("categories", "create"), validate(schema.createCategory), asyncHandler(async (req, res) => {
  const category = await service.createCategory(req.tenantId, req.body);
  await auditLog.record(req, { module: "categories", action: "create", referenceType: "category", referenceId: category.id, newValues: req.body });
  res.status(201).json({ success: true, message: "Category created", data: category });
}));

router.put("/:id", authorize("categories", "update"), validate(schema.updateCategory), asyncHandler(async (req, res) => {
  const category = await service.updateCategory(req.tenantId, id(req), req.body);
  await auditLog.record(req, { module: "categories", action: "update", referenceType: "category", referenceId: category.id, newValues: req.body });
  res.json({ success: true, message: "Category updated", data: category });
}));

router.delete("/:id", authorize("categories", "delete"), asyncHandler(async (req, res) => {
  const result = await service.deleteCategory(req.tenantId, id(req));
  await auditLog.record(req, { module: "categories", action: "delete", referenceType: "category", referenceId: id(req) });
  res.json({ success: true, message: result.message });
}));

module.exports = router;
