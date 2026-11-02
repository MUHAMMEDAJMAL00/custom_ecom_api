"use strict";

const { Op } = require("sequelize");
const { OfferStrip } = require("../../database/index");
const AppError = require("../../utils/AppError");

const getAllStrips = async ({ page = 1, limit = 20, search, is_active } = {}) => {
  const where = {};
  if (search) {
    where[Op.or] = [
      { title: { [Op.like]: `%${search}%` } },
      { note: { [Op.like]: `%${search}%` } },
      { code: { [Op.like]: `%${search}%` } },
    ];
  }
  if (is_active !== undefined && is_active !== "") where.is_active = parseInt(is_active, 10);

  const pageNum = Math.max(parseInt(page, 10) || 1, 1);
  const limitNum = Math.max(parseInt(limit, 10) || 20, 1);

  const { count, rows } = await OfferStrip.findAndCountAll({
    where,
    order: [["sort_order", "ASC"], ["id", "ASC"]],
    limit: limitNum,
    offset: (pageNum - 1) * limitNum,
  });

  return {
    total: count,
    page: pageNum,
    limit: limitNum,
    total_pages: Math.ceil(count / limitNum),
    data: rows,
  };
};

const getStripById = async (id) => {
  const strip = await OfferStrip.findByPk(id);
  if (!strip) throw new AppError("Offer strip not found", 404);
  return strip;
};

/** Public storefront read: active strips in display order. */
const getActiveStrips = async () =>
  OfferStrip.findAll({
    where: { is_active: 1 },
    order: [["sort_order", "ASC"], ["id", "ASC"]],
    raw: true,
  });

const createStrip = async (data) => {
  const payload = { ...data };
  if (payload.code) payload.code = String(payload.code).trim().toUpperCase();
  return OfferStrip.create(payload);
};

const updateStrip = async (id, data) => {
  const strip = await OfferStrip.findByPk(id);
  if (!strip) throw new AppError("Offer strip not found", 404);
  const payload = { ...data };
  if (payload.code) payload.code = String(payload.code).trim().toUpperCase();
  await strip.update(payload);
  return strip;
};

const deleteStrip = async (id) => {
  const strip = await OfferStrip.findByPk(id);
  if (!strip) throw new AppError("Offer strip not found", 404);
  await strip.destroy();
  return { message: "Offer strip deleted" };
};

module.exports = {
  getAllStrips,
  getStripById,
  getActiveStrips,
  createStrip,
  updateStrip,
  deleteStrip,
};
