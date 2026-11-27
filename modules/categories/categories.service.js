"use strict";

const { Op } = require("sequelize");
const { Category, Banner, sequelize } = require("../../database/index");
const AppError = require("../../utils/AppError");

// MySkin modules/categories/categories.service.js, tenant-scoped (screen 18).

const include = (tenantId) => [
  { model: Category, as: "parent", attributes: ["id", "name", "slug"] },
  { model: Category, as: "children", attributes: ["id", "name", "slug", "image_url", "parent_id", "sort_order"], where: { is_active: 1, tenant_id: tenantId }, required: false },
];
const ORDER = [["sort_order", "ASC"], ["name", "ASC"]];

const withChildFlag = (row) => {
  const json = row.toJSON();
  json.has_children = !!(json.children && json.children.length);
  return json;
};

/** Ids of a category and all its descendants (inside the tenant). */
async function descendantIds(tenantId, rootId) {
  const ids = [rootId];
  let level = [rootId];
  for (let depth = 0; level.length && depth < 50; depth++) {
    const children = await Category.findAll({ attributes: ["id"], where: { tenant_id: tenantId, parent_id: { [Op.in]: level } }, raw: true });
    level = children.map((c) => c.id);
    ids.push(...level);
  }
  return ids;
}

const getAllCategories = async (tenantId, { page, limit, search, is_active, parent_id, exclude_id } = {}) => {
  const where = { tenant_id: tenantId };
  if (is_active !== "all") {
    where.is_active = is_active !== undefined && is_active !== "" ? parseInt(is_active, 10) : 1;
  }
  if (parent_id !== undefined) {
    where.parent_id = parent_id === "" || parent_id === "null" || parent_id === null ? null : parseInt(parent_id, 10);
  }
  if (search) {
    where[Op.or] = [{ name: { [Op.like]: `%${search}%` } }, { slug: { [Op.like]: `%${search}%` } }];
  }
  if (exclude_id) where.id = { [Op.notIn]: await descendantIds(tenantId, parseInt(exclude_id, 10)) };

  const rows = (await Category.findAll({ where, include: include(tenantId), order: ORDER })).map(withChildFlag);
  if (!page) return rows;

  // Tree order (parents followed by their children), then paged — as in MySkin
  const byParent = new Map();
  const byId = new Map(rows.map((r) => [r.id, r]));
  rows.forEach((r) => {
    const key = r.parent_id || null;
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key).push(r);
  });
  const flattened = [];
  const visit = (items) => items.forEach((item) => { flattened.push(item); visit(byParent.get(item.id) || []); });
  visit(rows.filter((r) => !r.parent_id || !byId.has(r.parent_id)));

  const p = Math.max(parseInt(page, 10) || 1, 1);
  const l = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 100);
  return { total: flattened.length, page: p, limit: l, total_pages: Math.ceil(flattened.length / l), data: flattened.slice((p - 1) * l, p * l) };
};

const getCategoryById = async (tenantId, id) => {
  const category = await Category.findOne({ where: { id, tenant_id: tenantId }, include: include(tenantId) });
  if (!category) throw new AppError("Category not found", 404);
  return withChildFlag(category);
};

/**
 * Storefront: the full active category tree, nested to any depth. The admin can put a
 * category card on home sections for a grandchild, so the home page needs every level,
 * not only the first two.
 */
const getPublicCategoryTree = async (tenantId, parentId = null) => {
  const rows = await Category.findAll({
    where: { tenant_id: tenantId, is_active: 1 },
    attributes: ["id", "parent_id", "name", "slug", "description", "image_url", "sort_order"],
    order: ORDER,
    raw: true,
  });
  const byParent = new Map();
  for (const row of rows) {
    const key = row.parent_id ?? null;
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key).push(row);
  }
  const build = (id) => (byParent.get(id) || []).map((row) => ({ ...row, children: build(row.id) }));
  const root = parentId === null || parentId === undefined || parentId === "" || parentId === "null"
    ? null
    : parseInt(parentId, 10);
  return build(Number.isInteger(root) || root === null ? root : null);
};

/** Storefront: active category by slug, with its active children. */
const getPublicCategory = async (tenantId, slug) => {
  const category = await Category.findOne({ where: { tenant_id: tenantId, slug, is_active: 1 }, include: include(tenantId) });
  if (!category) throw new AppError("Category not found", 404);
  return withChildFlag(category);
};

const ensureValidParent = async (tenantId, categoryId, parentId) => {
  if (!parentId) return;
  const parent = await Category.findOne({ where: { id: parentId, tenant_id: tenantId }, attributes: ["id", "parent_id"] });
  if (!parent) throw new AppError("Parent category not found", 404);
  if (categoryId && parseInt(parentId, 10) === parseInt(categoryId, 10)) throw new AppError("Category cannot be its own parent", 400);
  if (categoryId && (await descendantIds(tenantId, categoryId)).includes(parent.id)) {
    throw new AppError("Category cannot be moved under its own child", 400);
  }
};

const createCategory = async (tenantId, data, transaction) => {
  const existing = await Category.findOne({ where: { tenant_id: tenantId, slug: data.slug }, attributes: ["id"], transaction });
  if (existing) throw new AppError("Slug already exists", 409);
  if (data.parent_id) await ensureValidParent(tenantId, null, data.parent_id);
  return Category.create({ ...data, tenant_id: tenantId }, { transaction });
};

const updateCategory = async (tenantId, id, data) => {
  const category = await Category.findOne({ where: { id, tenant_id: tenantId } });
  if (!category) throw new AppError("Category not found", 404);
  if (data.slug && data.slug !== category.slug) {
    const clash = await Category.findOne({ where: { tenant_id: tenantId, slug: data.slug, id: { [Op.ne]: id } }, attributes: ["id"] });
    if (clash) throw new AppError("Slug already exists", 409);
  }
  if (data.parent_id !== undefined) await ensureValidParent(tenantId, id, data.parent_id);
  await category.update({ ...data, is_demo: 0 });
  return getCategoryById(tenantId, id);
};

// Products are not ported yet (phase 3); when they are, deleting a category that
// still has products must be refused as in MySkin.
const deleteCategory = async (tenantId, id) => {
  const category = await Category.findOne({ where: { id, tenant_id: tenantId } });
  if (!category) throw new AppError("Category not found", 404);
  if (await Category.count({ where: { tenant_id: tenantId, parent_id: id } })) {
    throw new AppError("Move or delete the sub-categories first", 409);
  }
  await sequelize.transaction(async (transaction) => {
    await Banner.update({ category_id: null }, { where: { tenant_id: tenantId, category_id: id }, transaction });
    await category.destroy({ transaction });
  });
  return { message: "Category deleted" };
};

module.exports = { getAllCategories, getPublicCategoryTree, getCategoryById, getPublicCategory, createCategory, updateCategory, deleteCategory };
