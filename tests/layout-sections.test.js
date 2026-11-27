"use strict";

// Every layout: a new shop gets all the sections its storefront renders (so each block is
// managed in Website → Home Sections), and one shop's section data never reaches another.

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { start, stop, api } = require("./helpers");
const { TEMPLATE_SECTIONS } = require("../modules/homeSections/templates");
const { LAYOUT_TEMPLATES } = require("../config/constants");

const shops = {};
let platformToken;

const wizard = (slug, layout) => ({
  profile: { name: `${slug} shop`, slug, email: `${slug}@example.com` },
  design: { layout_template: layout },
  modules: ["catalog", "home_sections", "website", "home_banners", "newsletter"],
  owner: { name: "Owner", email: `owner-${slug}@example.com`, mode: "password", password: `owner-${slug}-pass` },
  demo_catalogue: true,
  route: {},
});

before(async () => {
  await start();
  platformToken = (await api("POST", "/platform/auth/login", { body: { email: "owner@example.com", password: "platform-owner-pass" } })).body.data.token;
  for (const layout of LAYOUT_TEMPLATES) {
    const slug = `lay-${layout}`.slice(0, 40);
    const created = await api("POST", "/platform/tenants", { token: platformToken, body: wizard(slug, layout) });
    assert.equal(created.status, 201, `${layout}: ${JSON.stringify(created.body)}`);
    const login = await api("POST", "/auth/login", { tenant: slug, body: { username: `owner-${slug}`, password: `owner-${slug}-pass` } });
    assert.equal(login.status, 200, JSON.stringify(login.body));
    shops[layout] = { slug, token: login.body.data.token };
  }
});

after(stop);

test("a new shop on any layout gets every section of that layout, editable in admin", async () => {
  for (const layout of LAYOUT_TEMPLATES) {
    const { slug, token } = shops[layout];
    const own = (TEMPLATE_SECTIONS[layout] || TEMPLATE_SECTIONS.classic).map((s) => s.section_key);
    const publicKeys = Object.keys((await api("GET", "/storefront/home-sections", { tenant: slug })).body.data);
    assert.deepEqual(publicKeys.sort(), [...own].sort(), `${layout}: storefront sections`);

    const admin = await api("GET", "/home-sections", { tenant: slug, token });
    assert.equal(admin.status, 200, `${layout}: ${JSON.stringify(admin.body)}`);
    const adminKeys = admin.body.data.map((s) => s.section_key);
    for (const key of own) assert.ok(adminKeys.includes(key), `${layout}: "${key}" is missing in admin`);

    // Site-wide parts reach every page through the bootstrap
    const boot = (await api("GET", "/storefront/bootstrap", { tenant: slug })).body.data;
    for (const key of ["announcement", "footer"]) {
      if (own.includes(key)) assert.ok(boot.site[key], `${layout}: bootstrap.site.${key}`);
    }
  }
});

test("one shop's section edits, items and switches never reach another shop", async () => {
  const a = shops.minimal;
  const b = shops["home-living"];

  // A edits its announcement bar and switches its newsletter off
  const edit = await api("PUT", "/home-sections/announcement", { tenant: a.slug, token: a.token, body: { title: "ONLY-SHOP-A" } });
  assert.equal(edit.status, 200, JSON.stringify(edit.body));
  await api("PUT", "/home-sections/newsletter", { tenant: a.slug, token: a.token, body: { is_active: 0 } });
  const item = await api("POST", "/home-sections/footer/items", {
    tenant: a.slug, token: a.token, body: { title: "Insta A", icon: "bi-instagram", link_url: "https://instagram.com/shop-a" },
  });
  assert.equal(item.status, 201, JSON.stringify(item.body));

  const bootA = (await api("GET", "/storefront/bootstrap", { tenant: a.slug })).body.data;
  const bootB = (await api("GET", "/storefront/bootstrap", { tenant: b.slug })).body.data;
  assert.equal(bootA.site.announcement.title, "ONLY-SHOP-A");
  assert.ok(bootA.hidden_sections.includes("newsletter"));
  assert.notEqual(bootB.site.announcement.title, "ONLY-SHOP-A", "B must not see A's bar text");
  assert.ok(!bootB.hidden_sections.includes("newsletter"), "A's switch must not hide B's section");
  assert.equal(bootB.site.footer.items.length, 0, "B must not see A's social links");
  assert.ok(!JSON.stringify(bootB).includes("shop-a"), "nothing of A anywhere in B's bootstrap");
  assert.ok(!JSON.stringify((await api("GET", "/storefront/home-sections", { tenant: b.slug })).body).includes("ONLY-SHOP-A"));

  // B cannot read, change or delete A's card by id
  const itemId = item.body.data.id;
  assert.equal((await api("PUT", `/home-sections/items/${itemId}`, { tenant: b.slug, token: b.token, body: { title: "hacked" } })).status, 404);
  assert.equal((await api("DELETE", `/home-sections/items/${itemId}`, { tenant: b.slug, token: b.token })).status, 404);
  const adminB = (await api("GET", "/home-sections", { tenant: b.slug, token: b.token })).body.data;
  assert.ok(!adminB.some((s) => s.items.some((i) => i.id === itemId)), "A's card must not be listed in B's admin");

  // A's token cannot edit B's sections
  assert.equal((await api("PUT", "/home-sections/announcement", { tenant: b.slug, token: a.token, body: { title: "x" } })).status, 401);
});

test("two Home & Living shops get separate demo catalogues", async () => {
  const second = await api("POST", "/platform/tenants", {
    token: platformToken,
    body: wizard("lay-home-living-2", "home-living"),
  });
  assert.equal(second.status, 201, JSON.stringify(second.body));
  const slug = "lay-home-living-2";
  const login = await api("POST", "/auth/login", {
    tenant: slug,
    body: { username: `owner-${slug}`, password: `owner-${slug}-pass` },
  });
  assert.equal(login.status, 200, JSON.stringify(login.body));

  const a = shops["home-living"];
  const b = { slug, token: login.body.data.token };
  const publicProducts = async (tenant) =>
    (await api("GET", "/storefront/products?limit=50", { tenant })).body.data;
  const publicBanners = async (tenant) =>
    (await api("GET", "/storefront/banners", { tenant })).body.data;
  const publicBrands = async (tenant) =>
    (await api("GET", "/storefront/brands", { tenant })).body.data;
  const flatten = (list) => list.flatMap((c) => [c, ...flatten(c.children || [])]);

  const productsA = await publicProducts(a.slug);
  const productsB = await publicProducts(b.slug);
  assert.equal(productsA.length, 20);
  assert.equal(productsB.length, 20);
  const productIdsB = new Set(productsB.map((p) => p.id));
  assert.ok(productsA.every((p) => !productIdsB.has(p.id)), "product ids are separate");

  const categoriesA = flatten((await api("GET", "/storefront/categories", { tenant: a.slug })).body.data);
  const categoriesB = flatten((await api("GET", "/storefront/categories", { tenant: b.slug })).body.data);
  const categoryIdsB = new Set(categoriesB.map((c) => c.id));
  assert.ok(categoriesA.every((c) => !categoryIdsB.has(c.id)), "category ids are separate");

  const brandsA = await publicBrands(a.slug);
  const brandsB = await publicBrands(b.slug);
  const brandIdsB = new Set(brandsB.map((x) => x.id));
  assert.ok(brandsA.every((x) => !brandIdsB.has(x.id)), "brand ids are separate");

  const bannersA = await publicBanners(a.slug);
  const bannersB = await publicBanners(b.slug);
  const bannerIdsB = new Set(bannersB.map((x) => x.id));
  assert.ok(bannersA.every((x) => !bannerIdsB.has(x.id)), "banner ids are separate");

  // Editing shop A's banner and product must never change shop B.
  const editBanner = await api("PUT", `/banners/${bannersA[0].id}`, {
    tenant: a.slug,
    token: a.token,
    body: { title: "ONLY-SHOP-A-BANNER" },
  });
  assert.equal(editBanner.status, 200, JSON.stringify(editBanner.body));
  assert.equal((await publicBanners(b.slug))[0].title, bannersB[0].title);

  const adminProductsA = (await api("GET", "/products?limit=50", { tenant: a.slug, token: a.token })).body.data;
  const editProduct = await api("PUT", `/products/${adminProductsA[0].id}`, {
    tenant: a.slug,
    token: a.token,
    body: { name: "ONLY-SHOP-A-PRODUCT" },
  });
  assert.equal(editProduct.status, 200, JSON.stringify(editProduct.body));
  const productsBAfter = await publicProducts(b.slug);
  assert.ok(!productsBAfter.some((p) => p.name === "ONLY-SHOP-A-PRODUCT"), "B keeps its own product name");
});

test("every footer info page opens: the shop's own text, else the starter text", async () => {
  const { slug } = shops.minimal;
  for (const page of ["about", "terms", "privacy", "refund", "contact", "shipping", "returns"]) {
    const res = await api("GET", `/storefront/pages/${page}`, { tenant: slug });
    assert.equal(res.status, 200, `${page}: ${JSON.stringify(res.body)}`);
    assert.ok(res.body.data.title && res.body.data.body, `${page} has a title and text`);
  }
  assert.equal((await api("GET", "/storefront/pages/no-such-page", { tenant: slug })).status, 404);
});
