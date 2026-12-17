"use strict";

// Gives every shop something to sell: products with zero (or no) stock get opening stock,
// and, with --add-products, a shop with no products at all gets the sample catalogue
// (scripts/seed-sample-products.js).
//
// Stock goes into each shop's online store (its first active store: the one storefront
// orders are taken from), through the normal stock adjustment, so every change shows in
// Inventory → Stock Movements. Existing stock is never lowered or changed.
//
// Dry run by default: prints what it would do. Nothing changes without --apply.
//
// Usage:
//   node scripts/stock-up-shops.js                      report only
//   node scripts/stock-up-shops.js --apply              add stock
//   node scripts/stock-up-shops.js --apply --add-products   also fill empty shops
//   options: --qty=50  --only=slug1,slug2  --domains=shop.example.com,https://other.example.in/
//            --catalogue=fashion|beauty   which sample catalogue --add-products uses
// On the live server --add-products also needs API_URL (an admin host, e.g.
// https://admin-electronics.codmentor.com/api/v1) because the sample products are added
// through the API.

require("dotenv").config();
const path = require("path");
const { spawnSync } = require("child_process");
const { Op } = require("sequelize");
const db = require("../database/index");
const { runWithTenant } = require("../utils/tenantContext");
const inventoryService = require("../modules/inventory/inventory.service");

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const ADD_PRODUCTS = args.includes("--add-products");
const QTY = Number((args.find((a) => a.startsWith("--qty=")) || "--qty=50").split("=")[1]);
const ONLY = (args.find((a) => a.startsWith("--only=")) || "").split("=")[1];
const ONLY_SLUGS = ONLY ? ONLY.split(",").map((s) => s.trim()).filter(Boolean) : null;
// Web addresses as typed in a browser: scheme, path and "www." are ignored
const DOMAINS_ARG = (args.find((a) => a.startsWith("--domains=")) || "").slice("--domains=".length);
const DOMAINS = DOMAINS_ARG
  ? DOMAINS_ARG.split(",").map((d) => d.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, "")).filter(Boolean)
  : null;

if (!Number.isFinite(QTY) || QTY <= 0 || QTY > 100000) {
  console.error("--qty must be a number between 1 and 100000");
  process.exit(1);
}

async function ownerId(tenantId) {
  const role = await db.Role.findOne({ where: { tenant_id: tenantId, name: "owner" }, attributes: ["id"] });
  const user = role && (await db.User.findOne({ where: { tenant_id: tenantId, role_id: role.id, is_active: 1 }, attributes: ["id"] }));
  return user ? user.id : null;
}

/** Stock targets with nothing left: [{ product_id, variant_id, name }] */
async function emptyTargets(tenantId, storeId) {
  const products = await db.Product.findAll({
    where: { tenant_id: tenantId, is_active: 1, is_service: { [Op.ne]: 1 } },
    attributes: ["id", "name"],
  });
  if (!products.length) return { products: 0, targets: [] };
  const ids = products.map((p) => p.id);
  const [variants, rows] = await Promise.all([
    db.ProductVariant.findAll({ where: { product_id: ids, is_active: 1 }, attributes: ["id", "product_id", "variant_name"] }),
    db.ProductInventory.findAll({ where: { product_id: ids, store_id: storeId }, attributes: ["product_id", "variant_id", "quantity"] }),
  ]);
  const qty = new Map();
  for (const r of rows) {
    const key = `${r.product_id}:${r.variant_id || 0}`;
    qty.set(key, (qty.get(key) || 0) + parseFloat(r.quantity || 0));
  }
  const byProduct = new Map();
  for (const v of variants) {
    if (!byProduct.has(v.product_id)) byProduct.set(v.product_id, []);
    byProduct.get(v.product_id).push(v);
  }
  const targets = [];
  for (const p of products) {
    const vs = byProduct.get(p.id);
    if (vs && vs.length) {
      for (const v of vs) {
        if ((qty.get(`${p.id}:${v.id}`) || 0) <= 0) targets.push({ product_id: p.id, variant_id: v.id, name: `${p.name} (${v.variant_name})` });
      }
    } else if ((qty.get(`${p.id}:0`) || 0) <= 0) {
      targets.push({ product_id: p.id, variant_id: null, name: p.name });
    }
  }
  return { products: products.length, targets };
}

function addSampleProducts(slug) {
  const script = path.join(__dirname, "seed-sample-products.js");
  const extra = process.env.NODE_ENV === "production" ? ["--force-demo"] : [];
  const catalogue = args.find((a) => a.startsWith("--catalogue="));
  const res = spawnSync(process.execPath, [script, slug, ...extra, ...(catalogue ? [catalogue] : [])], { stdio: "inherit", env: process.env });
  return res.status === 0;
}

async function main() {
  const where = { status: { [Op.ne]: "deleted" } };
  if (ONLY_SLUGS) where.slug = ONLY_SLUGS;
  if (DOMAINS) {
    const rows = await db.TenantDomain.findAll({ where: { domain: DOMAINS }, attributes: ["tenant_id", "domain"] });
    const found = new Set(rows.map((r) => r.domain));
    const missing = DOMAINS.filter((d) => !found.has(d));
    if (missing.length) console.log(`Not a shop domain here (skipped): ${missing.join(", ")}\n`);
    if (!rows.length) { console.log("No matching shops."); return; }
    where.id = [...new Set(rows.map((r) => r.tenant_id))];
  }
  const tenants = await db.Tenant.findAll({ where, attributes: ["id", "slug", "name"], order: [["id", "ASC"]] });
  console.log(`${APPLY ? "APPLYING" : "DRY RUN (add --apply to change anything)"} · ${tenants.length} shop(s) · opening stock ${QTY}\n`);

  let totalStocked = 0;
  for (const tenant of tenants) {
    const store = await db.Store.findOne({ where: { tenant_id: tenant.id, is_active: 1 }, order: [["id", "ASC"]], attributes: ["id", "name", "allow_negative_stock"] });
    if (!store) { console.log(`- ${tenant.slug}: no active store, skipped`); continue; }

    let { products, targets } = await emptyTargets(tenant.id, store.id);
    if (!products) {
      if (!ADD_PRODUCTS) { console.log(`- ${tenant.slug}: NO PRODUCTS (use --add-products to add the sample catalogue)`); continue; }
      if (!APPLY) { console.log(`- ${tenant.slug}: no products, would add the sample catalogue and stock it`); continue; }
      console.log(`- ${tenant.slug}: no products, adding the sample catalogue…`);
      if (!addSampleProducts(tenant.slug)) { console.log(`  ${tenant.slug}: sample products FAILED, skipped`); continue; }
      ({ products, targets } = await emptyTargets(tenant.id, store.id));
    }

    const note = store.allow_negative_stock ? " (store allows backorders)" : "";
    if (!targets.length) { console.log(`- ${tenant.slug}: ${products} products, all in stock${note}`); continue; }
    if (!APPLY) { console.log(`- ${tenant.slug}: ${products} products, ${targets.length} without stock → would add ${QTY} each${note}`); continue; }

    const userId = await ownerId(tenant.id);
    let done = 0;
    await runWithTenant(tenant.id, async () => {
      for (const t of targets) {
        try {
          await inventoryService.adjustStock(
            { product_id: t.product_id, variant_id: t.variant_id, store_id: store.id, quantity_change: QTY, notes: "Opening stock" },
            userId,
          );
          done++;
        } catch (err) {
          console.log(`  ${tenant.slug}: ${t.name}: ${err.message}`);
        }
      }
    });
    totalStocked += done;
    console.log(`- ${tenant.slug}: ${products} products, stock added to ${done}/${targets.length}${note}`);
  }
  if (APPLY) console.log(`\nDone. Stock added to ${totalStocked} product(s)/variant(s).`);
}

main()
  .catch((err) => { console.error(err.message); process.exitCode = 1; })
  .finally(() => db.sequelize.close());
