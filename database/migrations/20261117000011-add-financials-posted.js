"use strict";

async function safeAddIndex(queryInterface, table, fields, options) {
  try {
    await queryInterface.addIndex(table, fields, options);
  } catch (err) {
    // MySQL already creates an index for foreign keys using the same default name.
    if (!/Duplicate key name/i.test(err.message || "")) throw err;
  }
}

// Reports must follow the ledger, not just the display status. Pending COD orders
// have no journal/ledger yet; delivery flips this on. Backfill existing rows from
// the old posting rules and from sale journal entries.

module.exports = {
  async up(queryInterface, Sequelize) {
    const columns = await queryInterface.describeTable("sales");
    if (!columns.financials_posted) {
      await queryInterface.addColumn("sales", "financials_posted", {
        type: Sequelize.TINYINT(1),
        allowNull: false,
        defaultValue: 0,
      });
    }

    await queryInterface.sequelize.query(`
      UPDATE sales
         SET financials_posted = 1
       WHERE status IN ('completed', 'delivered', 'partial_return', 'returned')
          OR (
               status IN ('confirmed', 'processing', 'shipped')
               AND (COALESCE(source, 'pos') <> 'online' OR payment_status = 'paid')
             )
          OR EXISTS (
               SELECT 1 FROM journal_entries je
                WHERE je.reference_type = 'sale'
                  AND je.reference_id = sales.id
                  AND je.tenant_id = sales.tenant_id
             )
    `);
  },

  async down(queryInterface) {
    const columns = await queryInterface.describeTable("sales");
    if (columns.financials_posted) await queryInterface.removeColumn("sales", "financials_posted");
  },
};
