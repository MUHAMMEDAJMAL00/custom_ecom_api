"use strict";

// Saved cards: one Razorpay customer per shop customer per Razorpay account (key id).
// Razorpay keeps the card tokens; this table only maps our customer to Razorpay's id.

module.exports = {
  async up(queryInterface, Sequelize) {
    const tables = (await queryInterface.showAllTables()).map((t) => (typeof t === "string" ? t : t.tableName));
    if (tables.includes("payment_customers")) return;
    await queryInterface.createTable("payment_customers", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      tenant_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: "tenants", key: "id" }, onDelete: "CASCADE" },
      customer_id: { type: Sequelize.INTEGER, allowNull: false },
      provider: { type: Sequelize.STRING(20), allowNull: false, defaultValue: "razorpay" },
      key_id: { type: Sequelize.STRING(64), allowNull: false },
      gateway_customer_id: { type: Sequelize.STRING(64), allowNull: false },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
    });
    await queryInterface.addIndex("payment_customers", ["customer_id", "key_id"], { unique: true, name: "payment_customers_customer_key" });
    await queryInterface.addIndex("payment_customers", ["tenant_id"], { name: "payment_customers_tenant_id" });
  },

  async down(queryInterface) {
    await queryInterface.dropTable("payment_customers");
  },
};
