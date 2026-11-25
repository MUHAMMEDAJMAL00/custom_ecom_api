"use strict";

async function safeAddIndex(queryInterface, table, fields, options) {
  try {
    await queryInterface.addIndex(table, fields, options);
  } catch (err) {
    // MySQL already creates an index for foreign keys using the same default name.
    if (!/Duplicate key name/i.test(err.message || "")) throw err;
  }
}

// Core modules became switchable, one module per admin screen (catalogue.js). Shops that
// exist today keep exactly what they had: the former core modules and the new modules
// split out of them are switched on. Rows that already exist are left as they are.
const KEEP_ON = [
  // former core (only dashboard and settings stay locked)
  "catalog", "orders", "customers", "staff", "branches", "website", "notifications", "audit_log",
  // split out of catalog / orders / staff / settings / website
  "categories", "brands", "online_orders", "roles", "payment_methods", "home_sections", "home_banners",
];

const RENAMED = {
  catalog: "Products",
  orders: "Sales history",
  staff: "Users",
  website: "Theme & colours",
};

module.exports = {
  up: async (queryInterface) => {
    const q = (sql, replacements) => queryInterface.sequelize.query(sql, { replacements });
    const [tenants] = await q("SELECT id FROM tenants");
    for (const { id } of tenants) {
      for (const key of KEEP_ON) {
        await q(
          "INSERT IGNORE INTO tenant_modules (tenant_id, module_key, enabled, created_at, updated_at) VALUES (?, ?, 1, NOW(), NOW())",
          [id, key],
        );
      }
    }
    // Display labels of the kept keys (the catalogue sync never overwrites labels)
    for (const [key, label] of Object.entries(RENAMED)) {
      await q("UPDATE modules SET label = ?, is_core = 0 WHERE `key` = ?", [label, key]);
    }
  },

  down: async (queryInterface) => {
    // Rows added here are indistinguishable from later choices, so they are kept.
    await queryInterface.sequelize.query(
      "UPDATE modules SET is_core = 1 WHERE `key` IN ('catalog','orders','customers','staff','branches','website','notifications','audit_log')",
    );
  },
};
