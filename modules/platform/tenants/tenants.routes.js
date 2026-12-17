"use strict";

const express = require("express");
const router = express.Router();
const controller = require("./tenants.controller");
const schema = require("./tenants.validation");
const validate = require("../../../middleware/validate");
const userSchema = require("../../users/users.validation");
const AppError = require("../../../utils/AppError");
const { requirePlatformPermission } = require("../../../middleware/platformAuth");

const can = requirePlatformPermission;

// Screens address a shop by its random public_id (32 hex characters), so the
// database number never shows in the browser. A plain number still works for
// internal calls. The rest of the module keeps using the number.
router.param("id", async (req, res, next, value) => {
  try {
    if (/^[a-f0-9]{32}$/i.test(value)) {
      const { Tenant } = require("../../../database/index");
      const row = await Tenant.findOne({ where: { public_id: value.toLowerCase() }, attributes: ["id"], raw: true });
      if (!row) return next(new AppError("Shop not found", 404));
      req.params.id = String(row.id);
    } else if (!/^\d+$/.test(value)) {
      return next(new AppError("Shop not found", 404));
    }
    next();
  } catch (err) {
    next(err);
  }
});
const canRead = can("tenants", "read");
const canCreate = can("tenants", "create");
const canUpdate = can("tenants", "update");
const canDelete = can("tenants", "delete");
const canSuspend = can("tenants", "suspend");

// Reads: tenants:read. Changes are granular so custom platform roles work.
router.get("/", canRead, controller.list);
router.post("/", canCreate, validate(schema.createTenant), controller.create);
router.post("/check-slug", canCreate, validate(schema.checkSlug), controller.checkSlug);
// Demo shop per layout for the full-screen storefront preview (before /:id)
router.get("/layout-demos", canRead, controller.layoutDemos);

router.get("/:id", canRead, controller.detail);
router.patch("/:id", canUpdate, validate(schema.updateTenant), controller.update);
router.delete("/:id", canDelete, validate(schema.remove), controller.remove);

router.get("/:id/provisioning", can("provisioning", "read"), controller.provisioningStatus);
router.post("/:id/provision", can("provisioning", "retry"), controller.retry);
router.post("/:id/owner/invite", canUpdate, controller.resendInvite);
router.post("/:id/suspend", canSuspend, validate(schema.suspend), controller.suspend);
router.post("/:id/activate", canSuspend, controller.activate);

router.get("/:id/modules", can("tenant_modules", "read"), controller.getModules);
router.put("/:id/modules", can("tenant_modules", "update"), validate(schema.setModules), controller.setModules);

// Starter demo catalogue seeded for Home & Living shops. Read shows the counts;
// delete removes only rows with is_demo = 1.
router.get("/:id/demo-content", canRead, controller.getDemoContent);
router.delete("/:id/demo-content", canUpdate, controller.removeDemoContent);

router.get("/:id/settings/:key", can("tenant_settings", "read"), controller.getSetting);
router.put("/:id/settings/:key", can("tenant_settings", "update"), controller.putSetting);

// The shop's subscription (plans are templates; see modules/platform/subscriptions)
router.use("/:id/subscription", require("../subscriptions/tenant-subscription.routes"));

router.get("/:id/domains", can("tenant_domains", "read"), controller.listDomains);
router.post("/:id/domains", can("tenant_domains", "update"), validate(schema.addDomain), controller.addDomain);
router.post("/:id/domains/:domainId/verify", can("tenant_domains", "update"), controller.verifyDomain);
router.patch("/:id/domains/:domainId", can("tenant_domains", "update"), validate(schema.updateDomain), controller.updateDomain);
router.delete("/:id/domains/:domainId", can("tenant_domains", "update"), controller.removeDomain);

// Shop users (owner, admins, staff) managed from the shop edit screen
router.get("/:id/users", canRead, controller.listUsers);
router.post("/:id/users", canUpdate, validate(userSchema.createUser), controller.createUser);
router.patch("/:id/users/:userId", canUpdate, validate(userSchema.updateUser), controller.updateUser);

// Shop roles and their permissions, from the same screen
router.get("/:id/roles", canRead, controller.listRoles);
router.post("/:id/roles", canUpdate, validate(schema.createRole), controller.createRole);
router.patch("/:id/roles/:roleId", canUpdate, validate(schema.updateRole), controller.updateRole);
router.delete("/:id/roles/:roleId", canUpdate, controller.removeRole);
router.get("/:id/roles/:roleId/permissions", canRead, controller.getRolePermissions);
router.put("/:id/roles/:roleId/permissions", canUpdate, validate(schema.setRolePermissions), controller.setRolePermissions);

module.exports = router;
