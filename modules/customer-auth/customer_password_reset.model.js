"use strict";

const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const CustomerPasswordReset = sequelize.define(
    "CustomerPasswordReset",
    {
      tenant_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: "tenants", key: "id" }, onDelete: "CASCADE" },
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      customer_id: { type: DataTypes.INTEGER, allowNull: false },
      channel: { type: DataTypes.STRING(10), allowNull: false },
      otp_hash: { type: DataTypes.STRING(255), allowNull: false },
      attempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      reset_token_hash: { type: DataTypes.STRING(255), allowNull: true },
      expires_at: { type: DataTypes.DATE, allowNull: false },
      verified_at: { type: DataTypes.DATE, allowNull: true },
      used_at: { type: DataTypes.DATE, allowNull: true },
      request_ip: { type: DataTypes.STRING(64), allowNull: true },
    },
    {
      tableName: "customer_password_resets",
      underscored: true,
      updatedAt: false,
    },
  );

  CustomerPasswordReset.associate = (models) => {
    CustomerPasswordReset.belongsTo(models.Customer, { foreignKey: "customer_id" });
  };

  return CustomerPasswordReset;
};
