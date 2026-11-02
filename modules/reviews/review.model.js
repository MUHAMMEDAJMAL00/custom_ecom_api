"use strict";

const { DataTypes } = require("sequelize");

// Product reviews and helpful votes (see migration 20240128).
module.exports = (sequelize) => {
  const ProductReview = sequelize.define(
    "ProductReview",
    {
      tenant_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: "tenants", key: "id" }, onDelete: "CASCADE" },
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      product_id: { type: DataTypes.INTEGER, allowNull: false },
      customer_id: { type: DataTypes.INTEGER, allowNull: false },
      sale_id: { type: DataTypes.INTEGER, allowNull: true },
      rating: { type: DataTypes.TINYINT, allowNull: false },
      title: { type: DataTypes.STRING(120), allowNull: true },
      body: { type: DataTypes.TEXT, allowNull: true },
      images: {
        type: DataTypes.TEXT,
        allowNull: true,
        get() {
          const raw = this.getDataValue("images");
          try { return raw ? JSON.parse(raw) : []; } catch { return []; }
        },
        set(value) {
          this.setDataValue("images", Array.isArray(value) && value.length ? JSON.stringify(value) : null);
        },
      },
      is_verified: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
      status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "published" },
      helpful_count: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    },
    { tableName: "product_reviews", underscored: true },
  );

  const ReviewHelpfulVote = sequelize.define(
    "ReviewHelpfulVote",
    {
      tenant_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: "tenants", key: "id" }, onDelete: "CASCADE" },
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      review_id: { type: DataTypes.INTEGER, allowNull: false },
      customer_id: { type: DataTypes.INTEGER, allowNull: false },
    },
    { tableName: "review_helpful_votes", underscored: true, updatedAt: false },
  );

  ProductReview.associate = (models) => {
    ProductReview.belongsTo(models.Product, { foreignKey: "product_id" });
    ProductReview.belongsTo(models.Customer, { foreignKey: "customer_id" });
  };

  return { ProductReview, ReviewHelpfulVote };
};
