"use strict";

const { DataTypes } = require("sequelize");

// MySkin modules/shared/ledger_account_mapping.model.js + tenant_id
module.exports = (sequelize) => {
  const LedgerAccountMapping = sequelize.define(
    "LedgerAccountMapping",
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      tenant_id: { type: DataTypes.INTEGER, allowNull: false },
      store_id: { type: DataTypes.INTEGER, allowNull: false },
      mapping_key: { type: DataTypes.STRING(80), allowNull: false },
      ledger_account_id: { type: DataTypes.INTEGER, allowNull: false },
    },
    {
      tableName: "ledger_account_mappings",
      underscored: true,
      indexes: [{ unique: true, fields: ["store_id", "mapping_key"] }, { fields: ["tenant_id"] }],
    },
  );

  LedgerAccountMapping.associate = (models) => {
    LedgerAccountMapping.belongsTo(models.LedgerAccount, { foreignKey: "ledger_account_id" });
  };

  return LedgerAccountMapping;
};
