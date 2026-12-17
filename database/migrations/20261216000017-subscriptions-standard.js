"use strict";

const crypto = require("crypto");

// Subscriptions, phase 3 (docs/subscriptions-plan.md): standard billing records.
// - platform_settings: Super Admin settings (billing: company, GSTIN, GST %, invoice prefix…)
// - subscription_payments: one row per payment received
// - subscription_invoices: GST tax invoice per payment, numbered per financial year
// - invoice_sequences: the last invoice number used in each financial year
// - subscription_notifications: every reminder email (sent, failed or skipped)
// - plans.archived_at: plans are archived, never deleted
// - tenant_subscriptions: bill-to details for invoices, last_status for the status log
// Existing payments (stored as history events until now) are copied to subscription_payments.

const ts = (Sequelize) => ({
  created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
  updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
});

async function addColumnIfMissing(queryInterface, table, column, spec) {
  const columns = await queryInterface.describeTable(table);
  if (!columns[column]) await queryInterface.addColumn(table, column, spec);
}

module.exports = {
  async up(queryInterface, Sequelize) {
    const tables = (await queryInterface.showAllTables()).map((t) => (typeof t === "string" ? t : t.tableName));

    if (!tables.includes("platform_settings")) {
      await queryInterface.createTable("platform_settings", {
        key: { type: Sequelize.STRING(50), primaryKey: true, allowNull: false },
        value: { type: Sequelize.JSON, allowNull: false },
        ...ts(Sequelize),
      });
    }

    if (!tables.includes("invoice_sequences")) {
      await queryInterface.createTable("invoice_sequences", {
        financial_year: { type: Sequelize.STRING(9), primaryKey: true, allowNull: false },
        last_number: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
        ...ts(Sequelize),
      });
    }

    if (!tables.includes("subscription_payments")) {
      await queryInterface.createTable("subscription_payments", {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
        public_id: { type: Sequelize.STRING(32), allowNull: false, unique: true },
        tenant_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: "tenants", key: "id" }, onDelete: "CASCADE" },
        subscription_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: "tenant_subscriptions", key: "id" }, onDelete: "CASCADE" },
        amount: { type: Sequelize.DECIMAL(12, 2), allowNull: false },
        method: { type: Sequelize.STRING(20), allowNull: false },
        reference: { type: Sequelize.STRING(100) },
        paid_on: { type: Sequelize.DATEONLY, allowNull: false },
        note: { type: Sequelize.STRING(500) },
        extended_months: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
        status: { type: Sequelize.STRING(20), allowNull: false, defaultValue: "received" },
        recorded_by: { type: Sequelize.INTEGER, references: { model: "platform_users", key: "id" }, onDelete: "SET NULL" },
        ...ts(Sequelize),
      });
      await queryInterface.addIndex("subscription_payments", ["tenant_id"]);
    }

    if (!tables.includes("subscription_invoices")) {
      await queryInterface.createTable("subscription_invoices", {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
        public_id: { type: Sequelize.STRING(32), allowNull: false, unique: true },
        tenant_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: "tenants", key: "id" }, onDelete: "CASCADE" },
        subscription_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: "tenant_subscriptions", key: "id" }, onDelete: "CASCADE" },
        payment_id: { type: Sequelize.INTEGER, references: { model: "subscription_payments", key: "id" }, onDelete: "SET NULL" },
        invoice_number: { type: Sequelize.STRING(40), allowNull: false, unique: true },
        financial_year: { type: Sequelize.STRING(9), allowNull: false },
        issue_date: { type: Sequelize.DATEONLY, allowNull: false },
        seller: { type: Sequelize.JSON, allowNull: false },
        buyer: { type: Sequelize.JSON, allowNull: false },
        description: { type: Sequelize.STRING(300), allowNull: false },
        sac_code: { type: Sequelize.STRING(10) },
        period_from: { type: Sequelize.DATEONLY },
        period_to: { type: Sequelize.DATEONLY },
        place_of_supply: { type: Sequelize.STRING(2) },
        is_interstate: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
        taxable_amount: { type: Sequelize.DECIMAL(12, 2), allowNull: false },
        gst_rate: { type: Sequelize.DECIMAL(5, 2), allowNull: false },
        cgst: { type: Sequelize.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
        sgst: { type: Sequelize.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
        igst: { type: Sequelize.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
        total: { type: Sequelize.DECIMAL(12, 2), allowNull: false },
        status: { type: Sequelize.STRING(20), allowNull: false, defaultValue: "issued" },
        cancelled_at: { type: Sequelize.DATE },
        cancel_reason: { type: Sequelize.STRING(300) },
        ...ts(Sequelize),
      });
      await queryInterface.addIndex("subscription_invoices", ["tenant_id"]);
    }

    if (!tables.includes("subscription_notifications")) {
      await queryInterface.createTable("subscription_notifications", {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
        tenant_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: "tenants", key: "id" }, onDelete: "CASCADE" },
        subscription_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: "tenant_subscriptions", key: "id" }, onDelete: "CASCADE" },
        kind: { type: Sequelize.STRING(30), allowNull: false },
        channel: { type: Sequelize.STRING(20), allowNull: false, defaultValue: "email" },
        recipient: { type: Sequelize.STRING(150) },
        subject: { type: Sequelize.STRING(200) },
        status: { type: Sequelize.STRING(20), allowNull: false },
        error: { type: Sequelize.STRING(300) },
        created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
      });
      await queryInterface.addIndex("subscription_notifications", ["tenant_id"]);
    }

    await addColumnIfMissing(queryInterface, "plans", "archived_at", { type: Sequelize.DATE, allowNull: true });
    await addColumnIfMissing(queryInterface, "tenant_subscriptions", "last_status", { type: Sequelize.STRING(20), allowNull: true });
    await addColumnIfMissing(queryInterface, "tenant_subscriptions", "bill_to_name", { type: Sequelize.STRING(200), allowNull: true });
    await addColumnIfMissing(queryInterface, "tenant_subscriptions", "bill_to_gstin", { type: Sequelize.STRING(15), allowNull: true });
    await addColumnIfMissing(queryInterface, "tenant_subscriptions", "bill_to_address", { type: Sequelize.STRING(500), allowNull: true });
    await addColumnIfMissing(queryInterface, "tenant_subscriptions", "bill_to_state_code", { type: Sequelize.STRING(2), allowNull: true });

    // Payments recorded before this migration lived only in the history; copy them over.
    // No invoices are made for them: their numbers would be out of date order.
    const [events] = await queryInterface.sequelize.query(
      "SELECT e.id, e.tenant_id, e.subscription_id, e.amount, e.method, e.reference, e.paid_on, e.note, e.platform_user_id, e.created_at FROM subscription_events e WHERE e.action = 'payment'",
    );
    const [existing] = await queryInterface.sequelize.query("SELECT COUNT(*) AS n FROM subscription_payments");
    if (events.length && Number(existing[0].n) === 0) {
      await queryInterface.bulkInsert("subscription_payments", events.map((e) => ({
        public_id: crypto.randomBytes(16).toString("hex"),
        tenant_id: e.tenant_id,
        subscription_id: e.subscription_id,
        amount: e.amount || 0,
        method: e.method || "other",
        reference: e.reference,
        paid_on: e.paid_on || e.created_at,
        note: [e.note, "Recorded before invoices were introduced."].filter(Boolean).join(" "),
        extended_months: 0,
        status: "received",
        recorded_by: e.platform_user_id,
        created_at: e.created_at,
        updated_at: e.created_at,
      })));
    }
  },

  async down(queryInterface) {
    await queryInterface.dropTable("subscription_notifications");
    await queryInterface.dropTable("subscription_invoices");
    await queryInterface.dropTable("subscription_payments");
    await queryInterface.dropTable("invoice_sequences");
    await queryInterface.dropTable("platform_settings");
    for (const [table, column] of [["plans", "archived_at"], ["tenant_subscriptions", "last_status"], ["tenant_subscriptions", "bill_to_name"], ["tenant_subscriptions", "bill_to_gstin"], ["tenant_subscriptions", "bill_to_address"], ["tenant_subscriptions", "bill_to_state_code"]]) {
      const columns = await queryInterface.describeTable(table);
      if (columns[column]) await queryInterface.removeColumn(table, column);
    }
  },
};
