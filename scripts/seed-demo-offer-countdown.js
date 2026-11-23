"use strict";

// Creates a demo flash sale shop ("FlashDeals", slug flashdeals) with the
// Offer Countdown layout, categories, brands, products, banners and home cards.
//
// Usage: npm run seed:demo-offer-countdown

require("dotenv").config();
const { Op } = require("sequelize");
const { PlatformUser, Tenant, HomeSectionItem, sequelize } = require("../database/index");
const { ensureTemplateSections } = require("../modules/homeSections/homeSections.service");
const { signToken, passwordVersion } = require("../utils/tokens");
const { AUDIENCES } = require("../config/constants");
const { DEFAULT_KEYS } = require("../modules/platform/modules/catalogue");

const API = process.env.API_URL || `http://localhost:${process.env.PORT || 5100}/api/v1`;
const SLUG = "flashdeals";
const ADDONS = ["flash_sale"];
if (process.env.NODE_ENV === "production" && !process.argv.includes("--force-demo")) {
  console.error("Refusing to seed in production. Pass --force-demo to override.");
  process.exit(1);
}

const OWNER = {
  username: "flashdeals.owner@example.com",
  password: process.env.DEMO_OWNER_PASSWORD || `Demo-${require("crypto").randomBytes(9).toString("base64url")}`,
};

const img = (id, w = 800, h = 800) => `https://images.unsplash.com/${id}?w=${w}&h=${h}&q=80&auto=format&fit=crop`;

const BRANDS = ["Blaze", "TimedBuy", "RushCart", "PurpleTag", "NeonDeals", "SpeedShop"];

const CATEGORIES = [
  { name: "Flash Electronics", slug: "flash-electronics", image: "photo-1498049794561-7780e7231661", children: [["Phones", "flash-phones"], ["Gadgets", "flash-gadgets"], ["Audio", "flash-audio"]] },
  { name: "Flash Fashion", slug: "flash-fashion", image: "photo-1483985988355-763728e1935b", children: [["Men's Flash", "flash-men"], ["Women's Flash", "flash-women"]] },
  { name: "Flash Home", slug: "flash-home", image: "photo-1555041469-a586c61ea9bc", children: [["Kitchen Flash", "flash-kitchen"], ["Décor Flash", "flash-decor"]] },
  { name: "Flash Beauty", slug: "flash-beauty", image: "photo-1512496015851-a90fb38ba796", children: [] },
  { name: "Limited Time Bundles", slug: "bundles", image: "photo-1596461404969-9ae70f2830c1", children: [] },
];

const PRODUCTS = [
  ["Blaze Pro Wireless Earphones 65% Off", "flash-audio", "Blaze", 1299, 3699, "photo-1606220588913-b3aacb4d2f46", "Active noise cancellation, 32h battery. Flash price — 4h only!"],
  ["TimedBuy 20000mAh Power Bank", "flash-gadgets", "TimedBuy", 1499, 2999, "photo-1498049794561-7780e7231661", "Dual PD 65W power bank. 50% off for the next 2 hours."],
  ["RushCart Smart Band SE", "flash-phones", "RushCart", 999, 2499, "photo-1546868871-7041f2a55e12", "1.1\" AMOLED band with SpO2 and heart rate. Limited flash price."],
  ["PurpleTag Mini Bluetooth Speaker", "flash-audio", "PurpleTag", 799, 1799, "photo-1608043152269-423dbba4e7e1", "Pocket-size IPX7 waterproof speaker. Grab before stock runs out."],
  ["NeonDeals USB-C Hub 7-in-1", "flash-gadgets", "NeonDeals", 1499, 3499, "photo-1498049794561-7780e7231661", "HDMI 4K, 3×USB-A, SD, MicroSD, PD 100W. Flash sale price."],
  ["SpeedShop Men's Track Jacket", "flash-men", "SpeedShop", 999, 2499, "photo-1507003211169-0a1dd7228f2d", "Lightweight polyester track jacket in 3 neons. 60% off."],
  ["Blaze Women's Flare Jeans", "flash-women", "Blaze", 1299, 2999, "photo-1445205170230-053b83016050", "High-waist stretch flare jeans — flash price, today only."],
  ["TimedBuy Kitchen Chopper Pro", "flash-kitchen", "TimedBuy", 1799, 3999, "photo-1556909114-f6e7ad7d3136", "Multi-blade food chopper, dishwasher-safe. 55% off."],
  ["RushCart LED String Lights 10m", "flash-decor", "RushCart", 499, 999, "photo-1484101403633-562f891dc89a", "Warm white fairy lights on copper wire. Bundle 2 for ₹899."],
  ["PurpleTag Vitamin C Serum Flash", "flash-beauty", "PurpleTag", 399, 899, "photo-1620916566398-39f1143ab7be", "15% stable Vitamin C, 30ml. 55% off — today 11 PM only."],
  ["NeonDeals Lipstick Bundle (8 pcs)", "flash-beauty", "NeonDeals", 999, 1999, "photo-1586495777744-4413f21062fa", "8 bold matte shades. Flash bundle at half price."],
  ["SpeedShop Coffee Maker + Grinder Bundle", "bundles", "SpeedShop", 3999, 7999, "photo-1556909114-f6e7ad7d3136", "Drip coffee maker with 150g grinder. Limited 50 units."],
  ["Blaze Earbuds + Power Bank Bundle", "bundles", "Blaze", 2199, 4699, "photo-1606220588913-b3aacb4d2f46", "TWS earbuds + 10000mAh power bank. Flash bundle."],
  ["TimedBuy Skincare Starter Bundle", "bundles", "TimedBuy", 999, 1999, "photo-1601049541289-9b1b7bbbfe19", "Cleanser + serum + moisturiser + SPF. Limited flash price."],
  ["RushCart Yoga Mat + Resistance Bands", "bundles", "RushCart", 899, 1799, "photo-1534438327276-14e5300c3a48", "6mm non-slip mat + 5 resistance bands. Flash workout bundle."],
];

const BANNERS = [
  { eyebrow: "Flash Sale", title: "Deals Expire in Hours — Not Days", text: "Up to 65% off on electronics, fashion and home. Countdown running now.", cta_label: "Shop Flash Deals", image: img("photo-1498049794561-7780e7231661", 1600, 800), link_url: "/catalog" },
  { eyebrow: "Limited Time", title: "Electronics Flash — 4 Hours Left", text: "Earphones, power banks and gadgets at unbeatable prices.", cta_label: "Shop Electronics", image: img("photo-1606220588913-b3aacb4d2f46", 1600, 800), category: "flash-electronics" },
  { eyebrow: "Bundle Alert", title: "Combo Deals — Bigger Savings", text: "Curated flash bundles — buy more, save more, faster.", cta_label: "Shop Bundles", image: img("photo-1596461404969-9ae70f2830c1", 1600, 800), category: "bundles" },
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
      profile: { name: "FlashDeals", slug: SLUG, email: "hello@flashdeals.example.com", phone: "+91 98450 99887", currency: "INR" },
      design: {
        layout_template: "default", // former offer-countdown layout; its blocks are optional sections now
        theme: {
          primary: "#7b1fa2", primary_dark: "#4a0072", tint: "#e1bee7", soft: "#f3e5f5",
          background: "#1a0030", text: "#f0e6ff", header: "#2d0050", footer: "#10001a",
          banner: "linear-gradient(135deg,#7b1fa2,#d81b60)", button_shape: "square",
        },
      },
      modules: [...DEFAULT_KEYS, "wishlist", "discounts", "newsletter", "inventory"],
      owner: { name: "FlashDeals Owner", email: OWNER.username, mode: "password", password: OWNER.password },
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
      name, sku: `FLD-${String(i + 1).padStart(3, "0")}`,
      category_id: categoryIds[cat], brand_id: brandIds[brand], brand,
      selling_price: price, mrp, purchase_price: Math.round(price * 0.72),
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
    { eyebrow: "Ends Soon", title: "Flash Electronics", subtitle: "Earphones, gadgets & audio", image_url: img("photo-1498049794561-7780e7231661", 700, 450), category_id: catId("flash-electronics") },
    { eyebrow: "Bundle & Save", title: "Combo Deals", subtitle: "More savings, less time", image_url: img("photo-1596461404969-9ae70f2830c1", 700, 450), category_id: catId("bundles") },
  ];
  for (const [i, t] of tiles.entries()) await shop("POST", "/home-sections/deals/items", { ...t, sort_order: i + 1 });
  const perks = [
    { icon: "bi-stopwatch-fill", title: "Deals expire daily", subtitle: "New flash every 24 hours" },
    { icon: "bi-truck", title: "Express shipping", subtitle: "Dispatched same day" },
    { icon: "bi-arrow-repeat", title: "7-day returns", subtitle: "No questions asked" },
    { icon: "bi-shield-lock-fill", title: "Secure payments", subtitle: "PCI-DSS compliant" },
  ];
  for (const [i, p] of perks.entries()) await shop("POST", "/home-sections/perks/items", { ...p, sort_order: i + 1 });
}

main()
  .catch((err) => { console.error("Seed failed:", err.message); process.exitCode = 1; })
  .finally(() => sequelize.close());
