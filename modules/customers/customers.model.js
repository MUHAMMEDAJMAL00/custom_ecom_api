const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const Customer = sequelize.define(
    "Customer",
    {
      tenant_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: "tenants", key: "id" }, onDelete: "CASCADE" },
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      store_id: {
        type: DataTypes.INTEGER,
        allowNull: true,
        references: { model: "stores", key: "id" },
        onUpdate: "CASCADE",
        onDelete: "SET NULL",
      },
      name: { type: DataTypes.STRING(150), allowNull: false },
      email: { type: DataTypes.STRING(100) },
      phone: { type: DataTypes.STRING(20) },
      password_hash: { type: DataTypes.STRING(255), allowNull: true },
      password_changed_at: { type: DataTypes.DATE, allowNull: true },
      address: { type: DataTypes.TEXT },
      city: { type: DataTypes.STRING(100) },
      state: { type: DataTypes.STRING(100) },
      country: { type: DataTypes.STRING(100), defaultValue: "India" },
      postal_code: { type: DataTypes.STRING(20) },
      date_of_birth: { type: DataTypes.DATEONLY },
      gender: { type: DataTypes.STRING(10) },
      // Used by customer-group coupons and auto offers: all | member | vip | wholesale
      customer_group: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "all" },
      loyalty_points: { type: DataTypes.INTEGER, defaultValue: 0 },
      opening_balance: { type: DataTypes.DECIMAL(12, 2), defaultValue: 0.0 },
      balance: { type: DataTypes.DECIMAL(12, 2), defaultValue: 0.0 },
      credit_limit: { type: DataTypes.DECIMAL(12, 2), defaultValue: null, allowNull: true },
      notes: { type: DataTypes.TEXT },
      is_active: { type: DataTypes.TINYINT, defaultValue: 1 },
    },
    {
      tableName: "customers",
      underscored: true,
      paranoid: true,
    },
  );

  Customer.associate = (models) => {
    Customer.hasMany(models.Sale, { foreignKey: "customer_id" });
    Customer.hasMany(models.LoyaltyTransaction, { foreignKey: "customer_id" });
    Customer.hasMany(models.CustomerPayment, { foreignKey: "customer_id" });
    Customer.hasMany(models.CustomerRefreshToken, { foreignKey: "customer_id" });
    Customer.hasMany(models.CustomerCart, { foreignKey: "customer_id" });
    Customer.hasMany(models.CustomerWishlist, { foreignKey: "customer_id" });
    Customer.hasMany(models.CustomerAddress, { foreignKey: "customer_id" });
  };
  // The password hash is never serialised into an API response
  Customer.prototype.toJSON = function toJSON() {
    const values = this.get({ plain: true });
    delete values.password_hash;
    return values;
  };

  return Customer;
};
