"use strict";

// Creates the first Super Admin (platform_owner). Run once after migrating:
//   npm run create-platform-owner -- --email you@example.com --name "Your Name" --password "a-long-password"
const bcrypt = require("bcrypt");
const env = require("../config/env");
const { sequelize, PlatformUser } = require("../database/index");
const { PLATFORM_ROLES } = require("../config/constants");

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

async function main() {
  const email = (arg("email") || "").trim().toLowerCase();
  const name = (arg("name") || "").trim();
  const password = arg("password") || "";
  if (!email || !name || password.length < 12) {
    throw new Error('Usage: --email <email> --name "<name>" --password "<12+ characters>"');
  }
  if (await PlatformUser.findOne({ where: { email } })) throw new Error(`A platform user with ${email} already exists`);
  await PlatformUser.create({
    name,
    email,
    password_hash: await bcrypt.hash(password, env.bcrypt.saltRounds),
    role: PLATFORM_ROLES.OWNER,
    status: "active",
  });
  console.log(`✓ Platform owner ${email} created`);
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => sequelize.close());
