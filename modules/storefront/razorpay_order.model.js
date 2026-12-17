"use strict";

const { DataTypes } = require("sequelize");

// One online payment for one customer's checkout (the shop's payment transaction record).
// Created with the Razorpay order before Checkout opens; `status` is the internal claim
// state used by checkout (created → used, or captured / refunded when no order was made),
// `payment_status` is what the gateway says (created, authorized, captured, failed,
// cancelled, refunded, partially_refunded). See modules/payment.
module.exports = (sequelize) => {
  const RazorpayOrder = sequelize.define(
    "RazorpayOrder",
    {
      tenant_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: "tenants", key: "id" }, onDelete: "CASCADE" },
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      public_id: { type: DataTypes.STRING(32), allowNull: true, unique: true },
      provider: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "razorpay" },
      // shop | platform | env: whose Razorpay account took the payment
      account: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "platform" },
      mode: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "test" },
      key_id: { type: DataTypes.STRING(64), allowNull: true },
      razorpay_order_id: { type: DataTypes.STRING(64), allowNull: false, unique: true },
      customer_id: { type: DataTypes.INTEGER, allowNull: false },
      store_id: { type: DataTypes.INTEGER, allowNull: false },
      // Paise
      amount: { type: DataTypes.INTEGER, allowNull: false },
      currency: { type: DataTypes.STRING(3), allowNull: false, defaultValue: "INR" },
      cart_hash: { type: DataTypes.STRING(64), allowNull: false },
      status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "created" },
      payment_status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "created" },
      razorpay_payment_id: { type: DataTypes.STRING(64), allowNull: true, unique: true },
      method: { type: DataTypes.STRING(30), allowNull: true },
      signature_verified: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      error_code: { type: DataTypes.STRING(60), allowNull: true },
      error_description: { type: DataTypes.STRING(300), allowNull: true },
      // Paise refunded so far
      refunded_amount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      attempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      paid_at: { type: DataTypes.DATE, allowNull: true },
      failed_at: { type: DataTypes.DATE, allowNull: true },
      sale_id: { type: DataTypes.INTEGER, allowNull: true },
      is_mock: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    },
    {
      tableName: "razorpay_orders",
      underscored: true,
      indexes: [{ fields: ["tenant_id", "payment_status"] }, { fields: ["tenant_id", "created_at"] }],
    },
  );

  RazorpayOrder.associate = (models) => {
    RazorpayOrder.belongsTo(models.Tenant, { foreignKey: "tenant_id" });
    RazorpayOrder.belongsTo(models.Sale, { foreignKey: "sale_id" });
  };

  return RazorpayOrder;
};
