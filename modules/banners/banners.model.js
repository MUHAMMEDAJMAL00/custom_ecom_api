"use strict";

const { DataTypes } = require("sequelize");

// MySkin modules/banners/banners.model.js + tenant_id
module.exports = (sequelize) => {
  const Banner = sequelize.define(
    "Banner",
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      tenant_id: { type: DataTypes.INTEGER, allowNull: false },
      // Which storefront slot the banner fills. Only home_hero exists today; the
      // column keeps room for future sections (category strips, offers, ...).
      placement: { type: DataTypes.STRING(40), allowNull: false, defaultValue: "home_hero" },
      eyebrow: { type: DataTypes.STRING(80), allowNull: true },
      title: { type: DataTypes.STRING(120), allowNull: false },
      title_line2: { type: DataTypes.STRING(120), allowNull: true },
      text: { type: DataTypes.STRING(255), allowNull: true },
      cta_label: { type: DataTypes.STRING(60), allowNull: true },
      script: { type: DataTypes.STRING(60), allowNull: true },
      image_url: { type: DataTypes.TEXT, allowNull: true },
      products_image_url: { type: DataTypes.TEXT, allowNull: true },
      category_id: { type: DataTypes.INTEGER, allowNull: true },
      link_url: { type: DataTypes.STRING(500), allowNull: true },
      sort_order: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      is_active: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
      is_demo: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    },
    {
      tableName: "banners",
      underscored: true,
      timestamps: true,
      indexes: [{ fields: ["tenant_id", "placement", "is_active", "sort_order"] }],
    },
  );

  Banner.associate = (models) => {
    Banner.belongsTo(models.Category, { foreignKey: "category_id", as: "category" });
  };

  return Banner;
};
