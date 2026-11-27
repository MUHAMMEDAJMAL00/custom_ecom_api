const { DataTypes } = require("sequelize");

// A branch (outlet / warehouse) inside a tenant. Same table and name as MySkin
// ("stores", store_id, X-Store-ID) so copied MySkin modules keep working; the UI
// calls it "Branch" so it is never confused with a tenant.
module.exports = (sequelize) => {
  const Store = sequelize.define(
    "Store",
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      tenant_id: { type: DataTypes.INTEGER, allowNull: false },
      name: { type: DataTypes.STRING(150), allowNull: false },
      code: { type: DataTypes.STRING(20), allowNull: false },
      address: { type: DataTypes.TEXT },
      phone: { type: DataTypes.STRING(20) },
      email: { type: DataTypes.STRING(100) },
      gstin: { type: DataTypes.STRING(15) },
      currency: { type: DataTypes.STRING(10), defaultValue: "INR" },
      timezone: { type: DataTypes.STRING(50), defaultValue: "Asia/Kolkata" },
      allow_negative_stock: { type: DataTypes.TINYINT(1), defaultValue: 0 },
      is_active: { type: DataTypes.TINYINT, defaultValue: 1 },
    },
    {
      tableName: "stores",
      underscored: true,
      timestamps: true,
      paranoid: true,
      indexes: [{ unique: true, fields: ["tenant_id", "code"] }],
    },
  );

  Store.associate = (models) => {
    Store.hasMany(models.User, { foreignKey: "store_id" });
  };

  return Store;
};
