"use strict";

const { DataTypes } = require("sequelize");

// A plan is only a template: it fills in a shop's subscription form. Each shop keeps its
// own copy (tenant_subscriptions), so editing or archiving a plan never changes a shop.

module.exports = (sequelize) => {
  const Plan = sequelize.define(
    "Plan",
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      public_id: { type: DataTypes.STRING(32), allowNull: false, unique: true },
      name: { type: DataTypes.STRING(100), allowNull: false },
      description: { type: DataTypes.STRING(500), allowNull: true },
      price: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
      // monthly | quarterly | half_yearly | yearly | lifetime
      billing_cycle: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "monthly" },
      trial_days: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      grace_days: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      is_default: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      is_active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      sort_order: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      // Archived plans are hidden from pickers but kept, so old records still make sense
      archived_at: { type: DataTypes.DATE, allowNull: true },
    },
    { tableName: "plans", underscored: true, timestamps: true },
  );

  return Plan;
};
