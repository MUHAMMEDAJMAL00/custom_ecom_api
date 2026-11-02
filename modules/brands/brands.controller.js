"use strict";
const { uploadedUrl } = require("../../middleware/upload");

const brandsService = require("./brands.service");

const getAll = async (req, res, next) => {
  try {
    const { page, limit, search, is_active } = req.query;
    res.json({ success: true, ...(await brandsService.getAllBrands({ page, limit, search, is_active })) });
  } catch (err) { next(err); }
};

const getOne = async (req, res, next) => {
  try {
    res.json({ success: true, data: await brandsService.getBrandById(req.params.id) });
  } catch (err) { next(err); }
};

const create = async (req, res, next) => {
  try {
    res.status(201).json({ success: true, data: await brandsService.createBrand(req.body) });
  } catch (err) { next(err); }
};

const update = async (req, res, next) => {
  try {
    res.json({ success: true, data: await brandsService.updateBrand(req.params.id, req.body) });
  } catch (err) { next(err); }
};

const remove = async (req, res, next) => {
  try {
    res.json({ success: true, ...(await brandsService.deleteBrand(req.params.id)) });
  } catch (err) { next(err); }
};

const uploadLogo = (req, res, next) => {
  const { uploadBrandLogo } = require("../../middleware/upload");
  uploadBrandLogo(req, res, (err) => {
    if (err) return res.status(400).json({ success: false, message: err.message });
    if (!req.file) return res.status(400).json({ success: false, message: "No image file uploaded" });
    res.json({ success: true, data: { url: uploadedUrl(req, "brands") } });
  });
};

module.exports = { getAll, getOne, create, update, remove, uploadLogo };
