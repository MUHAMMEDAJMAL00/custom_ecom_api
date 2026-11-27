"use strict";

const { Op } = require("sequelize");
const {
  Tenant,
  Product,
  ProductInventory,
  ProductVariant,
  ProductBarcode,
  BarcodeChangeLog,
  ProductBatch,
  Category,
  Brand,
  Banner,
  SaleItem,
  PurchaseItem,
  QuotationItem,
  ReturnItem,
  PurchaseReturnItem,
  Wastage,
  VendorReturn,
  StockMovement,
  HomeSection,
  HomeSectionItem,
  ProductReview,
  CustomerCart,
  CustomerWishlist,
  Discount,
  OfferProduct,
  StoreProductPrice,
  sequelize,
} = require("../../../database/index");
const AppError = require("../../../utils/AppError");
const audit = require("../audit/platform-audit.service");
const { DEMO_SIGNATURES } = require("../provisioning/homeLivingDemo.service");
const { layoutDemos } = require("./layout-demos.service");

// Rows created by the Home & Living starter catalogue carry is_demo = 1. This service
// reports and removes only those rows. Real catalogue rows, orders and stock movements
// are never deleted: if a demo product is already in use, removal is refused.

async function tenantOr404(tenantId) {
  const tenant = await Tenant.findByPk(tenantId, { attributes: ["id", "name", "slug", "status", "layout_template"] });
  if (!tenant) throw new AppError("Tenant not found", 404);
  if (tenant.status === "deleted") throw new AppError("A deleted tenant cannot be changed", 409);
  return tenant;
}

async function demoIds(tenantId, legacy = false) {
  const products = await Product.findAll({
    where: legacy
      ? {
          tenant_id: tenantId,
          [Op.or]: [
            { is_demo: 1 },
            {
              sku: { [Op.in]: DEMO_SIGNATURES.productSkus },
              name: { [Op.in]: DEMO_SIGNATURES.productNames },
            },
          ],
        }
      : { tenant_id: tenantId, is_demo: 1 },
    attributes: ["id"], raw: true,
  });

  // Signature matching for the rest of a legacy catalogue only applies when at least one
  // exact demo product is still there. This prevents deleting a real "lighting" category
  // from a shop that merely switched to the Home & Living layout later.
  const legacyRows = legacy && products.length > 0;
  const [categories, brands, banners] = await Promise.all([
    Category.findAll({
      where: legacyRows
        ? {
            tenant_id: tenantId,
            [Op.or]: [{ is_demo: 1 }, { slug: { [Op.in]: DEMO_SIGNATURES.categorySlugs } }],
          }
        : { tenant_id: tenantId, is_demo: 1 },
      attributes: ["id"], raw: true,
    }),
    Brand.findAll({
      where: legacyRows
        ? {
            tenant_id: tenantId,
            [Op.or]: [{ is_demo: 1 }, { slug: { [Op.in]: DEMO_SIGNATURES.brandSlugs } }],
          }
        : { tenant_id: tenantId, is_demo: 1 },
      attributes: ["id"], raw: true,
    }),
    Banner.findAll({
      where: legacyRows
        ? {
            tenant_id: tenantId,
            [Op.or]: [{ is_demo: 1 }, { title: { [Op.in]: DEMO_SIGNATURES.bannerTitles } }],
          }
        : { tenant_id: tenantId, is_demo: 1 },
      attributes: ["id"], raw: true,
    }),
  ]);
  return {
    products: products.map((row) => row.id),
    categories: categories.map((row) => row.id),
    brands: brands.map((row) => row.id),
    banners: banners.map((row) => row.id),
  };
}

/** Things that make deleting a demo product unsafe (real orders, stock, content). */
async function usageBreakdown(tenantId, productIds, transaction = null) {
  if (!productIds.length) return [];

  const inProducts = { [Op.in]: productIds };
  const opts = transaction ? { transaction } : {};
  const count = (model, where) => model.count({ where, ...opts });
  const checks = [
    ["sales", count(SaleItem, { tenant_id: tenantId, product_id: inProducts })],
    ["purchases", count(PurchaseItem, { tenant_id: tenantId, product_id: inProducts })],
    ["quotations", count(QuotationItem, { tenant_id: tenantId, product_id: inProducts })],
    ["returns", count(ReturnItem, { tenant_id: tenantId, product_id: inProducts })],
    ["purchase returns", count(PurchaseReturnItem, { tenant_id: tenantId, product_id: inProducts })],
    ["wastage", count(Wastage, { tenant_id: tenantId, product_id: inProducts })],
    ["vendor returns", count(VendorReturn, { tenant_id: tenantId, product_id: inProducts })],
    ["stock movements", count(StockMovement, { tenant_id: tenantId, product_id: inProducts })],
    ["stock batches", count(ProductBatch, { tenant_id: tenantId, product_id: inProducts })],
    ["reviews", count(ProductReview, { tenant_id: tenantId, product_id: inProducts })],
    ["home sections", count(HomeSectionItem, { tenant_id: tenantId, product_id: inProducts })],
    ["offers", count(OfferProduct, { tenant_id: tenantId, product_id: inProducts })],
    ["offer rules", count(Discount, {
      tenant_id: tenantId,
      [Op.or]: [{ bogo_get_product_id: inProducts }, { free_product_id: inProducts }],
    })],
  ];

  const results = await Promise.all(checks.map(([, promise]) => promise));
  return checks
    .map(([label], index) => ({ label, count: results[index] }))
    .filter((row) => row.count > 0);
}

async function legacySignaturesAllowed(tenant) {
  if (tenant.layout_template !== "home-living") return false;
  // Exact-signature matching is only for shops created before the flag existed. Never
  // use it on the shop that powers a full-screen layout demo: its sample catalogue is
  // meant to stay.
  const demos = await layoutDemos();
  return !demos.some((row) => row.slug === tenant.slug);
}

async function getSummary(tenantId) {
  const tenant = await tenantOr404(tenantId);
  const ids = await demoIds(tenant.id, await legacySignaturesAllowed(tenant));
  const usage = await usageBreakdown(tenantId, ids.products);
  const total = ids.products.length + ids.categories.length + ids.brands.length + ids.banners.length;
  const used = usage.reduce((sum, row) => sum + row.count, 0);
  const parts = usage.map((row) => `${row.count} ${row.label}`);
  return {
    products: ids.products.length,
    categories: ids.categories.length,
    brands: ids.brands.length,
    banners: ids.banners.length,
    total,
    usage: used,
    usage_breakdown: usage,
    blocked: used > 0,
    blocked_reason: used
      ? `Demo products are already used in ${parts.join(", ")}. Remove those references first.`
      : null,
  };
}

/** Category ids that must stay because a real row still points at them. */
async function usedCategoryIds(tenantId, categoryIds, transaction) {
  if (!categoryIds.length) return new Set();
  const inCategories = { [Op.in]: categoryIds };
  const [products, banners, discounts, sections, items, children] = await Promise.all([
    Product.findAll({ where: { tenant_id: tenantId, category_id: inCategories }, attributes: ["category_id"], raw: true, transaction }),
    Banner.findAll({ where: { tenant_id: tenantId, category_id: inCategories }, attributes: ["category_id"], raw: true, transaction }),
    Discount.findAll({ where: { tenant_id: tenantId, category_id: inCategories }, attributes: ["category_id"], raw: true, transaction }),
    HomeSection.findAll({ where: { tenant_id: tenantId, category_id: inCategories }, attributes: ["category_id"], raw: true, transaction }),
    HomeSectionItem.findAll({ where: { tenant_id: tenantId, category_id: inCategories }, attributes: ["category_id"], raw: true, transaction }),
    // A real child category created under a demo department keeps its parent alive.
    Category.findAll({ where: { tenant_id: tenantId, parent_id: inCategories, is_demo: 0 }, attributes: ["parent_id"], raw: true, transaction }),
  ]);
  const used = new Set();
  for (const rows of [products, banners, discounts, sections, items]) {
    for (const row of rows) if (row.category_id) used.add(row.category_id);
  }
  for (const row of children) if (row.parent_id) used.add(row.parent_id);

  // Keep every demo ancestor of a kept demo category, so no child is left orphaned.
  const demoSet = new Set(categoryIds);
  let changed = true;
  while (changed) {
    changed = false;
    const kept = await Category.findAll({
      where: { tenant_id: tenantId, id: { [Op.in]: [...used] } },
      attributes: ["id", "parent_id"], raw: true, transaction,
    });
    for (const row of kept) {
      if (row.parent_id && demoSet.has(row.parent_id) && !used.has(row.parent_id)) {
        used.add(row.parent_id);
        changed = true;
      }
    }
  }
  return used;
}

async function remove(tenantId, req) {
  const tenant = await tenantOr404(tenantId);
  const summary = await getSummary(tenantId);
  if (!summary.total) {
    return { ...summary, deleted: { products: 0, categories: 0, brands: 0, banners: 0 } };
  }
  if (summary.blocked) throw new AppError(summary.blocked_reason, 409, "demo_in_use");

  const ids = await demoIds(tenantId, await legacySignaturesAllowed(tenant));
  const productIds = { [Op.in]: ids.products };
  const removed = { products: 0, categories: 0, brands: 0, banners: 0 };

  try {
    await sequelize.transaction(async (transaction) => {
      // Re-check inside the transaction so a sale created a second ago still blocks us.
      const usage = await usageBreakdown(tenantId, ids.products, transaction);
      if (usage.length) {
        const parts = usage.map((row) => `${row.count} ${row.label}`);
        throw new AppError(`Demo products are already used in ${parts.join(", ")}. Remove those references first.`, 409, "demo_in_use");
      }

      if (ids.products.length) {
        await CustomerCart.destroy({ where: { tenant_id: tenantId, product_id: productIds }, transaction });
        await CustomerWishlist.destroy({ where: { tenant_id: tenantId, product_id: productIds }, transaction });
        await StoreProductPrice.destroy({ where: { tenant_id: tenantId, product_id: productIds }, transaction });
        await BarcodeChangeLog.destroy({ where: { tenant_id: tenantId, product_id: productIds }, transaction });
        await ProductBarcode.destroy({ where: { tenant_id: tenantId, product_id: productIds }, transaction });
        await ProductVariant.destroy({ where: { tenant_id: tenantId, product_id: productIds }, transaction });
        await ProductInventory.destroy({ where: { tenant_id: tenantId, product_id: productIds }, transaction });
        removed.products = await Product.destroy({ where: { tenant_id: tenantId, id: productIds }, transaction });
      }

      if (ids.banners.length) {
        removed.banners = await Banner.destroy({ where: { tenant_id: tenantId, id: { [Op.in]: ids.banners } }, transaction });
      }

      if (ids.categories.length) {
        const keep = await usedCategoryIds(tenantId, ids.categories, transaction);
        const deletable = ids.categories.filter((id) => !keep.has(id));
        if (deletable.length) {
          const children = await Category.findAll({
            where: { tenant_id: tenantId, id: { [Op.in]: deletable }, parent_id: { [Op.ne]: null } },
            attributes: ["id"], raw: true, transaction,
          });
          const childIds = children.map((row) => row.id);
          if (childIds.length) {
            removed.categories += await Category.destroy({ where: { tenant_id: tenantId, id: { [Op.in]: childIds } }, transaction });
          }
          const parents = deletable.filter((id) => !childIds.includes(id));
          if (parents.length) {
            removed.categories += await Category.destroy({ where: { tenant_id: tenantId, id: { [Op.in]: parents } }, transaction });
          }
        }
      }

      if (ids.brands.length) {
        const stillUsed = await Product.findAll({
          where: { tenant_id: tenantId, brand_id: { [Op.in]: ids.brands } },
          attributes: ["brand_id"], raw: true, transaction,
        });
        const keepBrands = new Set(stillUsed.map((row) => row.brand_id));
        const deletable = ids.brands.filter((id) => !keepBrands.has(id));
        if (deletable.length) {
          removed.brands = await Brand.destroy({ where: { tenant_id: tenantId, id: { [Op.in]: deletable } }, force: true, transaction });
        }
      }
    });
  } catch (err) {
    if (err.name === "SequelizeForeignKeyConstraintError") {
      throw new AppError("A demo product is now used in a transaction. Refresh and try again.", 409, "demo_in_use");
    }
    throw err;
  }

  await audit.record(req, {
    action: "tenant.demo_catalogue.remove",
    tenantId,
    entityType: "tenant",
    entityId: tenantId,
    oldValues: { summary, deleted: removed },
  });

  return {
    ...await getSummary(tenantId),
    deleted: removed,
  };
}

module.exports = { getSummary, remove };
