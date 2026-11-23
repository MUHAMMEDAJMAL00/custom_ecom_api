"use strict";

// Regression tests for the fixes in docs/security-audit-report.md.

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { start, stop, api, db, cookieValue } = require("./helpers");

const SLUG = "fix-sec";
const state = {};

before(async () => {
  await start();
  const login = await api("POST", "/platform/auth/login", { body: { email: "owner@example.com", password: "platform-owner-pass" } });
  assert.equal(login.body.data.refresh_token, undefined, "platform refresh token must not be in the JSON body");
  assert.ok(cookieValue(login, "pf_rt="), "platform login sets the refresh cookie");
  state.platformToken = login.body.data.token;

  const created = await api("POST", "/platform/tenants", {
    token: state.platformToken,
    body: {
      profile: { name: "Fix shop", slug: SLUG, email: `${SLUG}@example.com` },
      design: { layout_template: "classic" },
      modules: ["catalog", "staff", "roles"],
      owner: { name: "Owner", email: `owner-${SLUG}@example.com`, mode: "password", password: "owner-fix-pass" },
      route: {},
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  state.tenantId = created.body.data.tenant.id;

  const owner = await api("POST", "/auth/login", { tenant: SLUG, body: { username: `owner-${SLUG}`, password: "owner-fix-pass" } });
  assert.equal(owner.status, 200, JSON.stringify(owner.body));
  state.ownerToken = owner.body.data.token;
  state.ownerLogin = owner;
});

after(stop);

const perm = async (key) => {
  const [module, action] = key.split(":");
  return (await db.Permission.findOne({ where: { module, action }, raw: true })).id;
};

test("staff refresh token lives only in an HttpOnly cookie and rotates", async () => {
  const res = state.ownerLogin;
  assert.equal(res.body.data.refresh_token, undefined);
  const line = res.cookies.find((c) => c.startsWith(`st_rt_${state.tenantId}=`));
  assert.ok(line, "login sets st_rt_<tenantId>");
  assert.match(line, /HttpOnly/i);
  assert.match(line, /SameSite=Strict/i);
  assert.match(line, /Path=\/api\/v1\/auth/i);

  const cookie = line.split(";")[0];
  const refreshed = await api("POST", "/auth/refresh", { tenant: SLUG, headers: { Cookie: cookie } });
  assert.equal(refreshed.status, 200, JSON.stringify(refreshed.body));
  assert.ok(refreshed.body.data.token);
  assert.equal(refreshed.body.data.refresh_token, undefined);

  // The old cookie value is spent; using it again ends the session and clears the cookie
  const reused = await api("POST", "/auth/refresh", { tenant: SLUG, headers: { Cookie: cookie } });
  assert.equal(reused.status, 401);
  assert.ok(reused.cookies.some((c) => c.startsWith(`st_rt_${state.tenantId}=;`)), "a dead refresh cookie is cleared");
});

test("a user with roles:update cannot raise their own role's permissions", async () => {
  const role = await api("POST", "/roles", { tenant: SLUG, token: state.ownerToken, body: { name: "Supervisor" } });
  assert.equal(role.status, 201, JSON.stringify(role.body));
  const roleId = role.body.data.id;
  const base = [await perm("roles:read"), await perm("roles:update")];
  const set = await api("PUT", `/roles/${roleId}/permissions`, { tenant: SLUG, token: state.ownerToken, body: { permission_ids: base } });
  assert.equal(set.status, 200, JSON.stringify(set.body));

  const user = await api("POST", "/users", {
    tenant: SLUG, token: state.ownerToken,
    body: { name: "Sup", username: "supervisor1", password: "supervisor-pass", role_id: roleId, must_change_password: false },
  });
  assert.equal(user.status, 201, JSON.stringify(user.body));
  const login = await api("POST", "/auth/login", { tenant: SLUG, body: { username: "supervisor1", password: "supervisor-pass" } });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const supToken = login.body.data.token;

  const own = await api("PUT", `/roles/${roleId}/permissions`, {
    tenant: SLUG, token: supToken, body: { permission_ids: [...base, await perm("users:create")] },
  });
  assert.equal(own.status, 403, "editing your own role is refused");

  const other = await api("POST", "/roles", { tenant: SLUG, token: state.ownerToken, body: { name: "Helper" } });
  const grant = await api("PUT", `/roles/${other.body.data.id}/permissions`, {
    tenant: SLUG, token: supToken, body: { permission_ids: [await perm("users:create")] },
  });
  assert.equal(grant.status, 403, "granting a permission you don't hold is refused");

  const allowed = await api("PUT", `/roles/${other.body.data.id}/permissions`, {
    tenant: SLUG, token: supToken, body: { permission_ids: [await perm("roles:read")] },
  });
  assert.equal(allowed.status, 200, "granting a permission you hold still works");
});

test("mock payments follow the production rule of config/env.js", () => {
  const env = require("../config/env");
  const { mockAllowed } = require("../modules/storefront/razorpay.service");
  const saved = { isProd: env.isProd, mock: process.env.RAZORPAY_MOCK };
  try {
    process.env.RAZORPAY_MOCK = "true";
    env.isProd = true; // e.g. NODE_ENV=staging
    assert.equal(mockAllowed(), false);
    env.isProd = false;
    assert.equal(mockAllowed(), true);
  } finally {
    env.isProd = saved.isProd;
    if (saved.mock === undefined) delete process.env.RAZORPAY_MOCK; else process.env.RAZORPAY_MOCK = saved.mock;
  }
});

test("customer login answers the same for unknown emails, and new passwords need 8+ characters", async () => {
  const short = await api("POST", "/storefront/customer-auth/signup", {
    tenant: SLUG, body: { name: "Short", email: "short@example.com", password: "abc123", confirm_password: "abc123" },
  });
  assert.equal(short.status, 400);
  const common = await api("POST", "/storefront/customer-auth/signup", {
    tenant: SLUG, body: { name: "Common", email: "common@example.com", password: "password123", confirm_password: "password123" },
  });
  assert.equal(common.status, 400);

  const ok = await api("POST", "/storefront/customer-auth/signup", {
    tenant: SLUG, body: { name: "Real", email: "real@example.com", password: "a-good-pass-9", confirm_password: "a-good-pass-9" },
  });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  const dup = await api("POST", "/storefront/customer-auth/signup", {
    tenant: SLUG, body: { name: "Real", email: "real@example.com", password: "a-good-pass-9", confirm_password: "a-good-pass-9" },
  });
  assert.equal(dup.status, 409);
  assert.doesNotMatch(dup.body.message, /email/i, "the message does not say which field is taken");

  const unknown = await api("POST", "/storefront/customer-auth/login", { tenant: SLUG, body: { email: "nobody@example.com", password: "whatever-1" } });
  const wrong = await api("POST", "/storefront/customer-auth/login", { tenant: SLUG, body: { email: "real@example.com", password: "whatever-1" } });
  assert.equal(unknown.status, 401);
  assert.equal(wrong.status, 401);
  assert.equal(unknown.body.message, wrong.body.message);
});

test("tokens signed with another algorithm are refused", async () => {
  const jwt = require("jsonwebtoken");
  const forged = jwt.sign({ id: 1, tenant_id: state.tenantId, role: "owner" }, process.env.JWT_SECRET, {
    algorithm: "HS512", audience: "tenant-staff", issuer: "platform-api",
  });
  const res = await api("GET", "/auth/me", { tenant: SLUG, token: forged });
  assert.equal(res.status, 401);
});
