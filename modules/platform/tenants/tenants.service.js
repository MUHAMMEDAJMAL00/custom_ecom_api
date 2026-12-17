  "use strict";

  const dns = require("dns").promises;
  const { Op } = require("sequelize");
  const {
    sequelize,
    Tenant,
    TenantDomain,
    TenantModule,
    PlatformModule,
    ProvisioningRun,
    Store,
    User,
    Role,
    RolePermission,
    TenantSubscription,
  } = require("../../../database/index");
  const subscriptionStatus = require("../subscriptions/status");
  const env = require("../../../config/env");
  const { TENANT_STATUS, TENANT_ROLES } = require("../../../config/constants");
  const AppError = require("../../../utils/AppError");
  const { pageParams, pageResult } = require("../../../utils/paginate");
  const { randomToken } = require("../../../utils/secrets");
  const { forgetTenant } = require("../../../middleware/resolveTenant");
  const { clearPermissionCache } = require("../../../middleware/rbac");
  const { MODULES } = require("../modules/catalogue");
  const { resolveSelection, grantablePermissions, forgetEntitlements, permissionPrefixes } = require("../modules/entitlements.service");
  const settingsService = require("../../settings/settings.service");
  const audit = require("../audit/platform-audit.service");
  const { seedTenantAccounts } = require("../../accounting/chartOfAccounts.seed");
  const { ensureTemplateSections } = require("../../homeSections/homeSections.service");
  const { platformHost, isUnderPlatform, subdomainFormatProblem, releaseIfHeldByDeletedShop, takenMessage } = require("./domain-rules");

  const STATUSES = Object.values(TENANT_STATUS);

  async function getTenantOr404(id, options = {}) {
    const tenant = await Tenant.findByPk(id, options);
    if (!tenant) throw new AppError("Tenant not found", 404);
    return tenant;
  }

  /** Owner user (role "owner") of each tenant id. */
  async function ownersFor(tenantIds) {
    if (!tenantIds.length) return new Map();
    const roles = await Role.findAll({ where: { tenant_id: tenantIds, name: TENANT_ROLES.OWNER }, attributes: ["id", "tenant_id"], raw: true });
    if (!roles.length) return new Map();
    const users = await User.findAll({
      where: { role_id: roles.map((r) => r.id) },
      attributes: ["id", "tenant_id", "name", "email", "username", "last_login"],
      order: [["id", "ASC"]],
      raw: true,
    });
    const map = new Map();
    for (const u of users) if (!map.has(u.tenant_id)) map.set(u.tenant_id, u);
    return map;
  }

  // ─── List (screen 03) ────────────────────────────────────────────────────────
  async function list(query = {}) {
    const paging = pageParams(query);
    const where = {};
    if (query.status) {
      if (!STATUSES.includes(query.status)) throw new AppError("Unknown status", 400);
      where.status = query.status;
    } else {
      where.status = { [Op.ne]: TENANT_STATUS.DELETED };
    }
    if (query.search) {
      const like = `%${query.search}%`;
      const domainMatches = await TenantDomain.findAll({ where: { domain: { [Op.like]: like } }, attributes: ["tenant_id"], raw: true });
      where[Op.or] = [
        { name: { [Op.like]: like } },
        { slug: { [Op.like]: like } },
        { email: { [Op.like]: like } },
        { id: domainMatches.map((d) => d.tenant_id) },
      ];
    }

    const result = await Tenant.findAndCountAll({
      where,
      include: [{ model: TenantDomain, as: "domains", where: { is_primary: true }, required: false, attributes: ["domain", "type"] }],
      order: [["created_at", "DESC"], ["id", "DESC"]],
      limit: paging.limit,
      offset: paging.offset,
      distinct: true,
    });

    const ids = result.rows.map((t) => t.id);
    const [owners, moduleCounts, subs] = await Promise.all([
      ownersFor(ids),
      ids.length
        ? TenantModule.findAll({
            where: { tenant_id: ids, enabled: true },
            attributes: ["tenant_id", [sequelize.fn("COUNT", sequelize.col("module_key")), "count"]],
            group: ["tenant_id"],
            raw: true,
          })
        : [],
      ids.length
        ? TenantSubscription.findAll({
            where: { tenant_id: ids },
            attributes: ["tenant_id", "plan_name", "price", "billing_cycle", "grace_days", "trial_ends_at", "ends_at", "cancelled_at"],
          })
        : [],
    ]);
    const countOf = new Map(moduleCounts.map((r) => [r.tenant_id, Number(r.count)]));
    // Plan column on the Shops list: name, status and end date of each shop's own subscription
    const planOf = new Map(subs.map((s) => {
      const view = subscriptionStatus.present(s);
      return [s.tenant_id, { plan_name: view.plan_name, price: view.price, billing_cycle: view.billing_cycle, status: view.status, ends_at: view.ends_at, days_left: view.days_left, ending_soon: view.ending_soon }];
    }));

    result.rows = result.rows.map((t) => {
      const { domains, createdAt, updatedAt, ...rest } = t.toJSON();
      return {
        ...rest,
        created_at: createdAt,
        updated_at: updatedAt,
        primary_domain: domains?.[0]?.domain || null,
        owner: owners.get(t.id) || null,
        module_count: countOf.get(t.id) || 0,
        subscription: planOf.get(t.id) || null,
      };
    });
    return pageResult(result, paging);
  }

  // ─── Detail (screen 05) ──────────────────────────────────────────────────────
  async function getDetail(id) {
    const tenant = await getTenantOr404(id, {
      include: [{ model: TenantDomain, as: "domains" }],
    });
    const [owners, modules, branding, theme, seo, lastRun, branchCount, staffCount] = await Promise.all([
      ownersFor([tenant.id]),
      getModules(tenant.id),
      settingsService.getSetting(tenant.id, "branding"),
      settingsService.getSetting(tenant.id, "theme"),
      settingsService.getSetting(tenant.id, "seo"),
      ProvisioningRun.findOne({ where: { tenant_id: tenant.id }, order: [["id", "DESC"]], attributes: { exclude: ["payload"] } }),
      Store.count({ where: { tenant_id: tenant.id } }),
      User.count({ where: { tenant_id: tenant.id } }),
    ]);
    return {
      ...tenant.toJSON(),
      created_at: tenant.createdAt,
      updated_at: tenant.updatedAt,
      owner: owners.get(tenant.id) || null,
      modules,
      settings: { branding, theme, seo },
      provisioning: lastRun,
      counts: { branches: branchCount, staff: staffCount },
    };
  }

  const PROFILE_FIELDS = ["name", "legal_name", "gstin", "email", "phone", "currency", "timezone", "locale", "layout_template", "logo_url", "favicon_url"];

  async function updateProfile(id, data, req) {
    const tenant = await getTenantOr404(id);
    if (tenant.status === TENANT_STATUS.DELETED) throw new AppError("A deleted tenant cannot be changed", 409);
    const changes = {};
    for (const field of PROFILE_FIELDS) if (data[field] !== undefined) changes[field] = data[field];
    if (!Object.keys(changes).length) throw new AppError("No fields to update", 400);
    const before = Object.fromEntries(Object.keys(changes).map((k) => [k, tenant[k]]));
    await tenant.update(changes);
    if (changes.layout_template && changes.layout_template !== before.layout_template) {
      await ensureTemplateSections(tenant.id, changes.layout_template);
    }
    forgetTenant(tenant.id);
    await audit.record(req, { action: "tenant.update", tenantId: tenant.id, entityType: "tenant", entityId: tenant.id, oldValues: before, newValues: changes });
    return getDetail(tenant.id);
  }

  // ─── Status ──────────────────────────────────────────────────────────────────
  async function suspend(id, reason, req) {
    const tenant = await getTenantOr404(id);
    if (tenant.status !== TENANT_STATUS.ACTIVE) throw new AppError(`Only an active tenant can be suspended (status: ${tenant.status})`, 409);
    await tenant.update({ status: TENANT_STATUS.SUSPENDED, suspended_reason: reason, suspended_at: new Date() });
    forgetTenant(tenant.id);
    await audit.record(req, { action: "tenant.suspend", tenantId: tenant.id, entityType: "tenant", entityId: tenant.id, newValues: { reason } });
    return tenant;
  }

  async function activate(id, req) {
    const tenant = await getTenantOr404(id);
    if (tenant.status !== TENANT_STATUS.SUSPENDED) throw new AppError(`Only a suspended tenant can be reactivated (status: ${tenant.status})`, 409);
    await tenant.update({ status: TENANT_STATUS.ACTIVE, suspended_reason: null, suspended_at: null });
    forgetTenant(tenant.id);
    await audit.record(req, { action: "tenant.activate", tenantId: tenant.id, entityType: "tenant", entityId: tenant.id });
    return tenant;
  }

  /** Soft delete; data is kept for the 30-day purge window (task1.md §8.1). */
  async function remove(id, confirmSlug, req) {
    const tenant = await getTenantOr404(id);
    if (tenant.status === TENANT_STATUS.DELETED) throw new AppError("Tenant is already deleted", 409);
    if (confirmSlug !== tenant.slug) throw new AppError("Type the shop's slug exactly to confirm deletion", 400);
    // Shop data stays for the purge window, but its addresses are freed at once so another
    // shop can use them (e.g. the one subdomain that has DNS and SSL).
    const domains = await TenantDomain.findAll({ where: { tenant_id: tenant.id }, attributes: ["domain"], raw: true });
    await sequelize.transaction(async (transaction) => {
      await tenant.update({ status: TENANT_STATUS.DELETED, deleted_at: new Date() }, { transaction });
      await TenantDomain.destroy({ where: { tenant_id: tenant.id }, transaction });
    });
    forgetTenant(tenant.id);
    await audit.record(req, {
      action: "tenant.delete", tenantId: tenant.id, entityType: "tenant", entityId: tenant.id,
      oldValues: { domains: domains.map((d) => d.domain) },
    });
    return { message: "Tenant deleted. Its domains are free again; other data is kept for 30 days." };
  }

  // ─── Modules (entitlements) ──────────────────────────────────────────────────
  async function getModules(tenantId) {
    const [rows, platformRows] = await Promise.all([
      TenantModule.findAll({ where: { tenant_id: tenantId }, raw: true }),
      PlatformModule.findAll({
        attributes: ["key", "label", "description", "group", "status"],
        raw: true,
      }),
    ]);
    const enabled = new Map(rows.map((r) => [r.module_key, !!r.enabled]));
    const platformByKey = new Map(platformRows.map((r) => [r.key, r]));
    const hidden = new Set(platformRows.filter((r) => r.status === "hidden").map((r) => r.key));

    return MODULES
      // A hidden module is not offered to shops, but stays visible where it is
      // already enabled so an admin can still switch it off without losing data.
      .filter((mod) => mod.is_core || !hidden.has(mod.key) || enabled.get(mod.key) === true)
      .map((mod) => {
        const display = platformByKey.get(mod.key);
        return {
          key: mod.key,
          label: display?.label || mod.label,
          group: display?.group || mod.group,
          description: display?.description || mod.description,
          is_core: mod.is_core,
          default_on: !!mod.default_on,
          is_built: mod.is_built,
          depends_on: mod.depends_on,
          enabled: mod.is_core || enabled.get(mod.key) === true,
        };
      });
  }

  /**
   * Replaces the tenant's enabled modules. Dependencies are added, never broken.
   * Disabled modules keep their rows (enabled = false) and their data.
   * Newly enabled modules' permissions are added to the Owner and Admin roles.
   */
  async function setModules(tenantId, selected, req) {
    const tenant = await getTenantOr404(tenantId);
    if (tenant.status === TENANT_STATUS.DELETED) throw new AppError("A deleted tenant cannot be changed", 409);
    const { modules, added } = resolveSelection(selected);

    const existing = await TenantModule.findAll({ where: { tenant_id: tenant.id }, raw: true });
    const before = existing.filter((r) => r.enabled).map((r) => r.module_key);
    const newlyEnabled = modules.filter((k) => !before.includes(k));

    await sequelize.transaction(async (transaction) => {
      for (const key of modules) {
        await TenantModule.upsert({ tenant_id: tenant.id, module_key: key, enabled: true, changed_by: req.platformUser?.id || null }, { transaction });
      }
      const off = existing.filter((r) => r.enabled && !modules.includes(r.module_key)).map((r) => r.module_key);
      if (off.length) {
        await TenantModule.update({ enabled: false, changed_by: req.platformUser?.id || null }, { where: { tenant_id: tenant.id, module_key: off }, transaction });
      }

      if (newlyEnabled.length) {
        const prefixes = permissionPrefixes(newlyEnabled);
        const perms = (await grantablePermissions(tenant.id, { moduleKeys: modules, transaction })).filter((p) => prefixes.has(p.module));
        const fullRoles = await Role.findAll({ where: { tenant_id: tenant.id, name: [TENANT_ROLES.OWNER, TENANT_ROLES.ADMIN] }, transaction });
        const rows = fullRoles.flatMap((role) => perms.map((p) => ({ role_id: role.id, permission_id: p.id })));
        if (rows.length) await RolePermission.bulkCreate(rows, { transaction, ignoreDuplicates: true });
      }

      // Switching accounting on gives every branch MySkin's default chart of accounts
      if (newlyEnabled.includes("accounting")) await seedTenantAccounts(tenant.id, transaction);
    });

    forgetEntitlements(tenant.id);
    clearPermissionCache();
    await audit.record(req, {
      action: "tenant.modules.update",
      tenantId: tenant.id,
      entityType: "tenant",
      entityId: tenant.id,
      oldValues: { modules: before },
      newValues: { modules },
    });
    return { modules: await getModules(tenant.id), added };
  }

  // ─── Settings ────────────────────────────────────────────────────────────────
  async function getSetting(tenantId, key) {
    await getTenantOr404(tenantId);
    return settingsService.getSetting(tenantId, key);
  }

  async function putSetting(tenantId, key, value, req) {
    await getTenantOr404(tenantId);
    const before = await settingsService.getSetting(tenantId, key);
    const saved = await settingsService.putSetting(tenantId, key, value);
    // Both values are masked by getSetting/putSetting, so they are safe to audit
    await audit.record(req, { action: "tenant.settings.update", tenantId, entityType: "tenant_setting", entityId: key, oldValues: before, newValues: saved });
    return saved;
  }

  // ─── Domains (screen 07) ─────────────────────────────────────────────────────
  const HOSTNAME = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

  async function listDomains(tenantId) {
    await getTenantOr404(tenantId);
    return TenantDomain.findAll({ where: { tenant_id: tenantId }, order: [["is_primary", "DESC"], ["id", "ASC"]] });
  }

  async function activeTenantOr404(tenantId) {
    const tenant = await getTenantOr404(tenantId);
    if (tenant.status === TENANT_STATUS.DELETED) throw new AppError("A deleted tenant cannot be changed", 409);
    return tenant;
  }

  /** Label of a platform subdomain ("electronics" or "electronics.<root>"), validated. */
  function subdomainLabel(value) {
    let label = String(value || "").trim().toLowerCase();
    if (label.endsWith(`.${env.platform.rootDomain}`)) label = label.slice(0, -(env.platform.rootDomain.length + 1));
    const problem = subdomainFormatProblem(label);
    if (problem) throw new AppError(`Subdomain "${label}": ${problem}`, 400, "subdomain_invalid");
    return label;
  }

  async function addDomain(tenantId, domain, req) {
    await activeTenantOr404(tenantId);
    const host = String(domain || "").trim().toLowerCase();
    if (!HOSTNAME.test(host)) throw new AppError("Enter a valid domain like shop.example.com", 400);
    if (host === env.platform.rootDomain) throw new AppError("The platform domain itself cannot belong to a shop.", 400);

    // <name>.<root> is a platform subdomain: the platform owns its DNS, so no TXT check
    const isSubdomain = isUnderPlatform(host);
    const finalHost = isSubdomain ? platformHost(subdomainLabel(host)) : host;
    if (!(await releaseIfHeldByDeletedShop(finalHost))) throw new AppError(await takenMessage(finalHost), 409, "domain_unavailable");

    // Custom domains are trusted on add unless CUSTOM_DOMAIN_TXT_CHECK=true (config/env.js)
    const txtCheck = !isSubdomain && env.platform.customDomainTxtCheck;
    const row = await TenantDomain.create(isSubdomain
      ? { tenant_id: tenantId, domain: finalHost, type: "subdomain", verified_at: new Date() }
      : { tenant_id: tenantId, domain: finalHost, type: "custom", verify_token: randomToken(16), verified_at: txtCheck ? null : new Date() });
    forgetTenant(tenantId);
    await audit.record(req, { action: "tenant.domain.add", tenantId, entityType: "tenant_domain", entityId: row.id, newValues: { domain: finalHost, type: row.type } });
    if (isSubdomain) return { ...row.toJSON(), dns_instructions: [] };
    return {
      ...row.toJSON(),
      dns_instructions: [
        { type: "CNAME", name: host, value: `tenants.${env.platform.rootDomain}` },
        ...(txtCheck ? [{ type: "TXT", name: `_platform-verify.${host}`, value: row.verify_token }] : []),
      ],
    };
  }

  async function domainOr404(tenantId, domainId) {
    const row = await TenantDomain.findOne({ where: { id: domainId, tenant_id: tenantId } });
    if (!row) throw new AppError("Domain not found", 404);
    return row;
  }

  async function verifyDomain(tenantId, domainId, req) {
    const row = await domainOr404(tenantId, domainId);
    if (row.verified_at) return row;
    // Domains added while the TXT check was on can be confirmed now without the record
    if (!env.platform.customDomainTxtCheck) {
      await row.update({ verified_at: new Date() });
      forgetTenant(tenantId);
      await audit.record(req, { action: "tenant.domain.verify", tenantId, entityType: "tenant_domain", entityId: row.id });
      return row;
    }
    let records = [];
    try {
      records = (await dns.resolveTxt(`_platform-verify.${row.domain}`)).map((parts) => parts.join(""));
    } catch {
      records = [];
    }
    if (!records.includes(row.verify_token)) {
      throw new AppError(`TXT record not found. Expected _platform-verify.${row.domain} = ${row.verify_token}${records.length ? " (other TXT records were found)" : ""}`, 422, "domain_unverified");
    }
    await row.update({ verified_at: new Date() });
    forgetTenant(tenantId);
    await audit.record(req, { action: "tenant.domain.verify", tenantId, entityType: "tenant_domain", entityId: row.id });
    return row;
  }

  /**
   * Changes any address of a shop, e.g. beauty.<root> → beauty.codmentor.in or back.
   * A bare name ("voltix") means voltix.<root>. Applies at once.
   */
  async function changeDomain(tenantId, domainId, value, req) {
    await activeTenantOr404(tenantId);
    const row = await domainOr404(tenantId, domainId);
    let host = String(value || "").trim().toLowerCase();
    if (!host.includes(".")) host = platformHost(host);
    if (!HOSTNAME.test(host)) throw new AppError("Enter a name like beauty or a domain like shop.example.com", 400);
    if (host === env.platform.rootDomain) throw new AppError("The platform domain itself cannot belong to a shop.", 400);
    const isSubdomain = isUnderPlatform(host);
    if (isSubdomain) host = platformHost(subdomainLabel(host));
    if (host === row.domain) return row;

    // With CUSTOM_DOMAIN_TXT_CHECK=true a new custom domain waits for its TXT record
    const txtCheck = !isSubdomain && env.platform.customDomainTxtCheck;
    if (txtCheck && row.is_primary) {
      throw new AppError("Add the custom domain as a new address, verify it, then make it primary.", 409);
    }
    const old = row.domain;
    await sequelize.transaction(async (transaction) => {
      if (!(await releaseIfHeldByDeletedShop(host, transaction))) {
        throw new AppError(await takenMessage(host, transaction), 409, "domain_unavailable");
      }
      // A new name needs its own certificate, so SSL starts again
      await row.update({
        domain: host,
        type: isSubdomain ? "subdomain" : "custom",
        verified_at: txtCheck ? null : new Date(),
        verify_token: isSubdomain ? row.verify_token : (txtCheck || !row.verify_token ? randomToken(16) : row.verify_token),
        ssl_status: "none",
      }, { transaction });
    });
    forgetTenant(tenantId);
    await audit.record(req, { action: "tenant.domain.rename", tenantId, entityType: "tenant_domain", entityId: row.id, oldValues: { domain: old }, newValues: { domain: host } });
    return row;
  }

  async function makePrimary(tenantId, domainId, req) {
    const row = await domainOr404(tenantId, domainId);
    if (!row.verified_at) throw new AppError("Verify the domain before making it primary", 409);
    await sequelize.transaction(async (transaction) => {
      await TenantDomain.update({ is_primary: false }, { where: { tenant_id: tenantId }, transaction });
      await row.update({ is_primary: true }, { transaction });
    });
    forgetTenant(tenantId);
    await audit.record(req, { action: "tenant.domain.primary", tenantId, entityType: "tenant_domain", entityId: row.id });
    return row;
  }

  async function removeDomain(tenantId, domainId, req) {
    const row = await domainOr404(tenantId, domainId);
    // The primary is always verified, so keeping it means the shop always has a working address
    if (row.is_primary) throw new AppError("Make another domain primary before removing this one", 409);
    await row.destroy();
    forgetTenant(tenantId);
    await audit.record(req, { action: "tenant.domain.remove", tenantId, entityType: "tenant_domain", entityId: row.id, oldValues: { domain: row.domain } });
    return { message: "Domain removed" };
  }

  module.exports = {
    list,
    getDetail,
    updateProfile,
    suspend,
    activate,
    remove,
    getModules,
    setModules,
    getSetting,
    putSetting,
    listDomains,
    addDomain,
    changeDomain,
    verifyDomain,
    makePrimary,
    removeDomain,
  };
