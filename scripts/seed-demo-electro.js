"use strict";

// Creates a demo electronics & electrical shop ("Voltix Electronics", slug voltix) with the
// Electro layout, categories, brands, products, hero banners and home cards. Images come
// from Unsplash. Everything goes through the running API (npm run dev), exactly as the
// platform console and shop admin would do it.
//
// Usage: npm run seed:demo-electro            (API at http://localhost:5100 by default)
//        API_URL=http://host:port/api/v1 npm run seed:demo-electro
// Re-running is safe: for an existing "voltix" shop only missing home cards are added.

require("dotenv").config();
const { Op } = require("sequelize");
const { PlatformUser, Tenant, HomeSectionItem, sequelize } = require("../database/index");
const { ensureTemplateSections } = require("../modules/homeSections/homeSections.service");
const { signToken, passwordVersion } = require("../utils/tokens");
const { AUDIENCES } = require("../config/constants");
const { DEFAULT_KEYS } = require("../modules/platform/modules/catalogue");

const API = process.env.API_URL || `http://localhost:${process.env.PORT || 5100}/api/v1`;
const SLUG = "voltix";
if (process.env.NODE_ENV === "production" && !process.argv.includes("--force-demo")) {
  console.error("Refusing to seed a demo shop with NODE_ENV=production. Pass --force-demo to override.");
  process.exit(1);
}

// Provisioning marks a password-mode owner with must_change_password, so this is a first-login password only
const OWNER = {
  username: "voltix.owner@example.com",
  password: process.env.DEMO_OWNER_PASSWORD || `Demo-${require("crypto").randomBytes(9).toString("base64url")}`,
};

const img = (id, w = 800, h = 800) => `https://images.unsplash.com/${id}?w=${w}&h=${h}&q=80&auto=format&fit=crop`;

const BRANDS = ["Voltix", "Nexa", "Aurex Audio", "Lumora", "Zentra", "HomeWave"];

// Top-level categories (with children) — image ids verified on Unsplash
const CATEGORIES = [
  { name: "Mobiles & Tablets", slug: "mobiles-tablets", image: "photo-1511707171634-5f897ff02aa9", children: [["Smartphones", "smartphones"], ["Tablets", "tablets"]] },
  { name: "Laptops & Computers", slug: "laptops-computers", image: "photo-1517336714731-489689fd1ca8", children: [["Laptops", "laptops"], ["Monitors", "monitors"]] },
  { name: "Audio", slug: "audio", image: "photo-1505740420928-5e560c06d30e", children: [["Headphones", "headphones"], ["Earbuds", "earbuds"], ["Speakers", "speakers"]] },
  { name: "Wearables", slug: "wearables", image: "photo-1546868871-7041f2a55e12", children: [] },
  { name: "TV & Entertainment", slug: "tv-entertainment", image: "photo-1593359677879-a4bb92f829d1", children: [["Televisions", "televisions"], ["Gaming", "gaming"]] },
  { name: "Lighting", slug: "lighting", image: "photo-1513506003901-1e6a229e2d15", children: [] },
  { name: "Smart Home", slug: "smart-home", image: "photo-1558002038-1055907df827", children: [] },
  { name: "Home & Kitchen Appliances", slug: "kitchen-appliances", image: "photo-1556911220-bff31c812dba", children: [] },
  { name: "Electrical & Wiring", slug: "electrical-wiring", image: "photo-1621905251189-08b45d6a269e", children: [] },
];

// [name, category slug, brand, price, mrp, image id, description]
const PRODUCTS = [
  ["Voltix X12 5G Smartphone (8GB/128GB)", "smartphones", "Voltix", 18999, 24999, "photo-1511707171634-5f897ff02aa9", "6.6\" AMOLED display, 50 MP triple camera, 5000 mAh battery with 33W fast charging."],
  ["Nexa Pro Max 5G (12GB/256GB)", "smartphones", "Nexa", 54999, 64999, "photo-1610945415295-d9bbf067e59c", "Flagship performance, 200 MP camera system and a 120 Hz display."],
  ["Voltix Lite 4G Smartphone", "smartphones", "Voltix", 9999, 12999, "photo-1592899677977-9c10ca588bbd", "Everyday phone with a big battery, dual SIM and expandable storage."],
  ["Zentra Air 11\" Tablet (Wi-Fi, 128GB)", "tablets", "Zentra", 27999, 32999, "photo-1544244015-0df4b3ffc6b0", "11-inch 2K display, quad speakers and stylus support for notes and drawing."],
  ["Nexa Book 14 Laptop (i5, 16GB, 512GB SSD)", "laptops", "Nexa", 58990, 69990, "photo-1588872657578-7efd1f1555ed", "Thin and light 14\" laptop with an all-day battery and backlit keyboard."],
  ["Zentra Creator 16 Laptop (RTX, 32GB)", "laptops", "Zentra", 124990, 139990, "photo-1517336714731-489689fd1ca8", "16\" 165 Hz display and dedicated graphics for editing and gaming."],
  ["Nexa View 27\" 4K Monitor", "monitors", "Nexa", 24999, 31999, "photo-1527443224154-c4a3942d3acf", "27-inch 4K IPS panel, HDR10 and USB-C with 65W charging."],
  ["Aurex Studio Wireless Headphones", "headphones", "Aurex Audio", 7999, 11999, "photo-1505740420928-5e560c06d30e", "Active noise cancellation, 40-hour battery and plush memory-foam cushions."],
  ["Aurex Wood Edition Over-Ear Headphones", "headphones", "Aurex Audio", 12999, 15999, "photo-1546435770-a3e426bf472b", "Hi-res audio with walnut ear cups and a detachable braided cable."],
  ["Voltix Wired Studio Headphones", "headphones", "Voltix", 2499, 3499, "photo-1583394838336-acd977736f90", "Neutral studio sound, foldable design and a 3.5 mm/6.3 mm jack."],
  ["Aurex Buds Pro TWS Earbuds", "earbuds", "Aurex Audio", 4999, 7999, "photo-1606220588913-b3aacb4d2f46", "Noise-cancelling earbuds with wireless charging case and IPX5 rating."],
  ["Voltix Pods Lite Earbuds", "earbuds", "Voltix", 1799, 2999, "photo-1590658268037-6bf12165a8df", "Light, comfortable earbuds with touch controls and 24-hour playback."],
  ["Aurex Boom 40W Bluetooth Speaker", "speakers", "Aurex Audio", 5999, 8499, "photo-1608043152269-423dbba4e7e1", "Room-filling sound, deep bass and 18 hours of party time."],
  ["Voltix Bookshelf Speakers (Pair)", "speakers", "Voltix", 8999, 11999, "photo-1545454675-3531b543be5d", "Wooden bookshelf speakers with Bluetooth, optical and RCA inputs."],
  ["Voltix Fit Smartwatch Series 3", "wearables", "Voltix", 3999, 5999, "photo-1546868871-7041f2a55e12", "AMOLED display, heart-rate and SpO2 tracking, 10-day battery."],
  ["Nexa Watch Sport (GPS)", "wearables", "Nexa", 21999, 25999, "photo-1523275335684-37898b6baf30", "Built-in GPS, 100+ workout modes and water resistance to 50 m."],
  ["Zentra Classic Smartwatch", "wearables", "Zentra", 6999, 8999, "photo-1579586337278-3befd40fd17a", "Classic round dial with smart notifications and sleep tracking."],
  ["HomeWave 55\" 4K Smart LED TV", "televisions", "HomeWave", 38999, 52999, "photo-1593359677879-a4bb92f829d1", "55-inch 4K UHD, Dolby Audio and all your streaming apps built in."],
  ["HomeWave 43\" Full HD Smart TV", "televisions", "HomeWave", 21999, 27999, "photo-1593784991095-a205069470b6", "Full HD smart TV with screen mirroring and a slim bezel design."],
  ["Nexa Play 5 Gaming Console", "gaming", "Nexa", 49990, 54990, "photo-1606813907291-d86efa9b94db", "Next-gen console with ultra-fast SSD and 4K 120 fps gaming."],
  ["Voltix Pro Gaming Controller", "gaming", "Voltix", 3499, 4999, "photo-1592840496694-26d035b52b48", "Wireless controller with hall-effect sticks and programmable buttons."],
  ["Lumora Pendant Light (Matte Black)", "lighting", "Lumora", 1899, 2799, "photo-1513506003901-1e6a229e2d15", "Industrial-style pendant lamp for kitchens and dining tables, E27 holder."],
  ["Lumora Dome Ceiling Pendant (Grey)", "lighting", "Lumora", 2299, 3299, "photo-1565814329452-e1efa11c5b89", "Scandinavian dome pendant with adjustable cord length."],
  ["Lumora 9W LED Bulb (Pack of 6)", "lighting", "Lumora", 549, 899, "photo-1532007271951-c487760934ae", "Cool daylight LED bulbs, B22 base, saves up to 85% energy."],
  ["HomeWave Smart Door Lock", "smart-home", "HomeWave", 12999, 17999, "photo-1558002038-1055907df827", "Unlock with app, fingerprint, PIN or key; auto-lock and activity log."],
  ["HomeWave Smart Plug (Wi-Fi, 16A)", "smart-home", "HomeWave", 999, 1599, "photo-1558089687-f282ffcbc126", "Control appliances from your phone, set schedules and track energy use."],
  ["Voltix Espresso Coffee Machine", "kitchen-appliances", "Voltix", 15999, 19999, "photo-1556911220-bff31c812dba", "15-bar pump espresso machine with milk frother for café-style drinks."],
  ["HomeWave Stainless Steel Kettle 2L", "kitchen-appliances", "HomeWave", 1299, 1999, "photo-1594213114663-d94db9b17125", "Classic stainless steel kettle for gas and induction cooktops."],
  ["Voltix 4-Socket Extension Board with USB", "electrical-wiring", "Voltix", 899, 1299, "photo-1621905251189-08b45d6a269e", "Surge-protected extension board with 4 universal sockets and 2 USB ports, 3 m cord."],
  ["Voltix DIY Electronics Starter Kit", "electrical-wiring", "Voltix", 1749, 2299, "photo-1558346490-a72e53ae2d4f", "Microcontroller board, breadboard, jumper wires, sensors and LEDs for learning electronics."],
  ["Voltix Electrician Tool Kit (25 pcs)", "electrical-wiring", "Voltix", 2199, 2999, "photo-1581092921461-eab62e97a780", "Insulated screwdrivers, pliers, tester and wire stripper in a carry case."],
];

const BANNERS = [
  { eyebrow: "Mega Electronics Sale", title: "Up to 40% off on top tech", text: "Phones, laptops, TVs and audio from brands you trust.", cta_label: "Shop the sale", image: img("photo-1498049794561-7780e7231661", 1600, 800), link_url: "/catalog" },
  { eyebrow: "Big screen days", title: "4K Smart TVs from ₹21,999", text: "Bring the cinema home with HomeWave smart TVs.", cta_label: "Explore TVs", image: img("photo-1593359677879-a4bb92f829d1", 1600, 800), category: "tv-entertainment" },
  { eyebrow: "Game on", title: "Next-gen gaming is here", text: "Consoles, controllers and gear for every player.", cta_label: "Shop gaming", image: img("photo-1542751371-adc38448a05e", 1600, 800), category: "gaming" },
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

  const check = await call("POST", "/platform/tenants/check-slug", { token: platformToken, body: { slug: SLUG } }).catch(() => null);
  if (check && check.data && check.data.available === false) {
    console.log(`A shop with slug "${SLUG}" already exists — adding only missing home cards.`);
    const owner = await call("POST", "/auth/login", { tenant: SLUG, body: OWNER });
    await seedHomeCards((method, path, body) => call(method, path, { token: owner.data.token, tenant: SLUG, body }));
    done();
    return;
  }

  console.log("Creating the shop…");
  await call("POST", "/platform/tenants", {
    token: platformToken,
    body: {
      profile: { name: "Voltix Electronics", slug: SLUG, email: "hello@voltix.example.com", phone: "+91 98450 12345", currency: "INR" },
      design: {
        layout_template: "electro",
        theme: {
          primary: "#0b5ed7", primary_dark: "#0a2a66", tint: "#dbe8ff", soft: "#f2f6fd",
          background: "#f5f7fb", text: "#101828", header: "#ffffff", footer: "#0b1220",
        },
      },
      modules: [...DEFAULT_KEYS, "wishlist", "reviews", "discounts", "newsletter", "inventory"],
      owner: { name: "Voltix Owner", email: OWNER.username, mode: "password", password: OWNER.password },
      starter_content: false,
    },
  });

  const login = await call("POST", "/auth/login", { tenant: SLUG, body: OWNER });
  const token = login.data.token;
  const shop = (method, path, body) => call(method, path, { token, tenant: SLUG, body });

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
      name,
      sku: `VLX-${String(i + 1).padStart(3, "0")}`,
      category_id: categoryIds[cat],
      brand_id: brandIds[brand],
      brand,
      selling_price: price,
      mrp,
      purchase_price: Math.round(price * 0.72),
      tax_rate: 18,
      tax_included: 1,
      image_url: img(image),
      description,
    });
  }

  console.log("Adding banners and home cards…");
  for (const [i, b] of BANNERS.entries()) {
    await shop("POST", "/banners", {
      eyebrow: b.eyebrow, title: b.title, text: b.text, cta_label: b.cta_label, image_url: b.image,
      link_url: b.link_url || null, category_id: b.category ? categoryIds[b.category] : null, sort_order: i + 1,
    });
  }
  await seedHomeCards(shop);
  done();
}

function done() {
  console.log(`\nDone. Storefront: http://localhost:4300/?tenant=${SLUG}`);
  console.log(`Shop admin:  http://localhost:4200/t/${SLUG}/login  (${OWNER.username} / ${OWNER.password})`);
}

/** Promo tiles, service strip and promo band (Home Sections); skipped if cards exist. */
async function seedHomeCards(shop) {
  const tenant = await Tenant.findOne({ where: { slug: SLUG } });
  await ensureTemplateSections(tenant.id, tenant.layout_template);
  if (await HomeSectionItem.count({ where: { tenant_id: tenant.id } })) {
    console.log("Home cards already exist — skipped.");
    return;
  }
  const categories = (await shop("GET", "/categories")).data;
  const categoryId = (slug) => categories.find((c) => c.slug === slug)?.id ?? null;

  const tiles = [
    { eyebrow: "Up to 35% off", title: "Wireless Audio", subtitle: "Headphones, earbuds & speakers", image_url: img("photo-1505740420928-5e560c06d30e", 700, 450), category_id: categoryId("audio") },
    { eyebrow: "Light up for less", title: "LED Lighting", subtitle: "Bulbs, pendants & fittings", image_url: img("photo-1513506003901-1e6a229e2d15", 700, 450), category_id: categoryId("lighting") },
  ];
  for (const [i, t] of tiles.entries()) await shop("POST", "/home-sections/deals/items", { ...t, sort_order: i + 1 });
  const perks = [
    { icon: "bi-truck", title: "Free delivery", subtitle: "On orders above ₹999" },
    { icon: "bi-shield-check", title: "Genuine warranty", subtitle: "Brand warranty on every product" },
    { icon: "bi-arrow-repeat", title: "7-day replacement", subtitle: "Easy returns on defects" },
    { icon: "bi-headset", title: "Expert support", subtitle: "Talk to our tech advisors" },
  ];
  for (const [i, p] of perks.entries()) await shop("POST", "/home-sections/perks/items", { ...p, sort_order: i + 1 });
  await shop("PUT", "/home-sections/hot_offers", {
    eyebrow: "Upgrade your home", title: "Smart Home Week", highlight: "Up to 40% OFF on smart locks & plugs",
    cta_label: "Shop smart home", image_url: img("photo-1558002038-1055907df827", 900, 600), category_id: categoryId("smart-home"),
  });
}

main()
  .catch((err) => {
    console.error("Seed failed:", err.message);
    process.exitCode = 1;
  })
  .finally(() => sequelize.close());
