"use strict";

const { DataTypes } = require("sequelize");

// The last subscription invoice number used in each financial year (e.g. "2026-27").
// Numbers restart at 1 every April, as Indian GST invoices are numbered per financial year.

module.exports = (sequelize) => sequelize.define(
  "InvoiceSequence",
  {
    financial_year: { type: DataTypes.STRING(9), primaryKey: true },
    last_number: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  },
  { tableName: "invoice_sequences", underscored: true, timestamps: true },
);
