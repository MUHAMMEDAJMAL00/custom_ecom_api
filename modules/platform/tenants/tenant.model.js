const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const Tenant = sequelize.define(
    "Tenant",
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      // Opaque id for URLs that must not reveal the numeric id (payment webhooks)
      public_id: { type: DataTypes.STRING(32), allowNull: false, unique: true },
      name: { type: DataTypes.STRING(150), allowNull: false },
      slug: { type: DataTypes.STRING(40), allowNull: false, unique: true },
      legal_name: { type: DataTypes.STRING(200), allowNull: true },
      gstin: { type: DataTypes.STRING(15), allowNull: true },
      email: { type: DataTypes.STRING(150), allowNull: false },
      phone: { type: DataTypes.STRING(20), allowNull: true },
      status: { type: DataTypes.STRING(30), allowNull: false, defaultValue: "provisioning" },
      currency: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "INR" },
      timezone: { type: DataTypes.STRING(50), allowNull: false, defaultValue: "Asia/Kolkata" },
      locale: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "en-IN" },
      layout_template: { type: DataTypes.STRING(30), allowNull: false, defaultValue: "classic" },
      logo_url: { type: DataTypes.STRING(500), allowNull: true },
      favicon_url: { type: DataTypes.STRING(500), allowNull: true },
      suspended_reason: { type: DataTypes.TEXT, allowNull: true },
      suspended_at: { type: DataTypes.DATE, allowNull: true },
      deleted_at: { type: DataTypes.DATE, allowNull: true },
      created_by: { type: DataTypes.INTEGER, allowNull: true },
    },
    {
      tableName: "tenants",
      underscored: true,
      timestamps: true,
      indexes: [{ fields: ["status"] }],
    },
  );

  Tenant.associate = (models) => {
    Tenant.hasMany(models.TenantDomain, { foreignKey: "tenant_id", as: "domains" });
    Tenant.hasMany(models.TenantModule, { foreignKey: "tenant_id", as: "modules" });
    Tenant.hasMany(models.TenantSetting, { foreignKey: "tenant_id", as: "settings" });
    Tenant.hasMany(models.ProvisioningRun, { foreignKey: "tenant_id", as: "runs" });
  };

  return Tenant;
};
