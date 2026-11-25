"use strict";

const { Tenant } = require("../../../database/index");
const { TENANT_STATUS, LAYOUT_TEMPLATES } = require("../../../config/constants");
const { resolveLayout } = require("../../../config/layouts");

// One demo shop per storefront layout, for the full-screen preview in Create shop.
// LAYOUT_DEMO_SHOPS picks them explicitly ("electro:voltix,fashion:lumiere,...").
// A layout without a configured (and active) shop falls back to the oldest active shop
// that uses that layout, so the preview works without extra setup.

function configured() {
  const map = {};
  for (const pair of (process.env.LAYOUT_DEMO_SHOPS || "").split(",")) {
    const [layout, slug] = pair.split(":").map((s) => (s || "").trim().toLowerCase());
    if (layout && slug) map[layout] = slug;
  }
  return map;
}

/** [{ layout, slug, name }] for every layout; slug/name are null when no shop can show it. */
async function layoutDemos() {
  const shops = await Tenant.findAll({
    where: { status: TENANT_STATUS.ACTIVE },
    attributes: ["slug", "name", "layout_template"],
    order: [["id", "ASC"]],
    raw: true,
  });
  const bySlug = new Map(shops.map((s) => [s.slug, s]));
  const chosen = configured();

  return LAYOUT_TEMPLATES.map((layout) => {
    const shop = (chosen[layout] && bySlug.get(chosen[layout]))
      || shops.find((s) => resolveLayout(s.layout_template) === layout)
      || null;
    return { layout, slug: shop ? shop.slug : null, name: shop ? shop.name : null };
  });
}

module.exports = { layoutDemos };
