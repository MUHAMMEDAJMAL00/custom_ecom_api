"use strict";

// Creates a demo general-purpose storefront ("StorePlus", slug storeplus) with the
// Default layout, categories, brands, products, banners and home cards.
//
// Usage: npm run seed:demo-default

require("dotenv").config();
const { Op } = require("sequelize");
const { PlatformUser, Tenant, HomeSectionItem, sequelize } = require("../database/index");
const { ensureTemplateSections } = require("../modules/homeSections/homeSections.service");
const { signToken, passwordVersion } = require("../utils/tokens");
const { AUDIENCES } = require("../config/constants");
const { DEFAULT_KEYS } = require("../modules/platform/modules/catalogue");

const API = process.env.API_URL || `http://localhost:${process.env.PORT || 5100}/api/v1`;
const SLUG = "storeplus";
if (process.env.NODE_ENV === "production" && !process.argv.includes("--force-demo")) {
  console.error("Refusing to seed in production. Pass --force-demo to override.");
  process.exit(1);
}

const OWNER = {
  username: "storeplus.owner@example.com",
  password: process.env.DEMO_OWNER_PASSWORD || `Demo-${require("crypto").randomBytes(9).toString("base64url")}`,
};

const img = (id, w = 800, h = 800) => `https://images.unsplash.com/${id}?w=${w}&h=${h}&q=80&auto=format&fit=crop`;

const BRANDS = ["BrandOne", "NovaPick", "EverydayPlus", "SelectCo", "FreshMart", "TopLine"];

const CATEGORIES = [
  { name: "Electronics", slug: "electronics", image: "photo-1498049794561-7780e7231661", children: [["Phones", "phones"], ["Laptops", "laptops"], ["Accessories", "accessories"]] },
  { name: "Fashion", slug: "fashion", image: "photo-1483985988355-763728e1935b", children: [["Men", "men"], ["Women", "women"], ["Kids", "kids"]] },
  { name: "Home & Living", slug: "home-living", image: "photo-1555041469-a586c61ea9bc", children: [["Furniture", "furniture"], ["Kitchenware", "kitchenware"]] },
  { name: "Sports", slug: "sports", image: "photo-1534438327276-14e5300c3a48", children: [] },
  { name: "Beauty & Wellness", slug: "beauty-wellness", image: "photo-1512496015851-a90fb38ba796", children: [["Skincare", "skincare"], ["Hair Care", "hair-care"]] },
  { name: "Groceries", slug: "groceries", image: "photo-1546630392-db5b1f04874a", children: [] },
];

const PRODUCTS = [
  ["BrandOne Smartphone 128GB — Midnight Blue", "phones", "BrandOne", 14999, 18999, "photo-1511707171634-5f897ff02aa9", "5G smartphone with 48MP triple camera and 5000mAh battery."],
  ["NovaPick Wireless Headphones Pro", "accessories", "NovaPick", 2499, 3999, "photo-1606220588913-b3aacb4d2f46", "Active noise cancellation, 30h battery, foldable design."],
  ["EverydayPlus 15\" Laptop Core i5", "laptops", "EverydayPlus", 44999, 55999, "photo-1588872657578-7efd1f1555ed", "Intel i5 11th Gen, 8GB RAM, 512GB SSD, full HD display."],
  ["SelectCo Slim Fit Oxford Shirt — White", "men", "SelectCo", 999, 1499, "photo-1507003211169-0a1dd7228f2d", "Classic white Oxford with slim cut and button-down collar."],
  ["FreshMart Women's Floral Midi Dress", "women", "FreshMart", 1299, 1999, "photo-1445205170230-053b83016050", "Printed floral midi dress in breathable cotton."],
  ["TopLine Kids Denim Jacket (Age 4–12)", "kids", "TopLine", 799, 1199, "photo-1596461404969-9ae70f2830c1", "Classic denim jacket with snap buttons for kids."],
  ["BrandOne Air Fryer 5L Digital", "kitchenware", "BrandOne", 5499, 7499, "photo-1556909114-f6e7ad7d3136", "1800W digital air fryer with touchscreen and 10 presets."],
  ["NovaPick 3-Seater Sofa — Grey Fabric", "furniture", "NovaPick", 22999, 30999, "photo-1555041469-a586c61ea9bc", "Scandinavian 3-seater sofa with solid oak legs and removable covers."],
  ["EverydayPlus Gym Resistance Band Set", "sports", "EverydayPlus", 599, 999, "photo-1534438327276-14e5300c3a48", "5 resistance bands from light to extra heavy, with carry bag."],
  ["SelectCo Running Shoes — Lightweight", "sports", "SelectCo", 2499, 3999, "photo-1542291026-7eec264c27ff", "Breathable mesh upper with responsive EVA midsole."],
  ["FreshMart Vitamin C Brightening Serum", "skincare", "FreshMart", 599, 899, "photo-1620916566398-39f1143ab7be", "15% stable Vitamin C serum for radiant, even skin tone."],
  ["TopLine Daily Moisturiser SPF 30", "skincare", "TopLine", 449, 699, "photo-1601049541289-9b1b7bbbfe19", "Lightweight moisturiser with broad spectrum SPF 30 protection."],
  ["BrandOne Argan Oil Shampoo 400ml", "hair-care", "BrandOne", 349, 499, "photo-1527799820374-dcf8d9d4a388", "Sulphate-free shampoo with Argan Oil for smooth, frizz-free hair."],
  ["NovaPick Organic Mixed Nuts 200g", "groceries", "NovaPick", 299, 399, "photo-1549611016-3a70d82b5040", "Almonds, cashews and walnuts, unsalted and lightly roasted."],
  ["EverydayPlus Cold-Press Juice 1L", "groceries", "EverydayPlus", 199, 249, "photo-1543362906-acfc16c67564", "No-added-sugar cold-pressed orange and ginger juice."],
];

const BANNERS = [
  { eyebrow: "Welcome to StorePlus", title: "Everything You Need", text: "Electronics, fashion, home, groceries and more — delivered to your door.", cta_label: "Start Shopping", image: img("photo-1498049794561-7780e7231661", 1600, 800), link_url: "/catalog" },
  { eyebrow: "New Arrivals", title: "Fresh Fashion for Every Season", text: "Men's, women's and kids' styles — updated weekly.", cta_label: "Shop Fashion", image: img("photo-1483985988355-763728e1935b", 1600, 800), category: "fashion" },
  { eyebrow: "Home Edit", title: "Upgrade Your Space", text: "Sofas, air fryers, lighting and more for your home.", cta_label: "Shop Home", image: img("photo-1555041469-a586c61ea9bc", 1600, 800), category: "home-living" },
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
      profile: { name: "StorePlus", slug: SLUG, email: "hello@storeplus.example.com", phone: "+91 98450 10203", currency: "INR" },
      design: {
        layout_template: "default",
        theme: {
          primary: "#1976d2", primary_dark: "#0d47a1", tint: "#bbdefb", soft: "#e3f2fd",
          background: "#f5f8ff", text: "#0d1a2d", header: "#ffffff", footer: "#0d47a1",
          banner: "linear-gradient(135deg,#1976d2,#0d47a1)", button_shape: "rounded",
        },
      },
      modules: [...DEFAULT_KEYS, "wishlist", "reviews", "discounts", "newsletter", "inventory"],
      owner: { name: "StorePlus Owner", email: OWNER.username, mode: "password", password: OWNER.password },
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
      name, sku: `SPL-${String(i + 1).padStart(3, "0")}`,
      category_id: categoryIds[cat], brand_id: brandIds[brand], brand,
      selling_price: price, mrp, purchase_price: Math.round(price * 0.65),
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
    { eyebrow: "Top Picks", title: "Electronics", subtitle: "Phones, laptops & accessories", image_url: img("photo-1498049794561-7780e7231661", 700, 450), category_id: catId("electronics") },
    { eyebrow: "New In", title: "Fashion", subtitle: "Men's, women's and kids", image_url: img("photo-1483985988355-763728e1935b", 700, 450), category_id: catId("fashion") },
  ];
  for (const [i, t] of tiles.entries()) await shop("POST", "/home-sections/deals/items", { ...t, sort_order: i + 1 });
  const perks = [
    { icon: "bi-truck", title: "Free delivery", subtitle: "On orders above ₹499" },
    { icon: "bi-shield-check", title: "100% Genuine", subtitle: "Authentic brand products" },
    { icon: "bi-arrow-repeat", title: "15-day returns", subtitle: "Hassle-free returns" },
    { icon: "bi-headset", title: "24/7 support", subtitle: "Always here to help" },
  ];
  for (const [i, p] of perks.entries()) await shop("POST", "/home-sections/perks/items", { ...p, sort_order: i + 1 });
}

main()
  .catch((err) => { console.error("Seed failed:", err.message); process.exitCode = 1; })
  .finally(() => sequelize.close());
