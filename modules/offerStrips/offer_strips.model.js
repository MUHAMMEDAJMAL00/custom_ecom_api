"use strict";

const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const OfferStrip = sequelize.define(
    "OfferStrip",
    {
      tenant_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: "tenants", key: "id" }, onDelete: "CASCADE" },
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      icon: { type: DataTypes.STRING(60), allowNull: true },
      badge: { type: DataTypes.STRING(20), allowNull: true },
      title: { type: DataTypes.STRING(80), allowNull: false },
      highlight: { type: DataTypes.STRING(80), allowNull: true },
      note: { type: DataTypes.STRING(120), allowNull: true },
      // Optional coupon: the storefront only shows this strip while the code is active.
      code: { type: DataTypes.STRING(50), allowNull: true },
      sort_order: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      is_active: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    },
    {
      tableName: "offer_strips",
      underscored: true,
      timestamps: true,
      indexes: [{ fields: ["is_active", "sort_order"] }],
    },
  );

  return OfferStrip;
};
