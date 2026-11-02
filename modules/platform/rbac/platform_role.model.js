const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const PlatformRole = sequelize.define(
    "PlatformRole",
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      name: { type: DataTypes.STRING(50), allowNull: false, unique: true },
      label: { type: DataTypes.STRING(100), allowNull: false },
      description: { type: DataTypes.TEXT, allowNull: true },
      is_system: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    },
    {
      tableName: "platform_roles",
      underscored: true,
      updatedAt: false,
    },
  );

  PlatformRole.associate = (models) => {
    PlatformRole.hasMany(models.PlatformUser, { foreignKey: "platform_role_id" });
    PlatformRole.belongsToMany(models.PlatformPermission, {
      through: models.PlatformRolePermission,
      foreignKey: "role_id",
      otherKey: "permission_id",
      as: "permissions",
    });
  };

  return PlatformRole;
};
