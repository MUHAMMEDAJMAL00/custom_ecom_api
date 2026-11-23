"use strict";

// Creates a demo beauty & skincare shop ("GlowSkin", slug glowskin) with the
// Cosmetics (classic) layout, categories, brands, products, banners and home cards.
//
// Usage: npm run seed:demo-cosmetics

require("dotenv").config();
const { Op } = require("sequelize");
const { PlatformUser, Tenant, HomeSectionItem, sequelize } = require("../database/index");
const { ensureTemplateSections } = require("../modules/homeSections/homeSections.service");
const { signToken, passwordVersion } = require("../utils/tokens");
const { AUDIENCES } = require("../config/constants");
const { DEFAULT_KEYS } = require("../modules/platform/modules/catalogue");

const API = process.env.API_URL || `http://localhost:${process.env.PORT || 5100}/api/v1`;
const SLUG = "glowskin";
if (process.env.NODE_ENV === "production" && !process.argv.includes("--force-demo")) {
  console.error("Refusing to seed in production. Pass --force-demo to override.");
  process.exit(1);
}

const OWNER = {
  username: "glowskin.owner@example.com",
  password: process.env.DEMO_OWNER_PASSWORD || `Demo-${require("crypto").randomBytes(9).toString("base64url")}`,
};

const img = (id, w = 800, h = 800) => `https://images.unsplash.com/${id}?w=${w}&h=${h}&q=80&auto=format&fit=crop`;

const BRANDS = ["GlowLab", "PureEssence", "DermaCure", "LuxeGlow", "NaturaCo", "SkinRitual"];

const CATEGORIES = [
  { name: "Skincare", slug: "skincare", image: "photo-1601049541289-9b1b7bbbfe19", children: [["Moisturisers", "moisturisers"], ["Serums", "serums"], ["Sunscreen", "sunscreen"]] },
  { name: "Makeup", slug: "makeup", image: "photo-1512496015851-a90fb38ba796", children: [["Lipstick", "lipstick"], ["Foundation", "foundation"], ["Eye Makeup", "eye-makeup"]] },
  { name: "Hair Care", slug: "hair-care", image: "photo-1527799820374-dcf8d9d4a388", children: [["Shampoo", "shampoo"], ["Conditioner", "conditioner"], ["Hair Masks", "hair-masks"]] },
  { name: "Fragrance", slug: "fragrance", image: "photo-1541643600914-78b084683601", children: [["Perfumes", "perfumes"], ["Body Mists", "body-mists"]] },
  { name: "Bath & Body", slug: "bath-body", image: "photo-1570194065650-d99fb4bedf0a", children: [["Body Wash", "body-wash"], ["Scrubs", "scrubs"]] },
  { name: "Tools & Devices", slug: "tools-devices", image: "photo-1596462502278-27bfdc403348", children: [] },
];

const PRODUCTS = [
  ["GlowLab Vitamin C Serum 30ml", "serums", "GlowLab", 699, 999, "photo-1620916566398-39f1143ab7be", "Brightening 15% Vitamin C with Niacinamide for even skin tone."],
  ["PureEssence Hyaluronic Acid Serum", "serums", "PureEssence", 549, 799, "photo-1620916566398-39f1143ab7be", "Lightweight 2% Hyaluronic Acid serum for deep hydration."],
  ["DermaCure SPF 50 Sunscreen 60ml", "sunscreen", "DermaCure", 399, 599, "photo-1601049541289-9b1b7bbbfe19", "Lightweight gel sunscreen, no white cast, water resistant."],
  ["GlowLab Daily Moisturiser 100ml", "moisturisers", "GlowLab", 449, 649, "photo-1601049541289-9b1b7bbbfe19", "Non-greasy moisturiser with Ceramides for all-day hydration."],
  ["LuxeGlow Retinol Night Cream", "moisturisers", "LuxeGlow", 899, 1299, "photo-1512496015851-a90fb38ba796", "0.1% Retinol cream for anti-ageing and skin renewal."],
  ["NaturaCo Matte Lipstick — Classic Red", "lipstick", "NaturaCo", 349, 499, "photo-1586495777744-4413f21062fa", "Long-stay matte formula, comfortable all-day wear."],
  ["LuxeGlow Liquid Lipstick Set (5 shades)", "lipstick", "LuxeGlow", 749, 999, "photo-1586495777744-4413f21062fa", "Five bestselling liquid lipsticks in a gift-ready set."],
  ["SkinRitual HD Foundation SPF 20", "foundation", "SkinRitual", 599, 849, "photo-1512496015851-a90fb38ba796", "Buildable coverage foundation with SPF20 and 24h wear."],
  ["GlowLab Eyeshadow Palette (12 shades)", "eye-makeup", "GlowLab", 849, 1199, "photo-1515688594390-b649af70d282", "Neutral and pop shades for everyday to evening looks."],
  ["PureEssence Waterproof Kajal", "eye-makeup", "PureEssence", 199, 299, "photo-1515688594390-b649af70d282", "Intense black kajal that lasts through long days."],
  ["NaturaCo Argan Oil Shampoo 400ml", "shampoo", "NaturaCo", 349, 499, "photo-1527799820374-dcf8d9d4a388", "Sulphate-free shampoo with Moroccan Argan Oil for shine."],
  ["DermaCure Anti-Dandruff Shampoo 200ml", "shampoo", "DermaCure", 299, 449, "photo-1527799820374-dcf8d9d4a388", "Clinically proven to reduce dandruff in 2 weeks."],
  ["GlowLab Deep Conditioning Mask 200ml", "hair-masks", "GlowLab", 499, 699, "photo-1527799820374-dcf8d9d4a388", "Protein-rich mask for damaged and colour-treated hair."],
  ["LuxeGlow Eau de Parfum 50ml", "perfumes", "LuxeGlow", 1499, 1999, "photo-1541643600914-78b084683601", "Floral-woody fragrance with 8-hour lasting power."],
  ["NaturaCo Floral Body Mist 200ml", "body-mists", "NaturaCo", 349, 499, "photo-1541643600914-78b084683601", "Light, refreshing mist with rose and jasmine notes."],
  ["SkinRitual Coffee Body Scrub 200g", "scrubs", "SkinRitual", 449, 649, "photo-1570194065650-d99fb4bedf0a", "Exfoliating coffee scrub that visibly smooths skin."],
  ["PureEssence Lavender Body Wash 300ml", "body-wash", "PureEssence", 299, 449, "photo-1570194065650-d99fb4bedf0a", "Calming lavender body wash with Aloe Vera."],
  ["GlowLab Facial Steamer", "tools-devices", "GlowLab", 1299, 1799, "photo-1596462502278-27bfdc403348", "Nano-ionic steamer for deep pore cleansing at home."],
  ["DermaCure LED Face Mask (7 colours)", "tools-devices", "DermaCure", 3499, 4999, "photo-1596462502278-27bfdc403348", "Clinical-grade LED therapy for acne, ageing and brightening."],
  ["LuxeGlow Rose Quartz Gua Sha", "tools-devices", "LuxeGlow", 599, 849, "photo-1596462502278-27bfdc403348", "Authentic rose quartz gua sha for facial lifting and lymph drainage."],
];

const BANNERS = [
  { eyebrow: "New Launch", title: "Vitamin C Glow Range", text: "Brighten, even out and protect with our new Vitamin C collection.", cta_label: "Shop Vitamin C", image: img("photo-1620916566398-39f1143ab7be", 1600, 800), category: "serums" },
  { eyebrow: "Best Sellers", title: "Your Skin, Perfected", text: "Clinically proven formulas loved by thousands.", cta_label: "Shop Skincare", image: img("photo-1601049541289-9b1b7bbbfe19", 1600, 800), category: "skincare" },
  { eyebrow: "Makeup Month", title: "Get the Look", text: "Bold or subtle — make up your world.", cta_label: "Shop Makeup", image: img("photo-1512496015851-a90fb38ba796", 1600, 800), category: "makeup" },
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
      profile: { name: "GlowSkin Beauty", slug: SLUG, email: "hello@glowskin.example.com", phone: "+91 98450 11223", currency: "INR" },
      design: {
        layout_template: "classic",
        theme: {
          primary: "#c0392b", primary_dark: "#7b241c", tint: "#fde8e6", soft: "#fff5f4",
          background: "#fffafa", text: "#2d1515", header: "#ffffff", footer: "#1a0808",
          banner: "linear-gradient(135deg,#c0392b,#8e1a1a)", button_shape: "pill",
        },
      },
      modules: [...DEFAULT_KEYS, "wishlist", "reviews", "discounts", "newsletter"],
      owner: { name: "GlowSkin Owner", email: OWNER.username, mode: "password", password: OWNER.password },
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
      name, sku: `GSK-${String(i + 1).padStart(3, "0")}`,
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
    { eyebrow: "Best Seller", title: "Serums", subtitle: "Vitamin C, Retinol & more", image_url: img("photo-1620916566398-39f1143ab7be", 700, 450), category_id: catId("serums") },
    { eyebrow: "New In", title: "Makeup", subtitle: "Lips, eyes & face", image_url: img("photo-1512496015851-a90fb38ba796", 700, 450), category_id: catId("makeup") },
  ];
  for (const [i, t] of tiles.entries()) await shop("POST", "/home-sections/deals/items", { ...t, sort_order: i + 1 });
  const perks = [
    { icon: "bi-truck", title: "Free delivery", subtitle: "On orders above ₹499" },
    { icon: "bi-patch-check-fill", title: "100% Genuine", subtitle: "Authentic brand products" },
    { icon: "bi-arrow-repeat", title: "Easy returns", subtitle: "7-day hassle-free returns" },
    { icon: "bi-headset", title: "Beauty experts", subtitle: "Chat with our skin advisors" },
  ];
  for (const [i, p] of perks.entries()) await shop("POST", "/home-sections/perks/items", { ...p, sort_order: i + 1 });
}

main()
  .catch((err) => { console.error("Seed failed:", err.message); process.exitCode = 1; })
  .finally(() => sequelize.close());
