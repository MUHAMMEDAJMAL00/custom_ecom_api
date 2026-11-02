"use strict";

const crypto = require("crypto");
const env = require("../config/env");

// Tenant credentials (Razorpay secret, SMTP password, ...) are stored as
// "enc:v1:<iv>:<tag>:<data>" (base64 parts), AES-256-GCM with SECRETS_KEY.
const PREFIX = "enc:v1:";

const isEncrypted = (value) => typeof value === "string" && value.startsWith(PREFIX);

function encrypt(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", env.secretsKey, iv);
  const data = Buffer.concat([cipher.update(String(plain), "utf8"), cipher.final()]);
  return PREFIX + [iv, cipher.getAuthTag(), data].map((b) => b.toString("base64")).join(":");
}

function decrypt(value) {
  if (!isEncrypted(value)) return value;
  const [iv, tag, data] = value.slice(PREFIX.length).split(":").map((part) => Buffer.from(part, "base64"));
  const decipher = crypto.createDecipheriv("aes-256-gcm", env.secretsKey, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

/** "••••1234" — enough for a person to recognise which key is stored. */
function mask(plain) {
  if (!plain) return "";
  return "••••" + String(plain).slice(-4);
}

/** SHA-256 hex of a token, for storing refresh/invite tokens. */
const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");

const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString("hex");

module.exports = { encrypt, decrypt, mask, isEncrypted, hashToken, randomToken };
