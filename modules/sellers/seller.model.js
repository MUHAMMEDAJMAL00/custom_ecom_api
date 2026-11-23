"use strict";

const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const Seller = sequelize.define(
    "Seller",
    {
      tenant_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: "tenants", key: "id" }, onDelete: "CASCADE" },
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      store_id: { type: DataTypes.INTEGER, allowNull: true },
      business_name: { type: DataTypes.STRING(150), allowNull: false },
      owner_name: { type: DataTypes.STRING(150), allowNull: false },
      email: { type: DataTypes.STRING(150), allowNull: false },
      phone: { type: DataTypes.STRING(20), allowNull: false },
      password_hash: { type: DataTypes.STRING(255), allowNull: false },
      // Sign-in lockout (see modules/shared/loginLockout.js)
      failed_logins: { type: DataTypes.INTEGER, defaultValue: 0 },
      locked_until: { type: DataTypes.DATE, allowNull: true },
      gst_number: { type: DataTypes.STRING(20), allowNull: true },
      pan_number: { type: DataTypes.STRING(20), allowNull: true },
      address: { type: DataTypes.TEXT, allowNull: true },
      city: { type: DataTypes.STRING(100), allowNull: true },
      state: { type: DataTypes.STRING(100), allowNull: true },
      postal_code: { type: DataTypes.STRING(20), allowNull: true },
      bank_account_name: { type: DataTypes.STRING(150), allowNull: true },
      bank_account_number: { type: DataTypes.STRING(40), allowNull: true },
      bank_ifsc: { type: DataTypes.STRING(20), allowNull: true },
      upi_id: { type: DataTypes.STRING(100), allowNull: true },
      // Bank/UPI change waiting for admin approval (JSON of the four payout fields)
      pending_payout_details: {
        type: DataTypes.TEXT,
        allowNull: true,
        get() {
          const raw = this.getDataValue("pending_payout_details");
          try { return raw ? JSON.parse(raw) : null; } catch (_) { return null; }
        },
      },
      payout_details_requested_at: { type: DataTypes.DATE, allowNull: true },
      // Platform commission % on this seller's sale lines; null = platform default
      commission_rate: { type: DataTypes.DECIMAL(5, 2), allowNull: true },
      status: {
        type: DataTypes.ENUM("pending", "approved", "rejected", "suspended"),
        allowNull: false,
        defaultValue: "pending",
      },
      rejection_reason: { type: DataTypes.TEXT, allowNull: true },
      approved_by: { type: DataTypes.INTEGER, allowNull: true },
      approved_at: { type: DataTypes.DATE, allowNull: true },
      last_login: { type: DataTypes.DATE, allowNull: true },
    },
    {
      tableName: "sellers",
      indexes: [{ unique: true, fields: ["tenant_id", "email"] }],
      underscored: true,
      paranoid: true,
      defaultScope: { attributes: { exclude: ["password_hash"] } },
      scopes: { withPassword: { attributes: { include: ["password_hash"] } } },
    },
  );

  Seller.associate = (models) => {
    Seller.belongsTo(models.Store, { foreignKey: "store_id" });
    Seller.hasMany(models.Product, { foreignKey: "seller_id" });
    Seller.hasMany(models.SellerPayout, { foreignKey: "seller_id", as: "Payouts" });
  };

  return Seller;
};
