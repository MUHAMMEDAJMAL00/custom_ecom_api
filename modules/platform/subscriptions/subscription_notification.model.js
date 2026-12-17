"use strict";

const { DataTypes } = require("sequelize");

// Every reminder the platform tried to send a shop about its plan, with the result,
// so Super Admin can see what the shop was told and when.

module.exports = (sequelize) => sequelize.define(
  "SubscriptionNotification",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    subscription_id: { type: DataTypes.INTEGER, allowNull: false },
    // reminder_7 | reminder_3 | reminder_1 | ended | invoice
    kind: { type: DataTypes.STRING(30), allowNull: false },
    channel: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "email" },
    recipient: { type: DataTypes.STRING(150), allowNull: true },
    subject: { type: DataTypes.STRING(200), allowNull: true },
    // sent | failed | skipped
    status: { type: DataTypes.STRING(20), allowNull: false },
    error: { type: DataTypes.STRING(300), allowNull: true },
  },
  {
    tableName: "subscription_notifications",
    underscored: true,
    timestamps: true,
    updatedAt: false,
    indexes: [{ fields: ["tenant_id"] }],
  },
);
