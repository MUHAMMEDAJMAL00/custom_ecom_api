const { DataTypes } = require("sequelize");

// One row per module a tenant has ever had. Disabling keeps the row (enabled = false)
// and the module's data, so enabling again restores everything.
module.exports = (sequelize) => {
  const TenantModule = sequelize.define(
    "TenantModule",
    {
      tenant_id: { type: DataTypes.INTEGER, primaryKey: true },
      module_key: { type: DataTypes.STRING(50), primaryKey: true },
      enabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      changed_by: { type: DataTypes.INTEGER, allowNull: true }, // platform_users.id
      limits: { type: DataTypes.JSON, allowNull: true },
    },
    {
      tableName: "tenant_modules",
      underscored: true,
      timestamps: true,
    },
  );

  TenantModule.associate = (models) => {
    TenantModule.belongsTo(models.Tenant, { foreignKey: "tenant_id" });
  };

  return TenantModule;
};
