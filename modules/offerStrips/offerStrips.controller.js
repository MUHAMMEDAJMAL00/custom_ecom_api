"use strict";

const offerStripsService = require("./offerStrips.service");

const getAll = async (req, res, next) => {
  try {
    const { page, limit, search, is_active } = req.query;
    res.json({ success: true, ...(await offerStripsService.getAllStrips({ page, limit, search, is_active })) });
  } catch (err) { next(err); }
};

const getOne = async (req, res, next) => {
  try {
    res.json({ success: true, data: await offerStripsService.getStripById(req.params.id) });
  } catch (err) { next(err); }
};

const create = async (req, res, next) => {
  try {
    res.status(201).json({ success: true, data: await offerStripsService.createStrip(req.body) });
  } catch (err) { next(err); }
};

const update = async (req, res, next) => {
  try {
    res.json({ success: true, data: await offerStripsService.updateStrip(req.params.id, req.body) });
  } catch (err) { next(err); }
};

const remove = async (req, res, next) => {
  try {
    res.json({ success: true, ...(await offerStripsService.deleteStrip(req.params.id)) });
  } catch (err) { next(err); }
};

module.exports = { getAll, getOne, create, update, remove };
