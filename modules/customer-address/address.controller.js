"use strict";

const { CustomerAddress, sequelize } = require("../../database/index");

// Same limit as the storefront address book and checkout
const MAX_ADDRESSES = 5;

const getAddresses = async (req, res, next) => {
  try {
    const addresses = await CustomerAddress.findAll({
      where: { customer_id: req.user.id },
      order: [["is_default", "DESC"], ["created_at", "DESC"]],
    });
    res.json({ success: true, data: addresses });
  } catch (err) { next(err); }
};

// Only one default address per customer
const makeOnlyDefault = async (customer_id, id, t) => {
  await CustomerAddress.update({ is_default: 0 }, { where: { customer_id, is_default: 1 }, transaction: t });
  await CustomerAddress.update({ is_default: 1 }, { where: { id, customer_id }, transaction: t });
};

const addAddress = async (req, res, next) => {
  try {
    const count = await CustomerAddress.count({ where: { customer_id: req.user.id } });
    if (count >= MAX_ADDRESSES) {
      return res.status(400).json({ success: false, message: `You can save up to ${MAX_ADDRESSES} addresses` });
    }
    const address = await sequelize.transaction(async (t) => {
      const created = await CustomerAddress.create({ ...req.body, customer_id: req.user.id }, { transaction: t });
      if (req.body.is_default) await makeOnlyDefault(req.user.id, created.id, t);
      return created;
    });
    res.status(201).json({ success: true, data: await address.reload() });
  } catch (err) { next(err); }
};

const updateAddress = async (req, res, next) => {
  try {
    const address = await CustomerAddress.findOne({ where: { id: req.params.id, customer_id: req.user.id } });
    if (!address) return res.status(404).json({ success: false, message: "Address not found" });
    await sequelize.transaction(async (t) => {
      // req.body is whitelisted by the schema; customer_id can never change
      await address.update(req.body, { transaction: t });
      if (req.body.is_default) await makeOnlyDefault(req.user.id, address.id, t);
    });
    res.json({ success: true, data: await address.reload() });
  } catch (err) { next(err); }
};

const deleteAddress = async (req, res, next) => {
  try {
    await CustomerAddress.destroy({ where: { id: req.params.id, customer_id: req.user.id } });
    res.json({ success: true, message: "Address deleted" });
  } catch (err) { next(err); }
};

module.exports = { getAddresses, addAddress, updateAddress, deleteAddress };
