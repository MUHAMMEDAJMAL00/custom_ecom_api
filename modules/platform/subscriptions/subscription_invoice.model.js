"use strict";

const { DataTypes } = require("sequelize");

// GST tax invoice for one subscription payment. Seller and buyer details are copied in
// when it is issued, so later changes to settings or the shop never alter an old invoice.

module.exports = (sequelize) => {
  const SubscriptionInvoice = sequelize.define(
    "SubscriptionInvoice",
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      public_id: { type: DataTypes.STRING(32), allowNull: false, unique: true },
      tenant_id: { type: DataTypes.INTEGER, allowNull: false },
      subscription_id: { type: DataTypes.INTEGER, allowNull: false },
      payment_id: { type: DataTypes.INTEGER, allowNull: true },
      invoice_number: { type: DataTypes.STRING(40), allowNull: false, unique: true },
      financial_year: { type: DataTypes.STRING(9), allowNull: false },
      issue_date: { type: DataTypes.DATEONLY, allowNull: false },
      seller: { type: DataTypes.JSON, allowNull: false },
      buyer: { type: DataTypes.JSON, allowNull: false },
      description: { type: DataTypes.STRING(300), allowNull: false },
      sac_code: { type: DataTypes.STRING(10), allowNull: true },
      period_from: { type: DataTypes.DATEONLY, allowNull: true },
      period_to: { type: DataTypes.DATEONLY, allowNull: true },
      // Two-digit GST state code of the place of supply
      place_of_supply: { type: DataTypes.STRING(2), allowNull: true },
      is_interstate: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      taxable_amount: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
      gst_rate: { type: DataTypes.DECIMAL(5, 2), allowNull: false },
      cgst: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
      sgst: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
      igst: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
      total: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
      // issued | cancelled (a cancelled invoice keeps its number)
      status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "issued" },
      cancelled_at: { type: DataTypes.DATE, allowNull: true },
      cancel_reason: { type: DataTypes.STRING(300), allowNull: true },
    },
    { tableName: "subscription_invoices", underscored: true, timestamps: true, indexes: [{ fields: ["tenant_id"] }] },
  );

  SubscriptionInvoice.associate = (models) => {
    SubscriptionInvoice.belongsTo(models.SubscriptionPayment, { foreignKey: "payment_id", as: "payment" });
    SubscriptionInvoice.belongsTo(models.Tenant, { foreignKey: "tenant_id" });
  };

  return SubscriptionInvoice;
};
