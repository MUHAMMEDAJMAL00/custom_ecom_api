const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const PlatformPermission = sequelize.define(
    "PlatformPermission",
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      module: { type: DataTypes.STRING(50), allowNull: false },
      action: { type: DataTypes.STRING(30), allowNull: false },
      description: { type: DataTypes.STRING(200), allowNull: true },
    },
    {
      tableName: "platform_permissions",
      underscored: true,
      timestamps: false,
      indexes: [{ unique: true, fields: ["module", "action"] }],
    },
  );

  PlatformPermission.associate = (models) => {
    PlatformPermission.belongsToMany(models.PlatformRole, {
      through: models.PlatformRolePermission,
      foreignKey: "permission_id",
      otherKey: "role_id",
      as: "roles",
    });
  };

  return PlatformPermission;
};
