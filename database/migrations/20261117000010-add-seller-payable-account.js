"use strict";

async function safeAddIndex(queryInterface, table, fields, options) {
  try {
    await queryInterface.addIndex(table, fields, options);
  } catch (err) {
    // MySQL already creates an index for foreign keys using the same default name.
    if (!/Duplicate key name/i.test(err.message || "")) throw err;
  }
}

// Marketplace accounting: seller earnings are a liability between the sale and the
// payout. Existing shops get the account and mapping; new shops get them from
// chartOfAccounts.seed.js.

const { QueryTypes } = require("sequelize");

async function selectOne(queryInterface, sql, replacements) {
  const rows = await queryInterface.sequelize.query(sql, { replacements, type: QueryTypes.SELECT });
  return rows[0] || null;
}

module.exports = {
  async up(queryInterface) {
    const now = new Date();
    const stores = await queryInterface.sequelize.query(
      "SELECT id, tenant_id FROM stores",
      { type: QueryTypes.SELECT },
    );

    for (const store of stores) {
      const category = await selectOne(
        queryInterface,
        "SELECT id FROM account_categories WHERE tenant_id = ? AND store_id = ? AND name = ? LIMIT 1",
        [store.tenant_id, store.id, "Current Liability"],
      );
      // No chart of accounts for this branch: nothing to add.
      if (!category) continue;

      let account = await selectOne(
        queryInterface,
        "SELECT id FROM ledger_accounts WHERE tenant_id = ? AND store_id = ? AND name = ? LIMIT 1",
        [store.tenant_id, store.id, "Seller Payable"],
      );
      if (!account) {
        await queryInterface.bulkInsert("ledger_accounts", [{
          tenant_id: store.tenant_id,
          store_id: store.id,
          category_id: category.id,
          name: "Seller Payable",
          description: "Marketplace seller earnings waiting to be paid out",
          opening_balance: 0,
          is_active: 1,
          created_at: now,
          updated_at: now,
        }]);
        account = await selectOne(
          queryInterface,
          "SELECT id FROM ledger_accounts WHERE tenant_id = ? AND store_id = ? AND name = ? LIMIT 1",
          [store.tenant_id, store.id, "Seller Payable"],
        );
      }

      const mapping = await selectOne(
        queryInterface,
        "SELECT id FROM ledger_account_mappings WHERE store_id = ? AND mapping_key = ? LIMIT 1",
        [store.id, "seller_payable"],
      );
      if (!mapping && account) {
        await queryInterface.bulkInsert("ledger_account_mappings", [{
          tenant_id: store.tenant_id,
          store_id: store.id,
          mapping_key: "seller_payable",
          ledger_account_id: account.id,
          created_at: now,
          updated_at: now,
        }]);
      }
    }
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(
      "DELETE FROM ledger_account_mappings WHERE mapping_key = 'seller_payable'",
    );
    // Do not delete an account that already has journal lines; deactivate it instead.
    await queryInterface.sequelize.query(
      "UPDATE ledger_accounts SET is_active = 0 WHERE name = 'Seller Payable'",
    );
  },
};
