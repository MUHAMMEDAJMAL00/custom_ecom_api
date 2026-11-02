"use strict";

// Dynamic platform RBAC: custom Super Admin roles, permissions and role links.
// Existing platform_users.role strings are mapped after the catalogue seeder runs.

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable("platform_roles", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      name: { type: Sequelize.STRING(50), allowNull: false, unique: true },
      label: { type: Sequelize.STRING(100), allowNull: false },
      description: { type: Sequelize.TEXT, allowNull: true },
      is_system: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      created_at: { type: Sequelize.DATE, allowNull: false },
    });

    await queryInterface.createTable("platform_permissions", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      module: { type: Sequelize.STRING(50), allowNull: false },
      action: { type: Sequelize.STRING(30), allowNull: false },
      description: { type: Sequelize.STRING(200), allowNull: true },
    });
    await queryInterface.addIndex("platform_permissions", ["module", "action"], {
      unique: true,
      name: "platform_permissions_module_action_unique",
    });

    await queryInterface.createTable("platform_role_permissions", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      role_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: "platform_roles", key: "id" },
        onDelete: "CASCADE",
      },
      permission_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: "platform_permissions", key: "id" },
        onDelete: "CASCADE",
      },
    });
    await queryInterface.addIndex("platform_role_permissions", ["role_id", "permission_id"], {
      unique: true,
      name: "platform_role_permissions_unique",
    });

    await queryInterface.addColumn("platform_users", "platform_role_id", {
      type: Sequelize.INTEGER,
      allowNull: true,
      references: { model: "platform_roles", key: "id" },
      onDelete: "SET NULL",
    });
    await queryInterface.addIndex("platform_users", ["platform_role_id"]);
  },

  async down(queryInterface) {
    await queryInterface.removeColumn("platform_users", "platform_role_id");
    await queryInterface.dropTable("platform_role_permissions");
    await queryInterface.dropTable("platform_permissions");
    await queryInterface.dropTable("platform_roles");
  },
};
