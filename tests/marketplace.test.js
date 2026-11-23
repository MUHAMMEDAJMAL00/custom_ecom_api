"use strict";

// Multi-seller marketplace: seller signup/approval, seller tokens bound to one shop,
// module gating, password-change sign-out, lockout, and payout-details approval.
// Run: npm test

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { DEFAULT_KEYS } = require("../modules/platform/modules/catalogue");
const { start, stop, api, PLATFORM_OWNER } = require("./helpers");

let platformToken;
const shops = {};

async function createShop(slug, modules = []) {
  const res = await api("POST", "/platform/tenants", {
    token: platformToken,
    body: {
      profile: { name: `${slug} shop`, slug, email: `${slug}@example.com` },
      modules: [...DEFAULT_KEYS, ...modules],
      owner: { name: "Owner", email: `owner.${slug}@example.com`, mode: "password", password: `${slug}-owner-pass` },
    },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const { tenant, invite } = res.body.data;
  const login = await api("POST", "/auth/login", { tenant: slug, body: { username: invite.username, password: `${slug}-owner-pass` } });
  shops[slug] = { id: tenant.id, token: login.body.data.token };
  return shops[slug];
}

const sellerBody = (email) => ({
  business_name: "Acme Traders",
  owner_name: "Asha Rao",
  email,
  phone: "9876543210",
  password: "seller-pass-123",
  confirm_password: "seller-pass-123",
});

before(async () => {
  await start();
  platformToken = (await api("POST", "/platform/auth/login", { body: PLATFORM_OWNER })).body.data.token;
  await createShop("market", ["marketplace"]);
  await createShop("plain");
  await createShop("other", ["marketplace"]);
});
after(stop);

test("seller routes answer 403 module_disabled when marketplace is off", async () => {
  const res = await api("POST", "/seller-auth/signup", { tenant: "plain", body: sellerBody("s@plain.example") });
  assert.equal(res.status, 403);
  assert.equal(res.body.code, "module_disabled");
  const portal = await api("GET", "/seller/dashboard", { tenant: "plain" });
  assert.equal(portal.status, 403);
});

test("a new seller waits for approval, then signs in and uses the portal", async () => {
  const signup = await api("POST", "/seller-auth/signup", { tenant: "market", body: sellerBody("acme@example.com") });
  assert.equal(signup.status, 201, JSON.stringify(signup.body));
  assert.equal(signup.body.data.password_hash, undefined);

  const pending = await api("POST", "/seller-auth/login", { tenant: "market", body: { email: "acme@example.com", password: "seller-pass-123" } });
  assert.equal(pending.status, 403);
  assert.match(pending.body.message, /awaiting admin approval/);

  const id = signup.body.data.id;
  const approve = await api("PATCH", `/sellers/${id}/approve`, { tenant: "market", token: shops.market.token });
  assert.equal(approve.status, 200, JSON.stringify(approve.body));

  const login = await api("POST", "/seller-auth/login", { tenant: "market", body: { email: "acme@example.com", password: "seller-pass-123" } });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  shops.market.sellerId = id;
  shops.market.sellerToken = login.body.data.token;

  const me = await api("GET", "/seller-auth/me", { tenant: "market", token: shops.market.sellerToken });
  assert.equal(me.status, 200);
  assert.equal(me.body.data.email, "acme@example.com");

  const dash = await api("GET", "/seller/dashboard", { tenant: "market", token: shops.market.sellerToken });
  assert.equal(dash.status, 200, JSON.stringify(dash.body));
});

test("the same email can be a seller in another shop", async () => {
  const res = await api("POST", "/seller-auth/signup", { tenant: "other", body: sellerBody("acme@example.com") });
  assert.equal(res.status, 201, JSON.stringify(res.body));
});

test("a seller token never works in another shop or on staff routes", async () => {
  const other = await api("GET", "/seller/dashboard", { tenant: "other", token: shops.market.sellerToken });
  assert.equal(other.status, 401);
  const staff = await api("GET", "/products", { tenant: "market", token: shops.market.sellerToken });
  assert.equal(staff.status, 401);
  const staffAsSeller = await api("GET", "/seller/dashboard", { tenant: "market", token: shops.market.token });
  assert.equal(staffAsSeller.status, 401);
});

test("first bank details apply directly; a later change waits for admin approval", async () => {
  const { sellerToken, sellerId, token } = shops.market;
  const first = await api("PATCH", "/seller-auth/me", {
    tenant: "market", token: sellerToken,
    body: { bank_account_name: "Acme", bank_account_number: "111122223333", bank_ifsc: "HDFC0001234", current_password: "seller-pass-123" },
  });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.data.bank_account_number, "111122223333");

  const change = await api("PATCH", "/seller-auth/me", {
    tenant: "market", token: sellerToken,
    body: { bank_account_number: "999988887777", current_password: "seller-pass-123" },
  });
  assert.equal(change.status, 200, JSON.stringify(change.body));
  assert.equal(change.body.data.bank_account_number, "111122223333");
  assert.equal(change.body.data.pending_payout_details.bank_account_number, "999988887777");

  const approved = await api("PATCH", `/sellers/${sellerId}/payout-details/approve`, { tenant: "market", token });
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  const me = await api("GET", "/seller-auth/me", { tenant: "market", token: sellerToken });
  assert.equal(me.body.data.bank_account_number, "999988887777");
  assert.equal(me.body.data.pending_payout_details, null);
});

test("changing the password signs out other sessions and returns a fresh token", async () => {
  const old = shops.market.sellerToken;
  const res = await api("POST", "/seller-auth/change-password", {
    tenant: "market", token: old,
    body: { current_password: "seller-pass-123", new_password: "seller-pass-456", confirm_password: "seller-pass-456" },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.ok(res.body.token);
  assert.equal((await api("GET", "/seller/dashboard", { tenant: "market", token: old })).status, 401);
  assert.equal((await api("GET", "/seller/dashboard", { tenant: "market", token: res.body.token })).status, 200);
  shops.market.sellerToken = res.body.token;
});

test("a suspended seller is cut off immediately", async () => {
  const { sellerId, token, sellerToken } = shops.market;
  const res = await api("PATCH", `/sellers/${sellerId}/suspend`, { tenant: "market", token, body: { reason: "Checks" } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal((await api("GET", "/seller/dashboard", { tenant: "market", token: sellerToken })).status, 403);
  // The portal refreshes /me on load; it must fail too or the UI keeps a dead session.
  assert.equal((await api("GET", "/seller-auth/me", { tenant: "market", token: sellerToken })).status, 403);
});

test("the default commission rate is cached per shop", async () => {
  const setA = await api("PUT", "/sellers/settings/commission", {
    tenant: "market", token: shops.market.token, body: { default_rate: 11 },
  });
  assert.equal(setA.status, 200, JSON.stringify(setA.body));
  const setB = await api("PUT", "/sellers/settings/commission", {
    tenant: "other", token: shops.other.token, body: { default_rate: 22 },
  });
  assert.equal(setB.status, 200, JSON.stringify(setB.body));

  const a = await api("GET", "/sellers/settings/commission", { tenant: "market", token: shops.market.token });
  const b = await api("GET", "/sellers/settings/commission", { tenant: "other", token: shops.other.token });
  assert.equal(Number(a.body.data.default_rate), 11);
  assert.equal(Number(b.body.data.default_rate), 22);
});

test("five wrong passwords lock the seller account", async () => {
  await api("POST", "/seller-auth/signup", { tenant: "other", body: sellerBody("lock@example.com") });
  for (let i = 0; i < 5; i++) {
    const res = await api("POST", "/seller-auth/login", { tenant: "other", body: { email: "lock@example.com", password: "wrong-password" } });
    assert.equal(res.status, 401);
  }
  const locked = await api("POST", "/seller-auth/login", { tenant: "other", body: { email: "lock@example.com", password: "seller-pass-123" } });
  assert.equal(locked.status, 429);
});
