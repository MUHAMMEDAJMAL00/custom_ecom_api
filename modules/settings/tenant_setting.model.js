const { DataTypes } = require("sequelize");

// Per-tenant JSON settings: theme, branding, seo, checkout, and the encrypted
// credential sets razorpay / smtp / centrix (see settings.registry.js).
module.exports = (sequelize) => {
  const TenantSetting = sequelize.define(
    "TenantSetting",
    {
      tenant_id: { type: DataTypes.INTEGER, primaryKey: true },
      setting_key: { type: DataTypes.STRING(50), primaryKey: true },
      value: { type: DataTypes.JSON, allowNull: false },
      is_secret: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    },
    {
      tableName: "tenant_settings",
      underscored: true,
      timestamps: true,
    },
  );

  TenantSetting.associate = (models) => {
    TenantSetting.belongsTo(models.Tenant, { foreignKey: "tenant_id" });
  };

  return TenantSetting;
};
