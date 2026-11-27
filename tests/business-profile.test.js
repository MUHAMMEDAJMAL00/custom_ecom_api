"use strict";

// Business profile, branch GSTIN and SEO files for a shop.

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { start, stop, api, db, url } = require("./helpers");

let platformToken;
let shop;
let ownerToken;

const SLUG = "profile-seo";
const GSTIN = "29ABCDE1234F1Z5";

before(async () => {
  await start();
  platformToken = (await api("POST", "/platform/auth/login", {
    body: { email: "owner@example.com", password: "platform-owner-pass" },
  })).body.data.token;

  const created = await api("POST", "/platform/tenants", {
    token: platformToken,
    body: {
      profile: { name: "Profile Shop", slug: SLUG, email: "hello@example.com", gstin: GSTIN },
      design: { layout_template: "default" },
      modules: [],
      owner: { name: "Owner", email: "owner@example.com", mode: "password", password: "profile-pass-123" },
      route: {},
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  shop = created.body.data.tenant;

  const login = await api("POST", "/auth/login", {
    tenant: SLUG,
    body: { username: "owner@example.com", password: "profile-pass-123" },
  });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  ownerToken = login.body.data.token;
});

after(stop);

test("the creation GSTIN is copied to the default branch", async () => {
  const branch = await db.Store.findOne({ where: { tenant_id: shop.id, code: "MAIN" } });
  assert.equal(branch.gstin, GSTIN);
});

test("the shop owner can read and change the business profile", async () => {
  const before = await api("GET", "/settings/business", { tenant: SLUG, token: ownerToken });
  assert.equal(before.status, 200, JSON.stringify(before.body));
  assert.equal(before.body.data.name, "Profile Shop");
  assert.equal(before.body.data.gstin, GSTIN);

  const saved = await api("PUT", "/settings/business", {
    tenant: SLUG,
    token: ownerToken,
    body: {
      name: "Profile Shop Updated",
      legal_name: "Profile Shop Pvt Ltd",
      gstin: GSTIN,
      email: "new@example.com",
      phone: "+91 90000 00000",
      address: "12 Test Street",
      currency: "INR",
      timezone: "Asia/Kolkata",
      locale: "en-IN",
      logo_url: "https://example.com/logo.png",
      favicon_url: "https://example.com/favicon.png",
    },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.data.name, "Profile Shop Updated");
  assert.equal(saved.body.data.address, "12 Test Street");

  const tenant = await db.Tenant.findByPk(shop.id);
  assert.equal(tenant.name, "Profile Shop Updated");
  assert.equal(tenant.legal_name, "Profile Shop Pvt Ltd");
  assert.equal(tenant.gstin, GSTIN);

  const bootstrap = (await api("GET", "/storefront/bootstrap", { tenant: SLUG })).body.data;
  assert.equal(bootstrap.tenant.name, "Profile Shop Updated");
  assert.equal(bootstrap.tenant.email, "new@example.com");
  assert.equal(bootstrap.tenant.logo_url, "https://example.com/logo.png");
});

test("sitemap and robots are served per shop", async () => {
  const sitemapRes = await fetch(url("/storefront/sitemap.xml"), { headers: { "X-Tenant": SLUG } });
  assert.equal(sitemapRes.status, 200);
  const sitemap = await sitemapRes.text();
  assert.match(sitemap, /<urlset/);
  assert.match(sitemap, /\/catalog/);
  assert.match(sitemap, new RegExp(SLUG));

  const robotsRes = await fetch(url("/storefront/robots.txt"), { headers: { "X-Tenant": SLUG } });
  assert.equal(robotsRes.status, 200);
  const robots = await robotsRes.text();
  assert.match(robots, /Sitemap:/);
});

test("a shop logo can be uploaded and is tenant scoped", async () => {
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl2kAAAAASUVORK5CYII=",
    "base64",
  );
  const form = new FormData();
  form.append("image", new Blob([png], { type: "image/png" }), "logo.png");
  const res = await fetch(url("/settings/business/image"), {
    method: "POST",
    headers: { Authorization: `Bearer ${ownerToken}`, "X-Tenant": SLUG },
    body: form,
  });
  if (res.status !== 200) assert.fail(await res.text());
  const body = await res.json();
  assert.match(body.data.url, /^\/uploads\/\d+\/branding\//);
});
