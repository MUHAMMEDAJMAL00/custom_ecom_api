"use strict";

const express = require("express");
const router = express.Router();
const controller = require("./tenants.controller");
const schema = require("./tenants.validation");
const validate = require("../../../middleware/validate");
const { requirePlatformPermission } = require("../../../middleware/platformAuth");

const can = requirePlatformPermission;
const canRead = can("tenants", "read");
const canCreate = can("tenants", "create");
const canUpdate = can("tenants", "update");
const canDelete = can("tenants", "delete");
const canSuspend = can("tenants", "suspend");

// Reads: tenants:read. Changes are granular so custom platform roles work.
router.get("/", canRead, controller.list);
router.post("/", canCreate, validate(schema.createTenant), controller.create);
router.post("/check-slug", canCreate, validate(schema.checkSlug), controller.checkSlug);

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

router.get("/:id/settings/:key", can("tenant_settings", "read"), controller.getSetting);
router.put("/:id/settings/:key", can("tenant_settings", "update"), controller.putSetting);

router.get("/:id/domains", can("tenant_domains", "read"), controller.listDomains);
router.post("/:id/domains", can("tenant_domains", "update"), validate(schema.addDomain), controller.addDomain);
router.post("/:id/domains/:domainId/verify", can("tenant_domains", "update"), controller.verifyDomain);
router.patch("/:id/domains/:domainId", can("tenant_domains", "update"), validate(schema.updateDomain), controller.updateDomain);
router.delete("/:id/domains/:domainId", can("tenant_domains", "update"), controller.removeDomain);

module.exports = router;
