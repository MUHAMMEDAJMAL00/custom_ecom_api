"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { start, stop, api } = require("./helpers");

let ready;
test.before(async () => {
  await start();
  ready = true;
});
test.after(async () => {
  if (ready) await stop();
});

test("refresh returns a token that works", async () => {
  // signup on a tenant created by another test file? helpers start only makes platform owner.
  // Create tenant directly through db to keep this repro small.
  const { Tenant, Store } = require("../database/index");
  const tenant = await Tenant.create({
    public_id: "temp-tenant",
    name: "Temp",
    slug: "temp-shop",
    status: "active",
    email: "temp@example.com",
    currency: "INR",
    timezone: "Asia/Kolkata",
    locale: "en-IN",
    layout_template: "classic",
  });
  await Store.create({ tenant_id: tenant.id, name: "Main", code: "MAIN", is_active: 1 });

  const signup = await api("POST", "/storefront/customer-auth/signup", {
    tenant: "temp-shop",
    body: { name: "Temp User", email: "temp@example.com", password: "secret123", confirm_password: "secret123" },
  });
  assert.equal(signup.status, 201, JSON.stringify(signup.body));

  const refreshed = await api("POST", "/storefront/customer-auth/refresh", {
    tenant: "temp-shop",
    body: { refresh_token: signup.body.data.refresh_token },
  });
  assert.equal(refreshed.status, 200, JSON.stringify(refreshed.body));
  console.log("refreshed token payload (decoded) =", require("jsonwebtoken").decode(refreshed.body.data.token));

  const me = await api("GET", "/storefront/customer-auth/me", {
    tenant: "temp-shop",
    token: refreshed.body.data.token,
  });
  console.log("me with refreshed token =", me.status, me.body.message || me.body.data?.name);
  assert.equal(me.status, 200);
});
