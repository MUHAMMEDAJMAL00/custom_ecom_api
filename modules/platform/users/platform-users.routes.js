"use strict";

const express = require("express");
const bcrypt = require("bcrypt");
const Joi = require("joi");
const { Op } = require("sequelize");
const router = express.Router();
const { PlatformUser, PlatformRefreshToken, PlatformRole } = require("../../../database/index");
const env = require("../../../config/env");
const AppError = require("../../../utils/AppError");
const asyncHandler = require("../../../utils/asyncHandler");
const validate = require("../../../middleware/validate");
const { requirePlatformPermission, forgetPlatformUser } = require("../../../middleware/platformAuth");
const audit = require("../audit/platform-audit.service");

const STATUSES = ["active", "disabled"];

const createSchema = Joi.object({
  name: Joi.string().trim().min(2).max(100).required(),
  email: Joi.string().trim().lowercase().email().max(150).required(),
  password: Joi.string().min(8).max(128).required(),
  role_id: Joi.number().integer().positive(),
});

const updateSchema = Joi.object({
  name: Joi.string().trim().min(2).max(100),
  role_id: Joi.number().integer().positive(),
  status: Joi.string().valid(...STATUSES),
  password: Joi.string().min(8).max(128),
}).min(1);

async function resolveRole(roleId, fallbackName = "platform_support") {
  if (roleId) {
    const role = await PlatformRole.findByPk(roleId);
    if (!role) throw new AppError("Platform role not found", 400);
    return role;
  }
  const fallback = await PlatformRole.findOne({ where: { name: fallbackName } });
  if (!fallback) throw new AppError("Default platform role is missing. Run catalogue sync.", 500);
  return fallback;
}

async function activeOwners(excludeId = null) {
  const where = { role: "platform_owner", status: "active" };
  if (excludeId) where.id = { [Op.ne]: excludeId };
  return PlatformUser.count({ where });
}

async function withRole(user) {
  const role = user.platform_role_id ? await PlatformRole.findByPk(user.platform_role_id) : null;
  return {
    ...user.toJSON(),
    role_id: user.platform_role_id,
    role_name: role ? role.name : user.role,
    role_label: role ? role.label : user.role,
  };
}

router.get("/", requirePlatformPermission("platform_users", "read"), asyncHandler(async (req, res) => {
  const users = await PlatformUser.findAll({ order: [["id", "ASC"]] });
  res.json({ success: true, data: await Promise.all(users.map(withRole)) });
}));

router.post("/", requirePlatformPermission("platform_users", "create"), validate(createSchema), asyncHandler(async (req, res) => {
  const email = req.body.email.toLowerCase();
  if (await PlatformUser.findOne({ where: { email } })) {
    throw new AppError("A platform user with this email already exists", 409);
  }

  const role = await resolveRole(req.body.role_id);

  const user = await PlatformUser.create({
    name: req.body.name,
    email,
    role: role.name,
    platform_role_id: role.id,
    password_hash: await bcrypt.hash(req.body.password, env.bcrypt.saltRounds),
    password_changed_at: new Date(),
  });

  await audit.record(req, {
    action: "platform_user.create",
    entityType: "platform_user",
    entityId: user.id,
    newValues: { name: user.name, email: user.email, role: role.name },
  });

  res.status(201).json({ success: true, message: "Platform user created", data: await withRole(user) });
}));

router.delete("/:id", requirePlatformPermission("platform_users", "delete"), asyncHandler(async (req, res) => {
  const user = await PlatformUser.findByPk(req.params.id);
  if (!user) throw new AppError("Platform user not found", 404);
  if (user.id === req.platformUser.id) throw new AppError("You cannot delete your own account", 409);

  const currentRole = user.platform_role_id ? await PlatformRole.findByPk(user.platform_role_id) : null;
  if ((currentRole?.name || user.role) === "platform_owner" && user.status === "active" && (await activeOwners(user.id)) === 0) {
    throw new AppError("The last active platform owner cannot be deleted", 409);
  }

  await PlatformRefreshToken.destroy({ where: { platform_user_id: user.id } });
  await user.destroy();
  forgetPlatformUser(user.id);

  await audit.record(req, {
    action: "platform_user.delete",
    entityType: "platform_user",
    entityId: user.id,
    oldValues: { name: user.name, email: user.email, role: currentRole?.name || user.role },
  });

  res.json({ success: true, message: "Platform user deleted" });
}));

router.patch("/:id", requirePlatformPermission("platform_users", "update"), validate(updateSchema), asyncHandler(async (req, res) => {
  const user = await PlatformUser.findByPk(req.params.id);
  if (!user) throw new AppError("Platform user not found", 404);

  const currentRole = user.platform_role_id ? await PlatformRole.findByPk(user.platform_role_id) : null;
  const nextRole = req.body.role_id ? await resolveRole(req.body.role_id) : null;

  const leavesOwner =
    (currentRole?.name || user.role) === "platform_owner" &&
    user.status === "active" &&
    (nextRole?.name !== "platform_owner" || req.body.status === "disabled") &&
    nextRole !== null;

  const disablesLastOwner =
    (currentRole?.name || user.role) === "platform_owner" &&
    user.status === "active" &&
    req.body.status === "disabled";

  if ((leavesOwner || disablesLastOwner) && (await activeOwners(user.id)) === 0) {
    throw new AppError("The last active platform owner cannot be demoted or disabled", 409);
  }

  const before = {
    name: user.name,
    role: currentRole?.name || user.role,
    role_id: user.platform_role_id,
    status: user.status,
  };
  const changes = {};
  if (req.body.name !== undefined) changes.name = req.body.name;
  if (req.body.status !== undefined) changes.status = req.body.status;
  if (nextRole) {
    changes.role = nextRole.name;
    changes.platform_role_id = nextRole.id;
  }
  if (req.body.password) {
    changes.password_hash = await bcrypt.hash(req.body.password, env.bcrypt.saltRounds);
    changes.password_changed_at = new Date();
  }

  await user.update(changes);
  forgetPlatformUser(user.id);

  if (req.body.password || req.body.status === "disabled") {
    await PlatformRefreshToken.update(
      { used_at: new Date() },
      { where: { platform_user_id: user.id, used_at: null } },
    );
  }

  await audit.record(req, {
    action: "platform_user.update",
    entityType: "platform_user",
    entityId: user.id,
    oldValues: before,
    newValues: { name: user.name, role: user.role, status: user.status, password_reset: !!req.body.password },
  });

  res.json({ success: true, message: "Platform user updated", data: await withRole(user) });
}));

module.exports = router;
