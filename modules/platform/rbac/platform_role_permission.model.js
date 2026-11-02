const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const PlatformRolePermission = sequelize.define(
    "PlatformRolePermission",
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      role_id: { type: DataTypes.INTEGER, allowNull: false },
      permission_id: { type: DataTypes.INTEGER, allowNull: false },
    },
    {
      tableName: "platform_role_permissions",
      underscored: true,
      timestamps: false,
      indexes: [{ unique: true, fields: ["role_id", "permission_id"] }],
    },
  );

  return PlatformRolePermission;
};
