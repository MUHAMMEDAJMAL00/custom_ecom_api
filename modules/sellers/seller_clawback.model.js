"use strict";

const { DataTypes } = require("sequelize");

// Seller earnings to recover (returned goods already paid out); taken off the next payout
module.exports = (sequelize) => {
  const SellerClawback = sequelize.define(
    "SellerClawback",
    {
      tenant_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: "tenants", key: "id" }, onDelete: "CASCADE" },
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      seller_id: { type: DataTypes.INTEGER, allowNull: false },
      sale_item_id: { type: DataTypes.INTEGER, allowNull: false },
      return_id: { type: DataTypes.INTEGER, allowNull: true },
      store_id: { type: DataTypes.INTEGER, allowNull: false },
      amount: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
      payout_id: { type: DataTypes.INTEGER, allowNull: true },
      notes: { type: DataTypes.STRING(255), allowNull: true },
    },
    {
      tableName: "seller_clawbacks",
      underscored: true,
    },
  );
  return SellerClawback;
};
