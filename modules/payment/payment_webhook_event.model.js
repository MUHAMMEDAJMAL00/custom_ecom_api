"use strict";

const { DataTypes } = require("sequelize");

// Every payment webhook received, keyed by the gateway's event id, so a retried or
// duplicated event is processed only once.
module.exports = (sequelize) => sequelize.define(
  "PaymentWebhookEvent",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    provider: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "razorpay" },
    event_id: { type: DataTypes.STRING(80), allowNull: false, unique: true },
    event: { type: DataTypes.STRING(60), allowNull: false },
    // No tenant_id column on purpose: webhooks arrive before the shop is known, and this
    // table is platform-only (never read by shop requests).
    shop_id: { type: DataTypes.INTEGER, allowNull: true },
    gateway_order_id: { type: DataTypes.STRING(64), allowNull: true },
    gateway_payment_id: { type: DataTypes.STRING(64), allowNull: true },
    // processed | ignored | unknown_order
    result: { type: DataTypes.STRING(20), allowNull: false },
    note: { type: DataTypes.STRING(300), allowNull: true },
  },
  { tableName: "payment_webhook_events", underscored: true, timestamps: true, updatedAt: false },
);
