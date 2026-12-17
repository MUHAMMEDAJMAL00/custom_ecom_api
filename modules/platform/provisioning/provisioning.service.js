"use strict";

const fs = require("fs/promises");
const path = require("path");
const bcrypt = require("bcrypt");
const env = require("../../../config/env");
const { TENANT_STATUS, TENANT_ROLES, RESERVED_SLUGS } = require("../../../config/constants");
const { Op } = require("sequelize");
const {
  sequelize,
  Tenant,
  TenantDomain,
  TenantModule,
  ProvisioningRun,
  Store,
  Role,
  RolePermission,
  User,
  UserStoreAssign,
} = require("../../../database/index");
const AppError = require("../../../utils/AppError");
const { randomToken, hashToken } = require("../../../utils/secrets");
const { forgetTenant } = require("../../../middleware/resolveTenant");
const { resolveSelection, grantablePermissions, forgetEntitlements } = require("../modules/entitlements.service");
const { SYSTEM_ROLES, defaultPermissionsFor } = require("../../roles/role-defaults");
const settingsService = require("../../settings/settings.service");
const { DEFAULT_THEME } = require("../../settings/theme");
const audit = require("../audit/platform-audit.service");
const subscriptions = require("../subscriptions/subscriptions.service");
const { seedBranchAccounts } = require("../../accounting/chartOfAccounts.seed");
const { seedStarterContent } = require("./starter.service");
const { ensureTemplateSections } = require("../../homeSections/homeSections.service");
const mail = require("../../../services/mail.service");
const { releaseIfHeldByDeletedShop } = require("../tenants/domain-rules");

// Creates a complete shop from the Create Tenant wizard (task1.md §11, screen 04).
// Replaces MySkin's seeders. The tenant row is created first (status provisioning) so a
// failure can be recorded against it; every other database step runs in ONE transaction,
// so a failed run leaves nothing half-created and can simply be run again.

const STEPS = [
  { key: "validate", label: "Check slug, domains and modules" },
  { key: "tenant", label: "Create tenant" },
  { key: "settings", label: "Save theme, branding and storefront settings" },
  { key: "modules", label: "Enable modules" },
  { key: "branch", label: "Create default branch" },
  { key: "roles", label: "Create roles and permissions" },
  { key: "accounting", label: "Seed chart of accounts" },
  { key: "owner", label: "Create owner account" },
  { key: "domains", label: "Register domains" },
  { key: "subscription", label: "Start subscription" },
  { key: "media", label: "Create media folder" },
  { key: "starter", label: "Starter content" },
  { key: "activate", label: "Activate shop" },
  { key: "email", label: "Email the owner" },
];

const INVITE_DAYS = 7;
const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;

const subdomainHost = (subdomain) => `${subdomain}.${env.platform.rootDomain}`;
const inviteUrl = (subdomain, token) => (env.isDev
  // Local admin app has no shop subdomains: keep the shop slug in the path.
  ? `http://localhost:4200/t/${encodeURIComponent(subdomain)}/accept-invite?token=${token}`
  : `https://${subdomainHost(subdomain)}/admin/accept-invite?token=${token}`);
const loginUrl = (subdomain) => `https://${subdomainHost(subdomain)}/admin/login`;

/** Tests can make one step fail to prove the rollback (never active outside NODE_ENV=test). */
function failpoint(key) {
  if (process.env.NODE_ENV === "test" && process.env.PROVISIONING_FAIL_STEP === key) {
    throw new Error(`Forced failure at step "${key}" (test)`);
  }
}

/** Why a slug cannot be used, or null when it is free. */
async function slugProblem(slug) {
  if (!SLUG_PATTERN.test(slug)) return "Use 3–40 lowercase letters, numbers or hyphens, not starting or ending with a hyphen.";
  if (RESERVED_SLUGS.includes(slug)) return "This name is reserved.";
  const [tenant, domain] = await Promise.all([
    Tenant.findOne({ where: { slug, status: { [Op.ne]: TENANT_STATUS.DELETED } }, attributes: ["id"] }),
    TenantDomain.findOne({
      where: { domain: subdomainHost(slug) },
      include: [{ model: Tenant, where: { status: { [Op.ne]: TENANT_STATUS.DELETED } }, required: true }],
      attributes: ["id"],
    }),
  ]);
  return tenant || domain ? "This name is already taken." : null;
}

async function checkSlug(slug) {
  const normalized = String(slug || "").trim().toLowerCase();
  const reason = await slugProblem(normalized);
  return { slug: normalized, available: !reason, reason };
}

/** A username for the owner from the email's local part (unique within the new tenant). */
function ownerUsername(email) {
  const base = email.split("@")[0].toLowerCase().replace(/[^a-z0-9._-]/g, "").slice(0, 50);
  return base.length >= 3 ? base : `owner${base}`.slice(0, 50);
}

/** Turn an infrastructure error into something the platform admin can act on. */
function provisioningErrorMessage(err) {
  const code = err?.original?.code || err?.parent?.code;
  if (code === "ER_RECORD_FILE_FULL" || code === "ENOSPC" || /table ['"].+['"] is full/i.test(err?.message || "")) {
    return "The server disk is full. Free disk space on the server and retry setup.";
  }
  return err?.message || "Provisioning failed.";
}

/** Saves a run; `steps` is mutated in place, which Sequelize would not see as a change. */
async function saveRun(run, fields) {
  run.set(fields);
  run.changed("steps", true);
  await run.save();
}

function freshSteps() {
  return STEPS.map((s) => ({ key: s.key, label: s.label, status: "pending" }));
}

// ─── Start: wizard submit ────────────────────────────────────────────────────
async function createTenant(payload, req) {
  const { profile, design, owner, route } = payload;
  const slug = profile.slug.toLowerCase();
  const subdomain = (route.subdomain || slug).toLowerCase();
  const customDomain = route.custom_domain ? route.custom_domain.toLowerCase() : null;

  // Step: validate (nothing written yet, so failures are plain 4xx responses)
  const problem = await slugProblem(slug);
  if (problem) throw new AppError(`Slug "${slug}": ${problem}`, 409, "slug_unavailable");
  if (subdomain !== slug) {
    const subProblem = await slugProblem(subdomain);
    if (subProblem) throw new AppError(`Subdomain "${subdomain}": ${subProblem}`, 409, "subdomain_unavailable");
  }
  if (customDomain) {
    if (customDomain === env.platform.rootDomain || customDomain.endsWith(`.${env.platform.rootDomain}`)) {
      throw new AppError("A custom domain cannot be under the platform domain; use the subdomain field.", 400);
    }
    const holder = await TenantDomain.findOne({
      where: { domain: customDomain },
      include: [{ model: Tenant, where: { status: { [Op.ne]: TENANT_STATUS.DELETED } }, required: true, attributes: ["id"] }],
      attributes: ["id"],
    });
    if (holder) {
      throw new AppError(`Domain ${customDomain} is already connected to another shop.`, 409, "domain_unavailable");
    }
  }
  const selection = resolveSelection(payload.modules || []);

  // Step: tenant (committed on its own so a failed run is recorded against it)
  const tenant = await Tenant.create({
    public_id: randomToken(16),
    name: profile.name,
    slug,
    legal_name: profile.legal_name || null,
    gstin: profile.gstin || null,
    email: profile.email.toLowerCase(),
    phone: profile.phone || null,
    status: TENANT_STATUS.PROVISIONING,
    currency: profile.currency,
    timezone: profile.timezone,
    locale: profile.locale,
    layout_template: design.layout_template,
    logo_url: profile.logo_url || null,
    favicon_url: profile.favicon_url || null,
    created_by: req.platformUser?.id || null,
  });

  // Kept for retries. The owner password is never stored; a retry falls back to an invite.
  const stored = {
    ...payload,
    modules: selection.modules,
    route: { subdomain, custom_domain: customDomain },
    owner: { name: owner.name, email: owner.email.toLowerCase(), phone: owner.phone || null, mode: owner.mode },
  };

  const outcome = await runProvisioning(tenant, stored, { ownerPassword: owner.mode === "password" ? owner.password : null, req });
  return { ...outcome, modules_added: selection.added };
}

// ─── Retry a failed run ──────────────────────────────────────────────────────
async function retryProvisioning(tenantId, req) {
  const tenant = await Tenant.findByPk(tenantId);
  if (!tenant) throw new AppError("Tenant not found", 404);
  if (tenant.status !== TENANT_STATUS.PROVISIONING_FAILED) {
    throw new AppError("Only a tenant whose provisioning failed can be retried.", 409);
  }
  const last = await ProvisioningRun.findOne({ where: { tenant_id: tenant.id }, order: [["id", "DESC"]] });
  if (!last) throw new AppError("No provisioning input found for this tenant.", 409);
  await tenant.update({ status: TENANT_STATUS.PROVISIONING });
  return runProvisioning(tenant, last.payload, { ownerPassword: null, req });
}

// ─── The run ─────────────────────────────────────────────────────────────────
async function runProvisioning(tenant, payload, { ownerPassword, req }) {
  const steps = freshSteps();
  const mark = (key, status, note) => {
    const step = steps.find((s) => s.key === key);
    step.status = status;
    if (note) step.note = note;
  };
  mark("validate", "done");
  mark("tenant", "done");

  const run = await ProvisioningRun.create({
    tenant_id: tenant.id,
    status: "running",
    current_step: "settings",
    steps,
    payload,
    created_by: req.platformUser?.id || null,
    started_at: new Date(),
  });

  const modules = payload.modules;
  let current = "settings";
  let invite = null;

  try {
    invite = await sequelize.transaction(async (transaction) => {
      const opts = { transaction };

      // Step: settings
      current = "settings";
      failpoint(current);
      await settingsService.putSetting(tenant.id, "theme", { ...DEFAULT_THEME, ...(payload.design.theme || {}) }, opts);
      await settingsService.putSetting(tenant.id, "branding", {
        legal_name: payload.profile.legal_name,
        gstin: payload.profile.gstin,
        email: payload.profile.email,
        phone: payload.profile.phone,
        logo_url: payload.profile.logo_url,
        favicon_url: payload.profile.favicon_url,
      }, opts);
      await settingsService.putSetting(tenant.id, "seo", { title: payload.profile.name }, opts);
      await settingsService.putSetting(tenant.id, "checkout", {}, opts);
      mark(current, "done");

      // Step: modules
      current = "modules";
      failpoint(current);
      await TenantModule.bulkCreate(
        modules.map((key) => ({ tenant_id: tenant.id, module_key: key, enabled: true, changed_by: req.platformUser?.id || null })),
        opts,
      );
      mark(current, "done");

      // Step: branch — every MySkin sales/stock table needs a store_id
      current = "branch";
      failpoint(current);
      const branch = await Store.create({
        tenant_id: tenant.id,
        name: "Main",
        code: "MAIN",
        email: payload.profile.email,
        gstin: payload.profile.gstin || null,
        phone: payload.profile.phone || null,
        currency: payload.profile.currency,
        timezone: payload.profile.timezone,
      }, opts);
      mark(current, "done");

      // Step: roles — system roles with permissions filtered to enabled modules
      current = "roles";
      failpoint(current);
      const grantable = await grantablePermissions(tenant.id, { moduleKeys: modules, transaction });
      const roles = {};
      for (const def of SYSTEM_ROLES) {
        const role = await Role.create({ tenant_id: tenant.id, name: def.name, description: def.description, is_system: true }, opts);
        roles[def.name] = role;
        const perms = defaultPermissionsFor(def.name, grantable);
        if (perms.length) await RolePermission.bulkCreate(perms.map((p) => ({ role_id: role.id, permission_id: p.id })), opts);
      }
      mark(current, "done");

      // Step: accounting — MySkin's per-branch chart of accounts (stores.service _seedDefaultAccounts)
      current = "accounting";
      failpoint(current);
      if (modules.includes("accounting")) {
        await seedBranchAccounts(tenant.id, branch.id, transaction);
        mark(current, "done");
      } else {
        mark(current, "skipped", "Accounting not enabled.");
      }

      // Step: owner
      current = "owner";
      failpoint(current);
      const usePassword = Boolean(ownerPassword);
      const inviteToken = usePassword ? null : randomToken(32);
      const owner = await User.create({
        tenant_id: tenant.id,
        store_id: branch.id,
        role_id: roles[TENANT_ROLES.OWNER].id,
        name: payload.owner.name,
        username: ownerUsername(payload.owner.email),
        email: payload.owner.email,
        phone: payload.owner.phone || null,
        // An invited owner gets an unguessable password until they accept the invite
        password_hash: await bcrypt.hash(usePassword ? ownerPassword : randomToken(32), env.bcrypt.saltRounds),
        must_change_password: usePassword ? 1 : 0,
        invite_token_hash: inviteToken ? hashToken(inviteToken) : null,
        invite_expires_at: inviteToken ? new Date(Date.now() + INVITE_DAYS * 86400000) : null,
      }, opts);
      await UserStoreAssign.create({ tenant_id: tenant.id, user_id: owner.id, store_id: branch.id, is_primary: 1 }, opts);
      mark(current, "done", usePassword ? "Temporary password set; must be changed at first login." : "Invite link created.");

      // Step: domains
      current = "domains";
      failpoint(current);
      // Rows left by shops deleted before domains were freed on delete
      for (const host of [subdomainHost(payload.route.subdomain), payload.route.custom_domain].filter(Boolean)) {
        if (!(await releaseIfHeldByDeletedShop(host, opts.transaction))) {
          throw new AppError(`Domain ${host} is already connected to another shop.`, 409, "domain_unavailable");
        }
      }
      await TenantDomain.create({
        tenant_id: tenant.id,
        domain: subdomainHost(payload.route.subdomain),
        type: "subdomain",
        is_primary: true,
        verified_at: new Date(),
      }, opts);
      if (payload.route.custom_domain) {
        await TenantDomain.create({
          tenant_id: tenant.id,
          domain: payload.route.custom_domain,
          type: "custom",
          is_primary: false,
          verify_token: randomToken(16),
          // Same rule as the Domains screen: trusted unless CUSTOM_DOMAIN_TXT_CHECK=true
          verified_at: env.platform.customDomainTxtCheck ? null : new Date(),
        }, opts);
      }
      mark(current, "done");

      // Step: subscription (from the chosen plan template, else the default plan)
      current = "subscription";
      failpoint(current);
      const subscription = await subscriptions.startForTenant(tenant.id, payload.subscription || {}, req, opts.transaction);
      mark(current, "done", `${subscription.plan_name}${subscription.ends_at ? `, ends ${new Date(subscription.ends_at).toISOString().slice(0, 10)}` : ", no end date"}`);

      return {
        username: owner.username,
        url: inviteToken ? inviteUrl(payload.route.subdomain, inviteToken) : null,
        expires_in_days: inviteToken ? INVITE_DAYS : null,
      };
    });
  } catch (err) {
    const message = provisioningErrorMessage(err);
    mark(current, "failed", message);
    await tenant.update({ status: TENANT_STATUS.PROVISIONING_FAILED });
    await saveRun(run, { status: "failed", current_step: current, steps, error: message, finished_at: new Date() });
    await audit.record(req, { action: "tenant.provision_failed", tenantId: tenant.id, entityType: "tenant", entityId: tenant.id, newValues: { step: current, error: message } });
    forgetTenant(tenant.id);
    return { tenant: await Tenant.findByPk(tenant.id), run: await run.reload(), invite: null };
  }

  // Steps after the commit can be repeated safely
  try {
    await fs.mkdir(path.join(env.uploadsDir, String(tenant.id)), { recursive: true });
    mark("media", "done");
  } catch (err) {
    mark("media", "failed", err.message); // not fatal: uploads create the folder again
  }
  if (payload.starter_content === false) {
    // The layout's home sections are structure, not sample content: always create them,
    // so the shop can fill them in Website → Home Sections.
    try {
      await ensureTemplateSections(tenant.id, tenant.layout_template);
    } catch (err) {
      console.error("[provisioning] home sections:", err.message);
    }
    mark("starter", "skipped", "Not requested.");
  } else {
    try {
      await seedStarterContent(tenant, { demoCatalogue: payload.demo_catalogue !== false });
      mark("starter", "done");
    } catch (err) {
      mark("starter", "failed", err.message); // not fatal: the shop works without it
    }
  }

  await tenant.update({ status: TENANT_STATUS.ACTIVE });
  mark("activate", "done");
  forgetTenant(tenant.id);
  forgetEntitlements(tenant.id);

  invite.email = await mail.send({
    to: payload.owner.email,
    ...mail.ownerInviteMessage({
      shopName: tenant.name,
      ownerName: payload.owner.name,
      username: invite.username,
      inviteUrl: invite.url,
      loginUrl: loginUrl(payload.route.subdomain),
      expiresInDays: INVITE_DAYS,
    }),
  });
  mark("email", invite.email.sent ? "done" : "skipped", invite.email.sent ? `Sent to ${payload.owner.email}` : `${invite.email.reason}. Copy the link instead.`);

  await saveRun(run, { status: "succeeded", current_step: null, steps, finished_at: new Date() });
  await audit.record(req, {
    action: "tenant.provision",
    tenantId: tenant.id,
    entityType: "tenant",
    entityId: tenant.id,
    newValues: { slug: tenant.slug, modules, layout_template: tenant.layout_template },
  });

  return { tenant: await Tenant.findByPk(tenant.id), run: await run.reload(), invite };
}

/** New invite link for the owner (old links stop working) and the email (screen 05 Owner tab). */
async function resendOwnerInvite(tenantId, req) {
  const tenant = await Tenant.findByPk(tenantId);
  if (!tenant) throw new AppError("Tenant not found", 404);
  if (tenant.status !== TENANT_STATUS.ACTIVE) throw new AppError("The shop must be active to invite its owner", 409);
  const ownerRole = await Role.findOne({ where: { tenant_id: tenant.id, name: TENANT_ROLES.OWNER } });
  const owner = ownerRole && (await User.findOne({ where: { tenant_id: tenant.id, role_id: ownerRole.id }, order: [["id", "ASC"]] }));
  if (!owner) throw new AppError("This shop has no owner account", 404);

  const token = randomToken(32);
  await owner.update({ invite_token_hash: hashToken(token), invite_expires_at: new Date(Date.now() + INVITE_DAYS * 86400000) });
  const primary = await TenantDomain.findOne({ where: { tenant_id: tenant.id, type: "subdomain" } });
  const subdomain = primary ? primary.domain.slice(0, -(env.platform.rootDomain.length + 1)) : tenant.slug;
  const url = inviteUrl(subdomain, token);
  const email = await mail.send({
    to: owner.email,
    ...mail.ownerInviteMessage({ shopName: tenant.name, ownerName: owner.name, username: owner.username, inviteUrl: url, expiresInDays: INVITE_DAYS }),
  });
  await audit.record(req, { action: "tenant.owner.invite", tenantId: tenant.id, entityType: "user", entityId: owner.id, newValues: { email_sent: email.sent } });
  return { username: owner.username, url, expires_in_days: INVITE_DAYS, email };
}

async function latestRun(tenantId) {
  const run = await ProvisioningRun.findOne({ where: { tenant_id: tenantId }, order: [["id", "DESC"]] });
  if (!run) throw new AppError("No provisioning run for this tenant", 404);
  const { payload, ...rest } = run.toJSON();
  return rest;
}

module.exports = { STEPS, createTenant, retryProvisioning, resendOwnerInvite, checkSlug, latestRun, subdomainHost };
