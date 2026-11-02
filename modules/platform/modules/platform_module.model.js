const { DataTypes } = require("sequelize");

// Database mirror of catalogue.js, so the platform UI can list modules, show usage,
// and edit display fields. Behaviour (core, dependencies, permissions) comes from
// catalogue.js, never from this table.
module.exports = (sequelize) => {
  const PlatformModule = sequelize.define(
    "PlatformModule",
    {
      key: { type: DataTypes.STRING(50), primaryKey: true },
      label: { type: DataTypes.STRING(60), allowNull: false },
      group: { type: DataTypes.STRING(60), allowNull: false },
      description: { type: DataTypes.STRING(200), allowNull: true },
      is_core: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      is_built: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      depends_on: { type: DataTypes.JSON, allowNull: false, defaultValue: [] },
      permission_modules: { type: DataTypes.JSON, allowNull: false, defaultValue: [] },
      status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "active" }, // active | hidden
      sort_order: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    },
    {
      tableName: "modules",
      underscored: true,
      timestamps: true,
    },
  );

  return PlatformModule;
};
