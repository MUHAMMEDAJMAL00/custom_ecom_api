"use strict";

// Shop addresses: one subdomain (e.g. electronics.<root>) can move between shops.
// Delete frees a shop's domains; subdomains can be added, renamed and removed.
// Run: npm test

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { DEFAULT_KEYS } = require("../modules/platform/modules/catalogue");
const { start, stop, api, db, PLATFORM_OWNER } = require("./helpers");

let token;
const ids = {};

const wizard = (slug, route = {}) => ({
  profile: { name: `${slug} shop`, slug, email: `${slug}@example.com` },
  design: { layout_template: "classic", theme: { primary: "#123456" } },
  modules: [...DEFAULT_KEYS],
  owner: { name: "Owner", email: `${slug}-owner@example.com`, mode: "invite" },
  route,
});

const createShop = async (slug, route) => {
  const res = await api("POST", "/platform/tenants", { token, body: wizard(slug, route) });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  ids[slug] = res.body.data.tenant.id;
  return res;
};

const domainsOf = async (slug) => (await api("GET", `/platform/tenants/${ids[slug]}/domains`, { token })).body.data;

// Which shop a Host header opens (production lookup: verified tenant_domains only)
const shopForHost = async (host) => {
  const { findTenantForRequest, forgetTenant } = require("../middleware/resolveTenant");
  forgetTenant();
  const tenant = await findTenantForRequest({ headers: { host }, query: {} });
  return tenant ? tenant.slug : null;
};

before(async () => {
  await start();
  token = (await api("POST", "/platform/auth/login", { body: PLATFORM_OWNER })).body.data.token;
});
after(stop);

test("a shop can be created on a chosen subdomain", async () => {
  await createShop("voltix", { subdomain: "electronics" });
  assert.equal(await shopForHost("electronics.platform.test"), "voltix");
  const taken = await api("POST", "/platform/tenants", { token, body: wizard("other", { subdomain: "electronics" }) });
  assert.equal(taken.status, 409, "a live shop's subdomain cannot be reused");
});

test("screens can address a shop by its public_id instead of the number", async () => {
  const detail = (await api("GET", `/platform/tenants/${ids.voltix}`, { token })).body.data;
  assert.match(detail.public_id, /^[a-f0-9]{32}$/);
  const byPublic = await api("GET", `/platform/tenants/${detail.public_id}/domains`, { token });
  assert.equal(byPublic.status, 200, JSON.stringify(byPublic.body));
  assert.ok(byPublic.body.data.some((d) => d.domain === "electronics.platform.test"));
  const unknown = await api("GET", `/platform/tenants/${"0".repeat(32)}/domains`, { token });
  assert.equal(unknown.status, 404);
  const junk = await api("GET", `/platform/tenants/abc/domains`, { token });
  assert.equal(junk.status, 404);
});

test("subdomains can be added, renamed and removed; the primary stays", async () => {
  const added = await api("POST", `/platform/tenants/${ids.voltix}/domains`, { token, body: { domain: "voltix.platform.test" } });
  assert.equal(added.status, 201, JSON.stringify(added.body));
  assert.equal(added.body.data.type, "subdomain");
  assert.ok(added.body.data.verified_at, "platform subdomains need no TXT check");
  assert.equal(await shopForHost("voltix.platform.test"), "voltix");

  const bad = await api("POST", `/platform/tenants/${ids.voltix}/domains`, { token, body: { domain: "admin.platform.test" } });
  assert.equal(bad.status, 400, "reserved names are refused");

  const primary = (await domainsOf("voltix")).find((d) => d.is_primary);
  assert.equal(primary.domain, "electronics.platform.test");
  const blocked = await api("DELETE", `/platform/tenants/${ids.voltix}/domains/${primary.id}`, { token });
  assert.equal(blocked.status, 409, "the primary cannot be removed");

  // Rename the extra subdomain, then remove it
  const renamed = await api("PATCH", `/platform/tenants/${ids.voltix}/domains/${added.body.data.id}`, { token, body: { subdomain: "voltix-shop" } });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
  assert.equal(renamed.body.data.domain, "voltix-shop.platform.test");
  assert.equal(await shopForHost("voltix.platform.test"), null, "the old name stops working at once");
  assert.equal(await shopForHost("voltix-shop.platform.test"), "voltix");

  const removed = await api("DELETE", `/platform/tenants/${ids.voltix}/domains/${added.body.data.id}`, { token });
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.equal(await shopForHost("voltix-shop.platform.test"), null);
});

test("renaming moves the one subdomain to another shop", async () => {
  await createShop("nesta");
  const nestaSub = (await domainsOf("nesta")).find((d) => d.type === "subdomain");
  const clash = await api("PATCH", `/platform/tenants/${ids.nesta}/domains/${nestaSub.id}`, { token, body: { subdomain: "electronics" } });
  assert.equal(clash.status, 409, "cannot take a name a live shop uses");

  // Free it from voltix, then give it to nesta
  const voltixPrimary = (await domainsOf("voltix")).find((d) => d.is_primary);
  const freed = await api("PATCH", `/platform/tenants/${ids.voltix}/domains/${voltixPrimary.id}`, { token, body: { subdomain: "voltix" } });
  assert.equal(freed.status, 200, JSON.stringify(freed.body));
  const moved = await api("PATCH", `/platform/tenants/${ids.nesta}/domains/${nestaSub.id}`, { token, body: { subdomain: "electronics.platform.test" } });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.equal(await shopForHost("electronics.platform.test"), "nesta");
  assert.equal(await shopForHost("voltix.platform.test"), "voltix");
});

test("deleting a shop frees its domains for a new shop", async () => {
  const del = await api("DELETE", `/platform/tenants/${ids.nesta}`, { token, body: { confirm_slug: "nesta" } });
  assert.equal(del.status, 200, JSON.stringify(del.body));
  assert.equal(await db.TenantDomain.count({ where: { tenant_id: ids.nesta } }), 0);
  assert.equal(await shopForHost("electronics.platform.test"), null);

  await createShop("freshbasket", { subdomain: "electronics" });
  assert.equal(await shopForHost("electronics.platform.test"), "freshbasket");
});

test("a domain still held by an old deleted shop is released, not a failure", async () => {
  // Shops deleted before this fix kept their rows: simulate one
  await createShop("legacy");
  await db.Tenant.update({ status: "deleted", deleted_at: new Date() }, { where: { id: ids.legacy } });
  assert.equal(await db.TenantDomain.count({ where: { tenant_id: ids.legacy } }), 1);

  await createShop("lumiere", { subdomain: "legacy" });
  assert.equal(await shopForHost("legacy.platform.test"), "lumiere");

  // Same through the Domains screen
  await createShop("oldshop");
  await db.Tenant.update({ status: "deleted", deleted_at: new Date() }, { where: { id: ids.oldshop } });
  const add = await api("POST", `/platform/tenants/${ids.lumiere}/domains`, { token, body: { domain: "oldshop.platform.test" } });
  assert.equal(add.status, 201, JSON.stringify(add.body));
  assert.equal(await shopForHost("oldshop.platform.test"), "lumiere");
});

test("production: only ADMIN_HOSTS may pick the shop by slug", async () => {
  const env = require("../config/env");
  const { findTenantForRequest, forgetTenant } = require("../middleware/resolveTenant");
  const saved = { allow: env.platform.allowTenantHeader, hosts: env.platform.adminHosts };
  env.platform.allowTenantHeader = false; // as in production
  env.platform.adminHosts = ["admin.platform.test"];
  try {
    forgetTenant();
    const pick = async (host, slug) => (await findTenantForRequest({ headers: { host, "x-tenant": slug }, query: {} }))?.slug ?? null;
    assert.equal(await pick("admin.platform.test", "lumiere"), "lumiere", "admin host follows X-Tenant");
    assert.equal(await pick("admin.platform.test:443", "voltix"), "voltix");
    const viaQuery = await findTenantForRequest({ headers: { host: "admin.platform.test" }, query: { tenant: "freshbasket" } });
    assert.equal(viaQuery.slug, "freshbasket", "admin host follows ?tenant=");
    assert.equal(await pick("electronics.platform.test", "voltix"), "freshbasket", "a shop's own domain ignores X-Tenant");
    assert.equal(await pick("unknown.platform.test", "voltix"), null, "other hosts cannot pick a shop");
  } finally {
    env.platform.allowTenantHeader = saved.allow;
    env.platform.adminHosts = saved.hosts;
    forgetTenant();
  }
});

test("a staff token only works for its own shop, even on the admin host", async () => {
  const env = require("../config/env");
  const saved = { allow: env.platform.allowTenantHeader, hosts: env.platform.adminHosts };
  // Give lumiere an owner with a known password, then try its token against freshbasket
  const owner = await db.User.findOne({ where: { tenant_id: ids.lumiere } });
  const bcrypt = require("bcrypt");
  await owner.update({ password_hash: await bcrypt.hash("lumiere-pass-123", 4), is_active: 1, password_changed_at: null });
  env.platform.allowTenantHeader = false;
  env.platform.adminHosts = ["127.0.0.1"]; // the test server's host acts as the admin host
  try {
    const login = await api("POST", "/auth/login", { tenant: "lumiere", body: { username: owner.username, password: "lumiere-pass-123" } });
    assert.equal(login.status, 200, JSON.stringify(login.body));
    // The session carries the shop's real address for "View website" links
    assert.equal(login.body.data.tenant.primary_domain, "legacy.platform.test");
    const own = await api("GET", "/auth/me", { tenant: "lumiere", token: login.body.data.token });
    assert.equal(own.status, 200);
    assert.equal(own.body.data.tenant.primary_domain, "legacy.platform.test");
    const other = await api("GET", "/auth/me", { tenant: "freshbasket", token: login.body.data.token });
    assert.equal(other.status, 401, "token of one shop is refused by another");
  } finally {
    env.platform.allowTenantHeader = saved.allow;
    env.platform.adminHosts = saved.hosts;
  }
});

test("layout demos: one active shop per layout, configurable", async () => {
  const res = await api("GET", "/platform/tenants/layout-demos", { token });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const byLayout = Object.fromEntries(res.body.data.map((r) => [r.layout, r]));
  assert.ok(byLayout.electro && byLayout.fashion && byLayout.grocery, "every layout is listed");
  assert.equal(byLayout.classic.slug, "voltix", "falls back to the oldest active shop with that layout");
  assert.equal(byLayout.grocery.slug, null, "no shop uses grocery yet");

  process.env.LAYOUT_DEMO_SHOPS = "classic:lumiere, grocery:nesta";
  try {
    const picked = Object.fromEntries((await api("GET", "/platform/tenants/layout-demos", { token })).body.data.map((r) => [r.layout, r.slug]));
    assert.equal(picked.classic, "lumiere", "LAYOUT_DEMO_SHOPS wins");
    assert.equal(picked.grocery, null, "a deleted shop is never used as a demo");
  } finally {
    delete process.env.LAYOUT_DEMO_SHOPS;
  }
  assert.equal((await api("GET", "/platform/tenants/layout-demos")).status, 401, "platform login required");
});

test("a custom domain added by Super Admin works at once", async () => {
  const add = await api("POST", `/platform/tenants/${ids.lumiere}/domains`, { token, body: { domain: "beauty.client-shop.in" } });
  assert.equal(add.status, 201, JSON.stringify(add.body));
  assert.equal(add.body.data.type, "custom");
  assert.ok(add.body.data.verified_at, "no TXT check by default");
  assert.ok(!add.body.data.dns_instructions.some((r) => r.type === "TXT"));
  assert.equal(await shopForHost("beauty.client-shop.in"), "lumiere");
});

test("Edit can move an address between .<root> and a custom domain, and names the shop holding a taken one", async () => {
  const domains = (await api("GET", `/platform/tenants/${ids.lumiere}/domains`, { token })).body.data;
  const custom = domains.find((d) => d.domain === "beauty.client-shop.in");
  const toRoot = await api("PATCH", `/platform/tenants/${ids.lumiere}/domains/${custom.id}`, { token, body: { domain: "lumi-beauty" } });
  assert.equal(toRoot.status, 200, JSON.stringify(toRoot.body));
  assert.equal(toRoot.body.data.domain, "lumi-beauty.platform.test");
  assert.equal(toRoot.body.data.type, "subdomain");
  const toCustom = await api("PATCH", `/platform/tenants/${ids.lumiere}/domains/${custom.id}`, { token, body: { domain: "beauty.client-shop.in" } });
  assert.equal(toCustom.status, 200, JSON.stringify(toCustom.body));
  assert.equal(toCustom.body.data.type, "custom");
  assert.ok(toCustom.body.data.verified_at);
  assert.equal(await shopForHost("beauty.client-shop.in"), "lumiere");

  const taken = await api("POST", `/platform/tenants/${ids.voltix}/domains`, { token, body: { domain: "beauty.client-shop.in" } });
  assert.equal(taken.status, 409);
  assert.match(taken.body.message, /lumiere/, "the error names the shop that holds the domain");
});

test("custom domains keep their rules", async () => {
  process.env.CUSTOM_DOMAIN_TXT_CHECK = "true";
  let add;
  try {
    add = await api("POST", `/platform/tenants/${ids.lumiere}/domains`, { token, body: { domain: "shop.lumiere-client.com" } });
  } finally {
    delete process.env.CUSTOM_DOMAIN_TXT_CHECK;
  }
  assert.equal(add.status, 201);
  assert.equal(add.body.data.type, "custom");
  assert.ok(!add.body.data.verified_at, "with CUSTOM_DOMAIN_TXT_CHECK=true custom domains start unverified");
  assert.equal(await shopForHost("shop.lumiere-client.com"), null, "unverified custom domains do not resolve");
  const both = await api("PATCH", `/platform/tenants/${ids.lumiere}/domains/${add.body.data.id}`, { token, body: { subdomain: "abc", is_primary: true } });
  assert.equal(both.status, 400);
  const root = await api("POST", `/platform/tenants/${ids.lumiere}/domains`, { token, body: { domain: "platform.test" } });
  assert.equal(root.status, 400);
});
