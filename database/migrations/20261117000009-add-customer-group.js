"use strict";

// Customer groups drive group-restricted coupons and auto offers
// (discounts.customer_group). Existing customers default to "all".
module.exports = {
  async up(queryInterface, Sequelize) {
    const columns = await queryInterface.describeTable("customers");
    if (!columns.customer_group) {
      await queryInterface.addColumn("customers", "customer_group", {
        type: Sequelize.STRING(20),
        allowNull: false,
        defaultValue: "all",
      });
    }
  },

  async down(queryInterface) {
    const columns = await queryInterface.describeTable("customers");
    if (columns.customer_group) await queryInterface.removeColumn("customers", "customer_group");
  },
};
