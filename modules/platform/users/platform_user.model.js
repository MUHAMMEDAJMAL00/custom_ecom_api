const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const PlatformUser = sequelize.define(
    "PlatformUser",
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      name: { type: DataTypes.STRING(100), allowNull: false },
      email: { type: DataTypes.STRING(150), allowNull: false, unique: true },
      password_hash: { type: DataTypes.STRING(255), allowNull: false },
      password_changed_at: { type: DataTypes.DATE, allowNull: true },
      role: { type: DataTypes.STRING(30), allowNull: false, defaultValue: "platform_support" },
      platform_role_id: { type: DataTypes.INTEGER, allowNull: true },
      status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "active" },
      two_factor_secret: { type: DataTypes.STRING(255), allowNull: true },
      last_login_at: { type: DataTypes.DATE, allowNull: true },
    },
    {
      tableName: "platform_users",
      underscored: true,
      timestamps: true,
    },
  );

  // Hash and 2FA secret are never serialised into an API response
  PlatformUser.prototype.toJSON = function toJSON() {
    const values = this.get({ plain: true });
    delete values.password_hash;
    delete values.two_factor_secret;
    return values;
  };

  return PlatformUser;
};
