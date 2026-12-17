"use strict";

const { DataTypes } = require("sequelize");

// Super Admin settings stored as key → JSON value (for example "billing": company details,
// GST rate and invoice prefix used on subscription invoices). See billing-settings.service.js.

module.exports = (sequelize) => sequelize.define(
  "PlatformSetting",
  {
    key: { type: DataTypes.STRING(50), primaryKey: true },
    value: { type: DataTypes.JSON, allowNull: false },
  },
  { tableName: "platform_settings", underscored: true, timestamps: true },
);
