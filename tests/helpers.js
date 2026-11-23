"use strict";

// Test harness: a throw-away SQLite database and the real Express app on a random port.
// Must be required before anything that loads config/env.js.
const os = require("os");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

const dbFile = path.join(os.tmpdir(), `platform-test-${process.pid}-${Date.now()}.sqlite`);
Object.assign(process.env, {
  NODE_ENV: "test",
  DB_DIALECT: "sqlite",
  DB_STORAGE: dbFile,
  JWT_SECRET: crypto.randomBytes(32).toString("hex"),
  SECRETS_KEY: crypto.randomBytes(32).toString("hex"),
  PLATFORM_ROOT_DOMAIN: "platform.test",
  BCRYPT_SALT_ROUNDS: "4",
});

const bcrypt = require("bcrypt");
const db = require("../database/index");
const app = require("../app");
const { syncCatalogue } = require("../modules/platform/modules/catalogue.sync");

const PLATFORM_OWNER = { email: "owner@example.com", password: "platform-owner-pass" };

let server;
let baseUrl;

async function start() {
  await db.sequelize.sync({ force: true });
  await syncCatalogue();
  await db.PlatformUser.create({
    name: "Platform Owner",
    email: PLATFORM_OWNER.email,
    password_hash: await bcrypt.hash(PLATFORM_OWNER.password, 4),
    role: "platform_owner",
  });
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
}

async function stop() {
  await new Promise((resolve) => server.close(resolve));
  await db.sequelize.close();
  fs.rmSync(dbFile, { force: true });
}

/** fetch wrapper: { status, body }. `tenant` sets X-Tenant (allowed outside production). */
async function api(method, url, { body, token, tenant, headers = {} } = {}) {
  const res = await fetch(baseUrl + url, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(tenant ? { "X-Tenant": tenant } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => ({})), cookies: res.headers.getSetCookie() };
}

/** Value of a cookie set by a response (refresh tokens travel only in HttpOnly cookies). */
function cookieValue(res, prefix) {
  const line = (res.cookies || []).find((c) => c.startsWith(prefix));
  return line ? decodeURIComponent(line.split(";")[0].split("=").slice(1).join("=")) : null;
}

function url(path) {
  return baseUrl + path;
}

module.exports = { start, stop, api, url, db, cookieValue, PLATFORM_OWNER };
