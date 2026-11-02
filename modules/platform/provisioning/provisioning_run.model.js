const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const ProvisioningRun = sequelize.define(
    "ProvisioningRun",
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      tenant_id: { type: DataTypes.INTEGER, allowNull: false },
      status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "running" }, // running | succeeded | failed
      current_step: { type: DataTypes.STRING(50), allowNull: true },
      steps: { type: DataTypes.JSON, allowNull: false, defaultValue: [] },
      // Wizard input without the owner password, kept so a failed run can be retried
      payload: { type: DataTypes.JSON, allowNull: false },
      error: { type: DataTypes.TEXT, allowNull: true },
      created_by: { type: DataTypes.INTEGER, allowNull: true },
      started_at: { type: DataTypes.DATE, allowNull: false },
      finished_at: { type: DataTypes.DATE, allowNull: true },
    },
    {
      tableName: "provisioning_runs",
      underscored: true,
      timestamps: false,
      indexes: [{ fields: ["tenant_id"] }],
    },
  );

  ProvisioningRun.associate = (models) => {
    ProvisioningRun.belongsTo(models.Tenant, { foreignKey: "tenant_id" });
  };

  return ProvisioningRun;
};
