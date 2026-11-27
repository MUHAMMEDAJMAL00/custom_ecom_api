"use strict";

const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const Brand = sequelize.define(
    "Brand",
    {
      tenant_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: "tenants", key: "id" }, onDelete: "CASCADE" },
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      name: { type: DataTypes.STRING(100), allowNull: false },
      slug: { type: DataTypes.STRING(120), allowNull: false },
      logo_url: { type: DataTypes.TEXT, allowNull: true },
      description: { type: DataTypes.TEXT, allowNull: true },
      sort_order: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      is_active: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
      is_demo: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    },
    {
      tableName: "brands",
      indexes: [{ unique: true, fields: ["tenant_id", "slug"] }],
      underscored: true,
      paranoid: true,
    },
  );

  Brand.associate = (models) => {
    Brand.hasMany(models.Product, { foreignKey: "brand_id" });
  };

  return Brand;
};
