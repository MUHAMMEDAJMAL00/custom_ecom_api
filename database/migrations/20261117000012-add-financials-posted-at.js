"use strict";

// Accounting date for a sale: COD collected on delivery belongs to the delivery date,
// not the day the order was placed. Reports use this date so the ledger and sales
// reports always agree.

module.exports = {
  async up(queryInterface, Sequelize) {
    const columns = await queryInterface.describeTable("sales");
    if (!columns.financials_posted_at) {
      await queryInterface.addColumn("sales", "financials_posted_at", {
        type: Sequelize.DATE,
        allowNull: true,
      });
    }

    await queryInterface.sequelize.query(`
      UPDATE sales
         SET financials_posted_at = COALESCE(financials_posted_at, created_at, sale_date)
       WHERE financials_posted = 1
    `);
  },

  async down(queryInterface) {
    const columns = await queryInterface.describeTable("sales");
    if (columns.financials_posted_at) await queryInterface.removeColumn("sales", "financials_posted_at");
  },
};
