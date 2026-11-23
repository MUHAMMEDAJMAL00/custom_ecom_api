"use strict";

// Creates a demo multi-category shop ("ShopWise", slug shopwise) with the
// Multi Banner layout, categories, brands, products, banners and home cards.
//
// Usage: npm run seed:demo-multi-banner

require("dotenv").config();
const { Op } = require("sequelize");
const { PlatformUser, Tenant, HomeSectionItem, sequelize } = require("../database/index");
const { ensureTemplateSections } = require("../modules/homeSections/homeSections.service");
const { signToken, passwordVersion } = require("../utils/tokens");
const { AUDIENCES } = require("../config/constants");
const { DEFAULT_KEYS } = require("../modules/platform/modules/catalogue");

const API = process.env.API_URL || `http://localhost:${process.env.PORT || 5100}/api/v1`;
const SLUG = "shopwise";
const ADDONS = ["promo_banners"];
if (process.env.NODE_ENV === "production" && !process.argv.includes("--force-demo")) {
  console.error("Refusing to seed in production. Pass --force-demo to override.");
  process.exit(1);
}

const OWNER = {
  username: "shopwise.owner@example.com",
  password: process.env.DEMO_OWNER_PASSWORD || `Demo-${require("crypto").randomBytes(9).toString("base64url")}`,
};

const img = (id, w = 800, h = 800) => `https://images.unsplash.com/${id}?w=${w}&h=${h}&q=80&auto=format&fit=crop`;

const BRANDS = ["TrendMart", "Vibe Store", "PrimePick", "EssentialCo", "UrbanEdge", "PureGoods"];

const CATEGORIES = [
  { name: "Men", slug: "men", image: "photo-1507003211169-0a1dd7228f2d", children: [["Shirts", "shirts"], ["Jeans", "jeans"], ["Footwear", "mens-footwear"]] },
  { name: "Women", slug: "women", image: "photo-1483985988355-763728e1935b", children: [["Tops & Tees", "tops"], ["Dresses", "dresses"], ["Footwear", "womens-footwear"]] },
  { name: "Kids", slug: "kids", image: "photo-1596461404969-9ae70f2830c1", children: [["Boys", "boys"], ["Girls", "girls"]] },
  { name: "Electronics", slug: "electronics", image: "photo-1498049794561-7780e7231661", children: [["Wearables", "wearables"], ["Accessories", "tech-accessories"]] },
  { name: "Home & Living", slug: "home", image: "photo-1555041469-a586c61ea9bc", children: [["Furnishing", "furnishing"], ["Kitchenware", "kitchenware"]] },
  { name: "Beauty", slug: "beauty", image: "photo-1512496015851-a90fb38ba796", children: [] },
];

const PRODUCTS = [
  ["TrendMart Oxford Shirt — Navy", "shirts", "TrendMart", 799, 1199, "photo-1596462502278-27bfdc403348", "Classic Oxford weave slim-fit shirt in navy blue."],
  ["UrbanEdge Slim Fit Chinos — Khaki", "jeans", "UrbanEdge", 999, 1499, "photo-1507003211169-0a1dd7228f2d", "Cotton-stretch chinos with flat front and button fly."],
  ["PrimePick Men's Leather Sneakers", "mens-footwear", "PrimePick", 1999, 2999, "photo-1542291026-7eec264c27ff", "Full-grain leather sneakers with gum sole, 5 colourways."],
  ["Vibe Store Floral Wrap Dress", "dresses", "Vibe Store", 1299, 1999, "photo-1445205170230-053b83016050", "Midi wrap dress in a tropical floral print."],
  ["TrendMart Women's Linen Top", "tops", "TrendMart", 699, 999, "photo-1483985988355-763728e1935b", "Relaxed linen top with puff sleeves in 4 colours."],
  ["EssentialCo Women's Ballet Flats", "womens-footwear", "EssentialCo", 1299, 1999, "photo-1483985988355-763728e1935b", "Cushioned leather-lined ballet flats in nude and black."],
  ["PureGoods Boys Cargo Shorts", "boys", "PureGoods", 499, 799, "photo-1596461404969-9ae70f2830c1", "Cotton cargo shorts with adjustable waist for ages 4–14."],
  ["Vibe Store Girls Frock — Pastel", "girls", "Vibe Store", 599, 899, "photo-1596461404969-9ae70f2830c1", "Smocked cotton frock with puff sleeves in pastel shades."],
  ["UrbanEdge Smartwatch SE", "wearables", "UrbanEdge", 3999, 5499, "photo-1546868871-7041f2a55e12", "1.4\" AMOLED watch with notifications and health tracking."],
  ["PrimePick Wireless Earbuds Lite", "wearables", "PrimePick", 1499, 2499, "photo-1606220588913-b3aacb4d2f46", "True wireless earbuds with 20h total battery."],
  ["EssentialCo Phone Stand & Wireless Charger", "tech-accessories", "EssentialCo", 1199, 1799, "photo-1498049794561-7780e7231661", "15W Qi wireless charger with adjustable phone stand."],
  ["TrendMart 3-Seater Sofa Cover", "furnishing", "TrendMart", 1299, 1899, "photo-1555041469-a586c61ea9bc", "Stretchable velvet sofa cover in 6 colour options."],
  ["PureGoods Copper Bottom Cookware Set", "kitchenware", "PureGoods", 2499, 3499, "photo-1556909114-f6e7ad7d3136", "5-piece copper-bottom induction-ready cookware set."],
  ["Vibe Store Vitamin C Brightening Serum", "beauty", "Vibe Store", 599, 899, "photo-1620916566398-39f1143ab7be", "15% stable Vitamin C serum for glowing skin."],
  ["EssentialCo Rose Water Face Mist 100ml", "beauty", "EssentialCo", 299, 499, "photo-1601049541289-9b1b7bbbfe19", "Hydrating rose water mist, alcohol-free and pH-balanced."],
];

const BANNERS = [
  { eyebrow: "New Season", title: "Shop the Look", text: "Fresh arrivals across men, women, kids and home — all in one place.", cta_label: "Browse All", image: img("photo-1483985988355-763728e1935b", 1600, 800), link_url: "/catalog" },
  { eyebrow: "Men's Edit", title: "Sharp Styles for Him", text: "Shirts, chinos, sneakers and more.", cta_label: "Shop Men", image: img("photo-1507003211169-0a1dd7228f2d", 1600, 800), category: "men" },
  { eyebrow: "Women's Drop", title: "Dresses & Tops", text: "New prints, fresh cuts — your next wardrobe staples.", cta_label: "Shop Women", image: img("photo-1445205170230-053b83016050", 1600, 800), category: "women" },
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
      profile: { name: "ShopWise", slug: SLUG, email: "hello@shopwise.example.com", phone: "+91 98450 66778", currency: "INR" },
      design: {
        layout_template: "default", // former multi-banner layout; its blocks are optional sections now
        theme: {
          primary: "#1565c0", primary_dark: "#0d47a1", tint: "#bbdefb", soft: "#e3f2fd",
          background: "#f4f8ff", text: "#0d1a2d", header: "#ffffff", footer: "#0d47a1",
          banner: "linear-gradient(135deg,#1976d2,#0d47a1)", button_shape: "rounded",
        },
      },
      modules: [...DEFAULT_KEYS, "wishlist", "reviews", "discounts", "newsletter", "inventory"],
      owner: { name: "ShopWise Owner", email: OWNER.username, mode: "password", password: OWNER.password },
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
      name, sku: `SWS-${String(i + 1).padStart(3, "0")}`,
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
  for (const key of ADDONS) await shop("PUT", `/home-sections/${key}`, { is_active: 1 });
  if (await HomeSectionItem.count({ where: { tenant_id: tenant.id } })) { console.log("Home cards already exist — skipped."); return; }
  const categories = (await shop("GET", "/categories")).data;
  const catId = (slug) => categories.find((c) => c.slug === slug)?.id ?? null;
  const tiles = [
    { eyebrow: "New Arrivals", title: "Men's Fashion", subtitle: "Shirts, trousers & sneakers", image_url: img("photo-1507003211169-0a1dd7228f2d", 700, 450), category_id: catId("men") },
    { eyebrow: "Top Picks", title: "Women's Fashion", subtitle: "Dresses, tops & more", image_url: img("photo-1483985988355-763728e1935b", 700, 450), category_id: catId("women") },
  ];
  for (const [i, t] of tiles.entries()) await shop("POST", "/home-sections/deals/items", { ...t, sort_order: i + 1 });
  const perks = [
    { icon: "bi-truck", title: "Free delivery", subtitle: "On orders above ₹599" },
    { icon: "bi-shield-check", title: "Authentic products", subtitle: "Direct from brands" },
    { icon: "bi-arrow-repeat", title: "15-day returns", subtitle: "Hassle-free returns" },
    { icon: "bi-headset", title: "Support 7 days", subtitle: "9 AM – 9 PM" },
  ];
  for (const [i, p] of perks.entries()) await shop("POST", "/home-sections/perks/items", { ...p, sort_order: i + 1 });
}

main()
  .catch((err) => { console.error("Seed failed:", err.message); process.exitCode = 1; })
  .finally(() => sequelize.close());
