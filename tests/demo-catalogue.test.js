"use strict";

// Home & Living demo catalogue: opt-in at creation, flagged rows, safe removal.
// A shop created without it starts clean; a shop with it can be cleaned later without
// touching real products, orders or another shop's catalogue.

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { start, stop, api, db } = require("./helpers");

let platformToken;
let ownerSeq = 0;

function wizard(slug, demoCatalogue, layout = "home-living") {
  ownerSeq += 1;
  return {
    profile: { name: `${slug} shop`, slug, email: `${slug}@example.com` },
    design: { layout_template: layout },
    modules: ["catalog", "home_sections", "website", "home_banners", "newsletter"],
    owner: {
      name: "Owner",
      email: `owner-${slug}@example.com`,
      mode: "password",
      password: `owner-${slug}-pass`,
    },
    ...(demoCatalogue === undefined ? {} : { demo_catalogue: demoCatalogue }),
    route: {},
  };
}

async function createShop(slug, demoCatalogue, layout = "home-living") {
  const created = await api("POST", "/platform/tenants", {
    token: platformToken,
    body: wizard(slug, demoCatalogue, layout),
  });
  assert.equal(created.status, 201, `${slug}: ${JSON.stringify(created.body)}`);
  const tenant = created.body.data.tenant;
  const login = await api("POST", "/auth/login", {
    tenant: slug,
    body: { username: `owner-${slug}`, password: `owner-${slug}-pass` },
  });
  assert.equal(login.status, 200, `${slug}: ${JSON.stringify(login.body)}`);
  return { tenant, slug, token: login.body.data.token };
}

const publicList = async (path, tenant) => (await api("GET", path, { tenant })).body.data;
const summary = async (tenantId) =>
  (await api("GET", `/platform/tenants/${tenantId}/demo-content`, { token: platformToken })).body.data;

before(async () => {
  await start();
  platformToken = (await api("POST", "/platform/auth/login", {
    body: { email: "owner@example.com", password: "platform-owner-pass" },
  })).body.data.token;
});

after(stop);

test("Home & Living can start with no demo data at all", async () => {
  const shop = await createShop("demo-off", false);

  assert.equal((await publicList("/storefront/products?limit=50", shop.slug)).length, 0);
  assert.equal((await publicList("/storefront/categories", shop.slug)).length, 0);
  assert.equal((await publicList("/storefront/brands", shop.slug)).length, 0);
  assert.equal((await publicList("/storefront/banners", shop.slug)).length, 0);

  // The layout itself still exists, and so do the legal pages.
  const sections = await publicList("/storefront/home-sections", shop.slug);
  assert.ok(Object.keys(sections).includes("hero"));
  const about = await api("GET", "/storefront/pages/about", { tenant: shop.slug });
  assert.equal(about.status, 200);
  assert.match(about.body.data.body, /demo-off shop/);

  const counts = await summary(shop.tenant.id);
  assert.equal(counts.total, 0);
  assert.equal(counts.blocked, false);
});

test("every layout is empty by default and has an optional starter set", async () => {
  // No demo_catalogue field at all: the API default must be empty.
  const classic = await createShop("demo-default-classic", undefined, "classic");
  assert.equal((await publicList("/storefront/products?limit=50", classic.slug)).length, 0);
  assert.equal((await publicList("/storefront/categories", classic.slug)).length, 0);
  assert.equal((await publicList("/storefront/banners", classic.slug)).length, 0);
  assert.equal((await summary(classic.tenant.id)).total, 0);

  // Opting in on another layout gives the small starter, not the Home & Living catalogue.
  const withStarter = await createShop("demo-classic-starter", true, "classic");
  assert.equal((await publicList("/storefront/products?limit=50", withStarter.slug)).length, 0);
  const categories = await publicList("/storefront/categories", withStarter.slug);
  assert.deepEqual(categories.map((c) => c.slug), ["new-arrivals"]);
  const banners = await publicList("/storefront/banners", withStarter.slug);
  assert.equal(banners.length, 1);
  assert.equal(banners[0].category.slug, "new-arrivals");

  const counts = await summary(withStarter.tenant.id);
  assert.equal(counts.products, 0);
  assert.equal(counts.categories, 1);
  assert.equal(counts.banners, 1);
});

test("the demo catalogue is flagged and belongs to that shop only", async () => {
  const withDemo = await createShop("demo-on", true);
  const other = await createShop("demo-other", true);

  assert.equal((await publicList("/storefront/products?limit=50", withDemo.slug)).length, 20);
  assert.equal((await publicList("/storefront/products?limit=50", other.slug)).length, 20);

  const flags = await db.Product.count({ where: { tenant_id: withDemo.tenant.id, is_demo: 1 } });
  assert.equal(flags, 20);
  const real = await db.Product.count({ where: { tenant_id: withDemo.tenant.id, is_demo: 0 } });
  assert.equal(real, 0);

  const counts = await summary(withDemo.tenant.id);
  assert.equal(counts.products, 20);
  assert.ok(counts.categories > 0);
  assert.equal(counts.brands, 6);
  assert.equal(counts.banners, 3);
  assert.equal(counts.blocked, false);
  assert.equal(counts.usage, 0);

  const removed = await api("DELETE", `/platform/tenants/${withDemo.tenant.id}/demo-content`, { token: platformToken });
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.equal(removed.body.data.total, 0);
  assert.equal(removed.body.data.deleted.products, 20);

  assert.equal((await publicList("/storefront/products?limit=50", withDemo.slug)).length, 0);
  assert.equal((await publicList("/storefront/categories", withDemo.slug)).length, 0);
  assert.equal((await publicList("/storefront/brands", withDemo.slug)).length, 0);
  assert.equal((await publicList("/storefront/banners", withDemo.slug)).length, 0);

  // The other shop still has its own complete catalogue.
  assert.equal((await publicList("/storefront/products?limit=50", other.slug)).length, 20);
  assert.equal((await summary(other.tenant.id)).products, 20);
});

test("legacy demo rows without the flag are still recognised for cleanup", async () => {
  const shop = await createShop("demo-legacy", true);

  // Simulates a shop created before the is_demo column existed.
  await db.Product.update({ is_demo: 0 }, { where: { tenant_id: shop.tenant.id } });
  await db.Category.update({ is_demo: 0 }, { where: { tenant_id: shop.tenant.id } });
  await db.Brand.update({ is_demo: 0 }, { where: { tenant_id: shop.tenant.id } });
  await db.Banner.update({ is_demo: 0 }, { where: { tenant_id: shop.tenant.id } });

  const counts = await summary(shop.tenant.id);
  assert.equal(counts.products, 20);
  assert.equal(counts.brands, 6);
  assert.equal(counts.banners, 3);
  assert.ok(counts.categories > 0);

  const removed = await api("DELETE", `/platform/tenants/${shop.tenant.id}/demo-content`, { token: platformToken });
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.equal(removed.body.data.deleted.products, 20);
  assert.equal((await publicList("/storefront/products?limit=50", shop.slug)).length, 0);
});

test("removal is refused while a demo product is used by real content", async () => {
  const shop = await createShop("demo-used", true);
  const product = await db.Product.findOne({
    where: { tenant_id: shop.tenant.id, sku: "HL-001" },
    attributes: ["id"],
  });
  assert.ok(product);

  const item = await api("POST", "/home-sections/footer/items", {
    tenant: shop.slug,
    token: shop.token,
    body: { title: "Demo pick", product_id: product.id },
  });
  assert.equal(item.status, 201, JSON.stringify(item.body));

  const blocked = await api("DELETE", `/platform/tenants/${shop.tenant.id}/demo-content`, { token: platformToken });
  assert.equal(blocked.status, 409, JSON.stringify(blocked.body));
  assert.match(blocked.body.message, /home sections/i);

  const counts = await summary(shop.tenant.id);
  assert.equal(counts.blocked, true);
  assert.equal(counts.products, 20);
  assert.equal(await db.Product.count({ where: { tenant_id: shop.tenant.id } }), 20);

  // Once the reference is gone, removal succeeds.
  await api("DELETE", `/home-sections/items/${item.body.data.id}`, { tenant: shop.slug, token: shop.token });
  const removed = await api("DELETE", `/platform/tenants/${shop.tenant.id}/demo-content`, { token: platformToken });
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.equal(removed.body.data.deleted.products, 20);
});
