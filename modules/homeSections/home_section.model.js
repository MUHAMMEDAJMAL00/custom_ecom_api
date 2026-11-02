"use strict";

const { DataTypes } = require("sequelize");

// MySkin modules/homeSections/home_section.model.js + tenant_id.
// section_key is unique per tenant (it was globally unique in MySkin).
module.exports = (sequelize) => {
  const HomeSection = sequelize.define(
    "HomeSection",
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      tenant_id: { type: DataTypes.INTEGER, allowNull: false },
      section_key: { type: DataTypes.STRING(40), allowNull: false },
      name: { type: DataTypes.STRING(80), allowNull: false },
      eyebrow: { type: DataTypes.STRING(80), allowNull: true },
      title: { type: DataTypes.STRING(120), allowNull: true },
      subtitle: { type: DataTypes.STRING(200), allowNull: true },
      highlight: { type: DataTypes.STRING(120), allowNull: true },
      cta_label: { type: DataTypes.STRING(40), allowNull: true },
      image_url: { type: DataTypes.STRING(500), allowNull: true },
      link_url: { type: DataTypes.STRING(300), allowNull: true },
      category_id: { type: DataTypes.INTEGER, allowNull: true },
      sort_order: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      is_active: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    },
    {
      tableName: "home_sections",
      underscored: true,
      indexes: [{ unique: true, fields: ["tenant_id", "section_key"] }],
    },
  );

  const HomeSectionItem = sequelize.define(
    "HomeSectionItem",
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      tenant_id: { type: DataTypes.INTEGER, allowNull: false },
      section_key: { type: DataTypes.STRING(40), allowNull: false },
      eyebrow: { type: DataTypes.STRING(80), allowNull: true },
      title: { type: DataTypes.STRING(120), allowNull: false },
      subtitle: { type: DataTypes.STRING(200), allowNull: true },
      icon: { type: DataTypes.STRING(60), allowNull: true },
      image_url: { type: DataTypes.STRING(500), allowNull: true },
      style: { type: DataTypes.STRING(20), allowNull: true },
      tint: { type: DataTypes.STRING(20), allowNull: true },
      link_url: { type: DataTypes.STRING(300), allowNull: true },
      category_id: { type: DataTypes.INTEGER, allowNull: true },
      product_id: { type: DataTypes.INTEGER, allowNull: true },
      sort_order: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      is_active: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    },
    {
      tableName: "home_section_items",
      underscored: true,
      indexes: [{ fields: ["tenant_id", "section_key", "is_active", "sort_order"] }],
    },
  );

  return { HomeSection, HomeSectionItem };
};
