"use strict";

async function safeAddIndex(queryInterface, table, fields, options) {
  try {
    await queryInterface.addIndex(table, fields, options);
  } catch (err) {
    // MySQL already creates an index for foreign keys using the same default name.
    if (!/Duplicate key name/i.test(err.message || "")) throw err;
  }
}

// Categories, banners, home sections (MySkin website modules) and the chart of
// accounts tables, all tenant-scoped (task1.md §5.4).
module.exports = {
  up: async (queryInterface, Sequelize) => {
    const tenantId = { type: Sequelize.INTEGER, allowNull: false, references: { model: "tenants", key: "id" }, onDelete: "CASCADE" };
    const storeId = { type: Sequelize.INTEGER, allowNull: false, references: { model: "stores", key: "id" }, onDelete: "CASCADE" };
    const timestamps = {
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
    };

    await queryInterface.createTable("categories", {
      id         : { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      tenant_id  : tenantId,
      parent_id  : { type: Sequelize.INTEGER, references: { model: "categories", key: "id" }, onDelete: "SET NULL" },
      name       : { type: Sequelize.STRING(100), allowNull: false },
      slug       : { type: Sequelize.STRING(100), allowNull: false },
      description: { type: Sequelize.TEXT },
      image_url  : { type: Sequelize.TEXT },
      sort_order : { type: Sequelize.INTEGER, defaultValue: 0 },
      is_active  : { type: Sequelize.TINYINT, defaultValue: 1 },
      ...timestamps,
    });
    await safeAddIndex(queryInterface, "categories", ["tenant_id", "slug"], { unique: true });

    await queryInterface.createTable("banners", {
      id                : { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      tenant_id         : tenantId,
      placement         : { type: Sequelize.STRING(40), allowNull: false, defaultValue: "home_hero" },
      eyebrow           : { type: Sequelize.STRING(80) },
      title             : { type: Sequelize.STRING(120), allowNull: false },
      title_line2       : { type: Sequelize.STRING(120) },
      text              : { type: Sequelize.STRING(255) },
      cta_label         : { type: Sequelize.STRING(60) },
      script            : { type: Sequelize.STRING(60) },
      image_url         : { type: Sequelize.TEXT },
      products_image_url: { type: Sequelize.TEXT },
      category_id       : { type: Sequelize.INTEGER, references: { model: "categories", key: "id" }, onUpdate: "CASCADE", onDelete: "SET NULL" },
      link_url          : { type: Sequelize.STRING(500) },
      sort_order        : { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      is_active         : { type: Sequelize.TINYINT, allowNull: false, defaultValue: 1 },
      ...timestamps,
    });
    await safeAddIndex(queryInterface, "banners", ["tenant_id", "placement", "is_active", "sort_order"]);

    await queryInterface.createTable("home_sections", {
      id         : { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      tenant_id  : tenantId,
      section_key: { type: Sequelize.STRING(40), allowNull: false },
      name       : { type: Sequelize.STRING(80), allowNull: false },
      eyebrow    : { type: Sequelize.STRING(80) },
      title      : { type: Sequelize.STRING(120) },
      subtitle   : { type: Sequelize.STRING(200) },
      highlight  : { type: Sequelize.STRING(120) },
      cta_label  : { type: Sequelize.STRING(40) },
      image_url  : { type: Sequelize.STRING(500) },
      link_url   : { type: Sequelize.STRING(300) },
      category_id: { type: Sequelize.INTEGER },
      sort_order : { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      is_active  : { type: Sequelize.TINYINT, allowNull: false, defaultValue: 1 },
      ...timestamps,
    });
    await safeAddIndex(queryInterface, "home_sections", ["tenant_id", "section_key"], { unique: true });

    await queryInterface.createTable("home_section_items", {
      id         : { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      tenant_id  : tenantId,
      section_key: { type: Sequelize.STRING(40), allowNull: false },
      eyebrow    : { type: Sequelize.STRING(80) },
      title      : { type: Sequelize.STRING(120), allowNull: false },
      subtitle   : { type: Sequelize.STRING(200) },
      icon       : { type: Sequelize.STRING(60) },
      image_url  : { type: Sequelize.STRING(500) },
      style      : { type: Sequelize.STRING(20) },
      tint       : { type: Sequelize.STRING(20) },
      link_url   : { type: Sequelize.STRING(300) },
      category_id: { type: Sequelize.INTEGER },
      product_id : { type: Sequelize.INTEGER },
      sort_order : { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      is_active  : { type: Sequelize.TINYINT, allowNull: false, defaultValue: 1 },
      ...timestamps,
    });
    await safeAddIndex(queryInterface, "home_section_items", ["tenant_id", "section_key", "is_active", "sort_order"]);

    await queryInterface.createTable("account_categories", {
      id        : { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      tenant_id : tenantId,
      store_id  : storeId,
      name      : { type: Sequelize.STRING(150), allowNull: false },
      group     : { type: Sequelize.ENUM("Asset", "Liability", "Expenditure", "Income", "Equity"), allowNull: false },
      is_active : { type: Sequelize.TINYINT(1), defaultValue: 1 },
      ...timestamps,
    });
    await safeAddIndex(queryInterface, "account_categories", ["tenant_id", "store_id", "name"], { unique: true });

    await queryInterface.createTable("ledger_accounts", {
      id             : { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      tenant_id      : tenantId,
      store_id       : storeId,
      category_id    : { type: Sequelize.INTEGER, allowNull: false, references: { model: "account_categories", key: "id" } },
      name           : { type: Sequelize.STRING(150), allowNull: false },
      description    : { type: Sequelize.TEXT },
      opening_balance: { type: Sequelize.DECIMAL(15, 2), defaultValue: 0 },
      is_active      : { type: Sequelize.TINYINT(1), defaultValue: 1 },
      ...timestamps,
    });
    await safeAddIndex(queryInterface, "ledger_accounts", ["tenant_id", "store_id", "name"], { unique: true });

    await queryInterface.createTable("ledger_account_mappings", {
      id               : { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      tenant_id        : tenantId,
      store_id         : storeId,
      mapping_key      : { type: Sequelize.STRING(80), allowNull: false },
      ledger_account_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: "ledger_accounts", key: "id" }, onDelete: "CASCADE" },
      ...timestamps,
    });
    await safeAddIndex(queryInterface, "ledger_account_mappings", ["store_id", "mapping_key"], { unique: true });
    await safeAddIndex(queryInterface, "ledger_account_mappings", ["tenant_id"]);
  },

  down: async (queryInterface) => {
    for (const table of ["ledger_account_mappings", "ledger_accounts", "account_categories", "home_section_items", "home_sections", "banners", "categories"]) {
      await queryInterface.dropTable(table);
    }
  },
};
