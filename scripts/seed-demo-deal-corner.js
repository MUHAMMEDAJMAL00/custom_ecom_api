"use strict";

// Creates a demo deals & clearance shop ("DealPulse", slug dealpulse) with the
// Deal Corner layout, categories, brands, products, banners and home cards.
//
// Usage: npm run seed:demo-deal-corner

require("dotenv").config();
const { Op } = require("sequelize");
const { PlatformUser, Tenant, HomeSectionItem, sequelize } = require("../database/index");
const { ensureTemplateSections } = require("../modules/homeSections/homeSections.service");
const { signToken, passwordVersion } = require("../utils/tokens");
const { AUDIENCES } = require("../config/constants");
const { DEFAULT_KEYS } = require("../modules/platform/modules/catalogue");

const API = process.env.API_URL || `http://localhost:${process.env.PORT || 5100}/api/v1`;
const SLUG = "dealpulse";
const ADDONS = ["deal_countdown"];
if (process.env.NODE_ENV === "production" && !process.argv.includes("--force-demo")) {
  console.error("Refusing to seed in production. Pass --force-demo to override.");
  process.exit(1);
}

const OWNER = {
  username: "dealpulse.owner@example.com",
  password: process.env.DEMO_OWNER_PASSWORD || `Demo-${require("crypto").randomBytes(9).toString("base64url")}`,
};

const img = (id, w = 800, h = 800) => `https://images.unsplash.com/${id}?w=${w}&h=${h}&q=80&auto=format&fit=crop`;

const BRANDS = ["HotDeals", "ValueBuy", "PulseCart", "NightSale", "LastCall", "StockClear"];

const CATEGORIES = [
  { name: "Deal of the Day", slug: "deal-of-day", image: "photo-1498049794561-7780e7231661", children: [["Tech Deals", "tech-deals"], ["Fashion Deals", "fashion-deals"]] },
  { name: "Hot Picks", slug: "hot-picks", image: "photo-1534438327276-14e5300c3a48", children: [["Under ₹499", "under-499"], ["Under ₹999", "under-999"]] },
  { name: "Weekend Special", slug: "weekend-special", image: "photo-1555041469-a586c61ea9bc", children: [] },
  { name: "Clearance", slug: "clearance", image: "photo-1512496015851-a90fb38ba796", children: [["Electronics Clearance", "electronics-clearance"], ["Fashion Clearance", "fashion-clearance"]] },
  { name: "Bundle Deals", slug: "bundle-deals", image: "photo-1596461404969-9ae70f2830c1", children: [] },
];

const PRODUCTS = [
  ["HotDeals TWS Earbuds — Deal of Day", "tech-deals", "HotDeals", 999, 2499, "photo-1606220588913-b3aacb4d2f46", "True wireless earbuds with 25h battery. Today only: ₹999."],
  ["ValueBuy Folding Umbrella 3-Pack", "under-499", "ValueBuy", 399, 799, "photo-1549611016-3a70d82b5040", "Compact auto-open umbrella. Buy 3 for the price of one."],
  ["PulseCart Running Shorts — 2 for 1", "fashion-deals", "PulseCart", 599, 1199, "photo-1534438327276-14e5300c3a48", "Quick-dry running shorts. Buy one get one free today."],
  ["NightSale Bluetooth Speaker — Hot Pick", "tech-deals", "NightSale", 1299, 2999, "photo-1608043152269-423dbba4e7e1", "360° waterproof speaker. Weekend special price."],
  ["LastCall Men's Formal Shoes", "fashion-clearance", "LastCall", 1499, 3999, "photo-1542291026-7eec264c27ff", "Oxford leather formal shoes in sizes 7–11. Last 20 pairs."],
  ["StockClear Non-Stick Pan 28cm", "electronics-clearance", "StockClear", 699, 1499, "photo-1556909114-f6e7ad7d3136", "Granite coated 28cm pan. Discontinued line, clearance price."],
  ["HotDeals Protein Shaker 700ml", "under-499", "HotDeals", 299, 599, "photo-1534438327276-14e5300c3a48", "BPA-free shaker bottle with wire whisk ball."],
  ["ValueBuy Mug Set (4 pcs)", "under-999", "ValueBuy", 799, 1599, "photo-1556909114-f6e7ad7d3136", "Ceramic mugs in pastel colours with metallic rims."],
  ["PulseCart Canvas Backpack — Clearance", "fashion-clearance", "PulseCart", 1299, 2999, "photo-1507003211169-0a1dd7228f2d", "16\" canvas backpack with laptop sleeve. Clearance stock."],
  ["NightSale LED Desk Lamp", "tech-deals", "NightSale", 899, 1799, "photo-1565814329452-e1efa11c5b89", "Eye-care LED lamp with 5 colour temp and USB charging port."],
  ["LastCall Perfume Gift Set", "bundle-deals", "LastCall", 1999, 3999, "photo-1541643600914-78b084683601", "Three 30ml EDP travel sprays in a gift box."],
  ["StockClear Yoga Block + Strap Bundle", "bundle-deals", "StockClear", 499, 999, "photo-1534438327276-14e5300c3a48", "EVA foam yoga block with 2m cotton stretching strap."],
  ["HotDeals Smart Plug 2-Pack", "tech-deals", "HotDeals", 799, 1599, "photo-1498049794561-7780e7231661", "Wi-Fi smart plug works with Alexa and Google Home."],
  ["ValueBuy Women's Pyjama Set", "fashion-deals", "ValueBuy", 699, 1299, "photo-1583744946564-b52ac1c389c8", "Cotton-modal pyjama top and trouser set in stripe prints."],
  ["PulseCart Weekend Home Kit", "weekend-special", "PulseCart", 2499, 4999, "photo-1555041469-a586c61ea9bc", "Bundle: cushions (2) + throw blanket + scented candle."],
];

const BANNERS = [
  { eyebrow: "Deal of the Day", title: "Grab It Before It's Gone", text: "Handpicked deals updated every 24 hours. Big savings, limited stock.", cta_label: "See Today's Deals", image: img("photo-1498049794561-7780e7231661", 1600, 800), category: "deal-of-day" },
  { eyebrow: "Weekend Special", title: "Home & Lifestyle Deals", text: "Cushions, throws, lamps — style your space for less.", cta_label: "Shop Weekend Deals", image: img("photo-1555041469-a586c61ea9bc", 1600, 800), category: "weekend-special" },
  { eyebrow: "Last Chance", title: "Clearance — Final Prices", text: "Stock won't last — snap up clearance lines before they're gone.", cta_label: "Shop Clearance", image: img("photo-1534438327276-14e5300c3a48", 1600, 800), category: "clearance" },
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
      profile: { name: "DealPulse", slug: SLUG, email: "hello@dealpulse.example.com", phone: "+91 98450 55443", currency: "INR" },
      design: {
        layout_template: "default", // former deal-corner layout; its blocks are optional sections now
        theme: {
          primary: "#e94560", primary_dark: "#c0254a", tint: "#fce4ec", soft: "#fff0f3",
          background: "#0f0f1a", text: "#f0f0ff", header: "#1a1a2e", footer: "#0a0a14",
          banner: "linear-gradient(135deg,#e94560,#c0254a)", button_shape: "square",
        },
      },
      modules: [...DEFAULT_KEYS, "wishlist", "discounts", "newsletter", "inventory"],
      owner: { name: "DealPulse Owner", email: OWNER.username, mode: "password", password: OWNER.password },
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
      name, sku: `DPL-${String(i + 1).padStart(3, "0")}`,
      category_id: categoryIds[cat], brand_id: brandIds[brand], brand,
      selling_price: price, mrp, purchase_price: Math.round(price * 0.7),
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
    { eyebrow: "Today Only", title: "Deal of the Day", subtitle: "Best prices, limited stock", image_url: img("photo-1498049794561-7780e7231661", 700, 450), category_id: catId("deal-of-day") },
    { eyebrow: "Grab Fast", title: "Hot Picks", subtitle: "Under ₹499 & ₹999", image_url: img("photo-1534438327276-14e5300c3a48", 700, 450), category_id: catId("hot-picks") },
  ];
  for (const [i, t] of tiles.entries()) await shop("POST", "/home-sections/deals/items", { ...t, sort_order: i + 1 });
  const perks = [
    { icon: "bi-lightning-fill", title: "New deals daily", subtitle: "Fresh drops at midnight" },
    { icon: "bi-truck", title: "Fast shipping", subtitle: "Dispatched within 24h" },
    { icon: "bi-arrow-repeat", title: "7-day returns", subtitle: "If you change your mind" },
    { icon: "bi-lock-fill", title: "Secure checkout", subtitle: "Your data is safe" },
  ];
  for (const [i, p] of perks.entries()) await shop("POST", "/home-sections/perks/items", { ...p, sort_order: i + 1 });
}

main()
  .catch((err) => { console.error("Seed failed:", err.message); process.exitCode = 1; })
  .finally(() => sequelize.close());
