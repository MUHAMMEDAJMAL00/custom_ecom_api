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

  // The refresh token comes back only as an HttpOnly cookie, and the browser sends it back
  const cookie = (signup.cookies.find((c) => c.startsWith("cu_rt_")) || "").split(";")[0];
  assert.ok(cookie, "signup must set the refresh cookie");
  const refreshed = await api("POST", "/storefront/customer-auth/refresh", {
    tenant: "temp-shop",
    headers: { Cookie: cookie },
  });
  assert.equal(refreshed.status, 200, JSON.stringify(refreshed.body));
  assert.equal(refreshed.body.data.refresh_token, undefined);
  assert.ok(refreshed.cookies.some((c) => c.startsWith("cu_rt_")), "refresh must rotate the cookie");

  const me = await api("GET", "/storefront/customer-auth/me", {
    tenant: "temp-shop",
    token: refreshed.body.data.token,
  });
  assert.equal(me.status, 200);
});
