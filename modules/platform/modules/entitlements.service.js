"use strict";

const { Op } = require("sequelize");
const { TenantModule, Permission } = require("../../../database/index");
const AppError = require("../../../utils/AppError");
const { BY_KEY, CORE_KEYS, MODULES } = require("./catalogue");

// Enabled modules per tenant, cached briefly. Every module change calls
// forgetEntitlements(), so this process sees it at once; other API processes see it
// within CACHE_MS (move to Redis when running more than one process).
const CACHE_MS = 30 * 1000;
const cache = new Map();

/** Set of module keys enabled for the tenant (core modules are always included). */
async function enabledModules(tenantId) {
  const hit = cache.get(tenantId);
  if (hit && hit.expires > Date.now()) return hit.keys;
  const rows = await TenantModule.findAll({ where: { tenant_id: tenantId, enabled: true }, attributes: ["module_key"], raw: true });
  const keys = new Set([...CORE_KEYS, ...rows.map((r) => r.module_key).filter((k) => BY_KEY.has(k))]);
  cache.set(tenantId, { keys, expires: Date.now() + CACHE_MS });
  return keys;
}

function forgetEntitlements(tenantId) {
  if (tenantId) cache.delete(tenantId);
  else cache.clear();
}

/**
 * Turns a module selection into the full enabled list: validates keys, adds the core
 * modules and every dependency (transitively). `added` lists the dependencies that
 * were not selected, for the "X was added because Y needs it" message.
 */
function resolveSelection(selected = []) {
  const requested = [...new Set(selected)];
  for (const key of requested) {
    const mod = BY_KEY.get(key);
    if (!mod) throw new AppError(`Unknown module: ${key}`, 400, "unknown_module");
    if (!mod.is_built) throw new AppError(`Module ${mod.label} is not available yet`, 400, "module_not_built");
  }

  const result = new Set(CORE_KEYS);
  const added = [];
  const visit = (key, neededBy) => {
    if (result.has(key)) return;
    result.add(key);
    if (neededBy) added.push({ key, needed_by: neededBy });
    for (const dep of BY_KEY.get(key).depends_on) visit(dep, key);
  };
  requested.forEach((key) => visit(key, null));

  const order = new Map(MODULES.map((mod, i) => [mod.key, i]));
  return {
    modules: [...result].sort((a, b) => order.get(a) - order.get(b)),
    added: added.filter((a) => !requested.includes(a.key)),
  };
}

/** Permission prefixes covered by a set of module keys. */
function permissionPrefixes(moduleKeys) {
  const prefixes = new Set();
  for (const key of moduleKeys) (BY_KEY.get(key)?.permission_modules || []).forEach((p) => prefixes.add(p));
  return prefixes;
}

/** Permission rows the tenant may grant to its roles (only enabled modules). */
async function grantablePermissions(tenantId, { transaction, moduleKeys } = {}) {
  const keys = moduleKeys || (await enabledModules(tenantId));
  const prefixes = [...permissionPrefixes(keys)];
  if (!prefixes.length) return [];
  return Permission.findAll({
    where: { module: { [Op.in]: prefixes } },
    order: [["module", "ASC"], ["id", "ASC"]],
    raw: true,
    transaction,
  });
}

module.exports = { enabledModules, forgetEntitlements, resolveSelection, permissionPrefixes, grantablePermissions };
