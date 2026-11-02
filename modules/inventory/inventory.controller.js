"use strict";

const inventoryService = require("./inventory.service");
const AppError = require("../../utils/AppError");

// Store the request acts on. Only super admins may name another store; everyone
// else works in their own (token/assigned) store, whatever the request says.
const scopedStore = (req, requested) => {
  const asked = parseInt(requested, 10) || null;
  if (req.isSuperAdmin) return asked || req.storeId || null;
  if (!req.storeId) throw new AppError("No store selected", 400);
  return req.storeId;
};

const getAll = async (req, res, next) => {
  try {
    const { type, product_id, page = 1, limit = 20, search } = req.query;
    const store_id = scopedStore(req, req.query.store_id);
    if (type === "batches") {
      const data = await inventoryService.getAllBatches({
        store_id,
        product_id,
        page,
        limit,
        search,
      });
      return res.json({ success: true, ...data });
    }
    const result = await inventoryService.getAllInventory(
      store_id,
      page,
      limit,
      search,
      product_id,
    );
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
};

const getByProduct = async (req, res, next) => {
  try {
    const store_id = scopedStore(req, req.query.store_id);
    const data = await inventoryService.getProductInventory(
      req.params.product_id,
      store_id,
    );
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
};

const getLowStock = async (req, res, next) => {
  try {
    const store_id = scopedStore(req, req.query.store_id);
    const data = await inventoryService.getLowStock(store_id);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
};

const adjust = async (req, res, next) => {
  try {
    const store_id = scopedStore(req, req.body.store_id || req.query.store_id);
    const data = await inventoryService.adjustStock({ ...req.body, store_id }, req.user.id);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
};

const transfer = async (req, res, next) => {
  try {
    // Stock can only leave the caller's own store
    const from_store_id = scopedStore(req, req.body.from_store_id);
    if (parseInt(req.body.to_store_id, 10) === from_store_id) {
      throw new AppError("Choose a different destination store", 400);
    }
    const data = await inventoryService.transferStock({ ...req.body, from_store_id }, req.user.id);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
};

const getMovements = async (req, res, next) => {
  try {
    const { product_id, page = 1, limit = 20, movement_type } = req.query;
    const store_id = scopedStore(req, req.query.store_id);
    const result = await inventoryService.getMovements(
      product_id,
      store_id,
      page,
      limit,
      movement_type,
    );
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
};

module.exports = {
  getAll,
  getByProduct,
  getLowStock,
  adjust,
  transfer,
  getMovements,
};
