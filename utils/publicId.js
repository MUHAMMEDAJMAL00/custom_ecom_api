"use strict";

// Public ids: random codes the storefront shows in URLs and APIs instead of numeric ids,
// so nobody can walk /product/1, /product/2, ... Internal ids stay numeric.
//   product URL: /catalog/product/<slug>/<public_id>   e.g. matte-lipstick/k8f3qz2m7a
//   order:       sales.public_id                        e.g. k8f3qz2m7a

const crypto = require("crypto");

const ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789"; // no 0/o/1/l lookalikes
const LENGTH = 10;
const PATTERN = new RegExp(`^[${ALPHABET}]{${LENGTH}}$`);

const newPublicId = () => {
  const bytes = crypto.randomBytes(LENGTH);
  let id = "";
  for (let i = 0; i < LENGTH; i++) id += ALPHABET[bytes[i] % ALPHABET.length];
  return id;
};

/** Public id from a URL ref ("matte-lipstick-k8f3qz2m7a" or just "k8f3qz2m7a"); null if malformed. */
const parsePublicRef = (ref) => {
  const code = String(ref || "").trim().toLowerCase().split("-").pop();
  return PATTERN.test(code) ? code : null;
};

module.exports = { newPublicId, parsePublicRef, PUBLIC_ID_LENGTH: LENGTH };
