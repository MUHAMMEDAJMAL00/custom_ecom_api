"use strict";

const crypto = require("crypto");

// Payment module (modules/payment): razorpay_orders becomes the shop's payment
// transaction record (gateway status, method, signature check, errors, refunds, which
// account and mode took it), and payment_webhook_events makes webhooks idempotent.
// Existing rows are kept and filled in; no order (sales) table changes.

const COLUMNS = (Sequelize) => ({
  public_id: { type: Sequelize.STRING(32), allowNull: true },
  provider: { type: Sequelize.STRING(20), allowNull: false, defaultValue: "razorpay" },
  account: { type: Sequelize.STRING(10), allowNull: false, defaultValue: "platform" },
  mode: { type: Sequelize.STRING(10), allowNull: false, defaultValue: "test" },
  key_id: { type: Sequelize.STRING(64), allowNull: true },
  currency: { type: Sequelize.STRING(3), allowNull: false, defaultValue: "INR" },
  payment_status: { type: Sequelize.STRING(20), allowNull: false, defaultValue: "created" },
  method: { type: Sequelize.STRING(30), allowNull: true },
  signature_verified: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
  error_code: { type: Sequelize.STRING(60), allowNull: true },
  error_description: { type: Sequelize.STRING(300), allowNull: true },
  refunded_amount: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
  attempts: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
  paid_at: { type: Sequelize.DATE, allowNull: true },
  failed_at: { type: Sequelize.DATE, allowNull: true },
});

module.exports = {
  async up(queryInterface, Sequelize) {
    const existing = await queryInterface.describeTable("razorpay_orders");
    for (const [name, spec] of Object.entries(COLUMNS(Sequelize))) {
      if (!existing[name]) await queryInterface.addColumn("razorpay_orders", name, spec);
    }

    // Fill in rows made before this migration
    const [rows] = await queryInterface.sequelize.query("SELECT id, status, is_mock, sale_id, updated_at FROM razorpay_orders WHERE public_id IS NULL");
    for (const row of rows) {
      const paid = row.status === "used" || row.status === "captured";
      const paymentStatus = row.status === "refunded" ? "refunded" : paid ? "captured" : "created";
      await queryInterface.sequelize.query(
        "UPDATE razorpay_orders SET public_id = ?, payment_status = ?, signature_verified = ?, paid_at = ? WHERE id = ?",
        { replacements: [crypto.randomBytes(16).toString("hex"), paymentStatus, row.status === "used" && !row.is_mock ? 1 : 0, paid ? row.updated_at : null, row.id] },
      );
    }

    const indexes = (await queryInterface.showIndex("razorpay_orders")).map((i) => i.name);
    if (!indexes.includes("razorpay_orders_public_id")) await queryInterface.addIndex("razorpay_orders", ["public_id"], { unique: true, name: "razorpay_orders_public_id" });
    if (!indexes.includes("razorpay_orders_tenant_id_payment_status")) await queryInterface.addIndex("razorpay_orders", ["tenant_id", "payment_status"], { name: "razorpay_orders_tenant_id_payment_status" });
    if (!indexes.includes("razorpay_orders_tenant_id_created_at")) await queryInterface.addIndex("razorpay_orders", ["tenant_id", "created_at"], { name: "razorpay_orders_tenant_id_created_at" });

    const tables = (await queryInterface.showAllTables()).map((t) => (typeof t === "string" ? t : t.tableName));
    if (!tables.includes("payment_webhook_events")) {
      await queryInterface.createTable("payment_webhook_events", {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
        provider: { type: Sequelize.STRING(20), allowNull: false, defaultValue: "razorpay" },
        event_id: { type: Sequelize.STRING(80), allowNull: false, unique: true },
        event: { type: Sequelize.STRING(60), allowNull: false },
        shop_id: { type: Sequelize.INTEGER, allowNull: true },
        gateway_order_id: { type: Sequelize.STRING(64), allowNull: true },
        gateway_payment_id: { type: Sequelize.STRING(64), allowNull: true },
        result: { type: Sequelize.STRING(20), allowNull: false },
        note: { type: Sequelize.STRING(300), allowNull: true },
        created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
      });
    }
  },

  async down(queryInterface) {
    await queryInterface.dropTable("payment_webhook_events");
    const existing = await queryInterface.describeTable("razorpay_orders");
    for (const name of ["razorpay_orders_public_id", "razorpay_orders_tenant_id_payment_status", "razorpay_orders_tenant_id_created_at"]) {
      await queryInterface.removeIndex("razorpay_orders", name).catch(() => {});
    }
    for (const name of Object.keys(COLUMNS(require("sequelize")))) {
      if (existing[name]) await queryInterface.removeColumn("razorpay_orders", name);
    }
  },
};
