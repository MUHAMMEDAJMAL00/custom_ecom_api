"use strict";

const env = require("../config/env");

// Refresh tokens live in an HttpOnly cookie, never in JSON the browser can read, so a
// script injected into the admin or storefront (XSS) cannot steal a 30-day session.
//
// Mounted on each auth router. On the way out it moves `data.refresh_token` from the
// response into the cookie; on the way in it feeds the cookie to the existing handlers
// as `req.body.refresh_token`. A refresh token sent in the body or X-Refresh-Token is
// still accepted, for API clients that cannot hold cookies.

const KINDS = {
  platform: { name: () => "pf_rt", path: "/api/v1/platform/auth" },
  staff: { name: (req) => `st_rt_${req.tenantId}`, path: "/api/v1/auth" },
  customer: { name: (req) => `cu_rt_${req.tenantId}`, path: "/api/v1/storefront/customer-auth" },
};

const MAX_AGE_MS = 30 * 86400 * 1000; // matches REFRESH_TOKEN_EXPIRY_DAYS of all three services

function readCookie(req, name) {
  const header = req.headers.cookie || "";
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

const cookieOptions = (path) => ({
  httpOnly: true,
  secure: env.isProd,
  sameSite: "strict",
  path,
});

function refreshCookie(kind) {
  const def = KINDS[kind];
  if (!def) throw new Error(`Unknown refresh cookie kind: ${kind}`);

  return (req, res, next) => {
    const name = def.name(req);
    const fromCookie = readCookie(req, name);
    if (fromCookie && !(req.body && req.body.refresh_token) && !req.headers["x-refresh-token"]) {
      req.body = { ...(req.body || {}), refresh_token: fromCookie };
    }

    const send = res.json.bind(res);
    res.json = (body) => {
      const data = body && body.data;
      if (data && typeof data === "object" && typeof data.refresh_token === "string") {
        res.cookie(name, data.refresh_token, { ...cookieOptions(def.path), maxAge: MAX_AGE_MS });
        const { refresh_token, ...rest } = data;
        body = { ...body, data: rest };
      } else if (/\/logout\/?$/.test(req.path) || (res.statusCode === 401 && /\/refresh\/?$/.test(req.path))) {
        // Logged out, or the refresh token is dead: remove the cookie
        res.clearCookie(name, cookieOptions(def.path));
      }
      return send(body);
    };
    next();
  };
}

module.exports = { refreshCookie, readCookie };
