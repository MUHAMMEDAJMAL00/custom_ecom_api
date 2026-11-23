"use strict";

// Product Excel import: one failed row must roll back every row, so a retry cannot
// leave duplicate half-imported products behind.

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const ExcelJS = require("exceljs");
const { start, stop, api, url, db } = require("./helpers");

const SHOP = "import-shop";
const OWNER_PASSWORD = "import-owner-pass";
const state = { tenantId: null, token: null };

async function workbook(rows) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Products");
  ws.addRow(["name", "sku", "selling_price"]);
  rows.forEach((row) => ws.addRow(row));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function upload(buffer) {
  const form = new FormData();
  form.append("file", new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), "products.xlsx");
  const res = await fetch(url("/products/import"), {
    method: "POST",
    headers: { Authorization: `Bearer ${state.token}`, "X-Tenant": SHOP },
    body: form,
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

before(async () => {
  await start();
  const login = await api("POST", "/platform/auth/login", {
    body: { email: "owner@example.com", password: "platform-owner-pass" },
  });
  const created = await api("POST", "/platform/tenants", {
    token: login.body.data.token,
    body: {
      profile: { name: "Import shop", slug: SHOP, email: `${SHOP}@example.com` },
      design: { layout_template: "classic", theme: { primary: "#123456" } },
      modules: ["catalog"],
      owner: { name: "Owner", email: `owner-${SHOP}@example.com`, mode: "password", password: OWNER_PASSWORD },
      route: {},
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  state.tenantId = created.body.data.tenant.id;
  const owner = await api("POST", "/auth/login", {
    tenant: SHOP,
    body: { username: created.body.data.invite.username, password: OWNER_PASSWORD },
  });
  assert.equal(owner.status, 200, JSON.stringify(owner.body));
  state.token = owner.body.data.token;
});

after(stop);

test("a duplicate SKU rolls back the entire import", async () => {
  const res = await upload(await workbook([
    ["Good product", "IMPORT-A", "10"],
    ["Duplicate SKU", "IMPORT-A", "20"],
  ]));
  assert.equal(res.status, 409, JSON.stringify(res.body));

  const products = await db.Product.findAll({ where: { tenant_id: state.tenantId }, raw: true });
  assert.equal(products.length, 0, "no product may remain after the failed import");
});

test("a clean sheet imports every row", async () => {
  const res = await upload(await workbook([
    ["Good product", "IMPORT-A", "10"],
    ["Second product", "IMPORT-B", "20"],
  ]));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.created, 2);

  const products = await db.Product.findAll({ where: { tenant_id: state.tenantId }, order: [["sku", "ASC"]], raw: true });
  assert.deepEqual(products.map((p) => p.sku), ["IMPORT-A", "IMPORT-B"]);
});
