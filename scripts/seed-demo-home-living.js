"use strict";

// Creates a demo furniture & home décor shop ("Nesta Home", slug nesta) with the
// Home & Living layout, categories, brands, products, banners and home cards.
//
// Usage: npm run seed:demo-home-living

require("dotenv").config();
const { Op } = require("sequelize");
const { PlatformUser, Tenant, HomeSectionItem, sequelize } = require("../database/index");
const { ensureTemplateSections } = require("../modules/homeSections/homeSections.service");
const { signToken, passwordVersion } = require("../utils/tokens");
const { AUDIENCES } = require("../config/constants");
const { DEFAULT_KEYS } = require("../modules/platform/modules/catalogue");

const API = process.env.API_URL || `http://localhost:${process.env.PORT || 5100}/api/v1`;
const SLUG = "nesta";
if (process.env.NODE_ENV === "production" && !process.argv.includes("--force-demo")) {
  console.error("Refusing to seed in production. Pass --force-demo to override.");
  process.exit(1);
}

const OWNER = {
  username: "nesta.owner@example.com",
  password: process.env.DEMO_OWNER_PASSWORD || `Demo-${require("crypto").randomBytes(9).toString("base64url")}`,
};

const img = (id, w = 800, h = 800) => `https://images.unsplash.com/${id}?w=${w}&h=${h}&q=80&auto=format&fit=crop`;

const BRANDS = ["Nesta", "Woodcraft", "Urbanoak", "Maison", "Cozycraft", "Lumière Décor"];

const CATEGORIES = [
  { name: "Living Room", slug: "living-room", image: "photo-1555041469-a586c61ea9bc", children: [["Sofas & Couches", "sofas"], ["Coffee Tables", "coffee-tables"], ["TV Units", "tv-units"]] },
  { name: "Bedroom", slug: "bedroom", image: "photo-1588854337236-6889d631faa8", children: [["Beds & Frames", "beds"], ["Wardrobes", "wardrobes"], ["Mattresses", "mattresses"]] },
  { name: "Dining", slug: "dining", image: "photo-1556909114-f6e7ad7d3136", children: [["Dining Tables", "dining-tables"], ["Chairs", "dining-chairs"]] },
  { name: "Décor & Accessories", slug: "decor", image: "photo-1484101403633-562f891dc89a", children: [["Cushions & Throws", "cushions"], ["Wall Art", "wall-art"], ["Vases & Plants", "vases"]] },
  { name: "Lighting", slug: "lighting", image: "photo-1565814329452-e1efa11c5b89", children: [["Pendant Lights", "pendant-lights"], ["Table Lamps", "table-lamps"]] },
  { name: "Kitchen & Dining Accessories", slug: "kitchen", image: "photo-1556909114-f6e7ad7d3136", children: [] },
  { name: "Outdoor & Garden", slug: "outdoor", image: "photo-1600210492493-0946911123ea", children: [] },
];

const PRODUCTS = [
  ["Woodcraft 3-Seater Linen Sofa — Sage", "sofas", "Woodcraft", 24999, 32999, "photo-1555041469-a586c61ea9bc", "Scandinavian-style sofa with solid teak legs and removable linen covers."],
  ["Nesta L-Shape Sectional Sofa", "sofas", "Nesta", 44999, 58999, "photo-1555041469-a586c61ea9bc", "Spacious L-shaped sectional in premium fabric, with storage ottoman."],
  ["Urbanoak Walnut Coffee Table", "coffee-tables", "Urbanoak", 8999, 11999, "photo-1555041469-a586c61ea9bc", "Solid walnut coffee table with hairpin steel legs."],
  ["Maison Marble-Top Side Table", "coffee-tables", "Maison", 5499, 7499, "photo-1555041469-a586c61ea9bc", "White marble top on a brass-finished frame, adds instant elegance."],
  ["Nesta Floating TV Unit 180cm", "tv-units", "Nesta", 12999, 16999, "photo-1555041469-a586c61ea9bc", "Wall-mounted TV unit with cable management and matte finish."],
  ["Woodcraft King Bed with Storage — Walnut", "beds", "Woodcraft", 32999, 42999, "photo-1588854337236-6889d631faa8", "King-size bed with hydraulic storage in solid sheesham wood."],
  ["Urbanoak Platform Bed — Queen", "beds", "Urbanoak", 21999, 27999, "photo-1588854337236-6889d631faa8", "Low-profile platform bed with upholstered headboard."],
  ["Nesta 3-Door Wardrobe with Mirror", "wardrobes", "Nesta", 18999, 24999, "photo-1588854337236-6889d631faa8", "Sliding-door wardrobe with integrated full-length mirror."],
  ["Cozycraft Memory Foam Mattress — Queen", "mattresses", "Cozycraft", 15999, 21999, "photo-1588854337236-6889d631faa8", "7-inch memory foam mattress with cooling gel layer."],
  ["Maison Extendable Dining Table 4–8 Seater", "dining-tables", "Maison", 22999, 29999, "photo-1556909114-f6e7ad7d3136", "Extendable ceramic-top dining table for 4 to 8 people."],
  ["Woodcraft Solid Wood Dining Chairs (Set of 4)", "dining-chairs", "Woodcraft", 12999, 16999, "photo-1556909114-f6e7ad7d3136", "Handcrafted teak wood chairs with fabric cushion seats."],
  ["Lumière Décor Velvet Cushion Set (5 pcs)", "cushions", "Lumière Décor", 1999, 2799, "photo-1484101403633-562f891dc89a", "Five plush velvet cushions in a tonal colour palette."],
  ["Nesta Macramé Wall Hanging — 60cm", "wall-art", "Nesta", 1299, 1799, "photo-1484101403633-562f891dc89a", "Hand-knotted bohemian wall hanging, adds texture to any room."],
  ["Cozycraft Abstract Canvas Print (Set of 2)", "wall-art", "Cozycraft", 2499, 3299, "photo-1484101403633-562f891dc89a", "Gallery-wrapped canvas prints on kiln-dried pinewood stretchers."],
  ["Maison Ceramic Vase Set (3 pcs)", "vases", "Maison", 1499, 1999, "photo-1484101403633-562f891dc89a", "Three textured ceramic vases in earth tones, perfect for dried flowers."],
  ["Lumière Décor Rattan Pendant Light", "pendant-lights", "Lumière Décor", 3999, 5499, "photo-1565814329452-e1efa11c5b89", "Hand-woven rattan shade with E27 socket, warm ambient glow."],
  ["Urbanoak Industrial Pendant Light (Matte Black)", "pendant-lights", "Urbanoak", 2799, 3799, "photo-1565814329452-e1efa11c5b89", "Factory-style black metal shade for kitchens and dining areas."],
  ["Nesta Linen Touch Table Lamp", "table-lamps", "Nesta", 2199, 2999, "photo-1565814329452-e1efa11c5b89", "Ceramic base with a natural linen lampshade, warm 2700K light."],
  ["Cozycraft Bamboo Storage Basket (Set of 3)", "kitchen", "Cozycraft", 1299, 1799, "photo-1556909114-f6e7ad7d3136", "Stackable bamboo baskets for pantry, countertops or shelves."],
  ["Maison Teak Garden Bench 120cm", "outdoor", "Maison", 9999, 13999, "photo-1600210492493-0946911123ea", "FSC-certified teak bench with a natural oil finish, weather-resistant."],
];

const BANNERS = [
  { eyebrow: "New Season", title: "Elevate Your Living Space", text: "Fresh furniture and décor arrivals — crafted for comfort and style.", cta_label: "Shop Living Room", image: img("photo-1555041469-a586c61ea9bc", 1600, 800), category: "living-room" },
  { eyebrow: "Bedroom Edit", title: "Sleep Like Never Before", text: "Premium beds, mattresses and wardrobes for the bedroom of your dreams.", cta_label: "Shop Bedroom", image: img("photo-1588854337236-6889d631faa8", 1600, 800), category: "bedroom" },
  { eyebrow: "Décor Drop", title: "Style Every Corner", text: "Cushions, wall art, vases and more — small changes, big impact.", cta_label: "Shop Décor", image: img("photo-1484101403633-562f891dc89a", 1600, 800), category: "decor" },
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
      profile: { name: "Nesta Home", slug: SLUG, email: "hello@nesta.example.com", phone: "+91 98450 33445", currency: "INR" },
      design: {
        layout_template: "home-living",
        theme: {
          primary: "#7c5c3a", primary_dark: "#4e3821", tint: "#f0e6d6", soft: "#faf6f1",
          background: "#faf8f5", text: "#2d1f10", header: "#ffffff", footer: "#3b2a1a",
          banner: "linear-gradient(135deg,#8b6845,#5a3f28)", button_shape: "rounded",
        },
      },
      modules: [...DEFAULT_KEYS, "wishlist", "reviews", "discounts", "newsletter", "inventory"],
      owner: { name: "Nesta Owner", email: OWNER.username, mode: "password", password: OWNER.password },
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
      name, sku: `NST-${String(i + 1).padStart(3, "0")}`,
      category_id: categoryIds[cat], brand_id: brandIds[brand], brand,
      selling_price: price, mrp, purchase_price: Math.round(price * 0.65),
      tax_rate: 18, tax_included: 1, image_url: img(image), description,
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
    { eyebrow: "New Arrivals", title: "Living Room", subtitle: "Sofas, tables & TV units", image_url: img("photo-1555041469-a586c61ea9bc", 700, 450), category_id: catId("living-room") },
    { eyebrow: "New Season", title: "Décor & Accessories", subtitle: "Cushions, wall art & more", image_url: img("photo-1484101403633-562f891dc89a", 700, 450), category_id: catId("decor") },
  ];
  for (const [i, t] of tiles.entries()) await shop("POST", "/home-sections/deals/items", { ...t, sort_order: i + 1 });
  const perks = [
    { icon: "bi-truck", title: "Free delivery", subtitle: "On orders above ₹1,999" },
    { icon: "bi-shield-check", title: "Quality assured", subtitle: "Every piece inspected" },
    { icon: "bi-arrow-repeat", title: "30-day returns", subtitle: "No questions asked" },
    { icon: "bi-tools", title: "Free assembly", subtitle: "On orders above ₹9,999" },
  ];
  for (const [i, p] of perks.entries()) await shop("POST", "/home-sections/perks/items", { ...p, sort_order: i + 1 });
}

main()
  .catch((err) => { console.error("Seed failed:", err.message); process.exitCode = 1; })
  .finally(() => sequelize.close());
