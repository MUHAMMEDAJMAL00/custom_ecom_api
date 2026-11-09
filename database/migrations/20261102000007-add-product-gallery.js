"use strict";

// Extra product photos shown as a gallery on the storefront product page.
// image_url stays the main photo; gallery_urls holds the additional ones in display order.

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn("products", "gallery_urls", {
      type: Sequelize.JSON,
      allowNull: true,
      after: "image_url",
    });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn("products", "gallery_urls");
  },
};
