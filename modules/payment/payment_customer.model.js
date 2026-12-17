"use strict";

const { DataTypes } = require("sequelize");

// Saved cards: maps a shop customer to their Razorpay customer id on one Razorpay
// account (key id). Razorpay stores the card tokens; we never see or keep card data.
module.exports = (sequelize) => sequelize.define(
  "PaymentCustomer",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: "tenants", key: "id" }, onDelete: "CASCADE" },
    customer_id: { type: DataTypes.INTEGER, allowNull: false },
    provider: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "razorpay" },
    key_id: { type: DataTypes.STRING(64), allowNull: false },
    gateway_customer_id: { type: DataTypes.STRING(64), allowNull: false },
  },
  {
    tableName: "payment_customers",
    underscored: true,
    timestamps: true,
    indexes: [{ unique: true, fields: ["customer_id", "key_id"] }, { fields: ["tenant_id"] }],
  },
);
