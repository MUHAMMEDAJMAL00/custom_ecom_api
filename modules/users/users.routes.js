"use strict";

const express = require("express");
const router = express.Router();
const service = require("./users.service");
const schema = require("./users.validation");
const validate = require("../../middleware/validate");
const { authorize } = require("../../middleware/rbac");
const asyncHandler = require("../../utils/asyncHandler");
const auditLog = require("../auditLog/auditLog.service");

const id = (req) => parseInt(req.params.id, 10);
/** MySkin list shape: paged results spread at the top level ({ success, total, ..., data }). */
const sendList = (res, result) => res.json(Array.isArray(result) ? { success: true, data: result } : { success: true, ...result });


router.get("/", authorize("users", "read"), asyncHandler(async (req, res) => {
  sendList(res, await service.list(req.tenantId, req.query));
}));

router.get("/:id", authorize("users", "read"), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.get(req.tenantId, id(req)) });
}));

router.post("/", authorize("users", "create"), validate(schema.createUser), asyncHandler(async (req, res) => {
  const user = await service.create(req.tenantId, req.body, service.actorOf(req));
  await auditLog.record(req, { module: "users", action: "create", referenceType: "user", referenceId: user.id, newValues: { username: user.username, role_id: user.role_id } });
  res.status(201).json({ success: true, message: "User created", data: user });
}));

router.put("/:id", authorize("users", "update"), validate(schema.updateUser), asyncHandler(async (req, res) => {
  const user = await service.update(req.tenantId, id(req), req.body, service.actorOf(req));
  const { password, ...logged } = req.body;
  await auditLog.record(req, { module: "users", action: "update", referenceType: "user", referenceId: user.id, newValues: { ...logged, ...(password && { password: "changed" }) } });
  res.json({ success: true, message: "User updated", data: user });
}));

router.delete("/:id", authorize("users", "delete"), asyncHandler(async (req, res) => {
  const result = await service.remove(req.tenantId, id(req), service.actorOf(req));
  await auditLog.record(req, { module: "users", action: "delete", referenceType: "user", referenceId: id(req) });
  res.json({ success: true, message: result.message });
}));

// ─── MySkin: password reset and branch assignments ───────────────────────────
router.put("/:id/reset-password", authorize("users", "update"), validate(schema.resetPassword), asyncHandler(async (req, res) => {
  await service.resetPassword(req.tenantId, id(req), req.body.new_password, service.actorOf(req));
  await auditLog.record(req, { module: "users", action: "reset_password", referenceType: "user", referenceId: id(req) });
  res.json({ success: true, message: "Password reset. The user must change it at next sign-in." });
}));

router.get("/:id/stores", authorize("users", "read"), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.getUserStores(req.tenantId, id(req)) });
}));

router.post("/:id/stores", authorize("users", "update"), validate(schema.assignStore), asyncHandler(async (req, res) => {
  const data = await service.assignStore(req.tenantId, id(req), req.body.store_id, req.body.is_primary, service.actorOf(req));
  res.status(201).json({ success: true, message: "Branch assigned", data });
}));

router.delete("/:id/stores/:storeId", authorize("users", "update"), asyncHandler(async (req, res) => {
  await service.removeStore(req.tenantId, id(req), parseInt(req.params.storeId, 10), service.actorOf(req));
  res.json({ success: true, message: "Branch removed" });
}));

module.exports = router;
