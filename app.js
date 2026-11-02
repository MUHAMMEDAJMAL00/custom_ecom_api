const express = require("express");
const cors = require("cors");
const path = require("path");

const requestLogger = require("./middleware/requestLogger");
const errorHandler = require("./middleware/errorHandler");
const v1Routes = require("./routes/v1/index");
const AppError = require("./utils/AppError");
const { withSnakeTimestamps } = require("./utils/snakeTimestamps");

const app = express();

// Behind nginx / a load balancer — required for express-rate-limit and req.ip
app.set("trust proxy", 1);

app.disable("x-powered-by");

// Basic security headers (defence in depth; nginx may add more)
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
  if (process.env.NODE_ENV === "production") {
    res.setHeader("Strict-Transport-Security", "max-age=15552000; includeSubDomains");
  }
  next();
});

// rawBody is kept for signed webhooks (Razorpay)
app.use(express.json({
  limit: "10mb",
  verify: (req, res, buf) => { req.rawBody = buf; },
}));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));

// CORS: only the listed origins. In production the storefront and admin are served from
// the tenant's own host next to /api (same origin), so no CORS is needed there.
// Without ALLOWED_ORIGINS, development allows localhost apps.
const allowedOrigins = (process.env.ALLOWED_ORIGINS || "").split(",").map((o) => o.trim()).filter(Boolean);
const LOCALHOST = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
app.use(cors({
  origin: (origin, cb) => {
    if (!origin) return cb(null, true); // same-origin, curl, server-to-server
    if (allowedOrigins.includes(origin)) return cb(null, true);
    if (!allowedOrigins.length && process.env.NODE_ENV !== "production" && LOCALHOST.test(origin)) return cb(null, true);
    return cb(null, false);
  },
  credentials: true,
}));
app.use("/uploads", express.static(path.join(__dirname, "uploads")));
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
