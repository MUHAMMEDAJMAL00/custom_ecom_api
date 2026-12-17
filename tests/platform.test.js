"use strict";

// Release-gate tests for phase 1 (task1.md §12, §15): tenant creation, isolation,
// token audiences, module entitlements, secrets, suspension and provisioning rollback.
// Run: npm test

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
// New shops start with the default modules, as the Create shop wizard pre-selects them
const { DEFAULT_KEYS } = require("../modules/platform/modules/catalogue");
const { start, stop, api, db, PLATFORM_OWNER } = require("./helpers");

let platformToken;
const shops = {}; // slug -> { id, ownerToken, ownerUsername, invite }

const wizard = (slug, overrides = {}) => ({
  profile: { name: `${slug} shop`, slug, email: `${slug}@example.com`, ...(overrides.profile || {}) },
  design: { layout_template: "classic", theme: { primary: "#123456" }, ...(overrides.design || {}) },
  modules: [...DEFAULT_KEYS, ...(overrides.modules || [])],
  owner: { name: "Shop Owner", email: "owner@example.com", mode: "invite", ...(overrides.owner || {}) },
  route: overrides.route || {},
});

const loginOwner = async (slug, password) =>
  api("POST", "/auth/login", { tenant: slug, body: { username: shops[slug].ownerUsername, password } });

before(start);
after(stop);

test("platform login issues a platform token", async () => {
  const res = await api("POST", "/platform/auth/login", { body: PLATFORM_OWNER });
  assert.equal(res.status, 200);
  platformToken = res.body.data.token;
  const me = await api("GET", "/platform/auth/me", { token: platformToken });
  assert.equal(me.body.data.role, "platform_owner");
});

test("platform roles are permission-based and user management is owner-only", async () => {
  const roles = await api("GET", "/platform/roles", { token: platformToken });
  assert.equal(roles.status, 200);
  const support = roles.body.data.find((role) => role.name === "platform_support");
  assert.ok(support, "support role is seeded");

  const created = await api("POST", "/platform/users", {
    token: platformToken,
    body: {
      name: "Support QA",
      email: "support-qa@example.com",
      password: "support-qa-pass",
      role_id: support.id,
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));

  const login = await api("POST", "/platform/auth/login", {
    body: { email: "support-qa@example.com", password: "support-qa-pass" },
  });
  assert.equal(login.status, 200);
  const supportToken = login.body.data.token;

  // Support can read the dashboard and shops but cannot change things.
  assert.equal((await api("GET", "/platform/dashboard", { token: supportToken })).status, 200);
  assert.equal((await api("GET", "/platform/tenants", { token: supportToken })).status, 200);
  assert.equal((await api("GET", "/platform/users", { token: supportToken })).status, 403);
  assert.equal((await api("GET", "/platform/roles", { token: supportToken })).status, 403);
  assert.equal((await api("POST", "/platform/tenants", { token: supportToken, body: {} })).status, 403);
});

test("wizard creates a working shop with dependencies added", async () => {
  const res = await api("POST", "/platform/tenants", {
    token: platformToken,
    body: wizard("alpha", { modules: ["reviews", "purchases"], owner: { mode: "password", password: "alpha-owner-pass" } }),
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const { tenant, run, modules_added, invite } = res.body.data;
  assert.equal(tenant.status, "active");
  assert.equal(run.status, "succeeded");
  assert.deepEqual(modules_added.map((m) => m.key).sort(), ["inventory", "vendors"]);
  assert.equal(invite.url, null);
  shops.alpha = { id: tenant.id, ownerUsername: invite.username };

  const enabled = (await db.TenantModule.findAll({ where: { tenant_id: tenant.id, enabled: true }, raw: true })).map((r) => r.module_key);
  for (const key of ["dashboard", "catalog", "reviews", "purchases", "vendors", "inventory"]) assert.ok(enabled.includes(key), key);
  assert.equal(await db.Store.count({ where: { tenant_id: tenant.id } }), 1);
  assert.equal(await db.Role.count({ where: { tenant_id: tenant.id } }), 4);
});

test("same owner email and username can exist in two shops", async () => {
  const res = await api("POST", "/platform/tenants", { token: platformToken, body: wizard("beta") });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const { tenant, invite } = res.body.data;
  assert.match(invite.url, /^https:\/\/beta\.platform\.test\/admin\/accept-invite\?token=[0-9a-f]{64}$/);
  assert.equal(invite.username, shops.alpha.ownerUsername);
  shops.beta = { id: tenant.id, ownerUsername: invite.username, invite: new URL(invite.url).searchParams.get("token") };
});

test("duplicate slug and reserved slug are refused", async () => {
  const dup = await api("POST", "/platform/tenants", { token: platformToken, body: wizard("alpha") });
  assert.equal(dup.status, 409);
  const check = await api("POST", "/platform/tenants/check-slug", { token: platformToken, body: { slug: "admin" } });
  assert.equal(check.body.data.available, false);
});

test("password owner must change password; invited owner sets one by link", async () => {
  const alpha = await loginOwner("alpha", "alpha-owner-pass");
  assert.equal(alpha.status, 200, JSON.stringify(alpha.body));
  assert.equal(alpha.body.data.user.must_change_password, true);
  shops.alpha.ownerToken = alpha.body.data.token;

  const accepted = await api("POST", "/auth/accept-invite", {
    tenant: "beta",
    body: { token: shops.beta.invite, new_password: "beta-owner-pass", confirm_password: "beta-owner-pass" },
  });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  const again = await api("POST", "/auth/accept-invite", {
    tenant: "beta",
    body: { token: shops.beta.invite, new_password: "beta-owner-pass", confirm_password: "beta-owner-pass" },
  });
  assert.equal(again.status, 400, "invite links work once");
  shops.beta.ownerToken = (await loginOwner("beta", "beta-owner-pass")).body.data.token;
});

test("credentials only work on their own shop", async () => {
  const wrongShop = await api("POST", "/auth/login", { tenant: "beta", body: { username: shops.alpha.ownerUsername, password: "alpha-owner-pass" } });
  assert.equal(wrongShop.status, 401);
});

test("a token from shop A is refused on shop B", async () => {
  const res = await api("GET", "/auth/me", { tenant: "beta", token: shops.alpha.ownerToken });
  assert.equal(res.status, 401);
  const own = await api("GET", "/auth/me", { tenant: "alpha", token: shops.alpha.ownerToken });
  assert.equal(own.status, 200);
  assert.equal(own.body.data.tenant.slug, "alpha");
});

test("super admin creates shop users and edits the owner's email and password", async () => {
  const path = `/platform/tenants/${shops.alpha.id}/users`;
  const listed = await api("GET", path, { token: platformToken });
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  const owner = listed.body.data.users.find((u) => u.is_owner);
  assert.ok(owner, "owner is listed");
  assert.ok(!listed.body.data.roles.some((r) => r.name === "owner"), "owner role is not offered");
  const adminRole = listed.body.data.roles.find((r) => r.name === "admin");

  const created = await api("POST", path, {
    token: platformToken,
    body: { name: "Alpha Admin", username: "alpha.admin", email: "Admin@Alpha-Shop.com", password: "alpha-admin-pass", role_id: adminRole.id },
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.data.email, "admin@alpha-shop.com");
  assert.equal(created.body.data.role.name, "admin");
  assert.equal(await db.UserStoreAssign.count({ where: { tenant_id: shops.alpha.id, user_id: created.body.data.id } }), 1, "assigned to the branch");

  const dup = await api("POST", path, {
    token: platformToken,
    body: { name: "Again", username: "alpha.admin", password: "alpha-admin-pass", role_id: adminRole.id },
  });
  assert.equal(dup.status, 409);
  assert.match(dup.body.message, /username is already used/);

  const login = await api("POST", "/auth/login", { tenant: "alpha", body: { username: "alpha.admin", password: "alpha-admin-pass" } });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const elsewhere = await api("POST", "/auth/login", { tenant: "beta", body: { username: "alpha.admin", password: "alpha-admin-pass" } });
  assert.equal(elsewhere.status, 401, "the user belongs to alpha only");

  const betaRole = (await api("GET", `/platform/tenants/${shops.beta.id}/users`, { token: platformToken })).body.data.roles[0];
  const foreignRole = await api("POST", path, {
    token: platformToken,
    body: { name: "Wrong Role", username: "wrong.role", password: "alpha-admin-pass", role_id: betaRole.id },
  });
  assert.equal(foreignRole.status, 404, "another shop's role is refused");

  const demote = await api("PATCH", `${path}/${owner.id}`, { token: platformToken, body: { role_id: adminRole.id } });
  assert.equal(demote.status, 403, "the owner keeps the owner role");

  const edited = await api("PATCH", `${path}/${owner.id}`, {
    token: platformToken,
    body: { email: "new-owner@alpha-shop.com", password: "alpha-owner-pass-2" },
  });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  assert.equal(edited.body.data.email, "new-owner@alpha-shop.com");
  assert.equal((await api("GET", "/auth/me", { tenant: "alpha", token: shops.alpha.ownerToken })).status, 401, "old sessions end");
  const relogin = await loginOwner("alpha", "alpha-owner-pass-2");
  assert.equal(relogin.status, 200, JSON.stringify(relogin.body));
  shops.alpha.ownerToken = relogin.body.data.token;
});

test("super admin creates shop roles, sets their permissions and gives them to users", async () => {
  const base = `/platform/tenants/${shops.alpha.id}/roles`;
  const roles = (await api("GET", base, { token: platformToken })).body.data;
  const owner = roles.find((r) => r.name === "owner");
  const manager = roles.find((r) => r.name === "manager");

  const copied = await api("POST", base, { token: platformToken, body: { name: "Cashier", copy_from_role_id: manager.id } });
  assert.equal(copied.status, 201, JSON.stringify(copied.body));
  const cashier = copied.body.data;
  const managerPerms = (await api("GET", `${base}/${manager.id}/permissions`, { token: platformToken })).body.data.permissions;
  let cashierPerms = (await api("GET", `${base}/${cashier.id}/permissions`, { token: platformToken })).body.data.permissions;
  assert.deepEqual(
    cashierPerms.filter((p) => p.granted).map((p) => p.id),
    managerPerms.filter((p) => p.granted).map((p) => p.id),
    "permissions copied from manager",
  );

  const productsRead = cashierPerms.find((p) => p.module === "products" && p.action === "read");
  const saved = await api("PUT", `${base}/${cashier.id}/permissions`, { token: platformToken, body: { permission_ids: [productsRead.id] } });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  cashierPerms = saved.body.data.permissions;
  assert.deepEqual(cashierPerms.filter((p) => p.granted).map((p) => `${p.module}:${p.action}`), ["products:read"]);

  const dup = await api("POST", base, { token: platformToken, body: { name: "Cashier" } });
  assert.equal(dup.status, 409);
  const ownerPerms = await api("PUT", `${base}/${owner.id}/permissions`, { token: platformToken, body: { permission_ids: [] } });
  assert.equal(ownerPerms.status, 403, "owner keeps full access");
  const otherShop = await api("GET", `/platform/tenants/${shops.beta.id}/roles/${cashier.id}/permissions`, { token: platformToken });
  assert.equal(otherShop.status, 404, "a role is only reachable through its own shop");

  const users = (await api("GET", `/platform/tenants/${shops.alpha.id}/users`, { token: platformToken })).body.data;
  assert.ok(users.roles.some((r) => r.id === cashier.id), "new role is offered for users");
  const user = await api("POST", `/platform/tenants/${shops.alpha.id}/users`, {
    token: platformToken,
    body: { name: "Till One", username: "till.one", password: "till-one-pass", role_id: cashier.id, must_change_password: false },
  });
  assert.equal(user.status, 201, JSON.stringify(user.body));
  const login = await api("POST", "/auth/login", { tenant: "alpha", body: { username: "till.one", password: "till-one-pass" } });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  assert.equal((await api("GET", "/products", { tenant: "alpha", token: login.body.data.token })).status, 200, "can read products");
  assert.equal(
    (await api("POST", "/products", { tenant: "alpha", token: login.body.data.token, body: { name: "x" } })).status,
    403,
    "cannot create products",
  );

  const inUse = await api("DELETE", `${base}/${cashier.id}`, { token: platformToken });
  assert.equal(inUse.status, 409, "a role with users cannot be deleted");
  const spare = (await api("POST", base, { token: platformToken, body: { name: "Spare" } })).body.data;
  assert.equal((await api("DELETE", `${base}/${spare.id}`, { token: platformToken })).status, 200);
  assert.equal((await api("DELETE", `${base}/${owner.id}`, { token: platformToken })).status, 403, "system roles stay");
});

test("platform and staff tokens never cross over", async () => {
  const staffOnPlatform = await api("GET", "/platform/tenants", { token: shops.alpha.ownerToken });
  assert.equal(staffOnPlatform.status, 401);
  const platformOnShop = await api("GET", "/stores", { tenant: "alpha", token: platformToken });
  assert.equal(platformOnShop.status, 401);
});

test("branches are isolated per shop; codes are unique per shop only", async () => {
  const a = await api("POST", "/stores", { tenant: "alpha", token: shops.alpha.ownerToken, body: { name: "Kochi", code: "B1" } });
  const b = await api("POST", "/stores", { tenant: "beta", token: shops.beta.ownerToken, body: { name: "Delhi", code: "B1" } });
  assert.equal(a.status, 201);
  assert.equal(b.status, 201);
  const alphaBranch = a.body.data.id;

  for (const [method, body] of [["GET"], ["PUT", { name: "Hijacked" }], ["DELETE"]]) {
    const res = await api(method, `/stores/${alphaBranch}`, { tenant: "beta", token: shops.beta.ownerToken, body });
    assert.equal(res.status, 404, `${method} must not reach another shop's branch`);
  }
  const list = await api("GET", "/stores", { tenant: "beta", token: shops.beta.ownerToken });
  assert.ok(list.body.data.every((s) => s.tenant_id === shops.beta.id));
  assert.equal((await db.Store.findByPk(alphaBranch)).name, "Kochi");
});

test("tenant_id in a request body is ignored", async () => {
  const res = await api("POST", "/stores", {
    tenant: "beta",
    token: shops.beta.ownerToken,
    body: { name: "Sneaky", code: "SNK", tenant_id: shops.alpha.id },
  });
  assert.equal(res.status, 201);
  assert.equal(res.body.data.tenant_id, shops.beta.id);
});

test("users and roles of another shop cannot be used", async () => {
  const alphaManager = await db.Role.findOne({ where: { tenant_id: shops.alpha.id, name: "manager" } });
  const res = await api("POST", "/users", {
    tenant: "beta",
    token: shops.beta.ownerToken,
    body: { name: "Cross", username: "cross", password: "cross-pass-1", role_id: alphaManager.id },
  });
  assert.equal(res.status, 404);

  const alphaOwner = await db.User.findOne({ where: { tenant_id: shops.alpha.id } });
  const read = await api("GET", `/users/${alphaOwner.id}`, { tenant: "beta", token: shops.beta.ownerToken });
  assert.equal(read.status, 404);
});

test("permissions of disabled modules cannot be granted", async () => {
  const reviewsRead = await db.Permission.findOne({ where: { module: "reviews", action: "read" } });
  const alphaManager = await db.Role.findOne({ where: { tenant_id: shops.alpha.id, name: "manager" } });
  const betaManager = await db.Role.findOne({ where: { tenant_id: shops.beta.id, name: "manager" } });

  const ok = await api("PUT", `/roles/${alphaManager.id}/permissions`, { tenant: "alpha", token: shops.alpha.ownerToken, body: { permission_ids: [reviewsRead.id] } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const refused = await api("PUT", `/roles/${betaManager.id}/permissions`, { tenant: "beta", token: shops.beta.ownerToken, body: { permission_ids: [reviewsRead.id] } });
  assert.equal(refused.status, 400);
  assert.equal(refused.body.code, "permission_not_grantable");
});

test("staff without a permission get 403", async () => {
  const staffRole = await db.Role.findOne({ where: { tenant_id: shops.alpha.id, name: "staff" } });
  const created = await api("POST", "/users", {
    tenant: "alpha",
    token: shops.alpha.ownerToken,
    body: { name: "Cashier", username: "cashier1", password: "cashier-pass-1", role_id: staffRole.id },
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const login = await api("POST", "/auth/login", { tenant: "alpha", body: { username: "cashier1", password: "cashier-pass-1" } });
  const token = login.body.data.token;
  assert.equal((await api("GET", "/stores", { tenant: "alpha", token })).status, 403);
  assert.equal((await api("GET", "/users", { tenant: "alpha", token })).status, 403);
  assert.equal((await api("GET", "/auth/me", { tenant: "alpha", token })).status, 200);
});

test("a disabled module answers 403 module_disabled, even for the owner", async () => {
  const res = await api("GET", "/settings/payments", { tenant: "beta", token: shops.beta.ownerToken });
  assert.equal(res.status, 403);
  assert.equal(res.body.code, "module_disabled");

  const enable = await api("PUT", `/platform/tenants/${shops.beta.id}/modules`, { token: platformToken, body: { modules: [...DEFAULT_KEYS, "online_payments"] } });
  assert.equal(enable.status, 200);
  const after = await api("GET", "/settings/payments", { tenant: "beta", token: shops.beta.ownerToken });
  assert.equal(after.status, 200);
});

test("turning modules off keeps their rows; dependencies are never broken", async () => {
  const res = await api("PUT", `/platform/tenants/${shops.alpha.id}/modules`, { token: platformToken, body: { modules: [...DEFAULT_KEYS, "reviews"] } });
  assert.equal(res.status, 200);
  const rows = await db.TenantModule.findAll({ where: { tenant_id: shops.alpha.id }, raw: true });
  const state = Object.fromEntries(rows.map((r) => [r.module_key, !!r.enabled]));
  assert.equal(state.purchases, false);
  assert.equal(state.vendors, false);
  assert.equal(state.reviews, true);

  const withDep = await api("PUT", `/platform/tenants/${shops.alpha.id}/modules`, { token: platformToken, body: { modules: [...DEFAULT_KEYS, "reviews", "purchases"] } });
  assert.deepEqual(withDep.body.data.added.map((a) => a.key).sort(), ["inventory", "vendors"]);

  const unknown = await api("PUT", `/platform/tenants/${shops.alpha.id}/modules`, { token: platformToken, body: { modules: [...DEFAULT_KEYS, "teleport"] } });
  assert.equal(unknown.status, 400);
  const notBuilt = await api("PUT", `/platform/tenants/${shops.alpha.id}/modules`, { token: platformToken, body: { modules: [...DEFAULT_KEYS, "shipping"] } });
  assert.equal(notBuilt.body.code, "module_not_built");
});

test("every screen module can be switched off except dashboard and settings", async () => {
  const withoutBrands = DEFAULT_KEYS.filter((key) => key !== "brands");
  const off = await api("PUT", `/platform/tenants/${shops.beta.id}/modules`, { token: platformToken, body: { modules: withoutBrands } });
  assert.equal(off.status, 200);
  const brands = await api("GET", "/brands", { tenant: "beta", token: shops.beta.ownerToken });
  assert.equal(brands.status, 403);
  assert.equal(brands.body.code, "module_disabled");
  // Products stays on and its lookups still answer
  assert.equal((await api("GET", "/products", { tenant: "beta", token: shops.beta.ownerToken })).status, 200);

  // An empty selection still keeps the locked core modules
  const bare = await api("PUT", `/platform/tenants/${shops.beta.id}/modules`, { token: platformToken, body: { modules: [] } });
  assert.equal(bare.status, 200);
  const enabled = bare.body.data.modules.filter((m) => m.enabled).map((m) => m.key).sort();
  assert.deepEqual(enabled, ["dashboard", "settings"]);

  await api("PUT", `/platform/tenants/${shops.beta.id}/modules`, { token: platformToken, body: { modules: [...DEFAULT_KEYS, "online_payments"] } });
});

test("theme changes affect only that shop's storefront", async () => {
  const theme = (await api("GET", "/settings/theme", { tenant: "alpha", token: shops.alpha.ownerToken })).body.data.theme;
  const saved = await api("PUT", "/settings/theme", {
    tenant: "alpha",
    token: shops.alpha.ownerToken,
    body: { theme: { ...theme, primary: "#111111" }, layout_template: "minimal" },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));

  const alpha = await api("GET", "/storefront/bootstrap", { tenant: "alpha" });
  const beta = await api("GET", "/storefront/bootstrap", { tenant: "beta" });
  assert.equal(alpha.body.data.theme.primary, "#111111");
  assert.equal(alpha.body.data.layout_template, "minimal");
  assert.equal(beta.body.data.theme.primary, "#123456");
  assert.equal(beta.body.data.layout_template, "classic");
  assert.equal(alpha.body.data.features.reviews, true);
  assert.equal(beta.body.data.features.reviews, false);
});

test("payment secrets are encrypted at rest and only returned masked", async () => {
  const put = await api("PUT", `/platform/tenants/${shops.beta.id}/settings/razorpay`, {
    token: platformToken,
    body: { mode: "test", key_id: "rzp_test_abc123", key_secret: "supersecret1234", webhook_secret: "hooksecret9876" },
  });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  assert.equal(put.body.data.key_secret, "••••1234");

  const row = await db.TenantSetting.findOne({ where: { tenant_id: shops.beta.id, setting_key: "razorpay" } });
  assert.match(row.value.key_secret, /^enc:v1:/);
  assert.ok(!JSON.stringify(row.value).includes("supersecret1234"));

  // A blank secret keeps the stored one
  const livePut = await api("PUT", "/settings/payments", { tenant: "beta", token: shops.beta.ownerToken, body: { mode: "live", key_id: "rzp_live_xyz", key_secret: "" } });
  assert.equal(livePut.status, 200, JSON.stringify(livePut.body));
  const settings = require("../modules/settings/settings.service");
  const revealed = await settings.getSetting(shops.beta.id, "razorpay", { reveal: true });
  assert.equal(revealed.key_secret, "supersecret1234");
  assert.equal(revealed.mode, "live");
});

test("a suspended shop is closed to storefront and admin", async () => {
  const suspend = await api("POST", `/platform/tenants/${shops.beta.id}/suspend`, { token: platformToken, body: { reason: "Unpaid invoice for October" } });
  assert.equal(suspend.status, 200);
  const boot = await api("GET", "/storefront/bootstrap", { tenant: "beta" });
  assert.equal(boot.status, 423);
  assert.equal(boot.body.code, "tenant_suspended");
  assert.equal((await loginOwner("beta", "beta-owner-pass")).status, 423);

  await api("POST", `/platform/tenants/${shops.beta.id}/activate`, { token: platformToken });
  assert.equal((await api("GET", "/storefront/bootstrap", { tenant: "beta" })).status, 200);
});

test("a failed provisioning run leaves nothing behind and can be retried", async () => {
  process.env.PROVISIONING_FAIL_STEP = "owner";
  const res = await api("POST", "/platform/tenants", {
    token: platformToken,
    body: wizard("gamma", { modules: ["reviews"], owner: { mode: "password", password: "gamma-owner-pass" } }),
  });
  delete process.env.PROVISIONING_FAIL_STEP;

  assert.equal(res.status, 500);
  const { tenant, run } = res.body.data;
  assert.equal(tenant.status, "provisioning_failed");
  assert.equal(run.current_step, "owner");
  for (const model of ["TenantModule", "TenantSetting", "Store", "Role", "User", "TenantDomain"]) {
    assert.equal(await db[model].count({ where: { tenant_id: tenant.id } }), 0, `${model} rows must be rolled back`);
  }
  assert.equal((await api("GET", "/storefront/bootstrap", { tenant: "gamma" })).body.code, "tenant_not_ready");

  const retry = await api("POST", `/platform/tenants/${tenant.id}/provision`, { token: platformToken });
  assert.equal(retry.status, 200, JSON.stringify(retry.body));
  assert.equal(retry.body.data.tenant.status, "active");
  assert.ok(retry.body.data.invite.url, "a retry never has the password, so it falls back to an invite");
  assert.equal((await api("GET", "/storefront/bootstrap", { tenant: "gamma" })).status, 200);
});

test("hosts resolve through verified domains only", async () => {
  const { findTenantForRequest } = require("../middleware/resolveTenant");
  const req = (host) => ({ headers: { host }, query: {} });
  assert.equal((await findTenantForRequest(req("alpha.platform.test:443"))).slug, "alpha");
  assert.equal(await findTenantForRequest(req("nobody.platform.test")), null);

  // Custom domains are trusted on add unless the TXT check is on (CUSTOM_DOMAIN_TXT_CHECK)
  process.env.CUSTOM_DOMAIN_TXT_CHECK = "true";
  let added;
  try {
    added = await api("POST", `/platform/tenants/${shops.alpha.id}/domains`, { token: platformToken, body: { domain: "shop.alpha-client.com" } });
  } finally {
    delete process.env.CUSTOM_DOMAIN_TXT_CHECK;
  }
  assert.equal(added.status, 201);
  assert.equal(await findTenantForRequest(req("shop.alpha-client.com")), null, "unverified domains do not resolve");
});

test("deleted shops disappear from the list and their storefront", async () => {
  const wrong = await api("DELETE", `/platform/tenants/${shops.beta.id}`, { token: platformToken, body: { confirm_slug: "nope" } });
  assert.equal(wrong.status, 400);
  const del = await api("DELETE", `/platform/tenants/${shops.beta.id}`, { token: platformToken, body: { confirm_slug: "beta" } });
  assert.equal(del.status, 200);
  const list = await api("GET", "/platform/tenants", { token: platformToken });
  assert.ok(!list.body.data.data.some((t) => t.slug === "beta"));
  assert.equal((await api("GET", "/storefront/bootstrap", { tenant: "beta" })).status, 404);
});

test("platform dashboard and audit log reflect what happened", async () => {
  const dash = await api("GET", "/platform/dashboard", { token: platformToken });
  assert.equal(dash.status, 200);
  assert.equal(dash.body.data.counts.active, 2);
  assert.equal(dash.body.data.signup_trend.length, 7);
  assert.equal(dash.body.data.signup_trend.reduce((sum, day) => sum + day.count, 0), 2);
  const audit = await api("GET", "/platform/audit-logs?limit=100", { token: platformToken });
  const actions = new Set(audit.body.data.data.map((r) => r.action));
  for (const action of ["tenant.provision", "tenant.provision_failed", "tenant.modules.update", "tenant.suspend", "tenant.activate", "tenant.delete", "tenant.settings.update", "platform.login"]) {
    assert.ok(actions.has(action), `audit has ${action}`);
  }
});

test("a Super Admin linked to the built-in owner role can manage platform users and roles", async () => {
  const { db, api: call } = require("./helpers");
  const ownerRole = await db.PlatformRole.findOne({ where: { name: "platform_owner", is_system: true } });
  assert.ok(ownerRole, "the system owner role exists");
  const bcrypt = require("bcrypt");
  await db.PlatformUser.create({
    name: "Linked Owner", email: "linked-owner@example.com", password_hash: await bcrypt.hash("linked-owner-pass", 4),
    role: "platform_owner", platform_role_id: ownerRole.id,
  });
  const login = await call("POST", "/platform/auth/login", { body: { email: "linked-owner@example.com", password: "linked-owner-pass" } });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const token = login.body.data.token;
  assert.equal((await call("GET", "/platform/users", { token })).status, 200);
  assert.equal((await call("GET", "/platform/roles", { token })).status, 200);
});

test("the admin reads the shop root domain from the API, so both always agree", async () => {
  const { api: call } = require("./helpers");
  const res = await call("GET", "/platform/config");
  assert.equal(res.status, 200);
  assert.equal(res.body.data.root_domain, "platform.test");
});
