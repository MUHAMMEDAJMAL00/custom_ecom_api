"use strict";

// Soft-deletes all tenant shops EXCEPT the ones listed in KEEP_SLUGS.
// Uses a direct model update (same as the service layer) to avoid permission
// checks and FK constraint issues from hard deletes.
//
// Usage: npm run seed:cleanup-demo
// Add --force to skip the confirmation prompt.

require("dotenv").config();
const readline = require("readline");
const { Tenant, sequelize } = require("../database/index");
const { Op } = require("sequelize");

if (process.env.NODE_ENV === "production" && !process.argv.includes("--force")) {
  console.error("Refusing to delete shops in production. Pass --force to override.");
  process.exit(1);
}

const KEEP_SLUGS = ["dress-code", "voltix"];
const ACTIVE_STATUSES = ["active", "suspended", "provisioning", "provisioning_failed"];

async function main() {
  const toDelete = await Tenant.findAll({
    where: { slug: { [Op.notIn]: KEEP_SLUGS }, status: { [Op.in]: ACTIVE_STATUSES } },
    attributes: ["id", "slug", "name", "status"],
  });

  if (!toDelete.length) {
    console.log("Nothing to delete — only the kept shops exist (or all others are already deleted).");
    return;
  }

  console.log(`\nWill soft-delete ${toDelete.length} shop(s):`);
  toDelete.forEach((t) => console.log(`  • ${t.slug}  (${t.name})`));
  console.log(`\nWill KEEP: ${KEEP_SLUGS.join(", ")}`);

  if (!process.argv.includes("--force")) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const confirmed = await new Promise((r) => rl.question("\nType YES to confirm: ", (a) => { rl.close(); r(a.trim()); }));
    if (confirmed !== "YES") { console.log("Aborted."); return; }
  }

  for (const t of toDelete) {
    await t.update({ status: "deleted", deleted_at: new Date() });
    console.log(`Deleted: ${t.slug} — ${t.name}`);
  }
  console.log("Done.");
}

main()
  .catch((err) => { console.error("Cleanup failed:", err.message); process.exitCode = 1; })
  .finally(() => sequelize.close());
