"use strict";

// Adds sample brands, categories and products to an EXISTING shop, so a new shop's home
// sections (New Arrivals, Most Loved, Featured, Brands, Categories) have something to show.
// Only adds what is missing (matched by brand name, category slug and product SKU), so it is
// safe to run more than once. Banners, settings and home sections are not touched.
//
// Usage: node scripts/seed-sample-products.js <shop-slug>
//        npm run seed:sample-products -- <shop-slug>

require("dotenv").config();
const { Op } = require("sequelize");
const { Tenant, Role, User, Brand, Category, Product, sequelize } = require("../database/index");
const { signToken, passwordVersion } = require("../utils/tokens");
const { AUDIENCES } = require("../config/constants");

const API = process.env.API_URL || `http://localhost:${process.env.PORT || 5100}/api/v1`;
const SLUG = process.argv[2];
if (!SLUG) { console.error("Usage: node scripts/seed-sample-products.js <shop-slug>"); process.exit(1); }
if (process.env.NODE_ENV === "production" && !process.argv.includes("--force-demo")) {
  console.error("Refusing to add sample data in production. Pass --force-demo to override.");
  process.exit(1);
}

const img = (id, w = 800, h = 800) => `https://images.unsplash.com/${id}?w=${w}&h=${h}&q=80&auto=format&fit=crop`;

const BRANDS = ["Studio Blanc", "Nuage", "Form+Function", "Linen & Co", "Monochrome", "Thread Theory"];

const CATEGORIES = [
  { name: "Women", slug: "women", image: "photo-1445205170230-053b83016050" },
  { name: "Men", slug: "men", image: "photo-1507003211169-0a1dd7228f2d" },
  { name: "Accessories", slug: "accessories", image: "photo-1512436991641-6745cdb1723f" },
  { name: "Home Objects", slug: "home-objects", image: "photo-1484101403633-562f891dc89a" },
  { name: "New Arrivals", slug: "new-arrivals", image: "photo-1583744946564-b52ac1c389c8" },
];

// [name, category slug, brand, price, mrp, image id, description]
const PRODUCTS = [
  ["Oversized Linen Shirt — Ecru", "women", "Studio Blanc", 2499, 3299, "photo-1583744946564-b52ac1c389c8", "100% washed linen in ecru. Relaxed, gender-neutral fit."],
  ["Ribbed Cotton Tank Set", "women", "Nuage", 1799, 2499, "photo-1445205170230-053b83016050", "Tank and shorts in organic ribbed jersey. Set of 2."],
  ["Wide Leg Trousers — Sand", "women", "Linen & Co", 2999, 3999, "photo-1594633312681-425c7b97ccd1", "High-waist wide leg trousers in a sandstone linen blend."],
  ["Wool Coat — Off White", "women", "Monochrome", 8999, 11999, "photo-1539533018447-63fcce2678e3", "Tailored single-breasted wool coat, mid-length."],
  ["Oxford Button Down — White", "men", "Form+Function", 1999, 2799, "photo-1602810318383-e386cc2a3ccf", "Classic white Oxford with a relaxed shoulder."],
  ["Slim Chino — Slate", "men", "Thread Theory", 2499, 3299, "photo-1473966968600-fa801b869a1a", "Cotton-stretch slim chino in a cool slate grey."],
  ["Linen Blazer — Natural", "men", "Studio Blanc", 5999, 7999, "photo-1507003211169-0a1dd7228f2d", "Unlined linen blazer for warm-weather dressing."],
  ["Merino Crewneck — Charcoal", "men", "Nuage", 3499, 4499, "photo-1620799140408-edc6dcb6d633", "Extra-fine merino crewneck, naturally temperature-regulating."],
  ["Structured Canvas Tote", "accessories", "Linen & Co", 2999, 3999, "photo-1590874103328-eac38a683ce7", "Open-top tote in natural canvas with leather handles."],
  ["Mini Leather Crossbody", "accessories", "Monochrome", 3999, 5499, "photo-1548036328-c9fa89d128fa", "Pebble-grain leather crossbody with gold hardware."],
  ["Sterling Hoop Earrings", "accessories", "Form+Function", 1499, 1999, "photo-1535632066927-ab7c9ab60908", "Hand-polished sterling silver open hoops, 30mm."],
  ["Cashmere Scarf", "accessories", "Thread Theory", 2999, 4199, "photo-1520903920243-00d872a2d1c9", "Grade A cashmere scarf, 70×200cm."],
  ["Stoneware Mug Set (2 pcs)", "home-objects", "Studio Blanc", 1799, 2399, "photo-1514228742587-6b1558fcca3d", "Hand-thrown stoneware mugs in a speckle glaze, 300ml."],
  ["White Sage & Cedar Candle", "home-objects", "Nuage", 999, 1399, "photo-1602874801007-bd458bb1b8b6", "50-hour soy candle, hand-poured."],
  ["Waffle Throw Blanket", "new-arrivals", "Linen & Co", 2499, 3299, "photo-1555041469-a586c61ea9bc", "120×180cm cotton-waffle throw in a neutral tone."],
  ["Ceramic Vase — Bone", "new-arrivals", "Monochrome", 1599, 2199, "photo-1578500494198-246f612d3b3d", "Matte ceramic vase with a hand-finished rim."],
];

async function main() {
  const tenant = await Tenant.findOne({ where: { slug: SLUG, status: { [Op.ne]: "deleted" } }, raw: true });
  if (!tenant) throw new Error(`No active shop with slug "${SLUG}".`);
  const role = await Role.findOne({ where: { tenant_id: tenant.id, name: "owner" } });
  const owner = role && (await User.findOne({ where: { tenant_id: tenant.id, role_id: role.id, is_active: 1 } }));
  if (!owner) throw new Error(`Shop "${SLUG}" has no active owner.`);
  // Local tool: act as the shop owner through the normal API (same validation as the admin)
  const token = signToken({
    id: owner.id, tenant_id: tenant.id, name: owner.name, username: owner.username,
    role: "owner", role_id: role.id, store_id: owner.store_id, pv: passwordVersion(owner),
  }, AUDIENCES.STAFF, "1h");

  const call = async (method, path, body) => {
    const res = await fetch(`${API}${path}`, {
      method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "X-Tenant": SLUG },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${json.message || JSON.stringify(json)}`);
    return json;
  };

  console.log(`Adding sample data to "${tenant.name}" (${SLUG})…`);

  const brandIds = {};
  let addedBrands = 0;
  for (const [i, name] of BRANDS.entries()) {
    const found = await Brand.findOne({ where: { tenant_id: tenant.id, name }, raw: true });
    if (found) { brandIds[name] = found.id; continue; }
    brandIds[name] = (await call("POST", "/brands", { name, sort_order: i + 1 })).data.id;
    addedBrands++;
  }

  const categoryIds = {};
  let addedCats = 0, photoCats = 0;
  for (const [i, c] of CATEGORIES.entries()) {
    const found = await Category.findOne({ where: { tenant_id: tenant.id, slug: c.slug }, raw: true });
    if (found) {
      categoryIds[c.slug] = found.id;
      // A starter category without a photo gets one, so its card is not blank
      if (!found.image_url) { await call("PUT", `/categories/${found.id}`, { name: found.name, image_url: img(c.image, 400, 400) }); photoCats++; }
      continue;
    }
    categoryIds[c.slug] = (await call("POST", "/categories", { name: c.name, slug: c.slug, image_url: img(c.image, 400, 400), sort_order: i + 1 })).data.id;
    addedCats++;
  }

  let addedProducts = 0;
  for (const [i, [name, cat, brand, price, mrp, image, description]] of PRODUCTS.entries()) {
    const sku = `SMP-${String(i + 1).padStart(3, "0")}`;
    if (await Product.findOne({ where: { tenant_id: tenant.id, sku }, raw: true })) continue;
    await call("POST", "/products", {
      name, sku, category_id: categoryIds[cat], brand_id: brandIds[brand], brand,
      selling_price: price, mrp, purchase_price: Math.round(price * 0.6),
      tax_rate: 18, tax_included: 1, image_url: img(image), description,
    });
    addedProducts++;
  }

  console.log(`Brands added: ${addedBrands} · Categories added: ${addedCats} (photo added to ${photoCats} existing) · Products added: ${addedProducts}`);
  console.log(`Storefront: http://localhost:4300/?tenant=${SLUG}`);
}

main()
  .catch((err) => { console.error(err.message); process.exitCode = 1; })
  .finally(() => sequelize.close());
