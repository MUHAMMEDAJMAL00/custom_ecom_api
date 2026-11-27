const { DataTypes } = require("sequelize");

// MySkin modules/categories, tenant-scoped. MySkin kept categories per branch
// (store_id); a shop's storefront shows one catalogue, so here they belong to the
// tenant and the slug is unique per tenant.
module.exports = (sequelize) => {
  const Category = sequelize.define(
    "Category",
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      tenant_id: { type: DataTypes.INTEGER, allowNull: false },
      parent_id: { type: DataTypes.INTEGER },
      name: { type: DataTypes.STRING(100), allowNull: false },
      slug: { type: DataTypes.STRING(100), allowNull: false },
      description: { type: DataTypes.TEXT },
      image_url: { type: DataTypes.TEXT },
      sort_order: { type: DataTypes.INTEGER, defaultValue: 0 },
      is_active: { type: DataTypes.TINYINT, defaultValue: 1 },
      is_demo: { type: DataTypes.TINYINT, defaultValue: 0 },
    },
    {
      tableName: "categories",
      underscored: true,
      timestamps: true,
      indexes: [{ fields: ["tenant_id", "slug"], unique: true }],
    },
  );

  Category.associate = () => {
    Category.belongsTo(Category, { foreignKey: "parent_id", as: "parent" });
    Category.hasMany(Category, { foreignKey: "parent_id", as: "children" });
  };

  return Category;
};
