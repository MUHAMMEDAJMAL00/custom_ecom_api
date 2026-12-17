const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env") });

const isSqlite = process.env.DB_DIALECT === "sqlite";

// Secure by default: only an explicit development/test NODE_ENV relaxes the production
// safeguards (tenant header override, login rate-limit skips, HSTS, JWT secret check).
const NODE_ENV = process.env.NODE_ENV;
if (!NODE_ENV) {
  console.error("FATAL: NODE_ENV is not set. Use production, development or test.");
  process.exit(1);
}
const isRelaxed = NODE_ENV === "development" || NODE_ENV === "test";
const isProd = !isRelaxed;

const requiredVars = [
  "JWT_SECRET",
  "SECRETS_KEY",
  "PLATFORM_ROOT_DOMAIN",
  ...(isSqlite ? [] : ["DB_HOST", "DB_USER", "DB_NAME"]),
];

requiredVars.forEach((key) => {
  if (!process.env[key]) {
    console.error(`FATAL: Missing required environment variable: ${key}`);
    process.exit(1);
  }
});

// Never run production with an example/weak JWT secret: anyone could forge tokens
if (isProd) {
  const secret = process.env.JWT_SECRET;
  if (secret.length < 32 || /change_this|your_super_secret|secret_key_here/i.test(secret)) {
    console.error("FATAL: JWT_SECRET is a placeholder or too short. Generate a random secret of 32+ characters.");
    process.exit(1);
  }
}

// Tenant secrets are AES-256-GCM encrypted with this key (see utils/secrets.js)
if (!/^[0-9a-fA-F]{64}$/.test(process.env.SECRETS_KEY)) {
  console.error("FATAL: SECRETS_KEY must be exactly 64 hex characters (32 bytes).");
  process.exit(1);
}

module.exports = {
  node_env: NODE_ENV,
  isDev: NODE_ENV === "development",
  isProd,
  port: parseInt(process.env.PORT, 10) || 5100,

  jwt: {
    secret: process.env.JWT_SECRET,
    expiresIn: process.env.JWT_EXPIRES_IN || "30m",
    issuer: "platform-api",
  },

  bcrypt: {
    saltRounds: parseInt(process.env.BCRYPT_SALT_ROUNDS, 10) || 12,
  },

  secretsKey: Buffer.from(process.env.SECRETS_KEY, "hex"),

  platform: {
    rootDomain: process.env.PLATFORM_ROOT_DOMAIN.toLowerCase(),
    // Local development without subdomains: pick the tenant with X-Tenant / ?tenant=
    allowTenantHeader: !isProd,
    // Hosts that serve the shared admin app for every shop (e.g. admin.yourplatform.com).
    // On these hosts only, the shop comes from X-Tenant / ?tenant=; logins and tokens
    // stay per shop, so this only chooses which shop's sign-in page and API answer.
    adminHosts: (process.env.ADMIN_HOSTS || "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean),
    // Only Super Admin can attach a domain, so a custom domain works as soon as it is added.
    // CUSTOM_DOMAIN_TXT_CHECK=true asks for the _platform-verify TXT record first instead.
    get customDomainTxtCheck() {
      return process.env.CUSTOM_DOMAIN_TXT_CHECK === "true";
    },
  },

  uploadsDir: path.join(__dirname, "../uploads"),

  // Copied MySkin modules read these. Razorpay keys here are only a fallback: each shop's
  // own keys live in tenant settings (payments) and are wired in with the checkout phase.
  marketplace: {
    defaultCommissionRate: parseFloat(process.env.MARKETPLACE_COMMISSION_RATE) || 10,
  },
  razorpay: {
    key_id: process.env.RAZORPAY_KEY_ID || "",
    key_secret: process.env.RAZORPAY_KEY_SECRET || "",
  },

  // Platform email account: used for invites, and for any shop without its own SMTP.
  // Leave PLATFORM_SMTP_HOST empty to disable email (sends are skipped and reported).
  mail: {
    host: process.env.PLATFORM_SMTP_HOST || "",
    port: parseInt(process.env.PLATFORM_SMTP_PORT, 10) || 587,
    secure: process.env.PLATFORM_SMTP_SECURE === "true", // true for port 465
    user: process.env.PLATFORM_SMTP_USER || "",
    pass: process.env.PLATFORM_SMTP_PASS || "",
    from: process.env.PLATFORM_MAIL_FROM || "", // e.g. "Your Platform <no-reply@yourplatform.com>"
  },
};
