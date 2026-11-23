const express = require("express");
const cors = require("cors");
const path = require("path");

const requestLogger = require("./middleware/requestLogger");
const errorHandler = require("./middleware/errorHandler");
const v1Routes = require("./routes/v1/index");
const AppError = require("./utils/AppError");
const env = require("./config/env");
const { withSnakeTimestamps } = require("./utils/snakeTimestamps");

const app = express();

// How many proxies (nginx / load balancer) sit in front, for req.ip and the rate limits.
// Trusting a proxy that isn't there lets clients fake X-Forwarded-For and dodge limits,
// so it is set from TRUST_PROXY: a hop count, "false", or an Express value such as
// "loopback". Default: 1 hop in production (nginx), none in development.
const trustProxy = (raw) => {
  if (raw === undefined || raw === "") return env.isProd ? 1 : false;
  if (raw === "false") return false;
  if (raw === "true") return true;
  return /^\d+$/.test(raw) ? parseInt(raw, 10) : raw;
};
app.set("trust proxy", trustProxy(process.env.TRUST_PROXY));

app.disable("x-powered-by");

// Basic security headers (defence in depth; nginx may add more)
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
  // The API only returns JSON and uploaded images; nothing it serves should run scripts
  res.setHeader("Content-Security-Policy", "default-src 'none'; img-src 'self'; frame-ancestors 'none'");
  if (env.isProd) {
    res.setHeader("Strict-Transport-Security", "max-age=15552000; includeSubDomains");
  }
  next();
});

// rawBody is kept for signed webhooks (Razorpay)
const BODY_LIMIT = process.env.JSON_BODY_LIMIT || "1mb";
app.use(express.json({
  limit: BODY_LIMIT,
  verify: (req, res, buf) => { req.rawBody = buf; },
}));
app.use(express.urlencoded({ extended: true, limit: BODY_LIMIT }));

// CORS: only the listed origins. In production the storefront and admin are served from
// the tenant's own host next to /api (same origin), so no CORS is needed there.
// Without ALLOWED_ORIGINS, development allows localhost apps.
const allowedOrigins = (process.env.ALLOWED_ORIGINS || "").split(",").map((o) => o.trim()).filter(Boolean);
const LOCALHOST = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
app.use(cors({
  origin: (origin, cb) => {
    if (!origin) return cb(null, true); // same-origin, curl, server-to-server
    if (allowedOrigins.includes(origin)) return cb(null, true);
    if (!allowedOrigins.length && !env.isProd && LOCALHOST.test(origin)) return cb(null, true);
    return cb(null, false);
  },
  credentials: true,
}));
// Public product/banner images only — never store private files here (no auth on this route)
app.use("/uploads", express.static(path.join(__dirname, "uploads"), {
  dotfiles: "deny",
  index: false,
  setHeaders: (res) => res.setHeader("X-Content-Type-Options", "nosniff"),
}));
app.use(requestLogger);

// Both created_at and createdAt are exposed; copied screens use the former.
app.use((req, res, next) => {
  const send = res.json.bind(res);
  res.json = (body) => {
    if (body === undefined) return send(body);
    // Serialize Sequelize instances first so toJSON() keeps the API shape.
    const plain = JSON.parse(JSON.stringify(body));
    return send(withSnakeTimestamps(plain));
  };
  next();
});

app.get("/health", (req, res) => {
  res.json({ success: true, message: "Platform API is running", timestamp: new Date() });
});

app.use("/api/v1", v1Routes);

app.all("*", (req, res, next) => {
  next(new AppError(`Route ${req.originalUrl} not found`, 404));
});

app.use(errorHandler);

module.exports = app;
