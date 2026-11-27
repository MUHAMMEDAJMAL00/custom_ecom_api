"use strict";

// Owner emails, chart of accounts seeding, starter content, and isolation of the
// ported categories / banners / home sections modules.
// Run: npm test

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
// New shops start with the default modules, as the Create shop wizard pre-selects them
const { DEFAULT_KEYS } = require("../modules/platform/modules/catalogue");
const { start, stop, api, db, PLATFORM_OWNER } = require("./helpers");
const { outbox } = require("../services/mail.service");
const { DEFAULT_ACCOUNTS } = require("../modules/accounting/chartOfAccounts.seed");

let platformToken;
const shops = {};

async function createShop(slug, { modules = [], owner = {}, ...rest } = {}) {
  const res = await api("POST", "/platform/tenants", {
    token: platformToken,
    body: {
      profile: { name: `${slug} shop`, slug, email: `${slug}@example.com` },
      modules: [...DEFAULT_KEYS, ...modules],
      owner: { name: "Owner", email: `owner.${slug}@example.com`, mode: "password", password: `${slug}-owner-pass`, ...owner },
      ...rest,
    },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const { tenant, invite, run } = res.body.data;
  shops[slug] = { id: tenant.id, run, invite };
  if (!owner.mode || owner.mode === "password") {
    const login = await api("POST", "/auth/login", { tenant: slug, body: { username: invite.username, password: `${slug}-owner-pass` } });
    shops[slug].token = login.body.data.token;
  }
  return shops[slug];
}

const stepOf = (run, key) => run.steps.find((s) => s.key === key);

before(async () => {
  await start();
  platformToken = (await api("POST", "/platform/auth/login", { body: PLATFORM_OWNER })).body.data.token;
});
after(stop);

test("the owner gets an email with the invite link", async () => {
  const shop = await createShop("delta", { owner: { mode: "invite", password: undefined } });
  const mail = outbox.find((m) => m.to === "owner.delta@example.com");
  assert.ok(mail, "invite email sent");
  assert.ok(mail.text.includes(shop.invite.url));
  assert.equal(shop.invite.email.sent, true);
  assert.equal(stepOf(shop.run, "email").status, "done");
});

test("resending the invite replaces the old link", async () => {
  const res = await api("POST", `/platform/tenants/${shops.delta.id}/owner/invite`, { token: platformToken });
  assert.equal(res.status, 200);
  assert.notEqual(res.body.data.url, shops.delta.invite.url);
  const oldToken = new URL(shops.delta.invite.url).searchParams.get("token");
  const old = await api("POST", "/auth/accept-invite", { tenant: "delta", body: { token: oldToken, new_password: "delta-pass-123", confirm_password: "delta-pass-123" } });
  assert.equal(old.status, 400);
  const fresh = new URL(res.body.data.url).searchParams.get("token");
  const ok = await api("POST", "/auth/accept-invite", { tenant: "delta", body: { token: fresh, new_password: "delta-pass-123", confirm_password: "delta-pass-123" } });
  assert.equal(ok.status, 200);
});

test("a shop with accounting gets MySkin's chart of accounts", async () => {
  const shop = await createShop("ledger", { modules: ["accounting"], demo_catalogue: true });
  assert.equal(stepOf(shop.run, "accounting").status, "done");
  const branch = await db.Store.findOne({ where: { tenant_id: shop.id } });
  assert.equal(await db.LedgerAccount.count({ where: { tenant_id: shop.id, store_id: branch.id } }), DEFAULT_ACCOUNTS.length);
  assert.ok(await db.LedgerAccountMapping.count({ where: { tenant_id: shop.id } }));

  // A new branch of an accounting shop gets its own accounts
  const created = await api("POST", "/stores", { tenant: "ledger", token: shop.token, body: { name: "Second", code: "B2" } });
  assert.equal(await db.LedgerAccount.count({ where: { tenant_id: shop.id, store_id: created.body.data.id } }), DEFAULT_ACCOUNTS.length);
});

test("switching accounting on later seeds every branch", async () => {
  const shop = await createShop("plain", { demo_catalogue: true });
  assert.equal(stepOf(shop.run, "accounting").status, "skipped");
  await api("POST", "/stores", { tenant: "plain", token: shop.token, body: { name: "Second", code: "B2" } });
  assert.equal(await db.LedgerAccount.count({ where: { tenant_id: shop.id } }), 0);

  await api("PUT", `/platform/tenants/${shop.id}/modules`, { token: platformToken, body: { modules: [...DEFAULT_KEYS, "accounting"] } });
  assert.equal(await db.LedgerAccount.count({ where: { tenant_id: shop.id } }), DEFAULT_ACCOUNTS.length * 2);
});

test("a new shop has starter content on its storefront", async () => {
  assert.equal(stepOf(shops.plain.run, "starter").status, "done");
  const sections = await api("GET", "/storefront/home-sections", { tenant: "plain" });
  assert.ok(sections.body.data.deals && sections.body.data.connect, "classic sections");
  const banners = await api("GET", "/storefront/banners", { tenant: "plain" });
  assert.equal(banners.body.data.length, 1);
  assert.equal(banners.body.data[0].category.slug, "new-arrivals");
  const categories = await api("GET", "/storefront/categories", { tenant: "plain" });
  assert.deepEqual(categories.body.data.map((c) => c.slug), ["new-arrivals"]);
  const terms = await api("GET", "/storefront/pages/terms", { tenant: "plain" });
  assert.match(terms.body.data.body, /plain shop/);
  assert.equal((await api("GET", "/storefront/pages/nope", { tenant: "plain" })).status, 404);
});

test("starter content can be skipped", async () => {
  const shop = await createShop("bare", { starter_content: false });
  assert.equal(stepOf(shop.run, "starter").status, "skipped");
  // No sample content…
  assert.equal(await db.Banner.count({ where: { tenant_id: shop.id } }), 0);
  assert.equal(await db.Category.count({ where: { tenant_id: shop.id } }), 0);
  assert.equal(await db.HomeSectionItem.count({ where: { tenant_id: shop.id } }), 0);
  // …but the layout's (empty) home sections exist, ready to fill in
  assert.ok((await db.HomeSection.count({ where: { tenant_id: shop.id } })) > 0);
});

test("changing the layout template adds that template's sections", async () => {
  const theme = (await api("GET", "/settings/theme", { tenant: "plain", token: shops.plain.token })).body.data.theme;
  await api("PUT", "/settings/theme", { tenant: "plain", token: shops.plain.token, body: { theme, layout_template: "minimal" } });
  const sections = await api("GET", "/storefront/home-sections", { tenant: "plain" });
  assert.deepEqual(
    Object.keys(sections.body.data).sort(),
    ["announcement", "brands", "categories", "deals", "featured", "footer", "hero", "most_loved", "new_arrivals", "newsletter", "perks"],
  );

  // Every page gets the bar/footer copy, and a section switched off is listed as hidden
  let boot = (await api("GET", "/storefront/bootstrap", { tenant: "plain" })).body.data;
  assert.equal(boot.site.announcement.cta_label, "Track order");
  assert.ok(boot.site.footer);
  assert.deepEqual(boot.hidden_sections.filter((k) => !["sale_banner", "promo_banners", "deal_countdown", "flash_sale", "category_showcase", "brand_showcase"].includes(k)), []);
  const off = await api("PUT", "/home-sections/most_loved", { tenant: "plain", token: shops.plain.token, body: { is_active: 0 } });
  assert.equal(off.status, 200, JSON.stringify(off.body));
  boot = (await api("GET", "/storefront/bootstrap", { tenant: "plain" })).body.data;
  assert.ok(boot.hidden_sections.includes("most_loved"));
  await api("PUT", "/home-sections/most_loved", { tenant: "plain", token: shops.plain.token, body: { is_active: 1 } });
  // Classic sections are kept, just not shown
  assert.ok(await db.HomeSection.findOne({ where: { tenant_id: shops.plain.id, section_key: "deals" } }));

  // A shared section key picks up the new layout's copy when it was not edited
  const current = (await api("GET", "/settings/theme", { tenant: "plain", token: shops.plain.token })).body.data.theme;
  await api("PUT", "/settings/theme", { tenant: "plain", token: shops.plain.token, body: { theme: current, layout_template: "fashion" } });
  const fashion = await api("GET", "/storefront/home-sections", { tenant: "plain" });
  assert.equal(fashion.body.data.deals.name, "New arrivals");
  assert.equal(fashion.body.data.value.title, "Style of the Week");
  assert.equal(fashion.body.data.brands.title, "Shop by Label");
});

test("retired layouts save as their replacement and add-on sections start switched off", async () => {
  const theme = (await api("GET", "/settings/theme", { tenant: "plain", token: shops.plain.token })).body.data.theme;
  const saved = await api("PUT", "/settings/theme", { tenant: "plain", token: shops.plain.token, body: { theme, layout_template: "offer-countdown" } });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.data.layout_template, "default");

  // Every layout gets the optional sections, hidden until the shop turns them on
  assert.ok(await db.HomeSection.findOne({ where: { tenant_id: shops.plain.id, section_key: "flash_sale", is_active: 0 } }));
  let sections = (await api("GET", "/storefront/home-sections", { tenant: "plain" })).body.data;
  assert.equal(sections.flash_sale, undefined);

  await db.HomeSection.update({ is_active: 1 }, { where: { tenant_id: shops.plain.id, section_key: "flash_sale" } });
  sections = (await api("GET", "/storefront/home-sections", { tenant: "plain" })).body.data;
  assert.equal(sections.flash_sale.title, "Flash Sale");

  // Unknown layout keys are still rejected
  const bad = await api("PUT", "/settings/theme", { tenant: "plain", token: shops.plain.token, body: { theme, layout_template: "no-such-layout" } });
  assert.equal(bad.status, 400);
});

test("categories, banners and home sections are isolated per shop", async () => {
  const a = shops.ledger;
  const b = shops.plain;
  const cat = await api("POST", "/categories", { tenant: "ledger", token: a.token, body: { name: "Face", slug: "face" } });
  assert.equal(cat.status, 201);
  // Same slug in another shop is fine
  assert.equal((await api("POST", "/categories", { tenant: "plain", token: b.token, body: { name: "Face", slug: "face" } })).status, 201);

  assert.equal((await api("GET", `/categories/${cat.body.data.id}`, { tenant: "plain", token: b.token })).status, 404);
  assert.equal((await api("PUT", `/categories/${cat.body.data.id}`, { tenant: "plain", token: b.token, body: { name: "X" } })).status, 404);

  // A banner cannot point at another shop's category
  const banner = await api("POST", "/banners", { tenant: "plain", token: b.token, body: { title: "Sale", category_id: cat.body.data.id } });
  assert.equal(banner.status, 400);

  const aBanner = (await db.Banner.findOne({ where: { tenant_id: a.id } })).id;
  assert.equal((await api("DELETE", `/banners/${aBanner}`, { tenant: "plain", token: b.token })).status, 404);

  const aItem = await api("POST", "/home-sections/deals/items", { tenant: "ledger", token: a.token, body: { title: "Card" } });
  assert.equal(aItem.status, 201);
  assert.equal((await api("PUT", `/home-sections/items/${aItem.body.data.id}`, { tenant: "plain", token: b.token, body: { title: "Hijack" } })).status, 404);
});

test("the shop's own SMTP settings can be tested", async () => {
  const res = await api("POST", "/settings/email/test", { tenant: "plain", token: shops.plain.token, body: { to: "me@example.com" } });
  assert.equal(res.status, 200);
  assert.ok(outbox.some((m) => m.to === "me@example.com" && m.tenantId === shops.plain.id));
});

test("every layout's default section text fits its database column", () => {
  const { TEMPLATE_SECTIONS, ADDON_SECTIONS } = require("../modules/homeSections/templates");
  const { HomeSection } = require("../database/index");
  for (const s of [...Object.values(TEMPLATE_SECTIONS).flat(), ...ADDON_SECTIONS]) {
    for (const [field, value] of Object.entries(s)) {
      const max = HomeSection.rawAttributes[field]?.type?.options?.length;
      if (typeof value === "string" && max) assert.ok(value.length <= max, `${s.section_key}.${field} is ${value.length} > ${max}`);
    }
  }
});
