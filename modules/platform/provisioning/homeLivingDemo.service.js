"use strict";

// Starter demo catalogue for the Home & Living layout. New shops that ask for starter
// content get the same kind of home page as the "Nesta Home" demo shop: 7 departments
// (with children), 6 brands, 20 products, 3 hero banners and stock for every product.
// Everything is created per tenant; no row is shared between shops.

const { Category, Brand, Banner, Product, ProductInventory, Store } = require("../../../database/index");
const productService = require("../../products/products.service");

const img = (id, w = 800, h = 800) =>
  `https://images.unsplash.com/${id}?w=${w}&h=${h}&q=80&auto=format&fit=crop`;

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
  { eyebrow: "Transform Your Space", title: "Make Your Home", text: "Up to 50% OFF on Home & Living Essentials", cta_label: "Shop Home", image: img("photo-1583847268964-b28dc8f51f92", 1600, 800), category: "living-room" },
  { eyebrow: "Bedroom Edit", title: "Sleep Like Never Before", text: "Premium beds, mattresses and wardrobes for the bedroom of your dreams.", cta_label: "Shop Bedroom", image: img("photo-1588854337236-6889d631faa8", 1600, 800), category: "bedroom" },
  { eyebrow: "Décor Drop", title: "Style Every Corner", text: "Cushions, wall art, vases and more — small changes, big impact.", cta_label: "Shop Décor", image: img("photo-1484101403633-562f891dc89a", 1600, 800), category: "decor" },
];

const slugify = (name) => name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

// Exact demo signatures, used to recognise starter rows created before is_demo existed.
// A row is only treated as legacy demo content when the shop uses Home & Living and the
// SKU + name (products), slug (categories/brands) or title (banners) all match.
const DEMO_SIGNATURES = {
  productSkus: PRODUCTS.map((_, i) => `HL-${String(i + 1).padStart(3, "0")}`),
  productNames: PRODUCTS.map(([name]) => name),
  categorySlugs: CATEGORIES.flatMap((c) => [c.slug, ...c.children.map(([, slug]) => slug)]),
  brandSlugs: BRANDS.map(slugify),
  bannerTitles: BANNERS.map((b) => b.title),
};

/**
 * Seeds the Home & Living starter catalogue. Safe to call again: categories and
 * brands are matched by slug, products by SKU, banners only when none exist.
 */
async function seedHomeLivingDemo(tenant) {
  const store = await Store.findOne({ where: { tenant_id: tenant.id }, order: [["id", "ASC"]] });
  if (!store) throw new Error("Home & Living starter needs the shop's default branch");

  const categoryIds = {};
  for (const [i, c] of CATEGORIES.entries()) {
    const [parent] = await Category.findOrCreate({
      where: { tenant_id: tenant.id, slug: c.slug },
      defaults: {
        tenant_id: tenant.id, name: c.name, slug: c.slug,
        image_url: img(c.image, 400, 400), sort_order: i + 1, is_demo: 1,
      },
    });
    if (!parent.is_demo) await parent.update({ is_demo: 1 });
    categoryIds[c.slug] = parent.id;
    for (const [j, [name, slug]] of c.children.entries()) {
      const [child] = await Category.findOrCreate({
        where: { tenant_id: tenant.id, slug },
        defaults: {
          tenant_id: tenant.id, name, slug, parent_id: parent.id, sort_order: j + 1, is_demo: 1,
        },
      });
      if (!child.is_demo) await child.update({ is_demo: 1 });
      categoryIds[slug] = child.id;
    }
  }

  const brandIds = {};
  for (const [i, name] of BRANDS.entries()) {
    const slug = slugify(name);
    const [brand] = await Brand.findOrCreate({
      where: { tenant_id: tenant.id, slug },
      defaults: { tenant_id: tenant.id, name, slug, sort_order: i + 1, is_demo: 1 },
    });
    if (!brand.is_demo) await brand.update({ is_demo: 1 });
    brandIds[name] = brand.id;
  }

  for (const [i, [name, category, brand, price, mrp, image, description]] of PRODUCTS.entries()) {
    const sku = `HL-${String(i + 1).padStart(3, "0")}`;
    const existing = await Product.findOne({ where: { tenant_id: tenant.id, sku } });
    if (existing) {
      if (!existing.is_demo) await existing.update({ is_demo: 1 });
      continue;
    }
    const product = await productService.createProduct({
      tenant_id: tenant.id,
      store_id: store.id,
      name,
      sku,
      category_id: categoryIds[category],
      brand_id: brandIds[brand],
      brand,
      selling_price: price,
      mrp,
      purchase_price: Math.round(price * 0.65),
      tax_rate: 18,
      tax_included: 1,
      image_url: img(image),
      description,
      is_active: 1,
      is_demo: 1,
    });
    await ProductInventory.findOrCreate({
      where: { tenant_id: tenant.id, product_id: product.id, store_id: store.id, variant_id: null },
      defaults: { tenant_id: tenant.id, product_id: product.id, store_id: store.id, quantity: 25 },
    });
  }

  if (!(await Banner.count({ where: { tenant_id: tenant.id } }))) {
    for (const [i, b] of BANNERS.entries()) {
      await Banner.create({
        tenant_id: tenant.id,
        placement: "home_hero",
        eyebrow: b.eyebrow,
        title: b.title,
        text: b.text,
        cta_label: b.cta_label,
        image_url: b.image,
        category_id: categoryIds[b.category] || null,
        sort_order: i + 1,
        is_demo: 1,
      });
    }
  }
}

module.exports = { seedHomeLivingDemo, HOME_LIVING_DEMO_THEME: { primary: "#7c5c3a", primary_dark: "#4e3821", tint: "#f0e6d6", soft: "#faf6f1", background: "#faf8f5", text: "#2d1f10", header: "#ffffff", footer: "#3b2a1a", button_shape: "rounded", button_style: "gradient" }, DEMO_SIGNATURES };
