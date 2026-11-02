const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const User = sequelize.define(
    "User",
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      tenant_id: { type: DataTypes.INTEGER, allowNull: false },
      store_id: { type: DataTypes.INTEGER },
      role_id: { type: DataTypes.INTEGER, allowNull: false },
      name: { type: DataTypes.STRING(100), allowNull: false },
      username: { type: DataTypes.STRING(50), allowNull: false },
      email: { type: DataTypes.STRING(100) },
      password_hash: { type: DataTypes.STRING(255), allowNull: false },
      password_changed_at: { type: DataTypes.DATE, allowNull: true },
      must_change_password: { type: DataTypes.TINYINT(1), allowNull: false, defaultValue: 0 },
      invite_token_hash: { type: DataTypes.STRING(64), allowNull: true },
      invite_expires_at: { type: DataTypes.DATE, allowNull: true },
      phone: { type: DataTypes.STRING(20) },
      is_active: { type: DataTypes.TINYINT, defaultValue: 1 },
      last_login: { type: DataTypes.DATE },
    },
    {
      tableName: "users",
      underscored: true,
      timestamps: true,
      paranoid: true,
      indexes: [
        { unique: true, fields: ["tenant_id", "username"] },
        { unique: true, fields: ["tenant_id", "email"] },
      ],
    },
  );

  User.associate = (models) => {
    User.belongsTo(models.Role, { foreignKey: "role_id" });
    User.belongsTo(models.Store, { foreignKey: "store_id" });
    User.belongsToMany(models.Store, {
      through: models.UserStoreAssign,
      foreignKey: "user_id",
      as: "assignedStores",
    });
  };

  // Password hash and invite token are never serialised into an API response
  User.prototype.toJSON = function toJSON() {
    const values = this.get({ plain: true });
    delete values.password_hash;
    delete values.invite_token_hash;
    return values;
  };

  return User;
};
