"use strict";

const { Op } = require("sequelize");
const { Banner, Category } = require("../../database/index");
const AppError = require("../../utils/AppError");
const { pageParams, pageResult } = require("../../utils/paginate");

// MySkin modules/banners/banners.service.js, tenant-scoped (screen 21).

const CATEGORY_INCLUDE = [{ model: Category, as: "category", attributes: ["id", "name", "slug"], required: false }];

const normalize = (data) => {
  const out = { ...data };
  if (out.category_id === "" || out.category_id === undefined) out.category_id = null;
  // A category link wins over a free-text URL; the two are never stored together.
  if (out.category_id) out.link_url = null;
  return out;
};

const ensureCategory = async (tenantId, categoryId) => {
  if (categoryId === null || categoryId === undefined || categoryId === "") return;
  const category = await Category.findOne({ where: { id: categoryId, tenant_id: tenantId }, attributes: ["id"] });
  if (!category) throw new AppError("The selected category no longer exists", 400);
};

const getAllBanners = async (tenantId, query = {}) => {
  const paging = pageParams(query);
  const where = { tenant_id: tenantId };
  if (query.search) where[Op.or] = [{ title: { [Op.like]: `%${query.search}%` } }, { eyebrow: { [Op.like]: `%${query.search}%` } }];
  if (query.is_active !== undefined && query.is_active !== "") where.is_active = parseInt(query.is_active, 10);
  if (query.placement) where.placement = query.placement;
  const result = await Banner.findAndCountAll({
    where,
    include: CATEGORY_INCLUDE,
    order: [["sort_order", "ASC"], ["id", "ASC"]],
    limit: paging.limit,
    offset: paging.offset,
    distinct: true,
  });
  return pageResult(result, paging);
};

const getBannerById = async (tenantId, id) => {
  const banner = await Banner.findOne({ where: { id, tenant_id: tenantId }, include: CATEGORY_INCLUDE });
  if (!banner) throw new AppError("Banner not found", 404);
  return banner;
};

/** Public storefront read: active banners for a placement, display order first. */
const getActiveBanners = async (tenantId, placement = "home_hero") => {
  const rows = await Banner.findAll({
    where: { tenant_id: tenantId, is_active: 1, placement },
    include: CATEGORY_INCLUDE,
    order: [["sort_order", "ASC"], ["id", "ASC"]],
  });
  return rows.map((row) => {
    const { is_demo, ...plain } = row.toJSON();
    return plain;
  });
};

const createBanner = async (tenantId, data, transaction) => {
  const payload = normalize(data);
  await ensureCategory(tenantId, payload.category_id);
  if (!payload.placement) payload.placement = "home_hero";
  return Banner.create({ ...payload, tenant_id: tenantId }, { transaction });
};

const updateBanner = async (tenantId, id, data) => {
  const banner = await Banner.findOne({ where: { id, tenant_id: tenantId } });
  if (!banner) throw new AppError("Banner not found", 404);
  const payload = normalize(data);
  await ensureCategory(tenantId, payload.category_id);
  await banner.update({ ...payload, is_demo: 0 });
  return getBannerById(tenantId, id);
};

const deleteBanner = async (tenantId, id) => {
  const banner = await Banner.findOne({ where: { id, tenant_id: tenantId } });
  if (!banner) throw new AppError("Banner not found", 404);
  await banner.destroy();
  return { message: "Banner deleted" };
};

module.exports = { getAllBanners, getBannerById, getActiveBanners, createBanner, updateBanner, deleteBanner };
