"use strict";

const crypto = require("crypto");

// Shop subscriptions (docs/subscriptions-plan.md). Plans are templates; each shop has its
// own tenant_subscriptions row. A "Free" default plan is created, and every existing shop
// gets a Free subscription with no end date, so nothing stops working after this runs.

const timestamps = (Sequelize) => ({
  created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
  updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
});

module.exports = {
  async up(queryInterface, Sequelize) {
    const tables = (await queryInterface.showAllTables()).map((t) => (typeof t === "string" ? t : t.tableName));

    if (!tables.includes("plans")) {
      await queryInterface.createTable("plans", {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
        public_id: { type: Sequelize.STRING(32), allowNull: false, unique: true },
        name: { type: Sequelize.STRING(100), allowNull: false },
        description: { type: Sequelize.STRING(500) },
        price: { type: Sequelize.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
        billing_cycle: { type: Sequelize.STRING(20), allowNull: false, defaultValue: "monthly" },
        trial_days: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
        grace_days: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
        is_default: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
        is_active: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
        sort_order: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
        ...timestamps(Sequelize),
      });
    }

    if (!tables.includes("tenant_subscriptions")) {
      await queryInterface.createTable("tenant_subscriptions", {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
        tenant_id: { type: Sequelize.INTEGER, allowNull: false, unique: true, references: { model: "tenants", key: "id" }, onDelete: "CASCADE" },
        plan_id: { type: Sequelize.INTEGER, references: { model: "plans", key: "id" }, onDelete: "SET NULL" },
        plan_name: { type: Sequelize.STRING(100), allowNull: false },
        price: { type: Sequelize.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
        billing_cycle: { type: Sequelize.STRING(20), allowNull: false, defaultValue: "monthly" },
        grace_days: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
        starts_at: { type: Sequelize.DATE, allowNull: false },
        trial_ends_at: { type: Sequelize.DATE },
        ends_at: { type: Sequelize.DATE },
        cancelled_at: { type: Sequelize.DATE },
        last_alert_days: { type: Sequelize.INTEGER },
        notes: { type: Sequelize.STRING(1000) },
        ...timestamps(Sequelize),
      });
    }

    if (!tables.includes("subscription_events")) {
      await queryInterface.createTable("subscription_events", {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
        tenant_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: "tenants", key: "id" }, onDelete: "CASCADE" },
        subscription_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: "tenant_subscriptions", key: "id" }, onDelete: "CASCADE" },
        action: { type: Sequelize.STRING(30), allowNull: false },
        amount: { type: Sequelize.DECIMAL(12, 2) },
        method: { type: Sequelize.STRING(20) },
        reference: { type: Sequelize.STRING(100) },
        paid_on: { type: Sequelize.DATEONLY },
        note: { type: Sequelize.STRING(500) },
        old_values: { type: Sequelize.JSON },
        new_values: { type: Sequelize.JSON },
        platform_user_id: { type: Sequelize.INTEGER, references: { model: "platform_users", key: "id" }, onDelete: "SET NULL" },
        created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
      });
      await queryInterface.addIndex("subscription_events", ["tenant_id"]);
      await queryInterface.addIndex("subscription_events", ["subscription_id"]);
    }

    const now = new Date();
    const [plans] = await queryInterface.sequelize.query("SELECT id FROM plans WHERE is_default = 1 LIMIT 1");
    let freeId = plans[0] && plans[0].id;
    if (!freeId) {
      await queryInterface.bulkInsert("plans", [{
        public_id: crypto.randomBytes(16).toString("hex"),
        name: "Free",
        description: "No charge and no end date.",
        price: 0,
        billing_cycle: "lifetime",
        trial_days: 0,
        grace_days: 0,
        is_default: true,
        is_active: true,
        sort_order: 0,
        created_at: now,
        updated_at: now,
      }]);
      const [rows] = await queryInterface.sequelize.query("SELECT id FROM plans WHERE is_default = 1 LIMIT 1");
      freeId = rows[0].id;
    }

    // Existing shops: Free, no end date. Super Admin edits each one by hand later.
    const [tenants] = await queryInterface.sequelize.query(
      "SELECT t.id, t.created_at FROM tenants t LEFT JOIN tenant_subscriptions s ON s.tenant_id = t.id WHERE s.id IS NULL AND t.status <> 'deleted'",
    );
    if (tenants.length) {
      await queryInterface.bulkInsert("tenant_subscriptions", tenants.map((t) => ({
        tenant_id: t.id,
        plan_id: freeId,
        plan_name: "Free",
        price: 0,
        billing_cycle: "lifetime",
        grace_days: 0,
        starts_at: t.created_at || now,
        notes: "Added for an existing shop when subscriptions were introduced.",
        created_at: now,
        updated_at: now,
      })));
    }
  },

  async down(queryInterface) {
    await queryInterface.dropTable("subscription_events");
    await queryInterface.dropTable("tenant_subscriptions");
    await queryInterface.dropTable("plans");
  },
};
