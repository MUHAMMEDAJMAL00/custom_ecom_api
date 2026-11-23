"use strict";

const express = require("express");
const Joi = require("joi");
const router = express.Router();
const service = require("./roles.service");
const validate = require("../../middleware/validate");
const { authorize } = require("../../middleware/rbac");
const asyncHandler = require("../../utils/asyncHandler");
const auditLog = require("../auditLog/auditLog.service");

const roleName = Joi.string().trim().pattern(/^[a-z0-9_ -]+$/i).min(2).max(50);
const createRole = Joi.object({ name: roleName.required(), description: Joi.string().trim().max(500).allow("", null) });
const updateRole = Joi.object({ name: roleName, description: Joi.string().trim().max(500).allow("", null) }).min(1);
const setPermissions = Joi.object({ permission_ids: Joi.array().items(Joi.number().integer().positive()).max(1000).required() });

const id = (req) => parseInt(req.params.id, 10);

router.get("/", authorize("roles", "read"), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.list(req.tenantId) });
}));

router.post("/", authorize("roles", "create"), validate(createRole), asyncHandler(async (req, res) => {
  const role = await service.create(req.tenantId, req.body);
  await auditLog.record(req, { module: "roles", action: "create", referenceType: "role", referenceId: role.id, newValues: req.body });
  res.status(201).json({ success: true, message: "Role created", data: role });
}));

router.put("/:id", authorize("roles", "update"), validate(updateRole), asyncHandler(async (req, res) => {
  const role = await service.update(req.tenantId, id(req), req.body, service.actorOf(req));
  await auditLog.record(req, { module: "roles", action: "update", referenceType: "role", referenceId: role.id, newValues: req.body });
  res.json({ success: true, message: "Role updated", data: role });
}));

router.delete("/:id", authorize("roles", "delete"), asyncHandler(async (req, res) => {
  const result = await service.remove(req.tenantId, id(req));
  await auditLog.record(req, { module: "roles", action: "delete", referenceType: "role", referenceId: id(req) });
  res.json({ success: true, message: result.message });
}));

router.get("/:id/permissions", authorize("roles", "read"), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.getPermissions(req.tenantId, id(req)) });
}));

router.put("/:id/permissions", authorize("roles", "update"), validate(setPermissions), asyncHandler(async (req, res) => {
  const data = await service.setPermissions(req.tenantId, id(req), req.body.permission_ids, service.actorOf(req));
  await auditLog.record(req, { module: "roles", action: "set_permissions", referenceType: "role", referenceId: id(req), newValues: req.body });
  res.json({ success: true, message: "Permissions saved", data });
}));

module.exports = router;
