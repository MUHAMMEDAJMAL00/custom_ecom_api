# Platform API

Multi-tenant e-commerce API: one Super Admin console creates shops (tenants), and each shop gets its own admin, storefront, theme, modules, and data. Built from the MySkin backend patterns. The full plan is in `../task1.md`; screen specs are in `../docs/screens/`.

## Setup

```bash
npm install
cp .env.example .env          # then fill in DB_*, JWT_SECRET, SECRETS_KEY, PLATFORM_ROOT_DOMAIN
npm run migrate               # creates all tables in MySQL
npm run catalogue:sync        # modules + permissions (also runs on every start)
npm run create-platform-owner -- --email you@example.com --name "Your Name" --password "a-long-password"
npm run dev                   # http://localhost:5100
```

Create the MySQL database first (`CREATE DATABASE platform_db CHARACTER SET utf8mb4;`).

## Tests

```bash
npm test
```

The tests use a throw-away SQLite database (no MySQL needed) and the real HTTP app. They are the release gate for isolation: cross-tenant reads/writes, token audiences, module entitlements, secret encryption, suspension, and provisioning rollback.

## How a request finds its tenant

| Environment | How |
|---|---|
| Production | `Host` header → a **verified** row in `tenant_domains` (`<slug>.<PLATFORM_ROOT_DOMAIN>` or a verified custom domain). |
| Development / test | `X-Tenant: <slug>` header or `?tenant=<slug>` also works, so no subdomains are needed locally. Always off in production. |

`/api/v1/platform/*` is never tenant-resolved and only accepts platform tokens.

## Route map

| Area | Base | Token |
|---|---|---|
| Super Admin | `/api/v1/platform/*` | audience `platform` |
| Tenant Admin | `/api/v1/auth`, `/users`, `/roles`, `/permissions`, `/stores`, `/categories`, `/banners`, `/home-sections`, `/settings/*`, `/modules`, `/audit-log` | audience `tenant-staff`, same `tenant_id` as the host |
| Storefront | `/api/v1/storefront/bootstrap`, `/theme`, `/categories`, `/banners`, `/home-sections`, `/pages/:slug` | public (customer tokens come with phase 4) |

## Email

Set `PLATFORM_SMTP_HOST` and `PLATFORM_MAIL_FROM` in `.env` to send owner invites. A shop with its own SMTP settings (`/settings/email`) sends from its own account. With no SMTP configured, emails are skipped and the API returns the invite link so the Super Admin can pass it on.

Every tenant admin mount runs `authenticate → requireModule(<module>) → authorize(<permission>)`. No role bypasses `requireModule`.

## Creating a shop (example)

```http
POST /api/v1/platform/tenants
Authorization: Bearer <platform token>

{
  "profile": { "name": "Glow Shop", "slug": "glow", "email": "hello@glow.example" },
  "design":  { "layout_template": "classic", "theme": { "primary": "#d6336c" } },
  "modules": ["reviews", "wishlist", "discounts"],
  "owner":   { "name": "Asha", "email": "asha@glow.example", "mode": "invite" },
  "route":   { "subdomain": "glow" }
}
```

The response has the tenant, the provisioning run (step by step), the modules added as dependencies, and the owner's invite link (emails arrive with the mail module).

## Adding a MySkin module (phases 3–5)

Copy the module from `myskin_backend/modules/<name>` and apply the checklist in `task1.md` §5.4:

1. `tenant_id INT NOT NULL` on its tables, indexes starting with `tenant_id`, unique keys per tenant (new migration).
2. Every query filters on `req.tenantId`; never `findByPk` alone.
3. Mount it in `routes/v1/index.js` behind `...admin("<module key>")`, and keep `authorize(module, action)` on each route.
4. Uploads go under `uploads/<tenant_id>/`.
5. Add a test proving another tenant gets `404` for its records.

If the module brings new permission prefixes, add them to `modules/permissions/permissions.catalogue.js` and to the module's `permission_modules` in `modules/platform/modules/catalogue.js`.
