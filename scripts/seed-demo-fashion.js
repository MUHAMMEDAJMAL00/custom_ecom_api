"use strict";

// Creates a demo dresses & apparel shop ("Lumière Fashion", slug lumiere) with the
// Fashion layout, categories, brands, products, hero banners and home cards. Images come
// from Unsplash. Everything goes through the running API (npm run dev), exactly as the
// platform console and shop admin would do it.
//
// Usage: npm run seed:demo-fashion            (API at http://localhost:5100 by default)
//        API_URL=http://host:port/api/v1 npm run seed:demo-fashion
// Re-running is safe: for an existing "lumiere" shop only missing home cards are added.

require("dotenv").config();
const { Op } = require("sequelize");
const { PlatformUser, Tenant, HomeSection, HomeSectionItem, sequelize } = require("../database/index");
const { ensureTemplateSections } = require("../modules/homeSections/homeSections.service");
const { signToken, passwordVersion } = require("../utils/tokens");
const { AUDIENCES } = require("../config/constants");
const { DEFAULT_KEYS } = require("../modules/platform/modules/catalogue");

const API = process.env.API_URL || `http://localhost:${process.env.PORT || 5100}/api/v1`;
const SLUG = "lumiere";
if (process.env.NODE_ENV === "production" && !process.argv.includes("--force-demo")) {
  console.error("Refusing to seed a demo shop with NODE_ENV=production. Pass --force-demo to override.");
  process.exit(1);
}

// Provisioning marks a password-mode owner with must_change_password, so this is a first-login password only
const OWNER = {
  username: "lumiere.owner@example.com",
  password: process.env.DEMO_OWNER_PASSWORD || `Demo-${require("crypto").randomBytes(9).toString("base64url")}`,
};

const img = (id, w = 800, h = 800) => `https://images.unsplash.com/${id}?w=${w}&h=${h}&q=80&auto=format&fit=crop`;

const BRANDS = ["Marea", "Lunora", "Aisling", "Bellerose", "Solstice", "Kindred"];

// Top-level categories (with children) — image ids verified on Unsplash
const CATEGORIES = [
  { name: "Dresses", slug: "dresses", image: "photo-1483985988355-763728e1935b", children: [["Casual Dresses", "casual-dresses"], ["Evening Dresses", "evening-dresses"], ["Maxi Dresses", "maxi-dresses"]] },
  { name: "Tops & Blouses", slug: "tops", image: "photo-1529139574466-a303027c1d8b", children: [["Shirts", "shirts"], ["Blouses", "blouses"]] },
  { name: "Ethnic Wear", slug: "ethnic-wear", image: "photo-1445205170230-053b83016050", children: [["Kurtis", "kurtis"], ["Sarees", "sarees"]] },
  { name: "Outerwear", slug: "outerwear", image: "photo-1434389677669-e08b4cac3105", children: [] },
  { name: "Accessories", slug: "accessories", image: "photo-1560243563-062bfc001d68", children: [["Handbags", "handbags"], ["Jewellery", "jewellery"]] },
  { name: "Footwear", slug: "footwear", image: "photo-1566174053879-31528523f8ae", children: [] },
  { name: "Lingerie & Sleepwear", slug: "lingerie-sleepwear", image: "photo-1551232864-3f0890e580d9", children: [] },
  { name: "Activewear", slug: "activewear", image: "photo-1469334031218-e382a71b716b", children: [] },
];

// [name, category slug, brand, price, mrp, image id, description]
const PRODUCTS = [
  ["Marea Floral Wrap Dress", "casual-dresses", "Marea", 1499, 1999, "photo-1483985988355-763728e1935b", "Lightweight wrap dress in a soft floral print, perfect for everyday wear."],
  ["Bellerose Cotton Shirt Dress", "casual-dresses", "Bellerose", 1299, 1799, "photo-1469334031218-e382a71b716b", "Breathable cotton shirt dress with a relaxed fit and tie waist."],
  ["Kindred Striped Midi Dress", "casual-dresses", "Kindred", 1199, 1599, "photo-1490481651871-ab68de25d43d", "Soft jersey midi dress in classic stripes, easy to dress up or down."],
  ["Lunora Satin Evening Gown", "evening-dresses", "Lunora", 3499, 4999, "photo-1551232864-3f0890e580d9", "Floor-length satin gown with a fitted bodice, made for special occasions."],
  ["Aisling Sequin Party Dress", "evening-dresses", "Aisling", 2799, 3799, "photo-1515372039744-b8f02a3ae446", "All-over sequin dress that catches the light on the dance floor."],
  ["Marea Velvet Cocktail Dress", "evening-dresses", "Marea", 2299, 2999, "photo-1434389677669-e08b4cac3105", "Rich velvet cocktail dress with a flattering A-line cut."],
  ["Solstice Boho Maxi Dress", "maxi-dresses", "Solstice", 1899, 2499, "photo-1490481651871-ab68de25d43d", "Flowy maxi dress with bell sleeves and an easy boho silhouette."],
  ["Lunora Pleated Maxi Dress", "maxi-dresses", "Lunora", 2099, 2799, "photo-1515372039744-b8f02a3ae446", "Sunburst pleats that move with every step, finished with a tie belt."],
  ["Bellerose Classic White Shirt", "shirts", "Bellerose", 999, 1399, "photo-1529139574466-a303027c1d8b", "Crisp cotton shirt that layers under dresses or stands on its own."],
  ["Kindred Silk Blouse", "blouses", "Kindred", 1599, 2199, "photo-1529139574466-a303027c1d8b", "Fluid silk blouse with a soft tie neck, dressy enough for the office."],
  ["Aisling Embroidered Kurti", "kurtis", "Aisling", 1399, 1899, "photo-1445205170230-053b83016050", "Hand-embroidered kurti in breathable cotton, paired well with leggings."],
  ["Marea Banarasi Silk Saree", "sarees", "Marea", 3999, 5499, "photo-1445205170230-053b83016050", "Traditional Banarasi weave with a rich zari border, for festive days."],
  ["Solstice Trench Coat", "outerwear", "Solstice", 2999, 3999, "photo-1434389677669-e08b4cac3105", "Classic double-breasted trench in water-resistant cotton twill."],
  ["Bellerose Wool Blend Blazer", "outerwear", "Bellerose", 2499, 3299, "photo-1469334031218-e382a71b716b", "Tailored blazer that dresses up a dress or jeans alike."],
  ["Lunora Structured Tote Bag", "handbags", "Lunora", 1799, 2399, "photo-1560243563-062bfc001d68", "Vegan-leather tote with room for everything, finished in gold hardware."],
  ["Kindred Crossbody Bag", "handbags", "Kindred", 1299, 1699, "photo-1560243563-062bfc001d68", "Compact crossbody bag with an adjustable strap for everyday errands."],
  ["Aisling Layered Necklace Set", "jewellery", "Aisling", 699, 999, "photo-1560243563-062bfc001d68", "Three layered chains finished with delicate charms."],
  ["Marea Statement Earrings", "jewellery", "Marea", 499, 799, "photo-1560243563-062bfc001d68", "Bold statement earrings that complete an evening look."],
  ["Solstice Block Heel Sandals", "footwear", "Solstice", 1699, 2299, "photo-1566174053879-31528523f8ae", "Comfortable block heels with an ankle strap, built for all-day wear."],
  ["Bellerose Ballet Flats", "footwear", "Bellerose", 1199, 1599, "photo-1566174053879-31528523f8ae", "Soft leather ballet flats that go with everything in the closet."],
  ["Lunora Satin Robe", "lingerie-sleepwear", "Lunora", 1399, 1899, "photo-1551232864-3f0890e580d9", "Soft satin robe with a tie waist, finished with lace trim."],
  ["Kindred Cotton Pyjama Set", "lingerie-sleepwear", "Kindred", 999, 1399, "photo-1469334031218-e382a71b716b", "Breathable cotton pyjama set for easy nights in."],
  ["Solstice Seamless Leggings", "activewear", "Solstice", 899, 1199, "photo-1469334031218-e382a71b716b", "Four-way stretch leggings with a high waistband for every workout."],
  ["Marea Sports Bra", "activewear", "Marea", 699, 999, "photo-1469334031218-e382a71b716b", "Medium-support sports bra in breathable, quick-dry fabric."],
];

const BANNERS = [
  { eyebrow: "New season", title: "Dresses for every occasion", text: "From everyday casuals to evening wear, curated for you.", cta_label: "Shop dresses", image: img("photo-1490481651871-ab68de25d43d", 1600, 800), category: "dresses" },
  { eyebrow: "Limited time", title: "End of Season Sale", text: "Up to 50% off on dresses and more.", cta_label: "Shop the sale", image: img("photo-1434389677669-e08b4cac3105", 1600, 800) },
  { eyebrow: "Just dropped", title: "The weekend edit", text: "Fresh prints and silhouettes, made to move with you.", cta_label: "Shop new in", image: img("photo-1515372039744-b8f02a3ae446", 1600, 800), category: "casual-dresses" },
];

async function main() {
  const owner = await PlatformUser.findOne({ where: { role: "platform_owner" }, order: [["id", "ASC"]] });
  if (!owner) throw new Error("No platform user found. Run scripts/create-platform-owner.js first.");
  const platformToken = signToken({ id: owner.id, role: owner.role, pv: passwordVersion(owner) }, AUDIENCES.PLATFORM, "1h");

  const call = async (method, path, { token, tenant, body } = {}) => {
    const headers = { "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (tenant) headers["X-Tenant"] = tenant;
    const res = await fetch(`${API}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${json.message || JSON.stringify(json)}`);
    return json;
  };

  const check = await call("POST", "/platform/tenants/check-slug", { token: platformToken, body: { slug: SLUG } }).catch(() => null);
  if (check && check.data && check.data.available === false) {
    console.log(`A shop with slug "${SLUG}" already exists — adding only missing home cards.`);
    const owner = await call("POST", "/auth/login", { tenant: SLUG, body: OWNER });
    await seedHomeCards((method, path, body) => call(method, path, { token: owner.data.token, tenant: SLUG, body }));
    done();
    return;
  }

  console.log("Creating the shop…");
  await call("POST", "/platform/tenants", {
    token: platformToken,
    body: {
      profile: { name: "Lumière Fashion", slug: SLUG, email: "hello@lumiere.example.com", phone: "+91 98450 67890", currency: "INR" },
      design: {
        layout_template: "fashion",
        theme: {
          primary: "#b76e79", primary_dark: "#8a4f58", tint: "#f6e3e5", soft: "#fcf5f6",
          background: "#fffafa", text: "#3a2a2d", header: "#ffffff", footer: "#2b2224",
        },
      },
      modules: [...DEFAULT_KEYS, "wishlist", "reviews", "discounts", "newsletter", "inventory"],
      owner: { name: "Lumière Owner", email: OWNER.username, mode: "password", password: OWNER.password },
      starter_content: false,
    },
  });

  const login = await call("POST", "/auth/login", { tenant: SLUG, body: OWNER });
  const token = login.data.token;
  const shop = (method, path, body) => call(method, path, { token, tenant: SLUG, body });
  const storeId = login.data.user?.store_id || (await shop("GET", "/stores")).data?.[0]?.id;

  console.log("Adding brands…");
  const brandIds = {};
  for (const [i, name] of BRANDS.entries()) {
    const res = await shop("POST", "/brands", { name, sort_order: i + 1 });
    brandIds[name] = res.data.id;
  }

  console.log("Adding categories…");
  const categoryIds = {};
  for (const [i, c] of CATEGORIES.entries()) {
    const parent = await shop("POST", "/categories", { name: c.name, slug: c.slug, image_url: img(c.image, 400, 400), sort_order: i + 1 });
    categoryIds[c.slug] = parent.data.id;
    for (const [j, [name, slug]] of c.children.entries()) {
      const child = await shop("POST", "/categories", { name, slug, parent_id: parent.data.id, sort_order: j + 1 });
      categoryIds[slug] = child.data.id;
    }
  }

  console.log("Adding products…");
  for (const [i, [name, cat, brand, price, mrp, image, description]] of PRODUCTS.entries()) {
    const product = await shop("POST", "/products", {
      name,
      sku: `LUM-${String(i + 1).padStart(3, "0")}`,
      category_id: categoryIds[cat],
      brand_id: brandIds[brand],
      brand,
      selling_price: price,
      mrp,
      purchase_price: Math.round(price * 0.6),
      tax_rate: 12,
      tax_included: 1,
      image_url: img(image),
      description,
    });
    if (storeId) {
      await shop("POST", "/inventory/adjust", {
        product_id: product.data.id,
        store_id: storeId,
        quantity_change: 20,
        movement_type: "adjustment",
        notes: "Opening stock for the fashion demo",
      });
    }
  }

  console.log("Adding banners and home cards…");
  for (const [i, b] of BANNERS.entries()) {
    await shop("POST", "/banners", {
      eyebrow: b.eyebrow, title: b.title, text: b.text, cta_label: b.cta_label, image_url: b.image,
      link_url: b.link_url || null, category_id: b.category ? categoryIds[b.category] : null, sort_order: i + 1,
    });
  }
  await seedHomeCards(shop);
  done();
}

function done() {
  console.log(`\nDone. Storefront: http://localhost:4300/?tenant=${SLUG}`);
  console.log(`Shop admin:  http://localhost:4200/t/${SLUG}/login  (${OWNER.username} / ${OWNER.password})`);
}

/** New-arrival tiles, size & returns strip and promo band (Home Sections); only missing cards are added. */
async function seedHomeCards(shop) {
  const tenant = await Tenant.findOne({ where: { slug: SLUG } });
  await ensureTemplateSections(tenant.id, tenant.layout_template);
  const existingCards = await HomeSectionItem.findAll({
    where: { tenant_id: tenant.id },
    attributes: ["section_key", "title"],
    raw: true,
  });
  const exists = (section, title) => existingCards.some((card) => card.section_key === section && card.title === title);
  const categories = (await shop("GET", "/categories")).data;
  const categoryId = (slug) => categories.find((c) => c.slug === slug)?.id ?? null;

  const tiles = [
    { eyebrow: "Up to 35% off", title: "Evening Edit", subtitle: "Gowns & cocktail dresses", image_url: img("photo-1551232864-3f0890e580d9", 700, 450), category_id: categoryId("evening-dresses") },
    { eyebrow: "Everyday staples", title: "Casual Dresses", subtitle: "Comfortable, breathable fabrics", image_url: img("photo-1469334031218-e382a71b716b", 700, 450), category_id: categoryId("casual-dresses") },
  ];
  for (const [i, t] of tiles.entries()) {
    if (!exists("deals", t.title)) await shop("POST", "/home-sections/deals/items", { ...t, sort_order: i + 1 });
  }
  const perks = [
    { icon: "bi-truck", title: "Free delivery", subtitle: "On orders above ₹999" },
    { icon: "bi-arrow-repeat", title: "Easy returns", subtitle: "7-day size exchange" },
    { icon: "bi-credit-card", title: "Secure payment", subtitle: "Cards, UPI and wallets" },
    { icon: "bi-award", title: "Quality checked", subtitle: "Every piece, hand inspected" },
  ];
  for (const [i, p] of perks.entries()) {
    if (!exists("perks", p.title)) await shop("POST", "/home-sections/perks/items", { ...p, sort_order: i + 1 });
  }
  const hot = await HomeSection.findOne({ where: { tenant_id: tenant.id, section_key: "hot_offers" } });
  // Only fill untouched template copy; do not overwrite an admin's promo band.
  if (!hot || (hot.title === "End of Season Sale" && !hot.image_url)) {
    await shop("PUT", "/home-sections/hot_offers", {
      eyebrow: "Limited time", title: "End of Season Sale", highlight: "Up to 50% OFF on dresses",
      cta_label: "Shop the sale", image_url: img("photo-1434389677669-e08b4cac3105", 900, 600), category_id: categoryId("dresses"),
    });
  }
}

main()
  .catch((err) => {
    console.error("Seed failed:", err.message);
    process.exitCode = 1;
  })
  .finally(() => sequelize.close());
