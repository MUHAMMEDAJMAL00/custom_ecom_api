"use strict";

const asyncHandler = require("../../../utils/asyncHandler");
const service = require("./tenants.service");
const provisioning = require("../provisioning/provisioning.service");
const tenantUsers = require("./tenant-users.service");
const tenantRoles = require("./tenant-roles.service");
const demoContent = require("./demo-content.service");

const id = (req) => parseInt(req.params.id, 10);

const list = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.list(req.query) });
});

const create = asyncHandler(async (req, res) => {
  const result = await provisioning.createTenant(req.body, req);
  const ok = result.run.status === "succeeded";
  res.status(ok ? 201 : 500).json({
    success: ok,
    message: ok ? "Shop created" : `Provisioning failed at "${result.run.current_step}". Fix the cause and retry.`,
    data: result,
  });
});

const checkSlug = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await provisioning.checkSlug(req.body.slug) });
});

const detail = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.getDetail(id(req)) });
});

const update = asyncHandler(async (req, res) => {
  res.json({ success: true, message: "Tenant updated", data: await service.updateProfile(id(req), req.body, req) });
});

const provisioningStatus = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await provisioning.latestRun(id(req)) });
});

const retry = asyncHandler(async (req, res) => {
  const result = await provisioning.retryProvisioning(id(req), req);
  const ok = result.run.status === "succeeded";
  res.status(ok ? 200 : 500).json({ success: ok, message: ok ? "Shop created" : "Provisioning failed again", data: result });
});

const resendInvite = asyncHandler(async (req, res) => {
  const data = await provisioning.resendOwnerInvite(id(req), req);
  res.json({ success: true, message: data.email.sent ? "Invite sent" : `Invite link created; email not sent: ${data.email.reason}`, data });
});

const suspend = asyncHandler(async (req, res) => {
  res.json({ success: true, message: "Tenant suspended", data: await service.suspend(id(req), req.body.reason, req) });
});

const activate = asyncHandler(async (req, res) => {
  res.json({ success: true, message: "Tenant reactivated", data: await service.activate(id(req), req) });
});

const remove = asyncHandler(async (req, res) => {
  const data = await service.remove(id(req), req.body.confirm_slug, req);
  res.json({ success: true, message: data.message });
});

const getModules = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.getModules(id(req)) });
});

const setModules = asyncHandler(async (req, res) => {
  res.json({ success: true, message: "Modules updated", data: await service.setModules(id(req), req.body.modules, req) });
});

const getDemoContent = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await demoContent.getSummary(id(req)) });
});

const removeDemoContent = asyncHandler(async (req, res) => {
  const data = await demoContent.remove(id(req), req);
  res.json({ success: true, message: "Demo data removed", data });
});

const getSetting = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.getSetting(id(req), req.params.key) });
});

const putSetting = asyncHandler(async (req, res) => {
  res.json({ success: true, message: "Settings saved", data: await service.putSetting(id(req), req.params.key, req.body, req) });
});

const listDomains = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.listDomains(id(req)) });
});

const addDomain = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, message: "Domain added", data: await service.addDomain(id(req), req.body.domain, req) });
});

const verifyDomain = asyncHandler(async (req, res) => {
  res.json({ success: true, message: "Domain verified", data: await service.verifyDomain(id(req), parseInt(req.params.domainId, 10), req) });
});

const layoutDemos = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await require("./layout-demos.service").layoutDemos() });
});

const updateDomain = asyncHandler(async (req, res) => {
  const domainId = parseInt(req.params.domainId, 10);
  // "domain" takes a name or a full domain; "subdomain" is the older name for the same thing
  const next = req.body.domain !== undefined ? req.body.domain : req.body.subdomain;
  if (next !== undefined) {
    return res.json({ success: true, message: "Domain changed", data: await service.changeDomain(id(req), domainId, next, req) });
  }
  res.json({ success: true, message: "Primary domain changed", data: await service.makePrimary(id(req), domainId, req) });
});

const removeDomain = asyncHandler(async (req, res) => {
  const data = await service.removeDomain(id(req), parseInt(req.params.domainId, 10), req);
  res.json({ success: true, message: data.message });
});

const listUsers = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await tenantUsers.list(id(req)) });
});

const createUser = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, message: "User created", data: await tenantUsers.create(id(req), req.body, req) });
});

const updateUser = asyncHandler(async (req, res) => {
  res.json({ success: true, message: "User updated", data: await tenantUsers.update(id(req), parseInt(req.params.userId, 10), req.body, req) });
});

const roleId = (req) => parseInt(req.params.roleId, 10);

const listRoles = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await tenantRoles.list(id(req)) });
});

const createRole = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, message: "Role created", data: await tenantRoles.create(id(req), req.body, req) });
});

const updateRole = asyncHandler(async (req, res) => {
  res.json({ success: true, message: "Role updated", data: await tenantRoles.update(id(req), roleId(req), req.body, req) });
});

const removeRole = asyncHandler(async (req, res) => {
  const data = await tenantRoles.remove(id(req), roleId(req), req);
  res.json({ success: true, message: data.message });
});

const getRolePermissions = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await tenantRoles.getPermissions(id(req), roleId(req)) });
});

const setRolePermissions = asyncHandler(async (req, res) => {
  res.json({ success: true, message: "Permissions saved", data: await tenantRoles.setPermissions(id(req), roleId(req), req.body.permission_ids, req) });
});

module.exports = {
  list,
  create,
  checkSlug,
  detail,
  update,
  provisioningStatus,
  retry,
  resendInvite,
  suspend,
  activate,
  remove,
  getModules,
  setModules,
  getDemoContent,
  removeDemoContent,
  getSetting,
  putSetting,
  listDomains,
  addDomain,
  layoutDemos,
  verifyDomain,
  updateDomain,
  removeDomain,
  listUsers,
  createUser,
  updateUser,
  listRoles,
  createRole,
  updateRole,
  removeRole,
  getRolePermissions,
  setRolePermissions,
};
