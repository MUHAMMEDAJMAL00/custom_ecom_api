"use strict";

const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const PlatformRefreshToken = sequelize.define(
    "PlatformRefreshToken",
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      platform_user_id: { type: DataTypes.INTEGER, allowNull: false },
      token_hash: { type: DataTypes.STRING(255), allowNull: false, unique: true },
      expires_at: { type: DataTypes.DATE, allowNull: false },
      used_at: { type: DataTypes.DATE, allowNull: true },
    },
    {
      tableName: "platform_refresh_tokens",
      underscored: true,
      updatedAt: false,
      indexes: [{ fields: ["platform_user_id"] }],
    },
  );

  PlatformRefreshToken.associate = (models) => {
    PlatformRefreshToken.belongsTo(models.PlatformUser, { foreignKey: "platform_user_id" });
  };

  return PlatformRefreshToken;
};
