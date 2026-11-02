"use strict";

const returnsService = require("./returns.service");

const getAll = async (req, res, next) => {
  try {
    const { page = 1, limit = 20, search, refund_method, status } = req.query;
    const store_id = req.storeId;
    const result = await returnsService.getAllReturns({ store_id, page, limit, search, refund_method, status });
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
};

const getOne = async (req, res, next) => {
  try {
    const data = await returnsService.getReturnById(req.params.id, null, req.storeId);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
};

const create = async (req, res, next) => {
  try {
    // Store scope comes from the token (super admins: the sale's own store)
    const data = await returnsService.createReturn({ ...req.body, store_id: req.storeId }, req.user.id);
    res.status(201).json({ success: true, data });
  } catch (err) {
    next(err);
  }
};

const updateStatus = async (req, res, next) => {
  try {
    const { status } = req.body;
    const data = await returnsService.updateReturnStatus(req.params.id, status, req.user.id, req.storeId);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
};

// Customer return requests (from the website)
const approve = async (req, res, next) => {
  try {
    const result = await returnsService.approveCustomerReturn(req.params.id, req.body, req.user.id, req.storeId);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
};

const reject = async (req, res, next) => {
  try {
    const data = await returnsService.rejectCustomerReturn(req.params.id, req.body.reason, req.user.id, req.storeId);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
};

module.exports = { getAll, getOne, create, updateStatus, approve, reject };
