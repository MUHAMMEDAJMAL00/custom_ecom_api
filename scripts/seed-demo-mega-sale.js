"use strict";

// Creates a demo sale-focused shop ("DealZone", slug dealzone) with the
// Mega Sale layout, categories, brands, products, banners and home cards.
//
// Usage: npm run seed:demo-mega-sale

require("dotenv").config();
const { Op } = require("sequelize");
const { PlatformUser, Tenant, HomeSectionItem, sequelize } = require("../database/index");
const { ensureTemplateSections } = require("../modules/homeSections/homeSections.service");
const { signToken, passwordVersion } = require("../utils/tokens");
const { AUDIENCES } = require("../config/constants");
const { DEFAULT_KEYS } = require("../modules/platform/modules/catalogue");

const API = process.env.API_URL || `http://localhost:${process.env.PORT || 5100}/api/v1`;
const SLUG = "dealzone";
const ADDONS = ["sale_banner", "deal_countdown"];
if (process.env.NODE_ENV === "production" && !process.argv.includes("--force-demo")) {
  console.error("Refusing to seed in production. Pass --force-demo to override.");
  process.exit(1);
}

const OWNER = {
  username: "dealzone.owner@example.com",
  password: process.env.DEMO_OWNER_PASSWORD || `Demo-${require("crypto").randomBytes(9).toString("base64url")}`,
};

const img = (id, w = 800, h = 800) => `https://images.unsplash.com/${id}?w=${w}&h=${h}&q=80&auto=format&fit=crop`;

const BRANDS = ["FlashBuy", "MegaDeal", "QuickSave", "ClearOut", "BargainHub", "DiscountKing"];

const CATEGORIES = [
  { name: "Electronics Deals", slug: "electronics-deals", image: "photo-1498049794561-7780e7231661", children: [["Phones & Tablets", "phones-tablets"], ["Laptops & PCs", "laptops-pcs"], ["Audio", "audio-deals"]] },
  { name: "Fashion Sale", slug: "fashion-sale", image: "photo-1483985988355-763728e1935b", children: [["Men's Fashion", "mens-sale"], ["Women's Fashion", "womens-sale"]] },
  { name: "Home Clearance", slug: "home-clearance", image: "photo-1555041469-a586c61ea9bc", children: [["Furniture", "furniture-sale"], ["Kitchenware", "kitchenware-sale"]] },
  { name: "Sports & Outdoors", slug: "sports-sale", image: "photo-1534438327276-14e5300c3a48", children: [] },
  { name: "Beauty Blowout", slug: "beauty-sale", image: "photo-1512496015851-a90fb38ba796", children: [] },
  { name: "Toys & Games", slug: "toys-sale", image: "photo-1596461404969-9ae70f2830c1", children: [] },
];

const PRODUCTS = [
  ["FlashBuy Wireless Headphones 40% Off", "audio-deals", "FlashBuy", 1799, 2999, "photo-1606220588913-b3aacb4d2f46", "Over-ear wireless headphones with 30h battery. Was ₹2,999."],
  ["MegaDeal Smartwatch — Clearance", "phones-tablets", "MegaDeal", 2499, 4999, "photo-1546868871-7041f2a55e12", "1.4\" display, heart rate and 7-day battery. 50% off."],
  ["QuickSave 10000mAh Power Bank", "audio-deals", "QuickSave", 799, 1499, "photo-1608043152269-423dbba4e7e1", "Dual USB, 18W fast charge power bank. Grab it now."],
  ["FlashBuy USB-C Charging Cable 3-Pack", "phones-tablets", "FlashBuy", 299, 599, "photo-1498049794561-7780e7231661", "Braided 2m USB-C cables, 60W fast charge support."],
  ["MegaDeal 15.6\" Laptop Sale", "laptops-pcs", "MegaDeal", 29999, 44999, "photo-1588872657578-7efd1f1555ed", "Intel i5, 8GB RAM, 256GB SSD. Limited stock."],
  ["BargainHub Men's Running Shoes — Sale", "mens-sale", "BargainHub", 999, 2499, "photo-1542291026-7eec264c27ff", "Lightweight running shoes in 3 colourways. Clearance price."],
  ["DiscountKing Women's Hoodie 60% Off", "womens-sale", "DiscountKing", 599, 1499, "photo-1583744946564-b52ac1c389c8", "Fleece-lined pullover hoodie in pastel shades."],
  ["ClearOut Dinner Set 24-piece", "kitchenware-sale", "ClearOut", 1999, 3999, "photo-1556909114-f6e7ad7d3136", "Bone china dinner set for 6, in a classic floral pattern."],
  ["FlashBuy Yoga Mat + Block Combo", "sports-sale", "FlashBuy", 899, 1799, "photo-1534438327276-14e5300c3a48", "6mm non-slip mat bundled with EVA foam block."],
  ["MegaDeal Nonstick Pan Set (3 pcs)", "kitchenware-sale", "MegaDeal", 1499, 2999, "photo-1556909114-f6e7ad7d3136", "Granite-coated pans — 20cm, 24cm and 28cm."],
  ["BargainHub Coffee Table — End of Line", "furniture-sale", "BargainHub", 3999, 7999, "photo-1555041469-a586c61ea9bc", "Walnut veneer coffee table with hairpin steel legs."],
  ["QuickSave Skincare Starter Kit", "beauty-sale", "QuickSave", 999, 1999, "photo-1601049541289-9b1b7bbbfe19", "5-piece routine kit: cleanser, toner, serum, moisturiser, SPF."],
  ["DiscountKing Lipstick Mega Pack (10 pcs)", "beauty-sale", "DiscountKing", 749, 1499, "photo-1586495777744-4413f21062fa", "10 bold matte lipstick shades at a bundle price."],
  ["ClearOut Kids RC Car — Stock Clear", "toys-sale", "ClearOut", 1299, 2599, "photo-1596461404969-9ae70f2830c1", "1:18 scale remote control car with 2.4GHz controller."],
  ["FlashBuy Board Game Bundle (3 games)", "toys-sale", "FlashBuy", 1499, 2999, "photo-1596461404969-9ae70f2830c1", "Three family board games in a gift-ready bundle."],
];

const BANNERS = [
  { eyebrow: "Mega Sale", title: "Up to 70% Off Sitewide", text: "Limited time deals across electronics, fashion, home and more.", cta_label: "Shop All Deals", image: img("photo-1498049794561-7780e7231661", 1600, 800), link_url: "/catalog" },
  { eyebrow: "Flash Sale", title: "Electronics: Ends Tonight", text: "Headphones, laptops, power banks — massive markdowns.", cta_label: "Shop Electronics", image: img("photo-1606220588913-b3aacb4d2f46", 1600, 800), category: "electronics-deals" },
  { eyebrow: "Fashion Blowout", title: "60% off Men's & Women's", text: "Clear-out prices on shoes, hoodies and more.", cta_label: "Shop Fashion", image: img("photo-1483985988355-763728e1935b", 1600, 800), category: "fashion-sale" },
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
      profile: { name: "DealZone", slug: SLUG, email: "hello@dealzone.example.com", phone: "+91 98450 44556", currency: "INR" },
      design: {
        layout_template: "default", // former mega-sale layout; its blocks are optional sections now
        theme: {
          primary: "#c0392b", primary_dark: "#922b21", tint: "#fde8e6", soft: "#fff5f4",
          background: "#fff9f9", text: "#1a0000", header: "#c0392b", footer: "#7b241c",
          banner: "linear-gradient(135deg,#e74c3c,#c0392b)", button_shape: "square",
        },
      },
      modules: [...DEFAULT_KEYS, "wishlist", "discounts", "newsletter", "inventory"],
      owner: { name: "DealZone Owner", email: OWNER.username, mode: "password", password: OWNER.password },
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
      name, sku: `DZN-${String(i + 1).padStart(3, "0")}`,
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
    { eyebrow: "Up to 70% Off", title: "Electronics", subtitle: "Headphones, laptops & gadgets", image_url: img("photo-1498049794561-7780e7231661", 700, 450), category_id: catId("electronics-deals") },
    { eyebrow: "Big Savings", title: "Fashion Sale", subtitle: "Men's and women's clearance", image_url: img("photo-1483985988355-763728e1935b", 700, 450), category_id: catId("fashion-sale") },
  ];
  for (const [i, t] of tiles.entries()) await shop("POST", "/home-sections/deals/items", { ...t, sort_order: i + 1 });
  const perks = [
    { icon: "bi-lightning-charge-fill", title: "Flash deals daily", subtitle: "New drops every 24 hours" },
    { icon: "bi-truck", title: "Free shipping", subtitle: "On orders above ₹499" },
    { icon: "bi-arrow-repeat", title: "30-day returns", subtitle: "No questions asked" },
    { icon: "bi-shield-check", title: "Secure checkout", subtitle: "256-bit SSL encryption" },
  ];
  for (const [i, p] of perks.entries()) await shop("POST", "/home-sections/perks/items", { ...p, sort_order: i + 1 });
}

main()
  .catch((err) => { console.error("Seed failed:", err.message); process.exitCode = 1; })
  .finally(() => sequelize.close());
