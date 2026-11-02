"use strict";

const express = require("express");
const Joi = require("joi");
const router = express.Router();
const { sequelize, PlatformModule, TenantModule, Tenant } = require("../../../database/index");
const { TENANT_STATUS } = require("../../../config/constants");
const AppError = require("../../../utils/AppError");
const asyncHandler = require("../../../utils/asyncHandler");
const validate = require("../../../middleware/validate");
const { requirePlatformPermission } = require("../../../middleware/platformAuth");
const audit = require("../audit/platform-audit.service");

// Module catalogue (screen 06). Only display fields are editable here; the behaviour
// fields come from catalogue.js.

const updateSchema = Joi.object({
  label: Joi.string().trim().min(2).max(60),
  description: Joi.string().trim().max(200).allow(""),
  sort_order: Joi.number().integer().min(0),
  status: Joi.string().valid("active", "hidden"),
}).min(1);

async function usageCounts() {
  const rows = await TenantModule.findAll({
    where: { enabled: true },
    include: [{ model: Tenant, attributes: [], where: { status: TENANT_STATUS.ACTIVE } }],
    attributes: ["module_key", [sequelize.fn("COUNT", sequelize.col("TenantModule.tenant_id")), "tenants"]],
    group: ["module_key"],
    raw: true,
  });
  return new Map(rows.map((r) => [r.module_key, Number(r.tenants)]));
}

router.get("/", requirePlatformPermission("modules", "read"), asyncHandler(async (req, res) => {
  const [modules, usage] = await Promise.all([
    PlatformModule.findAll({ order: [["sort_order", "ASC"]] }),
    usageCounts(),
  ]);
  // default_on comes from catalogue.js (code contract), like is_core
  const { BY_KEY } = require("./catalogue");
  res.json({ success: true, data: modules.map((m) => ({ ...m.toJSON(), default_on: !!BY_KEY.get(m.key)?.default_on, tenants: usage.get(m.key) || 0 })) });
}));

router.patch("/:key", requirePlatformPermission("modules", "update"), validate(updateSchema), asyncHandler(async (req, res) => {
  const mod = await PlatformModule.findByPk(req.params.key);
  if (!mod) throw new AppError("Module not found", 404);
  if (mod.is_core && req.body.status === "hidden") {
    throw new AppError("Core modules cannot be hidden", 409);
  }
  const before = Object.fromEntries(Object.keys(req.body).map((k) => [k, mod[k]]));
  await mod.update(req.body);
  await audit.record(req, { action: "module.update", entityType: "module", entityId: mod.key, oldValues: before, newValues: req.body });
  res.json({ success: true, message: "Module updated", data: mod });
}));

module.exports = { router, usageCounts };
