"use strict";

/** One line per request in development: method, path, status, duration, tenant. */
const requestLogger = (req, res, next) => {
  if (process.env.NODE_ENV !== "development") return next();
  const started = Date.now();
  res.on("finish", () => {
    const tenant = req.tenant ? ` [${req.tenant.slug}]` : "";
    console.log(`${req.method} ${req.originalUrl} ${res.statusCode} ${Date.now() - started}ms${tenant}`);
  });
  next();
};

module.exports = requestLogger;
