"use strict";

async function safeAddIndex(queryInterface, table, fields, options) {
  try {
    await queryInterface.addIndex(table, fields, options);
  } catch (err) {
    // MySQL already creates an index for foreign keys using the same default name.
    if (!/Duplicate key name/i.test(err.message || "")) throw err;
  }
}

// Platform tables (task1.md §9.1)
module.exports = {
  up: async (queryInterface, Sequelize) => {
    const timestamps = {
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
    };

    await queryInterface.createTable("platform_users", {
      id                 : { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      name               : { type: Sequelize.STRING(100), allowNull: false },
      email              : { type: Sequelize.STRING(150), allowNull: false, unique: true },
      password_hash      : { type: Sequelize.STRING(255), allowNull: false },
      password_changed_at: { type: Sequelize.DATE },
      role               : { type: Sequelize.STRING(30), allowNull: false, defaultValue: "platform_support" },
      status             : { type: Sequelize.STRING(20), allowNull: false, defaultValue: "active" },
      two_factor_secret  : { type: Sequelize.STRING(255) },
      last_login_at      : { type: Sequelize.DATE },
      ...timestamps,
    });

    await queryInterface.createTable("platform_refresh_tokens", {
      id              : { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      platform_user_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: "platform_users", key: "id" }, onDelete: "CASCADE" },
      token_hash      : { type: Sequelize.STRING(255), allowNull: false, unique: true },
      expires_at      : { type: Sequelize.DATE, allowNull: false },
      used_at         : { type: Sequelize.DATE },
      created_at      : { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
    });
    await safeAddIndex(queryInterface, "platform_refresh_tokens", ["platform_user_id"]);

    await queryInterface.createTable("tenants", {
      id              : { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      public_id       : { type: Sequelize.STRING(32), allowNull: false, unique: true },
      name            : { type: Sequelize.STRING(150), allowNull: false },
      slug            : { type: Sequelize.STRING(40), allowNull: false, unique: true },
      legal_name      : { type: Sequelize.STRING(200) },
      gstin           : { type: Sequelize.STRING(15) },
      email           : { type: Sequelize.STRING(150), allowNull: false },
      phone           : { type: Sequelize.STRING(20) },
      status          : { type: Sequelize.STRING(30), allowNull: false, defaultValue: "provisioning" },
      currency        : { type: Sequelize.STRING(10), allowNull: false, defaultValue: "INR" },
      timezone        : { type: Sequelize.STRING(50), allowNull: false, defaultValue: "Asia/Kolkata" },
      locale          : { type: Sequelize.STRING(10), allowNull: false, defaultValue: "en-IN" },
      layout_template : { type: Sequelize.STRING(30), allowNull: false, defaultValue: "classic" },
      logo_url        : { type: Sequelize.STRING(500) },
      favicon_url     : { type: Sequelize.STRING(500) },
      suspended_reason: { type: Sequelize.TEXT },
      suspended_at    : { type: Sequelize.DATE },
      deleted_at      : { type: Sequelize.DATE },
      created_by      : { type: Sequelize.INTEGER, references: { model: "platform_users", key: "id" }, onDelete: "SET NULL" },
      ...timestamps,
    });
    await safeAddIndex(queryInterface, "tenants", ["status"]);

    await queryInterface.createTable("tenant_domains", {
      id          : { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      tenant_id   : { type: Sequelize.INTEGER, allowNull: false, references: { model: "tenants", key: "id" }, onDelete: "CASCADE" },
      domain      : { type: Sequelize.STRING(253), allowNull: false, unique: true },
      type        : { type: Sequelize.STRING(20), allowNull: false },
      is_primary  : { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      verify_token: { type: Sequelize.STRING(64) },
      verified_at : { type: Sequelize.DATE },
      ssl_status  : { type: Sequelize.STRING(20), allowNull: false, defaultValue: "none" },
      ...timestamps,
    });
    await safeAddIndex(queryInterface, "tenant_domains", ["tenant_id"]);

    await queryInterface.createTable("modules", {
      key               : { type: Sequelize.STRING(50), primaryKey: true, allowNull: false },
      label             : { type: Sequelize.STRING(60), allowNull: false },
      group             : { type: Sequelize.STRING(60), allowNull: false },
      description       : { type: Sequelize.STRING(200) },
      is_core           : { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      is_built          : { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      depends_on        : { type: Sequelize.JSON, allowNull: false },
      permission_modules: { type: Sequelize.JSON, allowNull: false },
      status            : { type: Sequelize.STRING(20), allowNull: false, defaultValue: "active" },
      sort_order        : { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      ...timestamps,
    });

    await queryInterface.createTable("tenant_modules", {
      tenant_id : { type: Sequelize.INTEGER, primaryKey: true, allowNull: false, references: { model: "tenants", key: "id" }, onDelete: "CASCADE" },
      module_key: { type: Sequelize.STRING(50), primaryKey: true, allowNull: false, references: { model: "modules", key: "key" } },
      enabled   : { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      changed_by: { type: Sequelize.INTEGER },
      limits    : { type: Sequelize.JSON },
      ...timestamps,
    });

    await queryInterface.createTable("tenant_settings", {
      tenant_id  : { type: Sequelize.INTEGER, primaryKey: true, allowNull: false, references: { model: "tenants", key: "id" }, onDelete: "CASCADE" },
      setting_key: { type: Sequelize.STRING(50), primaryKey: true, allowNull: false },
      value      : { type: Sequelize.JSON, allowNull: false },
      is_secret  : { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      ...timestamps,
    });

    await queryInterface.createTable("provisioning_runs", {
      id          : { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      tenant_id   : { type: Sequelize.INTEGER, allowNull: false, references: { model: "tenants", key: "id" }, onDelete: "CASCADE" },
      status      : { type: Sequelize.STRING(20), allowNull: false, defaultValue: "running" },
      current_step: { type: Sequelize.STRING(50) },
      steps       : { type: Sequelize.JSON, allowNull: false },
      payload     : { type: Sequelize.JSON, allowNull: false },
      error       : { type: Sequelize.TEXT },
      created_by  : { type: Sequelize.INTEGER },
      started_at  : { type: Sequelize.DATE, allowNull: false },
      finished_at : { type: Sequelize.DATE },
    });
    await safeAddIndex(queryInterface, "provisioning_runs", ["tenant_id"]);

    await queryInterface.createTable("platform_audit_logs", {
      id              : { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      platform_user_id: { type: Sequelize.INTEGER },
      tenant_id       : { type: Sequelize.INTEGER },
      action          : { type: Sequelize.STRING(60), allowNull: false },
      entity_type     : { type: Sequelize.STRING(50) },
      entity_id       : { type: Sequelize.STRING(64) },
      old_values      : { type: Sequelize.JSON },
      new_values      : { type: Sequelize.JSON },
      ip_address      : { type: Sequelize.STRING(50) },
      user_agent      : { type: Sequelize.STRING(255) },
      created_at      : { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
    });
    await safeAddIndex(queryInterface, "platform_audit_logs", ["tenant_id"]);
    await safeAddIndex(queryInterface, "platform_audit_logs", ["action"]);
    await safeAddIndex(queryInterface, "platform_audit_logs", ["created_at"]);
  },

  down: async (queryInterface) => {
    for (const table of [
      "platform_audit_logs", "provisioning_runs", "tenant_settings", "tenant_modules", "modules",
      "tenant_domains", "tenants", "platform_refresh_tokens", "platform_users",
    ]) {
      await queryInterface.dropTable(table);
    }
  },
};
