"use strict";

const express = require("express");
const router = express.Router();
const service = require("./stores.service");
const schema = require("./stores.validation");
const validate = require("../../middleware/validate");
const { authorize } = require("../../middleware/rbac");
const asyncHandler = require("../../utils/asyncHandler");
const auditLog = require("../auditLog/auditLog.service");

// Path stays /stores (MySkin) so copied admin screens keep working; the UI says "Branches".

const id = (req) => parseInt(req.params.id, 10);
/** MySkin list shape: paged results spread at the top level ({ success, total, ..., data }). */
const sendList = (res, result) => res.json(Array.isArray(result) ? { success: true, data: result } : { success: true, ...result });


router.get("/", authorize("stores", "read"), asyncHandler(async (req, res) => {
  sendList(res, await service.getAllStores(req.tenantId, req.query));
}));

router.get("/:id", authorize("stores", "read"), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.getStoreById(req.tenantId, id(req)) });
}));

router.get("/:id/users", authorize("stores", "read"), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.getStoreUsers(req.tenantId, id(req)) });
}));

router.post("/", authorize("stores", "create"), validate(schema.createStore), asyncHandler(async (req, res) => {
  const store = await service.createStore(req.tenantId, req.body);
  await auditLog.record(req, { module: "stores", action: "create", referenceType: "store", referenceId: store.id, newValues: req.body });
  res.status(201).json({ success: true, message: "Branch created", data: store });
}));

router.put("/:id", authorize("stores", "update"), validate(schema.updateStore), asyncHandler(async (req, res) => {
  const store = await service.updateStore(req.tenantId, id(req), req.body);
  await auditLog.record(req, { module: "stores", action: "update", referenceType: "store", referenceId: store.id, newValues: req.body });
  res.json({ success: true, message: "Branch updated", data: store });
}));

router.delete("/:id", authorize("stores", "delete"), asyncHandler(async (req, res) => {
  const result = await service.deleteStore(req.tenantId, id(req));
  await auditLog.record(req, { module: "stores", action: "delete", referenceType: "store", referenceId: id(req) });
  res.json({ success: true, message: result.message });
}));

module.exports = router;
