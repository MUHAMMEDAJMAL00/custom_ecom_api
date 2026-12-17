"use strict";

const { DataTypes } = require("sequelize");

// One row per payment a shop made for its subscription (recorded by Super Admin).
// Each payment made after phase 3 has one GST invoice (subscription_invoices.payment_id).

module.exports = (sequelize) => {
  const SubscriptionPayment = sequelize.define(
    "SubscriptionPayment",
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      public_id: { type: DataTypes.STRING(32), allowNull: false, unique: true },
      tenant_id: { type: DataTypes.INTEGER, allowNull: false },
      subscription_id: { type: DataTypes.INTEGER, allowNull: false },
      // The total received, GST included
      amount: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
      // cash | upi | bank | card | other
      method: { type: DataTypes.STRING(20), allowNull: false },
      reference: { type: DataTypes.STRING(100), allowNull: true },
      paid_on: { type: DataTypes.DATEONLY, allowNull: false },
      note: { type: DataTypes.STRING(500), allowNull: true },
      // Months this payment added to the end date (0 = none)
      extended_months: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      // End date before and after this payment extended it; used to undo it exactly
      ends_before: { type: DataTypes.DATE, allowNull: true },
      ends_after: { type: DataTypes.DATE, allowNull: true },
      // received | void
      status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "received" },
      recorded_by: { type: DataTypes.INTEGER, allowNull: true },
    },
    { tableName: "subscription_payments", underscored: true, timestamps: true, indexes: [{ fields: ["tenant_id"] }] },
  );

  SubscriptionPayment.associate = (models) => {
    SubscriptionPayment.belongsTo(models.PlatformUser, { foreignKey: "recorded_by", as: "recorder" });
    SubscriptionPayment.hasOne(models.SubscriptionInvoice, { foreignKey: "payment_id", as: "invoice" });
  };

  return SubscriptionPayment;
};
