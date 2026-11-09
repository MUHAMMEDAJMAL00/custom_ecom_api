"use strict";

// Adds extra gallery photos to some Voltix demo products (by SKU) so the storefront product
// page can show a multi-image gallery. Images come from Unsplash.
//
// Usage: npm run seed:demo-gallery
// Re-running is safe: it overwrites gallery_urls for the listed SKUs only.

require("dotenv").config();
const { Product, Tenant, sequelize } = require("../database/index");

const SLUG = "voltix";
const img = (id, w = 800, h = 800) => `https://images.unsplash.com/${id}?w=${w}&h=${h}&q=80&auto=format&fit=crop`;

// SKU → extra image ids (shown after the product's main image)
const GALLERY = {
  "VLX-001": ["photo-1598327105666-5b89351aff97", "photo-1610945415295-d9bbf067e59c", "photo-1592899677977-9c10ca588bbd"],
  "VLX-005": ["photo-1496181133206-80ce9b88a853", "photo-1525547719571-a2d4ac8945e2", "photo-1517336714731-489689fd1ca8"],
  "VLX-008": ["photo-1618366712010-f4ae9c647dcb", "photo-1585771724684-38269d6639fd", "photo-1546435770-a3e426bf472b"],
  "VLX-013": ["photo-1589003077984-894e133dabab", "photo-1545454675-3531b543be5d"],
  "VLX-015": ["photo-1508685096489-7aacd43bd3b1", "photo-1523275335684-37898b6baf30", "photo-1579586337278-3befd40fd17a"],
  "VLX-018": ["photo-1593784991095-a205069470b6", "photo-1461151304267-38535e780c79"],
  "VLX-025": ["photo-1512446816042-444d641267d4", "photo-1558089687-f282ffcbc126", "photo-1600585154340-be6161a56a0c"],
  "VLX-027": ["photo-1495474472287-4d71bcdd2085", "photo-1509042239860-f550ce710b93"],
};

async function main() {
  const tenant = await Tenant.findOne({ where: { slug: SLUG } });
  if (!tenant) throw new Error(`No shop with slug "${SLUG}". Run npm run seed:demo-electro first.`);

  for (const [sku, ids] of Object.entries(GALLERY)) {
    const [count] = await Product.update(
      { gallery_urls: ids.map((id) => img(id)) },
      { where: { tenant_id: tenant.id, sku } },
    );
    console.log(`${sku}: ${count ? `${ids.length} photos` : "not found"}`);
  }
}

main()
  .catch((err) => {
    console.error("Seed failed:", err.message);
    process.exitCode = 1;
  })
  .finally(() => sequelize.close());
