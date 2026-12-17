"use strict";

// The end date before and after a payment extended it, so cancelling that payment's invoice
// can put the end date back exactly (docs/subscriptions-plan.md, phase 3).

module.exports = {
  async up(queryInterface, Sequelize) {
    const columns = await queryInterface.describeTable("subscription_payments");
    if (!columns.ends_before) await queryInterface.addColumn("subscription_payments", "ends_before", { type: Sequelize.DATE, allowNull: true });
    if (!columns.ends_after) await queryInterface.addColumn("subscription_payments", "ends_after", { type: Sequelize.DATE, allowNull: true });
  },

  async down(queryInterface) {
    const columns = await queryInterface.describeTable("subscription_payments");
    if (columns.ends_before) await queryInterface.removeColumn("subscription_payments", "ends_before");
    if (columns.ends_after) await queryInterface.removeColumn("subscription_payments", "ends_after");
  },
};
