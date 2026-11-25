"use strict";

async function safeAddIndex(queryInterface, table, fields, options) {
  try {
    await queryInterface.addIndex(table, fields, options);
  } catch (err) {
    // MySQL already creates an index for foreign keys using the same default name.
    if (!/Duplicate key name/i.test(err.message || "")) throw err;
  }
}

// MySkin core tables with tenant_id and tenant-scoped unique keys (task1.md §5.1, §9.2)
module.exports = {
  up: async (queryInterface, Sequelize) => {
    const tenantId = { type: Sequelize.INTEGER, allowNull: false, references: { model: "tenants", key: "id" }, onDelete: "CASCADE" };
    const timestamps = {
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
    };

    await queryInterface.createTable("stores", {
      id                  : { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      tenant_id           : tenantId,
      name                : { type: Sequelize.STRING(150), allowNull: false },
      code                : { type: Sequelize.STRING(20), allowNull: false },
      address             : { type: Sequelize.TEXT },
      phone               : { type: Sequelize.STRING(20) },
      email               : { type: Sequelize.STRING(100) },
      currency            : { type: Sequelize.STRING(10), defaultValue: "INR" },
      timezone            : { type: Sequelize.STRING(50), defaultValue: "Asia/Kolkata" },
      allow_negative_stock: { type: Sequelize.TINYINT(1), defaultValue: 0 },
      is_active           : { type: Sequelize.TINYINT, defaultValue: 1 },
      ...timestamps,
      deleted_at          : { type: Sequelize.DATE },
    });
    await safeAddIndex(queryInterface, "stores", ["tenant_id", "code"], { unique: true });

    await queryInterface.createTable("roles", {
      id         : { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      tenant_id  : tenantId,
      name       : { type: Sequelize.STRING(50), allowNull: false },
      description: { type: Sequelize.TEXT },
      is_system  : { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      created_at : { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
    });
    await safeAddIndex(queryInterface, "roles", ["tenant_id", "name"], { unique: true });

    // Global catalogue, filled by sync-catalogue
    await queryInterface.createTable("permissions", {
      id         : { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      module     : { type: Sequelize.STRING(50), allowNull: false },
      action     : { type: Sequelize.STRING(50), allowNull: false },
      description: { type: Sequelize.TEXT },
    });
    await safeAddIndex(queryInterface, "permissions", ["module", "action"], { unique: true });

    await queryInterface.createTable("role_permissions", {
      id           : { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      role_id      : { type: Sequelize.INTEGER, allowNull: false, references: { model: "roles", key: "id" }, onDelete: "CASCADE" },
      permission_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: "permissions", key: "id" }, onDelete: "CASCADE" },
    });
    await safeAddIndex(queryInterface, "role_permissions", ["role_id", "permission_id"], { unique: true });

    await queryInterface.createTable("users", {
      id                  : { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      tenant_id           : tenantId,
      store_id            : { type: Sequelize.INTEGER, references: { model: "stores", key: "id" }, onDelete: "SET NULL" },
      role_id             : { type: Sequelize.INTEGER, allowNull: false, references: { model: "roles", key: "id" } },
      name                : { type: Sequelize.STRING(100), allowNull: false },
      username            : { type: Sequelize.STRING(50), allowNull: false },
      email               : { type: Sequelize.STRING(100) },
      password_hash       : { type: Sequelize.STRING(255), allowNull: false },
      password_changed_at : { type: Sequelize.DATE },
      must_change_password: { type: Sequelize.TINYINT(1), allowNull: false, defaultValue: 0 },
      invite_token_hash   : { type: Sequelize.STRING(64) },
      invite_expires_at   : { type: Sequelize.DATE },
      phone               : { type: Sequelize.STRING(20) },
      is_active           : { type: Sequelize.TINYINT, defaultValue: 1 },
      last_login          : { type: Sequelize.DATE },
      ...timestamps,
      deleted_at          : { type: Sequelize.DATE },
    });
    await safeAddIndex(queryInterface, "users", ["tenant_id", "username"], { unique: true });
    await safeAddIndex(queryInterface, "users", ["tenant_id", "email"], { unique: true });

    await queryInterface.createTable("user_store_assignments", {
      id        : { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      tenant_id : tenantId,
      user_id   : { type: Sequelize.INTEGER, allowNull: false, references: { model: "users", key: "id" }, onDelete: "CASCADE" },
      store_id  : { type: Sequelize.INTEGER, allowNull: false, references: { model: "stores", key: "id" }, onDelete: "CASCADE" },
      is_primary: { type: Sequelize.TINYINT(1), allowNull: false, defaultValue: 0 },
    });
    await safeAddIndex(queryInterface, "user_store_assignments", ["user_id", "store_id"], { unique: true });
    await safeAddIndex(queryInterface, "user_store_assignments", ["tenant_id"]);

    await queryInterface.createTable("refresh_tokens", {
      id        : { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      tenant_id : tenantId,
      user_id   : { type: Sequelize.INTEGER, allowNull: false, references: { model: "users", key: "id" }, onDelete: "CASCADE" },
      token_hash: { type: Sequelize.STRING(255), allowNull: false, unique: true },
      expires_at: { type: Sequelize.DATE, allowNull: false },
      used_at   : { type: Sequelize.DATE },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
    });
    await safeAddIndex(queryInterface, "refresh_tokens", ["user_id"]);

    await queryInterface.createTable("audit_logs", {
      id            : { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      tenant_id     : tenantId,
      store_id      : { type: Sequelize.INTEGER },
      user_id       : { type: Sequelize.INTEGER },
      module        : { type: Sequelize.STRING(50), allowNull: false },
      action        : { type: Sequelize.STRING(50), allowNull: false },
      reference_type: { type: Sequelize.STRING(50) },
      reference_id  : { type: Sequelize.INTEGER },
      old_values    : { type: Sequelize.TEXT },
      new_values    : { type: Sequelize.TEXT },
      ip_address    : { type: Sequelize.STRING(50) },
      user_agent    : { type: Sequelize.STRING(255) },
      created_at    : { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
      deleted_at    : { type: Sequelize.DATE },
    });
    await safeAddIndex(queryInterface, "audit_logs", ["tenant_id", "created_at"]);
  },

  down: async (queryInterface) => {
    for (const table of ["audit_logs", "refresh_tokens", "user_store_assignments", "users", "role_permissions", "permissions", "roles", "stores"]) {
      await queryInterface.dropTable(table);
    }
  },
};
