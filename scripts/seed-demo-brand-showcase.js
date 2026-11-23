"use strict";

// Creates a demo premium brand-first shop ("Brand House", slug brandhouse) with the
// Brand Showcase layout, categories, brands, products, banners and home cards.
//
// Usage: npm run seed:demo-brand-showcase

require("dotenv").config();
const { Op } = require("sequelize");
const { PlatformUser, Tenant, HomeSectionItem, sequelize } = require("../database/index");
const { ensureTemplateSections } = require("../modules/homeSections/homeSections.service");
const { signToken, passwordVersion } = require("../utils/tokens");
const { AUDIENCES } = require("../config/constants");
const { DEFAULT_KEYS } = require("../modules/platform/modules/catalogue");

const API = process.env.API_URL || `http://localhost:${process.env.PORT || 5100}/api/v1`;
const SLUG = "brandhouse";
const ADDONS = ["brand_showcase"];
if (process.env.NODE_ENV === "production" && !process.argv.includes("--force-demo")) {
  console.error("Refusing to seed in production. Pass --force-demo to override.");
  process.exit(1);
}

const OWNER = {
  username: "brandhouse.owner@example.com",
  password: process.env.DEMO_OWNER_PASSWORD || `Demo-${require("crypto").randomBytes(9).toString("base64url")}`,
};

const img = (id, w = 800, h = 800) => `https://images.unsplash.com/${id}?w=${w}&h=${h}&q=80&auto=format&fit=crop`;

const BRANDS = ["Aurum", "Velvet Noir", "Meridian", "Apex Sport", "Lumis", "Château Blanc"];

const CATEGORIES = [
  { name: "Aurum Collection", slug: "aurum", image: "photo-1512436991641-6745cdb1723f", children: [["Aurum Watches", "aurum-watches"], ["Aurum Jewellery", "aurum-jewellery"]] },
  { name: "Velvet Noir", slug: "velvet-noir", image: "photo-1583744946564-b52ac1c389c8", children: [["Bags", "vn-bags"], ["Footwear", "vn-footwear"]] },
  { name: "Meridian", slug: "meridian", image: "photo-1507003211169-0a1dd7228f2d", children: [["Formal Wear", "meridian-formal"], ["Casual Wear", "meridian-casual"]] },
  { name: "Apex Sport", slug: "apex-sport", image: "photo-1534438327276-14e5300c3a48", children: [["Footwear", "apex-footwear"], ["Activewear", "apex-activewear"]] },
  { name: "Lumis Skincare", slug: "lumis", image: "photo-1601049541289-9b1b7bbbfe19", children: [["Serums", "lumis-serums"], ["Moisturisers", "lumis-moisturisers"]] },
  { name: "Château Blanc", slug: "chateau-blanc", image: "photo-1484101403633-562f891dc89a", children: [["Candles", "cb-candles"], ["Home Fragrance", "cb-fragrance"]] },
];

const PRODUCTS = [
  ["Aurum Gold Dial Automatic Watch", "aurum-watches", "Aurum", 42999, 55999, "photo-1512436991641-6745cdb1723f", "Swiss automatic movement, sapphire crystal glass, 50m water resistance."],
  ["Aurum Rose Gold Bangle Set (3 pcs)", "aurum-jewellery", "Aurum", 8999, 11999, "photo-1512436991641-6745cdb1723f", "18K rose gold plated stacking bangles, hypoallergenic."],
  ["Aurum Diamond-Cut Pendant Necklace", "aurum-jewellery", "Aurum", 5999, 7999, "photo-1512436991641-6745cdb1723f", "Sterling silver with 18K gold plating and CZ stone."],
  ["Velvet Noir Croc-Embossed Tote", "vn-bags", "Velvet Noir", 14999, 19999, "photo-1512436991641-6745cdb1723f", "Italian croc-embossed leather tote with suede lining."],
  ["Velvet Noir Block-Heel Ankle Boot", "vn-footwear", "Velvet Noir", 9999, 13999, "photo-1483985988355-763728e1935b", "Full-grain leather ankle boot with 7cm block heel."],
  ["Meridian Slim-Fit Wool Suit", "meridian-formal", "Meridian", 24999, 32999, "photo-1507003211169-0a1dd7228f2d", "2-button Italian wool blend suit in charcoal, fully canvassed."],
  ["Meridian Linen Casual Shirt — Ecru", "meridian-casual", "Meridian", 3999, 5499, "photo-1507003211169-0a1dd7228f2d", "Relaxed linen shirt with mother-of-pearl buttons."],
  ["Apex Sport Performance Running Shoes", "apex-footwear", "Apex Sport", 8999, 11999, "photo-1542291026-7eec264c27ff", "Carbon-plate midsole with responsive foam for marathon pace."],
  ["Apex Sport Compression Leggings", "apex-activewear", "Apex Sport", 2999, 3999, "photo-1534438327276-14e5300c3a48", "High-waist 7/8 leggings with 4-way stretch and phone pocket."],
  ["Apex Sport Zip-Up Performance Hoodie", "apex-activewear", "Apex Sport", 3999, 5499, "photo-1534438327276-14e5300c3a48", "Moisture-wicking hoodie with reflective piping for outdoor runs."],
  ["Lumis Bio-Retinol Serum 30ml", "lumis-serums", "Lumis", 3499, 4999, "photo-1620916566398-39f1143ab7be", "Encapsulated 0.3% retinol + bakuchiol for anti-ageing without irritation."],
  ["Lumis Ceramide Barrier Cream 50ml", "lumis-moisturisers", "Lumis", 2999, 3999, "photo-1601049541289-9b1b7bbbfe19", "Triple-ceramide formula that restores the skin barrier in 2 weeks."],
  ["Lumis Hyaluronic Acid Essence 100ml", "lumis-serums", "Lumis", 1999, 2799, "photo-1620916566398-39f1143ab7be", "5-molecular-weight HA essence for plumping and intense hydration."],
  ["Château Blanc Signature Candle — Vetiver", "cb-candles", "Château Blanc", 2499, 3299, "photo-1484101403633-562f891dc89a", "50-hour hand-poured coconut-soy wax candle in frosted glass."],
  ["Château Blanc Room Diffuser — White Tea", "cb-fragrance", "Château Blanc", 2999, 3999, "photo-1484101403633-562f891dc89a", "Reed diffuser with 150ml white tea and magnolia fragrance oil."],
];

const BANNERS = [
  { eyebrow: "Shop by Brand", title: "Premium Brands, One Destination", text: "Aurum, Velvet Noir, Meridian and more — the finest brands curated together.", cta_label: "Browse Brands", image: img("photo-1507003211169-0a1dd7228f2d", 1600, 800), link_url: "/catalog" },
  { eyebrow: "Aurum", title: "Fine Jewellery & Watches", text: "Handcrafted timepieces and 18K gold-plated jewellery.", cta_label: "Shop Aurum", image: img("photo-1512436991641-6745cdb1723f", 1600, 800), category: "aurum" },
  { eyebrow: "Lumis Skincare", title: "Clinically Proven Formulas", text: "Barrier-first skincare — retinol, ceramides and hyaluronic acid.", cta_label: "Shop Lumis", image: img("photo-1601049541289-9b1b7bbbfe19", 1600, 800), category: "lumis" },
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
      profile: { name: "Brand House", slug: SLUG, email: "hello@brandhouse.example.com", phone: "+91 98450 11988", currency: "INR" },
      design: {
        layout_template: "default", // former brand-showcase layout; its blocks are optional sections now
        theme: {
          primary: "#d4af37", primary_dark: "#a08020", tint: "#fdf6dd", soft: "#fffdf0",
          background: "#0d0d0d", text: "#f5f0e0", header: "#1a1a1a", footer: "#050505",
          banner: "linear-gradient(135deg,#2c2c2c,#1a1a1a)", button_shape: "square",
        },
      },
      modules: [...DEFAULT_KEYS, "wishlist", "reviews", "newsletter"],
      owner: { name: "Brand House Owner", email: OWNER.username, mode: "password", password: OWNER.password },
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
      name, sku: `BRH-${String(i + 1).padStart(3, "0")}`,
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
  for (const key of ADDONS) await shop("PUT", `/home-sections/${key}`, { is_active: 1 });
  if (await HomeSectionItem.count({ where: { tenant_id: tenant.id } })) { console.log("Home cards already exist — skipped."); return; }
  const categories = (await shop("GET", "/categories")).data;
  const catId = (slug) => categories.find((c) => c.slug === slug)?.id ?? null;
  const tiles = [
    { eyebrow: "Featured Brand", title: "Aurum", subtitle: "Fine watches & jewellery", image_url: img("photo-1512436991641-6745cdb1723f", 700, 450), category_id: catId("aurum") },
    { eyebrow: "New Season", title: "Meridian", subtitle: "Premium menswear", image_url: img("photo-1507003211169-0a1dd7228f2d", 700, 450), category_id: catId("meridian") },
  ];
  for (const [i, t] of tiles.entries()) await shop("POST", "/home-sections/deals/items", { ...t, sort_order: i + 1 });
  const perks = [
    { icon: "bi-gem", title: "Authentic brands", subtitle: "Official authorised retailer" },
    { icon: "bi-box-seam", title: "Luxury packaging", subtitle: "Gift-ready presentation" },
    { icon: "bi-arrow-repeat", title: "30-day returns", subtitle: "Hassle-free and insured" },
    { icon: "bi-headset", title: "Dedicated support", subtitle: "Personal shopping service" },
  ];
  for (const [i, p] of perks.entries()) await shop("POST", "/home-sections/perks/items", { ...p, sort_order: i + 1 });
}

main()
  .catch((err) => { console.error("Seed failed:", err.message); process.exitCode = 1; })
  .finally(() => sequelize.close());
