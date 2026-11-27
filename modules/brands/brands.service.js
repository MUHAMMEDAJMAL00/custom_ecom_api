"use strict";

const { Op, fn, col } = require("sequelize");
const { Brand, Product, sequelize } = require("../../database/index");
const AppError = require("../../utils/AppError");

const slugify = (text) =>
  String(text).toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") || "brand";

/** First free slug based on the name (adds -2, -3… when taken). */
const uniqueSlug = async (name, excludeId = null) => {
  const base = slugify(name);
  for (let n = 1; ; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    const where = { slug };
    if (excludeId) where.id = { [Op.ne]: excludeId };
    const taken = await Brand.findOne({ where, paranoid: false, attributes: ["id"] });
    if (!taken) return slug;
  }
};

const ensureNameFree = async (name, excludeId = null) => {
  const where = { name };
  if (excludeId) where.id = { [Op.ne]: excludeId };
  if (await Brand.findOne({ where, attributes: ["id"] })) throw new AppError("A brand with this name already exists", 409);
};

/** Product counts per brand (active products only). */
const productCounts = async (brandIds) => {
  if (!brandIds.length) return {};
  const rows = await Product.findAll({
    where: { brand_id: brandIds, is_active: 1 },
    attributes: ["brand_id", [fn("COUNT", col("id")), "count"]],
    group: ["brand_id"],
    raw: true,
  });
  return Object.fromEntries(rows.map((r) => [r.brand_id, Number(r.count)]));
};

const getAllBrands = async ({ page = 1, limit = 50, search, is_active } = {}) => {
  const where = {};
  if (search) where.name = { [Op.like]: `%${search}%` };
  if (is_active !== undefined && is_active !== "") where.is_active = parseInt(is_active, 10);
  const { count, rows } = await Brand.findAndCountAll({
    where,
    order: [["sort_order", "ASC"], ["name", "ASC"]],
    limit: parseInt(limit, 10),
    offset: (parseInt(page, 10) - 1) * parseInt(limit, 10),
  });
  const counts = await productCounts(rows.map((b) => b.id));
  return {
    total: count,
    page: parseInt(page, 10),
    limit: parseInt(limit, 10),
    total_pages: Math.ceil(count / limit),
    data: rows.map((b) => ({ ...b.toJSON(), product_count: counts[b.id] || 0 })),
  };
};

const getBrandById = async (id) => {
  const brand = await Brand.findByPk(id);
  if (!brand) throw new AppError("Brand not found", 404);
  return brand;
};

/** Public lookup by numeric id or slug; inactive brands are hidden. */
const findActiveByIdOrSlug = async (idOrSlug) => {
  const where = /^\d+$/.test(String(idOrSlug)) ? { id: parseInt(idOrSlug, 10) } : { slug: String(idOrSlug) };
  return Brand.findOne({ where: { ...where, is_active: 1 } });
};

const getActiveBrands = async () => {
  const brands = await Brand.findAll({ where: { is_active: 1 }, order: [["sort_order", "ASC"], ["name", "ASC"]] });
  const counts = await productCounts(brands.map((b) => b.id));
  return brands.map((b) => {
    const { is_demo, ...plain } = b.toJSON();
    return { ...plain, product_count: counts[b.id] || 0 };
  });
};

const createBrand = async (data) => {
  await ensureNameFree(data.name);
  const slug = data.slug ? await uniqueSlug(data.slug) : await uniqueSlug(data.name);
  return Brand.create({ ...data, slug });
};

const updateBrand = async (id, data) => {
  const brand = await getBrandById(id);
  if (data.name && data.name !== brand.name) await ensureNameFree(data.name, brand.id);
  if (data.slug !== undefined) {
    data.slug = await uniqueSlug(data.slug || data.name || brand.name, brand.id);
  }
  await sequelize.transaction(async (t) => {
    await brand.update({ ...data, is_demo: 0 }, { transaction: t });
    // Keep the mirrored text column on products in step with the brand name
    if (data.name) {
      await Product.update({ brand: data.name }, { where: { brand_id: brand.id }, transaction: t });
    }
  });
  return brand;
};

const deleteBrand = async (id) => {
  const brand = await getBrandById(id);
  const linked = await Product.count({ where: { brand_id: brand.id } });
  if (linked > 0) {
    throw new AppError(`This brand is used by ${linked} product(s). Reassign them or deactivate the brand instead.`, 409);
  }
  await brand.destroy();
  return { message: "Brand deleted" };
};

module.exports = {
  slugify,
  getAllBrands,
  getBrandById,
  findActiveByIdOrSlug,
  getActiveBrands,
  createBrand,
  updateBrand,
  deleteBrand,
};
