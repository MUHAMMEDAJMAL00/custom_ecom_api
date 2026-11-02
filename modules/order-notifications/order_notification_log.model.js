"use strict";

const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const OrderNotificationLog = sequelize.define(
    "OrderNotificationLog",
    {
      tenant_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: "tenants", key: "id" }, onDelete: "CASCADE" },
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      sale_id: { type: DataTypes.INTEGER, allowNull: false },
      customer_id: { type: DataTypes.INTEGER, allowNull: true },
      event: { type: DataTypes.STRING(20), allowNull: false },
      channel: { type: DataTypes.STRING(10), allowNull: false },
      recipient: { type: DataTypes.STRING(150), allowNull: true },
      status: { type: DataTypes.ENUM("sent", "failed", "skipped"), allowNull: false },
      error: { type: DataTypes.TEXT, allowNull: true },
    },
    {
      tableName: "order_notification_logs",
      underscored: true,
      updatedAt: false,
      indexes: [{ unique: true, fields: ["sale_id", "event", "channel"], name: "uq_order_notification_event" }],
    },
  );

  return OrderNotificationLog;
};
