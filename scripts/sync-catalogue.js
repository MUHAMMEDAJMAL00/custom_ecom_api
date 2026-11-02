"use strict";

// Upserts the module and permission catalogues into the database.
// Usage: npm run catalogue:sync   (also runs automatically on server start)
const { sequelize } = require("../database/index");
const { syncCatalogue } = require("../modules/platform/modules/catalogue.sync");

syncCatalogue()
  .then(() => console.log("✓ Module and permission catalogues synced"))
  .catch((err) => {
    console.error("Catalogue sync failed:", err.message);
    process.exitCode = 1;
  })
  .finally(() => sequelize.close());
