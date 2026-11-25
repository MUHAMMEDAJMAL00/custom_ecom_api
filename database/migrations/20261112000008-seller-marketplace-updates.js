"use strict";

async function safeAddIndex(queryInterface, table, fields, options) {
  try {
    await queryInterface.addIndex(table, fields, options);
  } catch (err) {
    // MySQL already creates an index for foreign keys using the same default name.
    if (!/Duplicate key name/i.test(err.message || "")) throw err;
  }
}

// Multi-seller updates ported from MySkin (20240137, 20240138 and the seller lockout columns):
//  - sellers: sign-in lockout, and bank/UPI changes waiting for admin approval
//  - seller_clawbacks: earnings to recover when goods come back after a payout
//  - seller_payouts.clawback_amount: how much of that a payout took back

const addIndexIfMissing = async (queryInterface, table, fields, name) => {
  const indexes = await queryInterface.showIndex(table);
  if (!indexes.some((i) => i.name === name)) await safeAddIndex(queryInterface, table, fields, { name });
};

module.exports = {
  async up(queryInterface, Sequelize) {
    const sellers = await queryInterface.describeTable("sellers");
    const addSeller = async (name, spec) => {
      if (!sellers[name]) await queryInterface.addColumn("sellers", name, spec);
    };
    await addSeller("failed_logins", { type: Sequelize.INTEGER, allowNull: true, defaultValue: 0 });
    await addSeller("locked_until", { type: Sequelize.DATE, allowNull: true });
    await addSeller("pending_payout_details", { type: Sequelize.TEXT, allowNull: true });
    await addSeller("payout_details_requested_at", { type: Sequelize.DATE, allowNull: true });

    const tables = await queryInterface.showAllTables();
    if (!tables.includes("seller_clawbacks")) {
      await queryInterface.createTable("seller_clawbacks", {
        tenant_id: {
          type: Sequelize.INTEGER,
          allowNull: false,
          references: { model: "tenants", key: "id" },
          onDelete: "CASCADE",
        },
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
        seller_id: {
          type: Sequelize.INTEGER,
          allowNull: false,
          references: { model: "sellers", key: "id" },
          onDelete: "CASCADE",
        },
        sale_item_id: { type: Sequelize.INTEGER, allowNull: false },
        return_id: { type: Sequelize.INTEGER, allowNull: true },
        store_id: { type: Sequelize.INTEGER, allowNull: false },
        amount: { type: Sequelize.DECIMAL(12, 2), allowNull: false },
        payout_id: {
          type: Sequelize.INTEGER,
          allowNull: true,
          references: { model: "seller_payouts", key: "id" },
          onDelete: "SET NULL",
        },
        notes: { type: Sequelize.STRING(255), allowNull: true },
        created_at: { type: Sequelize.DATE, allowNull: false },
        updated_at: { type: Sequelize.DATE, allowNull: false },
      });
      await safeAddIndex(queryInterface, "seller_clawbacks", ["tenant_id", "seller_id", "payout_id"]);
      await addIndexIfMissing(queryInterface, "seller_clawbacks", ["sale_item_id"], "idx_seller_clawbacks_sale_item");
    }

    const payouts = await queryInterface.describeTable("seller_payouts");
    if (!payouts.clawback_amount) {
      await queryInterface.addColumn("seller_payouts", "clawback_amount", {
        type: Sequelize.DECIMAL(12, 2),
        allowNull: false,
        defaultValue: 0,
      });
    }

    // Hot paths for the seller portal and payout calculation.
    await addIndexIfMissing(queryInterface, "products", ["seller_id"], "idx_products_seller_id");
    await addIndexIfMissing(queryInterface, "sale_items", ["seller_id", "payout_id"], "idx_sale_items_seller_payout");
  },

  async down(queryInterface) {
    for (const [table, name] of [
      ["sale_items", "idx_sale_items_seller_payout"],
      ["products", "idx_products_seller_id"],
      ["seller_clawbacks", "idx_seller_clawbacks_sale_item"],
    ]) {
      const indexes = await queryInterface.showIndex(table).catch(() => []);
      if (indexes.some((i) => i.name === name)) await queryInterface.removeIndex(table, name);
    }
    await queryInterface.removeColumn("seller_payouts", "clawback_amount");
    await queryInterface.dropTable("seller_clawbacks");
    for (const col of ["failed_logins", "locked_until", "pending_payout_details", "payout_details_requested_at"]) {
      await queryInterface.removeColumn("sellers", col);
    }
  },
};
