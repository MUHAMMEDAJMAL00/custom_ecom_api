"use strict";

// Creates a demo grocery & fresh produce shop ("FreshBasket", slug freshbasket) with the
// Grocery Store layout, categories, brands, products, banners and home cards.
//
// Usage: npm run seed:demo-grocery

require("dotenv").config();
const { Op } = require("sequelize");
const { PlatformUser, Tenant, HomeSectionItem, sequelize } = require("../database/index");
const { ensureTemplateSections } = require("../modules/homeSections/homeSections.service");
const { signToken, passwordVersion } = require("../utils/tokens");
const { AUDIENCES } = require("../config/constants");
const { DEFAULT_KEYS } = require("../modules/platform/modules/catalogue");

const API = process.env.API_URL || `http://localhost:${process.env.PORT || 5100}/api/v1`;
const SLUG = "freshbasket";
if (process.env.NODE_ENV === "production" && !process.argv.includes("--force-demo")) {
  console.error("Refusing to seed in production. Pass --force-demo to override.");
  process.exit(1);
}

const OWNER = {
  username: "freshbasket.owner@example.com",
  password: process.env.DEMO_OWNER_PASSWORD || `Demo-${require("crypto").randomBytes(9).toString("base64url")}`,
};

const img = (id, w = 800, h = 800) => `https://images.unsplash.com/${id}?w=${w}&h=${h}&q=80&auto=format&fit=crop`;

const BRANDS = ["FarmFresh", "OrganicVally", "Dairy Best", "BakersDelight", "NaturePure", "GreenHarvest"];

const CATEGORIES = [
  { name: "Fruits", slug: "fruits", image: "photo-1546630392-db5b1f04874a", children: [["Citrus Fruits", "citrus"], ["Tropical Fruits", "tropical"], ["Berries", "berries"]] },
  { name: "Vegetables", slug: "vegetables", image: "photo-1540420773420-3366772f4999", children: [["Leafy Greens", "leafy-greens"], ["Root Vegetables", "root-vegetables"], ["Exotic Vegetables", "exotic-veg"]] },
  { name: "Dairy & Eggs", slug: "dairy-eggs", image: "photo-1550583724-b2692b85b150", children: [["Milk & Cream", "milk-cream"], ["Cheese", "cheese"], ["Eggs", "eggs"]] },
  { name: "Bakery", slug: "bakery", image: "photo-1509440159596-0249088772ff", children: [["Breads", "breads"], ["Cakes & Pastries", "cakes"]] },
  { name: "Beverages", slug: "beverages", image: "photo-1543362906-acfc16c67564", children: [["Juices", "juices"], ["Cold Drinks", "cold-drinks"]] },
  { name: "Pantry", slug: "pantry", image: "photo-1534483509719-3feaee7c30da", children: [["Rice & Grains", "rice-grains"], ["Oils & Condiments", "oils"]] },
  { name: "Snacks", slug: "snacks", image: "photo-1549611016-3a70d82b5040", children: [] },
  { name: "Frozen Foods", slug: "frozen", image: "photo-1540420773420-3366772f4999", children: [] },
];

const PRODUCTS = [
  ["Seedless Green Grapes 500g", "tropical", "FarmFresh", 89, 119, "photo-1546630392-db5b1f04874a", "Crisp, sweet seedless grapes — great for snacking and salads."],
  ["Navel Oranges 1kg", "citrus", "FarmFresh", 79, 109, "photo-1546630392-db5b1f04874a", "Juicy navel oranges rich in Vitamin C, perfect for fresh juice."],
  ["Strawberries 200g", "berries", "GreenHarvest", 149, 199, "photo-1546630392-db5b1f04874a", "Fresh, hand-picked strawberries — sweet and aromatic."],
  ["Baby Spinach 200g", "leafy-greens", "NaturePure", 59, 89, "photo-1540420773420-3366772f4999", "Pre-washed tender baby spinach leaves, ready to eat."],
  ["Cherry Tomatoes 250g", "exotic-veg", "GreenHarvest", 69, 99, "photo-1540420773420-3366772f4999", "Sweet and tangy cherry tomatoes in a resealable punnet."],
  ["Carrots 1kg", "root-vegetables", "FarmFresh", 49, 69, "photo-1540420773420-3366772f4999", "Fresh farm carrots, great for cooking and juicing."],
  ["Full Cream Milk 1L", "milk-cream", "Dairy Best", 69, 89, "photo-1550583724-b2692b85b150", "Pasteurised full cream milk, rich and creamy."],
  ["Natural Yogurt 400g", "milk-cream", "Dairy Best", 79, 99, "photo-1550583724-b2692b85b150", "Thick set natural yogurt with live active cultures."],
  ["Cheddar Cheese Block 200g", "cheese", "Dairy Best", 229, 299, "photo-1550583724-b2692b85b150", "Mature cheddar with a sharp, nutty flavour."],
  ["Free Range Eggs (Pack of 12)", "eggs", "NaturePure", 149, 189, "photo-1550583724-b2692b85b150", "Free range eggs from hens raised on a vegetarian feed."],
  ["Whole Wheat Bread 400g", "breads", "BakersDelight", 55, 79, "photo-1509440159596-0249088772ff", "Soft whole wheat sandwich bread, freshly baked daily."],
  ["Sourdough Loaf 500g", "breads", "BakersDelight", 149, 199, "photo-1509440159596-0249088772ff", "Long-fermented sourdough with a crisp crust and chewy crumb."],
  ["Blueberry Muffins (4 pcs)", "cakes", "BakersDelight", 199, 249, "photo-1509440159596-0249088772ff", "Moist blueberry muffins with a streusel topping."],
  ["Cold-Pressed Apple Juice 1L", "juices", "NaturePure", 199, 249, "photo-1543362906-acfc16c67564", "No added sugar cold-pressed apple juice."],
  ["Basmati Rice 5kg", "rice-grains", "GreenHarvest", 449, 599, "photo-1534483509719-3feaee7c30da", "Aged long-grain basmati rice with natural aroma."],
  ["Extra Virgin Olive Oil 500ml", "oils", "NaturePure", 599, 799, "photo-1534483509719-3feaee7c30da", "Cold-pressed extra virgin olive oil from Rajasthan."],
  ["Mixed Nuts Pack 200g", "snacks", "OrganicVally", 299, 399, "photo-1549611016-3a70d82b5040", "Almonds, cashews and walnuts, unsalted and roasted."],
  ["Corn Tortilla Chips 150g", "snacks", "FarmFresh", 99, 139, "photo-1549611016-3a70d82b5040", "Lightly salted baked tortilla chips, great with dips."],
  ["Frozen Mixed Berries 500g", "frozen", "GreenHarvest", 249, 329, "photo-1546630392-db5b1f04874a", "IQF mixed berries - blueberry, strawberry and raspberry."],
  ["Frozen Peas 500g", "frozen", "FarmFresh", 89, 119, "photo-1540420773420-3366772f4999", "Quick-frozen garden peas, retaining freshness and nutrients."],
];

const BANNERS = [
  { eyebrow: "Farm to Doorstep", title: "Fresh Produce Daily", text: "Fruits and vegetables sourced from local farms, delivered in 2 hours.", cta_label: "Shop Fresh", image: img("photo-1546630392-db5b1f04874a", 1600, 800), category: "fruits" },
  { eyebrow: "Morning Essentials", title: "Dairy & Eggs Every Day", text: "Fresh milk, cheese, yogurt and eggs delivered before 9 AM.", cta_label: "Shop Dairy", image: img("photo-1550583724-b2692b85b150", 1600, 800), category: "dairy-eggs" },
  { eyebrow: "Freshly Baked", title: "Artisan Bakery Collection", text: "Breads and pastries baked fresh every morning.", cta_label: "Shop Bakery", image: img("photo-1509440159596-0249088772ff", 1600, 800), category: "bakery" },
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
      profile: { name: "FreshBasket", slug: SLUG, email: "hello@freshbasket.example.com", phone: "+91 98450 55667", currency: "INR" },
      design: {
        layout_template: "grocery",
        theme: {
          primary: "#2e7d32", primary_dark: "#1b5e20", tint: "#c8e6c9", soft: "#f1f8f1",
          background: "#f5faf5", text: "#1a2e1a", header: "#ffffff", footer: "#1b5e20",
          banner: "linear-gradient(135deg,#388e3c,#1b5e20)", button_shape: "rounded",
        },
      },
      modules: [...DEFAULT_KEYS, "wishlist", "discounts", "newsletter", "inventory"],
      owner: { name: "FreshBasket Owner", email: OWNER.username, mode: "password", password: OWNER.password },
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
      name, sku: `FBK-${String(i + 1).padStart(3, "0")}`,
      category_id: categoryIds[cat], brand_id: brandIds[brand], brand,
      selling_price: price, mrp, purchase_price: Math.round(price * 0.7),
      tax_rate: 0, tax_included: 1, image_url: img(image), description,
    });
  }

  console.log("Adding banners and home cards…");
  for (const [i, b] of BANNERS.entries()) {
    await shop("POST", "/banners", {
      eyebrow: b.eyebrow, title: b.title, text: b.text, cta_label: b.cta_label,
      image_url: b.image, category_id: b.category ? categoryIds[b.category] : null, sort_order: i + 1,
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
    { eyebrow: "Daily Fresh", title: "Vegetables", subtitle: "Leafy greens & farm picks", image_url: img("photo-1540420773420-3366772f4999", 700, 450), category_id: catId("vegetables") },
    { eyebrow: "Morning Essentials", title: "Dairy & Eggs", subtitle: "Milk, cheese & more", image_url: img("photo-1550583724-b2692b85b150", 700, 450), category_id: catId("dairy-eggs") },
  ];
  for (const [i, t] of tiles.entries()) await shop("POST", "/home-sections/deals/items", { ...t, sort_order: i + 1 });
  const perks = [
    { icon: "bi-clock", title: "2-hour delivery", subtitle: "Fresh to your doorstep" },
    { icon: "bi-leaf", title: "100% Fresh", subtitle: "Farm-sourced daily" },
    { icon: "bi-arrow-repeat", title: "Easy returns", subtitle: "Not fresh? We refund" },
    { icon: "bi-headset", title: "24/7 support", subtitle: "Always here to help" },
  ];
  for (const [i, p] of perks.entries()) await shop("POST", "/home-sections/perks/items", { ...p, sort_order: i + 1 });
}

main()
  .catch((err) => { console.error("Seed failed:", err.message); process.exitCode = 1; })
  .finally(() => sequelize.close());
