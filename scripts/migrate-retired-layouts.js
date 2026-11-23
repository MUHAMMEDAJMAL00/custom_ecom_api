"use strict";

// Moves shops off the retired promotional layouts (Mega Sale, Multi Banner, Deal Corner,
// Offer Countdown, Category Showcase, Brand Showcase). Each shop gets the replacement
// layout and the matching optional home sections switched on, so its home page keeps the
// same promotional blocks. Section copy and cards the shop already has are kept.
//
// Usage:
//   node scripts/migrate-retired-layouts.js            # preview only, changes nothing
//   node scripts/migrate-retired-layouts.js --apply    # write the changes
//
// Safe to run more than once.

require("dotenv").config();
const { Tenant, HomeSection, sequelize } = require("../database/index");
const { RETIRED_LAYOUTS } = require("../config/constants");
const { ensureTemplateSections } = require("../modules/homeSections/homeSections.service");

const apply = process.argv.includes("--apply");

async function main() {
  const shops = await Tenant.findAll({
    where: { layout_template: Object.keys(RETIRED_LAYOUTS) },
    order: [["id", "ASC"]],
  });

  if (!shops.length) {
    console.log("No shops use a retired layout. Nothing to do.");
    return;
  }

  console.log(`${apply ? "Migrating" : "Preview —"} ${shops.length} shop(s):\n`);
  for (const shop of shops) {
    const { layout, addons } = RETIRED_LAYOUTS[shop.layout_template];
    console.log(`  #${shop.id} ${shop.slug} (${shop.status}): ${shop.layout_template} → ${layout}, turn on: ${addons.join(", ")}`);
    if (!apply) continue;

    await sequelize.transaction(async (transaction) => {
      await shop.update({ layout_template: layout }, { transaction });
      await ensureTemplateSections(shop.id, layout, transaction);
      await HomeSection.update(
        { is_active: 1 },
        { where: { tenant_id: shop.id, section_key: addons }, transaction },
      );
    });
  }

  console.log(apply
    ? "\nDone. Storefronts pick up the change within a minute (tenant cache)."
    : "\nNothing was changed. Run again with --apply to migrate.");
}

main()
  .catch((err) => { console.error("Migration failed:", err.message); process.exitCode = 1; })
  .finally(() => sequelize.close());
