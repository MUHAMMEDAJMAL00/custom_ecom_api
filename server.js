const { initializeDatabase } = require("./config/database");
const env = require("./config/env");
const app = require("./app");
const { syncCatalogue } = require("./modules/platform/modules/catalogue.sync");

async function startServer() {
  let server;

  try {
    await initializeDatabase();

    // Module and permission catalogues from code → database (idempotent)
    await syncCatalogue();

    server = app.listen(env.port, "0.0.0.0");
    await new Promise((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });

    // Plan reminder emails (7, 3, 1 days before and when it ends), checked hourly
    require("./services/subscription-alerts.service").start();

    console.log(`✓ Platform API running → http://localhost:${env.port}`);
    console.log(`✓ Environment → ${env.node_env}`);
    console.log(`✓ Tenants → <slug>.${env.platform.rootDomain}${env.platform.allowTenantHeader ? " (or X-Tenant header in development)" : ""}`);
  } catch (error) {
    if (error.code === "EADDRINUSE") {
      console.error(`Port ${env.port} is already in use. Stop the other server or set PORT to another value.`);
    } else {
      console.error("Failed to start server:", error);
    }
    process.exit(1);
  }

  process.on("SIGTERM", () => {
    console.log("SIGTERM received. Shutting down gracefully...");
    server.close(() => {
      console.log("Server closed.");
      process.exit(0);
    });
  });
}

startServer();
