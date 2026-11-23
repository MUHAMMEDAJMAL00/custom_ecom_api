"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createReturn: adminReturn } = require("../modules/returns/returns.validation");
const { createReturn: customerReturn } = require("../modules/storefront/storefront.validation");

test("admin returns reject duplicate sale_item_id lines", () => {
  const { error } = adminReturn.validate({
    sale_id: 1,
    refund_method: "upi",
    items: [
      { sale_item_id: 7, quantity: 6 },
      { sale_item_id: 7, quantity: 6 },
    ],
  });
  assert.ok(error);
});

test("customer returns reject duplicate lines, including product-only lines", () => {
  const byId = customerReturn.validate({
    order_id: "ORDER1",
    items: [
      { sale_item_id: 7, quantity: 2 },
      { sale_item_id: 7, quantity: 2 },
    ],
  });
  assert.ok(byId.error);

  const byProduct = customerReturn.validate({
    order_id: "ORDER1",
    items: [
      { product_id: 3, variant_id: null, quantity: 2 },
      { product_id: 3, variant_id: null, quantity: 2 },
    ],
  });
  assert.ok(byProduct.error);
});
