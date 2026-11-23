"use strict";

// Creates a demo curated minimal boutique ("The Label", slug thelabel) with the
// Minimal Store layout, categories, brands, products, banners and home cards.
//
// Usage: npm run seed:demo-minimal

require("dotenv").config();
const { Op } = require("sequelize");
const { PlatformUser, Tenant, HomeSectionItem, sequelize } = require("../database/index");
const { ensureTemplateSections } = require("../modules/homeSections/homeSections.service");
const { signToken, passwordVersion } = require("../utils/tokens");
const { AUDIENCES } = require("../config/constants");
const { DEFAULT_KEYS } = require("../modules/platform/modules/catalogue");

const API = process.env.API_URL || `http://localhost:${process.env.PORT || 5100}/api/v1`;
const SLUG = "thelabel";
if (process.env.NODE_ENV === "production" && !process.argv.includes("--force-demo")) {
  console.error("Refusing to seed in production. Pass --force-demo to override.");
  process.exit(1);
}

const OWNER = {
  username: "thelabel.owner@example.com",
  password: process.env.DEMO_OWNER_PASSWORD || `Demo-${require("crypto").randomBytes(9).toString("base64url")}`,
};

const img = (id, w = 800, h = 800) => `https://images.unsplash.com/${id}?w=${w}&h=${h}&q=80&auto=format&fit=crop`;

const BRANDS = ["Studio Blanc", "Nuage", "Form+Function", "Linen & Co", "Monochrome", "Thread Theory"];

const CATEGORIES = [
  { name: "Women", slug: "women", image: "photo-1445205170230-053b83016050", children: [["Basics", "women-basics"], ["Outerwear", "women-outerwear"], ["Trousers", "women-trousers"]] },
  { name: "Men", slug: "men", image: "photo-1507003211169-0a1dd7228f2d", children: [["Basics", "men-basics"], ["Outerwear", "men-outerwear"], ["Trousers", "men-trousers"]] },
  { name: "Accessories", slug: "accessories", image: "photo-1512436991641-6745cdb1723f", children: [["Bags", "bags"], ["Jewellery", "jewellery"], ["Hats & Scarves", "hats-scarves"]] },
  { name: "Home Objects", slug: "home-objects", image: "photo-1484101403633-562f891dc89a", children: [["Ceramics", "ceramics"], ["Candles & Scent", "candles"]] },
  { name: "New Arrivals", slug: "new-arrivals", image: "photo-1583744946564-b52ac1c389c8", children: [] },
];

const PRODUCTS = [
  ["Studio Blanc Oversized Linen Shirt — Ecru", "women-basics", "Studio Blanc", 2499, 3299, "photo-1583744946564-b52ac1c389c8", "100% washed linen in ecru. Relaxed, gender-neutral silhouette."],
  ["Nuage Ribbed Cotton Tank Set", "women-basics", "Nuage", 1799, 2499, "photo-1445205170230-053b83016050", "Slim-fit tank and shorts in organic ribbed jersey. Set of 2."],
  ["Linen & Co Wide Leg Trousers — Sand", "women-trousers", "Linen & Co", 2999, 3999, "photo-1445205170230-053b83016050", "High-waist wide leg trousers in sandstone linen blend."],
  ["Monochrome Wool Coat — Off White", "women-outerwear", "Monochrome", 8999, 11999, "photo-1583744946564-b52ac1c389c8", "Tailored single-breasted wool coat, mid-length."],
  ["Form+Function Oxford Button Down — White", "men-basics", "Form+Function", 1999, 2799, "photo-1507003211169-0a1dd7228f2d", "Classic white Oxford with a relaxed, unstructured shoulder."],
  ["Thread Theory Slim Chino — Slate", "men-trousers", "Thread Theory", 2499, 3299, "photo-1507003211169-0a1dd7228f2d", "Cotton-stretch slim chino in a cool slate grey."],
  ["Studio Blanc Men's Linen Blazer", "men-outerwear", "Studio Blanc", 5999, 7999, "photo-1507003211169-0a1dd7228f2d", "Unlined linen blazer in natural beige, perfect for warm-weather dressing."],
  ["Nuage Merino Crewneck — Charcoal", "men-basics", "Nuage", 3499, 4499, "photo-1507003211169-0a1dd7228f2d", "Extra-fine 17.5-micron merino crewneck. Naturally temperature-regulating."],
  ["Linen & Co Structured Tote Bag", "bags", "Linen & Co", 2999, 3999, "photo-1512436991641-6745cdb1723f", "Open-top tote in natural canvas with leather handles."],
  ["Monochrome Mini Leather Crossbody", "bags", "Monochrome", 3999, 5499, "photo-1512436991641-6745cdb1723f", "Pebble-grain leather crossbody with adjustable strap and gold hardware."],
  ["Form+Function Sterling Hoop Earrings", "jewellery", "Form+Function", 1499, 1999, "photo-1512436991641-6745cdb1723f", "Hand-polished sterling silver open hoops, 30mm diameter."],
  ["Thread Theory Cashmere Scarf", "hats-scarves", "Thread Theory", 2999, 4199, "photo-1512436991641-6745cdb1723f", "100% Grade A cashmere scarf in a soft 70×200cm throw size."],
  ["Studio Blanc Stoneware Mug Set (2 pcs)", "ceramics", "Studio Blanc", 1799, 2399, "photo-1484101403633-562f891dc89a", "Hand-thrown stoneware mugs in natural speckle glaze. 300ml each."],
  ["Nuage White Sage & Cedar Candle", "candles", "Nuage", 999, 1399, "photo-1484101403633-562f891dc89a", "50-hour soy wax candle with hand-poured white sage and cedar fragrance."],
  ["Linen & Co Waffle Throw Blanket", "new-arrivals", "Linen & Co", 2499, 3299, "photo-1555041469-a586c61ea9bc", "120×180cm cotton-waffle throw in four neutral colourways."],
];

const BANNERS = [
  { eyebrow: "New Season", title: "Less, But Better", text: "Timeless pieces built to last — curated for the considered wardrobe.", cta_label: "Explore Collection", image: img("photo-1583744946564-b52ac1c389c8", 1600, 800), link_url: "/catalog" },
  { eyebrow: "New Arrivals", title: "Women's Edit", text: "Linen shirts, wide-leg trousers and statement outerwear.", cta_label: "Shop Women", image: img("photo-1445205170230-053b83016050", 1600, 800), category: "women" },
  { eyebrow: "Home Objects", title: "Objects for Every Day", text: "Stoneware, candles and throws for a thoughtful home.", cta_label: "Shop Home", image: img("photo-1484101403633-562f891dc89a", 1600, 800), category: "home-objects" },
];

async function main() {
  const owner = await PlatformUser.findOne({ where: { role: "platform_owner" }, order: [["id", "ASC"]] });
  if (!owner) throw new Error("No platform user found.");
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

  const existing = await Tenant.findOne({ where: { slug: SLUG, status: { [Op.ne]: "deleted" } } });
  if (existing) {
    console.log(`Shop "${SLUG}" already exists — adding only missing home cards.`);
    const login = await call("POST", "/auth/login", { tenant: SLUG, body: OWNER });
    await seedHomeCards((m, p, b) => call(m, p, { token: login.data.token, tenant: SLUG, body: b }));
    done(); return;
  }

  console.log("Creating the shop…");
  await call("POST", "/platform/tenants", {
    token: platformToken,
    body: {
      profile: { name: "The Label", slug: SLUG, email: "hello@thelabel.example.com", phone: "+91 98450 12987", currency: "INR" },
      design: {
        layout_template: "minimal",
        theme: {
          primary: "#1a1a1a", primary_dark: "#000000", tint: "#f0ece4", soft: "#faf8f5",
          background: "#ffffff", text: "#1a1a1a", header: "#ffffff", footer: "#1a1a1a",
          banner: "linear-gradient(135deg,#2c2c2c,#1a1a1a)", button_shape: "square",
        },
      },
      modules: [...DEFAULT_KEYS, "wishlist", "reviews", "newsletter"],
      owner: { name: "The Label Owner", email: OWNER.username, mode: "password", password: OWNER.password },
      starter_content: false,
    },
  });

  const login = await call("POST", "/auth/login", { tenant: SLUG, body: OWNER });
  const token = login.data.token;
  const shop = (m, p, b) => call(m, p, { token, tenant: SLUG, body: b });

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
    await shop("POST", "/products", {
      name, sku: `LBL-${String(i + 1).padStart(3, "0")}`,
      category_id: categoryIds[cat], brand_id: brandIds[brand], brand,
      selling_price: price, mrp, purchase_price: Math.round(price * 0.6),
      tax_rate: 18, tax_included: 1, image_url: img(image), description,
    });
  }

  console.log("Adding banners and home cards…");
  for (const [i, b] of BANNERS.entries()) {
    await shop("POST", "/banners", {
      eyebrow: b.eyebrow, title: b.title, text: b.text, cta_label: b.cta_label,
      image_url: b.image, link_url: b.link_url || null,
      category_id: b.category ? categoryIds[b.category] : null, sort_order: i + 1,
    });
  }
  await seedHomeCards(shop);
  done();
}

function done() {
  console.log(`\nDone. Storefront: http://localhost:4300/?tenant=${SLUG}`);
  console.log(`Shop admin:  http://localhost:4200/t/${SLUG}/login  (${OWNER.username} / ${OWNER.password})`);
}

async function seedHomeCards(shop) {
  const tenant = await Tenant.findOne({ where: { slug: SLUG } });
  await ensureTemplateSections(tenant.id, tenant.layout_template);
  if (await HomeSectionItem.count({ where: { tenant_id: tenant.id } })) { console.log("Home cards already exist — skipped."); return; }
  const categories = (await shop("GET", "/categories")).data;
  const catId = (slug) => categories.find((c) => c.slug === slug)?.id ?? null;
  const tiles = [
    { eyebrow: "New Season", title: "Women", subtitle: "Linen, wool and cotton essentials", image_url: img("photo-1445205170230-053b83016050", 700, 450), category_id: catId("women") },
    { eyebrow: "New Season", title: "Men", subtitle: "Refined basics and outerwear", image_url: img("photo-1507003211169-0a1dd7228f2d", 700, 450), category_id: catId("men") },
  ];
  for (const [i, t] of tiles.entries()) await shop("POST", "/home-sections/deals/items", { ...t, sort_order: i + 1 });
  const perks = [
    { icon: "bi-box-seam", title: "Minimal packaging", subtitle: "Sustainable, plastic-free" },
    { icon: "bi-truck", title: "Free shipping", subtitle: "On all orders above ₹2,999" },
    { icon: "bi-arrow-repeat", title: "30-day returns", subtitle: "Return or exchange freely" },
    { icon: "bi-leaf", title: "Ethical sourcing", subtitle: "Fair trade certified" },
  ];
  for (const [i, p] of perks.entries()) await shop("POST", "/home-sections/perks/items", { ...p, sort_order: i + 1 });
}

main()
  .catch((err) => { console.error("Seed failed:", err.message); process.exitCode = 1; })
  .finally(() => sequelize.close());
