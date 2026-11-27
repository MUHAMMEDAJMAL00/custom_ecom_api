"use strict";

// The tax invoice needs the branch GSTIN. Existing shops fall back to the tenant
// GSTIN saved at creation, so no shop loses its number after this migration.

module.exports = {
  async up(queryInterface, Sequelize) {
    const columns = await queryInterface.describeTable("stores");
    if (!columns.gstin) {
      await queryInterface.addColumn("stores", "gstin", {
        type: Sequelize.STRING(15),
        allowNull: true,
        after: "email",
      });
    }
  },

  async down(queryInterface) {
    const columns = await queryInterface.describeTable("stores");
    if (columns.gstin) await queryInterface.removeColumn("stores", "gstin");
  },
};
