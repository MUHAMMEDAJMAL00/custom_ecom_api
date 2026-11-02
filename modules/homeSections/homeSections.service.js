"use strict";

const { HomeSection, HomeSectionItem, Category } = require("../../database/index");
const AppError = require("../../utils/AppError");
const { sectionsFor } = require("./templates");

// MySkin modules/homeSections/homeSections.service.js, tenant-scoped.

const ORDER = [["sort_order", "ASC"], ["id", "ASC"]];

/** Creates the template's sections the shop does not have yet. Never overwrites edits. */
const ensureTemplateSections = async (tenantId, template, transaction) => {
  for (const section of sectionsFor(template)) {
    await HomeSection.findOrCreate({
      where: { tenant_id: tenantId, section_key: section.section_key },
      defaults: { ...section, tenant_id: tenantId },
      transaction,
    });
  }
};

/** Admin: the current template's sections with all their items (active or not). */
const getAllSections = async (tenantId, template) => {
  const keys = sectionsFor(template).map((s) => s.section_key);
  const [sections, items] = await Promise.all([
    HomeSection.findAll({ where: { tenant_id: tenantId, section_key: keys }, order: ORDER, raw: true }),
    HomeSectionItem.findAll({ where: { tenant_id: tenantId, section_key: keys }, order: ORDER, raw: true }),
  ]);
  return sections.map((s) => ({ ...s, items: items.filter((i) => i.section_key === s.section_key) }));
};

/** Storefront: active sections of the template and their active items, keyed by section_key. */
const getPublicSections = async (tenantId, template) => {
  const keys = sectionsFor(template).map((s) => s.section_key);
  const [sections, items] = await Promise.all([
    HomeSection.findAll({ where: { tenant_id: tenantId, section_key: keys, is_active: 1 }, order: ORDER, raw: true }),
    HomeSectionItem.findAll({ where: { tenant_id: tenantId, section_key: keys, is_active: 1 }, order: ORDER, raw: true }),
  ]);
  const strip = ({ created_at, updated_at, createdAt, updatedAt, is_active, tenant_id, ...row }) => row;
  return Object.fromEntries(sections.map((s) => [
    s.section_key,
    { ...strip(s), items: items.filter((i) => i.section_key === s.section_key).map(strip) },
  ]));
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

module.exports = { ensureTemplateSections, getAllSections, getPublicSections, updateSection, createItem, updateItem, deleteItem };
