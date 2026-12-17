"use strict";

// Adds sample brands, categories and products to an EXISTING shop, so a new shop's home
// sections (New Arrivals, Most Loved, Featured, Brands, Categories) have something to show.
// Only adds what is missing (matched by brand name, category slug and product SKU), so it is
// safe to run more than once. Banners, settings and home sections are not touched.
//
// Usage: node scripts/seed-sample-products.js <shop-slug> [--catalogue=fashion|beauty]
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

const FASHION_BRANDS = ["Studio Blanc", "Nuage", "Form+Function", "Linen & Co", "Monochrome", "Thread Theory"];

const FASHION_CATEGORIES = [
  { name: "Women", slug: "women", image: "photo-1445205170230-053b83016050" },
  { name: "Men", slug: "men", image: "photo-1507003211169-0a1dd7228f2d" },
  { name: "Accessories", slug: "accessories", image: "photo-1512436991641-6745cdb1723f" },
  { name: "Home Objects", slug: "home-objects", image: "photo-1484101403633-562f891dc89a" },
  { name: "New Arrivals", slug: "new-arrivals", image: "photo-1583744946564-b52ac1c389c8" },
];

// [name, category slug, brand, price, mrp, image id, description]
const FASHION_PRODUCTS = [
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

// Beauty & skincare (same products as the GlowSkin demo, scripts/seed-demo-cosmetics.js)
const BEAUTY_BRANDS = ["GlowLab", "PureEssence", "DermaCure", "LuxeGlow", "NaturaCo", "SkinRitual"];
const BEAUTY_CATEGORIES = [
  { name: "Skincare", slug: "skincare", image: "photo-1601049541289-9b1b7bbbfe19" },
  { name: "Moisturisers", slug: "moisturisers", parent: "skincare" },
  { name: "Serums", slug: "serums", parent: "skincare" },
  { name: "Sunscreen", slug: "sunscreen", parent: "skincare" },
  { name: "Makeup", slug: "makeup", image: "photo-1512496015851-a90fb38ba796" },
  { name: "Lipstick", slug: "lipstick", parent: "makeup" },
  { name: "Foundation", slug: "foundation", parent: "makeup" },
  { name: "Eye Makeup", slug: "eye-makeup", parent: "makeup" },
  { name: "Hair Care", slug: "hair-care", image: "photo-1527799820374-dcf8d9d4a388" },
  { name: "Shampoo", slug: "shampoo", parent: "hair-care" },
  { name: "Hair Masks", slug: "hair-masks", parent: "hair-care" },
  { name: "Fragrance", slug: "fragrance", image: "photo-1541643600914-78b084683601" },
  { name: "Perfumes", slug: "perfumes", parent: "fragrance" },
  { name: "Body Mists", slug: "body-mists", parent: "fragrance" },
  { name: "Bath & Body", slug: "bath-body", image: "photo-1570194065650-d99fb4bedf0a" },
  { name: "Body Wash", slug: "body-wash", parent: "bath-body" },
  { name: "Scrubs", slug: "scrubs", parent: "bath-body" },
  { name: "Tools & Devices", slug: "tools-devices", image: "photo-1596462502278-27bfdc403348" },
];
const BEAUTY_PRODUCTS = [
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

const CATALOGUES = {
  fashion: { brands: FASHION_BRANDS, categories: FASHION_CATEGORIES, products: FASHION_PRODUCTS, sku: "SMP" },
  beauty: { brands: BEAUTY_BRANDS, categories: BEAUTY_CATEGORIES, products: BEAUTY_PRODUCTS, sku: "BTY" },
};
const CATALOGUE_NAME = ((process.argv.find((a) => a.startsWith("--catalogue=")) || "--catalogue=fashion").split("=")[1] || "fashion").toLowerCase();
const CATALOGUE = CATALOGUES[CATALOGUE_NAME];
if (!CATALOGUE) { console.error(`Unknown --catalogue "${CATALOGUE_NAME}". Use: ${Object.keys(CATALOGUES).join(", ")}`); process.exit(1); }
const BRANDS = CATALOGUE.brands;
const CATEGORIES = CATALOGUE.categories;
const PRODUCTS = CATALOGUE.products;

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

  console.log(`Adding ${CATALOGUE_NAME} sample data to "${tenant.name}" (${SLUG})…`);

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
      if (!found.image_url && c.image) { await call("PUT", `/categories/${found.id}`, { name: found.name, image_url: img(c.image, 400, 400) }); photoCats++; }
      continue;
    }
    categoryIds[c.slug] = (await call("POST", "/categories", {
      name: c.name, slug: c.slug, sort_order: i + 1,
      ...(c.image ? { image_url: img(c.image, 400, 400) } : {}),
      ...(c.parent ? { parent_id: categoryIds[c.parent] } : {}),
    })).data.id;
    addedCats++;
  }

  let addedProducts = 0;
  for (const [i, [name, cat, brand, price, mrp, image, description]] of PRODUCTS.entries()) {
    const sku = `${CATALOGUE.sku}-${String(i + 1).padStart(3, "0")}`;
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
