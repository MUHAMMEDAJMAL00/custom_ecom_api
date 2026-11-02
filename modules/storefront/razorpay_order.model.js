"use strict";

const { DataTypes } = require("sequelize");

// A Razorpay order opened for one customer's cart (see migration 20240121).
module.exports = (sequelize) => {
  const RazorpayOrder = sequelize.define(
    "RazorpayOrder",
    {
      tenant_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: "tenants", key: "id" }, onDelete: "CASCADE" },
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      razorpay_order_id: { type: DataTypes.STRING(64), allowNull: false, unique: true },
      customer_id: { type: DataTypes.INTEGER, allowNull: false },
      store_id: { type: DataTypes.INTEGER, allowNull: false },
      amount: { type: DataTypes.INTEGER, allowNull: false },
      cart_hash: { type: DataTypes.STRING(64), allowNull: false },
      status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "created" },
      razorpay_payment_id: { type: DataTypes.STRING(64), allowNull: true, unique: true },
      sale_id: { type: DataTypes.INTEGER, allowNull: true },
      is_mock: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    },
    { tableName: "razorpay_orders", underscored: true },
  );

  return RazorpayOrder;
};
