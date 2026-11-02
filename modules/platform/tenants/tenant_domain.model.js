const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const TenantDomain = sequelize.define(
    "TenantDomain",
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      tenant_id: { type: DataTypes.INTEGER, allowNull: false },
      domain: { type: DataTypes.STRING(253), allowNull: false, unique: true },
      type: { type: DataTypes.STRING(20), allowNull: false }, // subdomain | custom
      is_primary: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      verify_token: { type: DataTypes.STRING(64), allowNull: true },
      // Only verified domains resolve to the tenant. Subdomains are verified on creation.
      verified_at: { type: DataTypes.DATE, allowNull: true },
      ssl_status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "none" },
    },
    {
      tableName: "tenant_domains",
      underscored: true,
      timestamps: true,
      indexes: [{ fields: ["tenant_id"] }],
    },
  );

  TenantDomain.associate = (models) => {
    TenantDomain.belongsTo(models.Tenant, { foreignKey: "tenant_id" });
  };

  return TenantDomain;
};
