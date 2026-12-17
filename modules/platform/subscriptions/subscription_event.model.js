"use strict";

const { DataTypes } = require("sequelize");

// History of a shop's subscription: every change and every recorded payment.

module.exports = (sequelize) => {
  const SubscriptionEvent = sequelize.define(
    "SubscriptionEvent",
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      tenant_id: { type: DataTypes.INTEGER, allowNull: false },
      subscription_id: { type: DataTypes.INTEGER, allowNull: false },
      // created | edited | extended | reset | payment | cancelled | reactivated
      action: { type: DataTypes.STRING(30), allowNull: false },
      amount: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
      // cash | upi | bank | card | other
      method: { type: DataTypes.STRING(20), allowNull: true },
      reference: { type: DataTypes.STRING(100), allowNull: true },
      paid_on: { type: DataTypes.DATEONLY, allowNull: true },
      note: { type: DataTypes.STRING(500), allowNull: true },
      old_values: { type: DataTypes.JSON, allowNull: true },
      new_values: { type: DataTypes.JSON, allowNull: true },
      platform_user_id: { type: DataTypes.INTEGER, allowNull: true },
    },
    {
      tableName: "subscription_events",
      underscored: true,
      timestamps: true,
      updatedAt: false,
      indexes: [{ fields: ["tenant_id"] }, { fields: ["subscription_id"] }],
    },
  );

  SubscriptionEvent.associate = (models) => {
    SubscriptionEvent.belongsTo(models.PlatformUser, { foreignKey: "platform_user_id" });
  };

  return SubscriptionEvent;
};
