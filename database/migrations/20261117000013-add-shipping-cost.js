"use strict";

// What the shop pays the courier for an order. Kept separate from shipping_charge
// (what the customer pays) so profit reports can show the real shipping margin.

module.exports = {
  async up(queryInterface, Sequelize) {
    const columns = await queryInterface.describeTable("sales");
    if (!columns.shipping_cost) {
      await queryInterface.addColumn("sales", "shipping_cost", {
        type: Sequelize.DECIMAL(12, 2),
        allowNull: false,
        defaultValue: 0,
        after: "shipping_charge",
      });
    }
  },

  async down(queryInterface) {
    const columns = await queryInterface.describeTable("sales");
    if (columns.shipping_cost) await queryInterface.removeColumn("sales", "shipping_cost");
  },
};
