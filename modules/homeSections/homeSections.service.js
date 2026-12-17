"use strict";

const { HomeSection, HomeSectionItem, Category, Product, Brand } = require("../../database/index");
const productService = require("../products/products.service");
const AppError = require("../../utils/AppError");
const { sectionsFor, TEMPLATE_SECTIONS, ADDON_SECTIONS, LEGACY_DEFAULTS } = require("./templates");

const COPY_FIELDS = ["eyebrow", "title", "subtitle", "highlight", "cta_label", "link_url", "image_url", "category_id"];
const TEMPLATE_DEFAULTS = [...Object.values(TEMPLATE_SECTIONS).flat(), ...ADDON_SECTIONS, ...LEGACY_DEFAULTS].reduce((map, section) => {
  (map[section.section_key] ||= []).push(section);
  return map;
}, {});
const clean = (value) => (value === undefined || value === "" ? null : value);
// Older starter data used a route that never existed; keep existing shops working.
const publicLink = (url) => (url === "/account/orders" ? "/my-orders" : url);

// MySkin modules/homeSections/homeSections.service.js, tenant-scoped.

const ORDER = [["sort_order", "ASC"], ["id", "ASC"]];

/**
 * Creates the template's sections the shop does not have yet. On a template switch,
 * shared keys (deals/value/hot_offers/...) get the new layout's labels and default copy
 * only when the row still matches one of the templates' defaults. Custom edits stay.
 */
const ensureTemplateSections = async (tenantId, template, transaction) => {
  for (const section of sectionsFor(template)) {
    const [row, created] = await HomeSection.findOrCreate({
      where: { tenant_id: tenantId, section_key: section.section_key },
      defaults: { ...section, tenant_id: tenantId },
      transaction,
    });
    if (created) continue;

    const current = row.get({ plain: true });
    const known = TEMPLATE_DEFAULTS[section.section_key] || [];
    const untouched = known.some((candidate) =>
      COPY_FIELDS.every((field) => clean(current[field]) === clean(candidate[field])),
    );
    // The template owns the section order; custom copy on the row stays as the shop wrote it.
    const values = { name: section.name, sort_order: section.sort_order };
    if (untouched) {
      for (const field of COPY_FIELDS) values[field] = section[field] ?? null;
    }
    await row.update(values, { transaction });
  }
};

/** Admin: the current template's sections with all their items (active or not). */
const getAllSections = async (tenantId, template) => {
  // A shop that switched layout before a new section key existed gets it on first load.
  await ensureTemplateSections(tenantId, template);
  const keys = sectionsFor(template).map((s) => s.section_key);
  const [sections, items] = await Promise.all([
    HomeSection.findAll({ where: { tenant_id: tenantId, section_key: keys }, order: ORDER, raw: true }),
    HomeSectionItem.findAll({ where: { tenant_id: tenantId, section_key: keys }, order: ORDER, raw: true }),
  ]);
  return sections.map((s) => ({
    ...s,
    link_url: publicLink(s.link_url),
    items: items
      .filter((i) => i.section_key === s.section_key)
      .map((i) => ({ ...i, link_url: publicLink(i.link_url) })),
  }));
};

/**
 * Storefront: active sections of the template and their active items, keyed by section_key.
 * A template that gained a new section after the shop was created (Most Loved, for one)
 * gets it on the first public read too, not only when the admin opens Home Sections.
 */
const getPublicSections = async (tenantId, template) => {
  const keys = sectionsFor(template).map((s) => s.section_key);
  // Write only when the template gained a section this shop has never had.
  const existing = await HomeSection.count({ where: { tenant_id: tenantId, section_key: keys } });
  if (existing < keys.length) await ensureTemplateSections(tenantId, template);
  const [sections, items] = await Promise.all([
    HomeSection.findAll({ where: { tenant_id: tenantId, section_key: keys, is_active: 1 }, order: ORDER, raw: true }),
    HomeSectionItem.findAll({ where: { tenant_id: tenantId, section_key: keys, is_active: 1 }, order: ORDER, raw: true }),
  ]);

  // Product cards only store a numeric id; attach the public product so the storefront
  // can render an admin-picked product even when it is outside the home product list.
  const productIds = [...new Set(items.map((i) => i.product_id).filter(Boolean))];
  const products = productIds.length
    ? await Product.findAll({
      where: { id: productIds, is_active: 1 },
      include: [
        { model: Category, attributes: ["id", "name", "slug"], required: false },
        { model: Brand, as: "BrandRef", attributes: ["id", "name", "slug", "logo_url"], required: false },
      ],
    })
    : [];
  // Same visibility rule as the public catalogue: active, and an approved seller if any.
  const visibleProducts = [];
  for (const product of products) {
    if (await productService.isPubliclyVisible(product)) visibleProducts.push(product);
  }
  const publicProducts = visibleProducts.map((p) => productService.toPublicProduct(p));
  await require("../storefront/stock.service").attachStock(publicProducts);
  const productById = new Map(publicProducts.map((p) => [p.id, p]));

  const strip = ({ created_at, updated_at, createdAt, updatedAt, is_active, tenant_id, ...row }) =>
    ({ ...row, ...(row.link_url ? { link_url: publicLink(row.link_url) } : {}) });
  const stripItem = (item) => {
    const row = strip(item);
    return { ...row, product: item.product_id ? productById.get(item.product_id) || null : null };
  };
  return Object.fromEntries(sections.map((s) => [
    s.section_key,
    { ...strip(s), items: items.filter((i) => i.section_key === s.section_key).map(stripItem) },
  ]));
};

/**
 * For the storefront bootstrap (every page, not only home):
 *  - hidden: sections of the layout the shop switched off, so the storefront hides them
 *    instead of showing its built-in fallback content;
 *  - site: site-wide copy managed as sections (announcement bar, footer), with items.
 */
const SITE_KEYS = ["announcement", "footer", "newsletter"];
const getSiteContent = async (tenantId, template) => {
  const keys = sectionsFor(template).map((s) => s.section_key);
  const [off, siteRows, siteItems] = await Promise.all([
    HomeSection.findAll({ where: { tenant_id: tenantId, section_key: keys, is_active: 0 }, attributes: ["section_key"], raw: true }),
    HomeSection.findAll({ where: { tenant_id: tenantId, section_key: SITE_KEYS.filter((k) => keys.includes(k)), is_active: 1 }, raw: true }),
    HomeSectionItem.findAll({ where: { tenant_id: tenantId, section_key: SITE_KEYS, is_active: 1 }, order: ORDER, raw: true }),
  ]);
  const pick = ({ eyebrow, title, subtitle, highlight, cta_label, link_url, category_id }) =>
    ({ eyebrow, title, subtitle, highlight, cta_label, link_url: publicLink(link_url), category_id });
  const pickItem = ({ id, title, subtitle, icon, link_url }) =>
    ({ id, title, subtitle, icon, link_url: publicLink(link_url) });
  return {
    hidden: off.map((r) => r.section_key),
    site: Object.fromEntries(siteRows.map((s) => [
      s.section_key,
      { ...pick(s), items: siteItems.filter((i) => i.section_key === s.section_key).map(pickItem) },
    ])),
  };
};

const findSection = async (tenantId, key) => {
  const section = await HomeSection.findOne({ where: { tenant_id: tenantId, section_key: key } });
  if (!section) throw new AppError("Home section not found", 404);
  return section;
};

const ensureCategory = async (tenantId, categoryId) => {
  if (!categoryId) return;
  if (!(await Category.findOne({ where: { id: categoryId, tenant_id: tenantId }, attributes: ["id"] }))) {
    throw new AppError("The selected category no longer exists", 400);
  }
};

const updateSection = async (tenantId, key, data) => {
  const section = await findSection(tenantId, key);
  await ensureCategory(tenantId, data.category_id);
  await section.update(data);
  return section;
};

const createItem = async (tenantId, key, data) => {
  await findSection(tenantId, key);
  await ensureCategory(tenantId, data.category_id);
  return HomeSectionItem.create({ ...data, tenant_id: tenantId, section_key: key });
};

const findItem = async (tenantId, id) => {
  const item = await HomeSectionItem.findOne({ where: { id, tenant_id: tenantId } });
  if (!item) throw new AppError("Item not found", 404);
  return item;
};

const updateItem = async (tenantId, id, data) => {
  const item = await findItem(tenantId, id);
  await ensureCategory(tenantId, data.category_id);
  await item.update(data);
  return item;
};

const deleteItem = async (tenantId, id) => {
  const item = await findItem(tenantId, id);
  await item.destroy();
  return { message: "Item deleted" };
};

module.exports = { ensureTemplateSections, getAllSections, getPublicSections, getSiteContent, updateSection, createItem, updateItem, deleteItem };
