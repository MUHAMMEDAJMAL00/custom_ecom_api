"use strict";

// Marks rows created by the Home & Living starter catalogue so a platform admin can
// remove only the sample data later. Real rows default to 0 and are never touched.

const TABLES = ["products", "categories", "brands", "banners"];

module.exports = {
  async up(queryInterface, Sequelize) {
    for (const table of TABLES) {
      const columns = await queryInterface.describeTable(table);
      if (!columns.is_demo) {
        await queryInterface.addColumn(table, "is_demo", {
          type: Sequelize.TINYINT,
          allowNull: false,
          defaultValue: 0,
          after: "is_active",
        });
      }
    }
  },

  async down(queryInterface) {
    for (const table of TABLES) {
      const columns = await queryInterface.describeTable(table);
      if (columns.is_demo) await queryInterface.removeColumn(table, "is_demo");
    }
  },
};
