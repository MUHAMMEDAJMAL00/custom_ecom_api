"use strict";

const { DataTypes } = require("sequelize");

// Email addresses from the storefront newsletter form (see migration 20240125).
module.exports = (sequelize) => {
  const NewsletterSubscriber = sequelize.define(
    "NewsletterSubscriber",
    {
      tenant_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: "tenants", key: "id" }, onDelete: "CASCADE" },
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      email: { type: DataTypes.STRING(150), allowNull: false },
      source: { type: DataTypes.STRING(40), allowNull: true },
    },
    { tableName: "newsletter_subscribers",
      indexes: [{ unique: true, fields: ["tenant_id", "email"] }], underscored: true, updatedAt: false },
  );

  return NewsletterSubscriber;
};
