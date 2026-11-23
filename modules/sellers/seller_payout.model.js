"use strict";

const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const SellerPayout = sequelize.define(
    "SellerPayout",
    {
      tenant_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: "tenants", key: "id" }, onDelete: "CASCADE" },
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      seller_id: { type: DataTypes.INTEGER, allowNull: false },
      payout_number: { type: DataTypes.STRING(30), allowNull: false },
      period_from: { type: DataTypes.DATEONLY, allowNull: true },
      period_to: { type: DataTypes.DATEONLY, allowNull: false },
      line_count: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      gross_sales: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
      commission_amount: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
      // Returns recovered from this payout (goods returned after an earlier payout)
      clawback_amount: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
      net_payable: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
      status: { type: DataTypes.ENUM("pending", "paid", "cancelled"), allowNull: false, defaultValue: "pending" },
      payment_method: { type: DataTypes.STRING(30), allowNull: true },
      payment_reference: { type: DataTypes.STRING(100), allowNull: true },
      paid_at: { type: DataTypes.DATE, allowNull: true },
      notes: { type: DataTypes.TEXT, allowNull: true },
      created_by: { type: DataTypes.INTEGER, allowNull: true },
    },
    {
      tableName: "seller_payouts",
      indexes: [{ unique: true, fields: ["tenant_id", "payout_number"] }],
      underscored: true,
    },
  );

  SellerPayout.associate = (models) => {
    SellerPayout.belongsTo(models.Seller, { foreignKey: "seller_id" });
    SellerPayout.hasMany(models.SaleItem, { foreignKey: "payout_id", as: "items" });
  };

  return SellerPayout;
};
