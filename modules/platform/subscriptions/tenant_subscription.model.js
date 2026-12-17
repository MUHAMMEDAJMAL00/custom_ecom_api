"use strict";

const { DataTypes } = require("sequelize");

// One subscription per shop: the shop's own copy of the plan it was filled from.
// Status is worked out from the dates; last_status only records what was last logged.

module.exports = (sequelize) => {
  const TenantSubscription = sequelize.define(
    "TenantSubscription",
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      tenant_id: { type: DataTypes.INTEGER, allowNull: false, unique: true },
      // The template it was last filled from; informational only
      plan_id: { type: DataTypes.INTEGER, allowNull: true },
      plan_name: { type: DataTypes.STRING(100), allowNull: false },
      price: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
      billing_cycle: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "monthly" },
      grace_days: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      starts_at: { type: DataTypes.DATE, allowNull: false },
      trial_ends_at: { type: DataTypes.DATE, allowNull: true },
      // null = no end date (free or lifetime)
      ends_at: { type: DataTypes.DATE, allowNull: true },
      cancelled_at: { type: DataTypes.DATE, allowNull: true },
      // Which reminder (7, 3, 1, 0 days) was last emailed, so each is sent once (phase 2)
      last_alert_days: { type: DataTypes.INTEGER, allowNull: true },
      notes: { type: DataTypes.STRING(1000), allowNull: true },
      // Status last seen by the hourly check, so each change is logged once (status_changed event)
      last_status: { type: DataTypes.STRING(20), allowNull: true },
      // Bill-to details printed on this shop's invoices (blank = shop's legal name/GSTIN)
      bill_to_name: { type: DataTypes.STRING(200), allowNull: true },
      bill_to_gstin: { type: DataTypes.STRING(15), allowNull: true },
      bill_to_address: { type: DataTypes.STRING(500), allowNull: true },
      bill_to_state_code: { type: DataTypes.STRING(2), allowNull: true },
    },
    { tableName: "tenant_subscriptions", underscored: true, timestamps: true },
  );

  TenantSubscription.associate = (models) => {
    TenantSubscription.belongsTo(models.Tenant, { foreignKey: "tenant_id" });
    TenantSubscription.belongsTo(models.Plan, { foreignKey: "plan_id" });
  };

  return TenantSubscription;
};
