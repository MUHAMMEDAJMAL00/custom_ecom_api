"use strict";
const { DataTypes } = require("sequelize");

// Append-only: no API updates or deletes these rows.
module.exports = (sequelize) => {
  const PlatformAuditLog = sequelize.define(
    "PlatformAuditLog",
    {
      id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
      platform_user_id: { type: DataTypes.INTEGER, allowNull: true },
      tenant_id: { type: DataTypes.INTEGER, allowNull: true },
      action: { type: DataTypes.STRING(60), allowNull: false },
      entity_type: { type: DataTypes.STRING(50), allowNull: true },
      entity_id: { type: DataTypes.STRING(64), allowNull: true },
      old_values: { type: DataTypes.JSON, allowNull: true },
      new_values: { type: DataTypes.JSON, allowNull: true },
      ip_address: { type: DataTypes.STRING(50), allowNull: true },
      user_agent: { type: DataTypes.STRING(255), allowNull: true },
    },
    {
      tableName: "platform_audit_logs",
      underscored: true,
      updatedAt: false,
      indexes: [{ fields: ["tenant_id"] }, { fields: ["action"] }, { fields: ["created_at"] }],
    },
  );

  return PlatformAuditLog;
};
