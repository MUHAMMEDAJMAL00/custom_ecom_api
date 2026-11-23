"use strict";

// Shop-data access security: customer tokens, cart/wishlist/address ownership and
// cross-tenant IDOR attempts. Runs against the real HTTP app and a throw-away DB.

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { start, stop, api, db, cookieValue } = require("./helpers");
const { runWithTenant } = require("../utils/tenantContext");

const platform = {};
const shops = {};
const customers = {};
const products = {};

const wizard = (slug) => ({
  profile: { name: `${slug} shop`, slug, email: `${slug}@example.com` },
  design: { layout_template: "classic", theme: { primary: "#123456" } },
  modules: ["catalog", "reviews"],
  owner: {
    name: "Owner",
    email: `owner-${slug}@example.com`,
    mode: "password",
    password: `owner-${slug}-pass`,
  },
  route: {},
});

async function signup(tenant, email) {
  const res = await api("POST", "/storefront/customer-auth/signup", {
    tenant,
    body: {
      name: "Security Customer",
      email,
      password: "customer-pass-123",
      confirm_password: "customer-pass-123",
    },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const row = await db.Customer.findByPk(res.body.data.customer.id, { raw: true });
  assert.equal(row.store_id, shops[tenant].storeId, "customer must be linked to its own shop's store");
  assert.equal(res.body.data.refresh_token, undefined, "the refresh token must never be readable by page scripts");
  const cookie = res.cookies.find((c) => c.startsWith("cu_rt_")) || "";
  assert.match(cookie, /HttpOnly/i, "refresh cookie must be HttpOnly");
  assert.match(cookie, /SameSite=Strict/i, "refresh cookie must be SameSite=Strict");
  return {
    token: res.body.data.token,
    refresh_token: cookieValue(res, "cu_rt_"),
    customer: res.body.data.customer,
  };
}

before(async () => {
  await start();
  const login = await api("POST", "/platform/auth/login", {
    body: { email: "owner@example.com", password: "platform-owner-pass" },
  });
  platform.token = login.body.data.token;

  for (const slug of ["alpha-sec", "beta-sec"]) {
    const created = await api("POST", "/platform/tenants", {
      token: platform.token,
      body: wizard(slug),
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const tenantId = created.body.data.tenant.id;
    const store = await db.Store.findOne({ where: { tenant_id: tenantId }, raw: true });
    shops[slug] = { id: tenantId, storeId: store.id };
    products[slug] = await db.Product.create({
      tenant_id: tenantId,
      store_id: store.id,
      name: `Protected ${slug}`,
      sku: `SEC-${slug}`,
      selling_price: 100,
      is_active: 1,
    });
    await db.ProductInventory.create({
      tenant_id: tenantId,
      product_id: products[slug].id,
      store_id: store.id,
      variant_id: null,
      quantity: 50,
      reserved_quantity: 0,
    });
    if (slug === "alpha-sec") {
      await db.Discount.create({
        tenant_id: tenantId,
        store_id: store.id,
        name: "VIP only",
        code: "VIPONLY",
        discount_type: "percent",
        discount_value: 10,
        discount_value_type: "percent",
        apply_to: "all",
        customer_group: "vip",
        is_active: 1,
      });
    }
  }

  customers.a = await signup("alpha-sec", "customer-a@example.com");
  customers.c = await signup("alpha-sec", "customer-c@example.com");
  customers.b = await signup("beta-sec", "customer-b@example.com");
});

after(stop);

test("customer tokens are bound to one shop", async () => {
  const crossShop = await api("GET", "/storefront/cart", {
    tenant: "beta-sec",
    token: customers.a.token,
  });
  assert.equal(crossShop.status, 401);

  const reverse = await api("GET", "/storefront/cart", {
    tenant: "alpha-sec",
    token: customers.b.token,
  });
  assert.equal(reverse.status, 401);

  const staffRoute = await api("GET", "/sales", {
    tenant: "alpha-sec",
    token: customers.a.token,
  });
  assert.equal(staffRoute.status, 401);
});

test("staff tokens are bound to one shop and cannot cross into admin or platform routes", async () => {
  const login = await api("POST", "/auth/login", {
    tenant: "alpha-sec",
    body: { username: "owner-alpha-sec", password: "owner-alpha-sec-pass" },
  });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const staffToken = login.body.data.token;

  const ownShop = await api("GET", "/products", { tenant: "alpha-sec", token: staffToken });
  assert.equal(ownShop.status, 200);

  const otherShop = await api("GET", "/products", { tenant: "beta-sec", token: staffToken });
  assert.equal(otherShop.status, 401, "staff token must not work on another shop");

  const otherShopCustomers = await api("GET", "/customers", { tenant: "beta-sec", token: staffToken });
  assert.equal(otherShopCustomers.status, 401);

  const foreignProduct = await api("GET", `/products/${products["beta-sec"].id}`, {
    tenant: "alpha-sec",
    token: staffToken,
  });
  assert.equal(foreignProduct.status, 404, "another shop's product id must not resolve");

  const platformRoute = await api("GET", "/platform/tenants", { token: staffToken });
  assert.equal(platformRoute.status, 401, "staff token must not authenticate platform routes");
});

test("review endpoints only accept this shop's customer tokens", async () => {
  const path = `/storefront/products/${products["alpha-sec"].public_id}/reviews/mine`;

  const mine = await api("GET", path, { tenant: "alpha-sec", token: customers.a.token });
  assert.equal(mine.status, 200, JSON.stringify(mine.body));
  assert.equal(mine.body.data.can_review, false);

  const guest = await api("GET", path, { tenant: "alpha-sec" });
  assert.equal(guest.status, 401);

  const crossShop = await api("GET", path, { tenant: "alpha-sec", token: customers.b.token });
  assert.equal(crossShop.status, 401);

  const staffLogin = await api("POST", "/auth/login", {
    tenant: "alpha-sec",
    body: { username: "owner-alpha-sec", password: "owner-alpha-sec-pass" },
  });
  assert.equal(staffLogin.status, 200, JSON.stringify(staffLogin.body));
  const staffOnCustomerRoute = await api("GET", path, {
    tenant: "alpha-sec",
    token: staffLogin.body.data.token,
  });
  assert.equal(staffOnCustomerRoute.status, 401);
});

test("a customer cannot add another shop's product to cart or wishlist", async () => {
  const cart = await api("POST", "/storefront/cart", {
    tenant: "alpha-sec",
    token: customers.a.token,
    body: { product_id: products["beta-sec"].id, quantity: 1 },
  });
  assert.equal(cart.status, 404);

  const wishlist = await api("POST", "/storefront/wishlist", {
    tenant: "alpha-sec",
    token: customers.a.token,
    body: { product_id: products["beta-sec"].id },
  });
  assert.equal(wishlist.status, 404);

  const replace = await api("PUT", "/storefront/cart", {
    tenant: "alpha-sec",
    token: customers.a.token,
    body: { items: [{ product_id: products["beta-sec"].id, quantity: 2 }] },
  });
  assert.equal(replace.status, 404);
});

test("cart rows are private to the owning customer", async () => {
  const added = await api("POST", "/storefront/cart", {
    tenant: "alpha-sec",
    token: customers.a.token,
    body: { product_id: products["alpha-sec"].id, quantity: 2 },
  });
  assert.equal(added.status, 201, JSON.stringify(added.body));

  const mine = await api("GET", "/storefront/cart", {
    tenant: "alpha-sec",
    token: customers.a.token,
  });
  assert.equal(mine.body.data.length, 1);
  const itemId = mine.body.data[0].id;

  const otherCustomer = await api("GET", "/storefront/cart", {
    tenant: "alpha-sec",
    token: customers.c.token,
  });
  assert.equal(otherCustomer.body.data.length, 0);

  const tamper = await api("PUT", `/storefront/cart/${itemId}`, {
    tenant: "alpha-sec",
    token: customers.c.token,
    body: { quantity: 50 },
  });
  assert.equal(tamper.status, 404);

  const remove = await api("DELETE", `/storefront/cart/${itemId}`, {
    tenant: "alpha-sec",
    token: customers.c.token,
  });
  assert.equal(remove.status, 200, "delete is idempotent but must not touch another cart");

  const stillMine = await api("GET", "/storefront/cart", {
    tenant: "alpha-sec",
    token: customers.a.token,
  });
  assert.equal(stillMine.body.data.length, 1);
  assert.equal(Number(stillMine.body.data[0].quantity), 2);
});

test("addresses are private to the owning customer", async () => {
  const created = await api("POST", "/storefront/addresses", {
    tenant: "alpha-sec",
    token: customers.a.token,
    body: {
      name: "Customer A",
      phone: "9876543210",
      full_address: "12 Private Street",
      city: "Kochi",
      state: "Kerala",
      postal_code: "682001",
      address_type: "Home",
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const addressId = created.body.data.id;

  const otherUpdate = await api("PUT", `/storefront/addresses/${addressId}`, {
    tenant: "alpha-sec",
    token: customers.c.token,
    body: { city: "Hijacked" },
  });
  assert.equal(otherUpdate.status, 404);

  const otherDelete = await api("DELETE", `/storefront/addresses/${addressId}`, {
    tenant: "alpha-sec",
    token: customers.c.token,
  });
  assert.equal(otherDelete.status, 200, "delete is idempotent but must not touch another address");

  const mine = await api("GET", "/storefront/addresses", {
    tenant: "alpha-sec",
    token: customers.a.token,
  });
  assert.equal(mine.body.data.length, 1);
  assert.equal(mine.body.data[0].city, "Kochi");
});

test("checkout and orders ignore other shops' products and customers", async () => {
  // Prices are recalculated server-side; a foreign product must not be priced.
  const foreignQuote = await api("POST", "/storefront/checkout/quote", {
    tenant: "alpha-sec",
    token: customers.a.token,
    body: { items: [{ product_id: products["beta-sec"].id, quantity: 1 }] },
  });
  assert.equal(foreignQuote.status, 400, JSON.stringify(foreignQuote.body));

  const foreignOrder = await api("POST", "/storefront/orders", {
    tenant: "alpha-sec",
    token: customers.a.token,
    body: {
      items: [{ product_id: products["beta-sec"].id, quantity: 1 }],
      payment_method: "cod",
      shipping_address: {
        name: "Customer A",
        phone: "9876543210",
        address: "12 Private Street",
        city: "Kochi",
        state: "Kerala",
        postal_code: "682001",
      },
    },
  });
  assert.equal(foreignOrder.status, 400, JSON.stringify(foreignOrder.body));

  const placed = await api("POST", "/storefront/orders", {
    tenant: "alpha-sec",
    token: customers.a.token,
    body: {
      items: [{ product_id: products["alpha-sec"].id, quantity: 1 }],
      payment_method: "cod",
      shipping_address: {
        name: "Customer A",
        phone: "9876543210",
        address: "12 Private Street",
        city: "Kochi",
        state: "Kerala",
        postal_code: "682001",
      },
    },
  });
  assert.equal(placed.status, 201, JSON.stringify(placed.body));
  const order = placed.body.data;
  assert.ok(order.public_id, "order has a public id");

  const mine = await api("GET", "/storefront/orders", {
    tenant: "alpha-sec",
    token: customers.a.token,
  });
  assert.equal(mine.status, 200);
  assert.equal(mine.body.total, 1);

  const otherList = await api("GET", "/storefront/orders", {
    tenant: "alpha-sec",
    token: customers.c.token,
  });
  assert.equal(otherList.body.total, 0);

  const otherDetail = await api("GET", `/storefront/orders/${order.public_id}`, {
    tenant: "alpha-sec",
    token: customers.c.token,
  });
  assert.equal(otherDetail.status, 404);

  const otherCancel = await api("POST", `/storefront/orders/${order.public_id}/cancel`, {
    tenant: "alpha-sec",
    token: customers.c.token,
    body: { reason: "Not mine" },
  });
  assert.equal(otherCancel.status, 404);

  const stillMine = await api("GET", `/storefront/orders/${order.public_id}`, {
    tenant: "alpha-sec",
    token: customers.a.token,
  });
  assert.equal(stillMine.status, 200);
  assert.equal(stillMine.body.data.status, "pending");
});

test("the Razorpay webhook is resolved by shop key and rejects bad signatures", async () => {
  const unknown = await api("POST", "/webhooks/razorpay/no-such-shop", {
    body: { event: "payment.captured" },
    headers: { "x-razorpay-signature": "invalid" },
  });
  assert.equal(unknown.status, 404);

  const badSignature = await api("POST", "/webhooks/razorpay/alpha-sec", {
    body: { event: "payment.captured" },
    headers: { "x-razorpay-signature": "invalid" },
  });
  assert.equal(badSignature.status, 400, "a webhook must prove it is from the shop");
});

test("logout revokes only this session's refresh token", async () => {
  const session = await signup("alpha-sec", "logout-user@example.com");

  const logout = await api("POST", "/storefront/customer-auth/logout", {
    tenant: "alpha-sec",
    token: session.token,
    body: { refresh_token: session.refresh_token },
  });
  assert.equal(logout.status, 200, JSON.stringify(logout.body));

  const refresh = await api("POST", "/storefront/customer-auth/refresh", {
    tenant: "alpha-sec",
    body: { refresh_token: session.refresh_token },
  });
  assert.equal(refresh.status, 401, "a used refresh token must be rejected");

  const stillReadable = await api("GET", "/storefront/customer-auth/me", {
    tenant: "alpha-sec",
    token: session.token,
  });
  assert.equal(stillReadable.status, 200, "the access token expires on its own");
});

test("the same customer email may exist in two shops but stays isolated", async () => {
  const email = "shared-customer@example.com";
  const a = await signup("alpha-sec", email);
  const b = await signup("beta-sec", email);
  assert.notEqual(a.customer.id, b.customer.id);

  const betaCart = await api("POST", "/storefront/cart", {
    tenant: "beta-sec",
    token: b.token,
    body: { product_id: products["beta-sec"].id, quantity: 1 },
  });
  assert.equal(betaCart.status, 201);

  const alphaCart = await api("GET", "/storefront/cart", {
    tenant: "alpha-sec",
    token: a.token,
  });
  assert.equal(alphaCart.body.data.length, 0);
});

test("group coupons respect the customer's group", async () => {
  const request = {
    tenant: "alpha-sec",
    token: customers.a.token,
    body: {
      coupon_code: "VIPONLY",
      items: [{ product_id: products["alpha-sec"].id, quantity: 1 }],
    },
  };

  const normal = await api("POST", "/storefront/checkout/quote", request);
  assert.equal(normal.status, 403, JSON.stringify(normal.body));

  await db.Customer.update(
    { customer_group: "vip" },
    { where: { id: customers.a.customer.id } },
  );
  const vip = await api("POST", "/storefront/checkout/quote", request);
  assert.equal(vip.status, 200, JSON.stringify(vip.body));
  assert.ok(vip.body.data.discount > 0, "the VIP coupon must discount the cart");
});

test("bulk increments cannot touch another shop's rows", async () => {
  const alphaId = customers.a.customer.id;
  const betaId = customers.b.customer.id;
  const pointsOf = async (id) => (await db.Customer.findByPk(id, { raw: true })).loyalty_points;
  const beforeAlpha = await pointsOf(alphaId);
  const beforeBeta = await pointsOf(betaId);

  await runWithTenant(shops["alpha-sec"].id, () =>
    db.Customer.increment("loyalty_points", { by: 7, where: { id: betaId } }),
  );
  assert.equal(await pointsOf(betaId), beforeBeta, "another shop's row must not change");

  await runWithTenant(shops["alpha-sec"].id, () =>
    db.Customer.increment("loyalty_points", { by: 7, where: { id: alphaId } }),
  );
  assert.equal(await pointsOf(alphaId), beforeAlpha + 7, "the shop's own row still increments");
});

test("aggregates stay inside the shop", async () => {
  const alphaTenant = shops["alpha-sec"].id;
  const alphaId = customers.a.customer.id;
  const betaId = customers.b.customer.id;
  const alphaPoints = await runWithTenant(alphaTenant, () =>
    db.Customer.sum("loyalty_points", { where: { id: alphaId } }),
  );
  const betaPoints = await runWithTenant(alphaTenant, () =>
    db.Customer.sum("loyalty_points", { where: { id: betaId } }),
  );

  assert.ok(Number(alphaPoints) >= 7, "the shop's own aggregate is returned");
  assert.equal(betaPoints, null, "another shop's rows are not aggregated");
});
