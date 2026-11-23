"use strict";

const jwt = require("jsonwebtoken");
const env = require("../config/env");

// Every token names its audience. A staff token is useless on platform routes and a
// customer token is useless on admin routes, even though all share one secret.
// Only HS256 is ever issued or accepted, so a token can't pick a weaker algorithm.
const ALGORITHM = "HS256";

function signToken(payload, audience, expiresIn = env.jwt.expiresIn) {
  return jwt.sign(payload, env.jwt.secret, { algorithm: ALGORITHM, audience, issuer: env.jwt.issuer, expiresIn });
}

/** Throws JsonWebTokenError / TokenExpiredError like jwt.verify. */
function verifyToken(token, audience) {
  return jwt.verify(token, env.jwt.secret, { algorithms: [ALGORITHM], audience, issuer: env.jwt.issuer });
}

/** Password version stamped into tokens ("pv"): the last password change time in ms. */
function passwordVersion(account) {
  return account && account.password_changed_at ? new Date(account.password_changed_at).getTime() : undefined;
}

/** Bearer token from the Authorization header, or null. */
function bearer(req) {
  const header = req.headers["authorization"] || "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() || null : null;
}

module.exports = { signToken, verifyToken, passwordVersion, bearer };
