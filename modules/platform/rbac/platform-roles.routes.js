"use strict";

const express = require("express");
const Joi = require("joi");
const router = express.Router();
const service = require("./platform-roles.service");
const validate = require("../../../middleware/validate");
const asyncHandler = require("../../../utils/asyncHandler");
const { requirePlatformPermission } = require("../../../middleware/platformAuth");
const audit = require("../audit/platform-audit.service");

const roleName = Joi.string().trim().lowercase().pattern(/^[a-z0-9_ -]+$/).min(2).max(50);
const createRole = Joi.object({
  name: roleName.required(),
  label: Joi.string().trim().min(2).max(100).required(),
  description: Joi.string().trim().max(500).allow("", null),
});
const updateRole = Joi.object({
  name: roleName,
  label: Joi.string().trim().min(2).max(100),
  description: Joi.string().trim().max(500).allow("", null),
}).min(1);
const setPermissions = Joi.object({
  permission_ids: Joi.array().items(Joi.number().integer().positive()).max(1000).required(),
});

const id = (req) => parseInt(req.params.id, 10);

router.get("/", requirePlatformPermission("platform_roles", "read"), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.list() });
}));

router.post("/", requirePlatformPermission("platform_roles", "create"), validate(createRole), asyncHandler(async (req, res) => {
  const role = await service.create(req.body, req);
  await audit.record(req, {
    action: "platform_role.create",
    entityType: "platform_role",
    entityId: role.id,
    newValues: { name: role.name, label: role.label },
  });
  res.status(201).json({ success: true, message: "Platform role created", data: role });
}));

router.put("/:id", requirePlatformPermission("platform_roles", "update"), validate(updateRole), asyncHandler(async (req, res) => {
  const role = await service.update(id(req), req.body, req);
  await audit.record(req, {
    action: "platform_role.update",
    entityType: "platform_role",
    entityId: role.id,
    newValues: req.body,
  });
  res.json({ success: true, message: "Platform role updated", data: role });
}));

router.delete("/:id", requirePlatformPermission("platform_roles", "delete"), asyncHandler(async (req, res) => {
  const result = await service.remove(id(req));
  await audit.record(req, {
    action: "platform_role.delete",
    entityType: "platform_role",
    entityId: id(req),
  });
  res.json({ success: true, message: result.message });
}));

router.put("/:id/permissions", requirePlatformPermission("platform_roles", "permissions"), validate(setPermissions), asyncHandler(async (req, res) => {
  const data = await service.setPermissions(id(req), req.body.permission_ids, req);
  await audit.record(req, {
    action: "platform_role.permissions",
    entityType: "platform_role",
    entityId: id(req),
    newValues: { permission_ids: req.body.permission_ids },
  });
  res.json({ success: true, message: "Role permissions saved", data });
}));

module.exports = router;
