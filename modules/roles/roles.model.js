const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const Role = sequelize.define(
    "Role",
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      tenant_id: { type: DataTypes.INTEGER, allowNull: false },
      name: { type: DataTypes.STRING(50), allowNull: false },
      description: { type: DataTypes.TEXT },
      // owner / admin / manager / staff — cannot be deleted or renamed
      is_system: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    },
    {
      tableName: "roles",
      underscored: true,
      updatedAt: false,
      indexes: [{ unique: true, fields: ["tenant_id", "name"] }],
    },
  );

  Role.associate = (models) => {
    Role.hasMany(models.User, { foreignKey: "role_id" });
    Role.belongsToMany(models.Permission, {
      through: models.RolePermission,
      foreignKey: "role_id",
    });
  };

  return Role;
};
