module.exports = {
  // Token audiences: a token is only accepted by the route area it was issued for
  AUDIENCES: {
    PLATFORM: "platform",
    STAFF: "tenant-staff",
    CUSTOMER: "tenant-customer",
    SELLER: "tenant-seller",
  },

  TENANT_STATUS: {
    PROVISIONING: "provisioning",
    PROVISIONING_FAILED: "provisioning_failed",
    ACTIVE: "active",
    SUSPENDED: "suspended",
    DELETED: "deleted",
  },

  PLATFORM_ROLES: {
    OWNER: "platform_owner",
    SUPPORT: "platform_support",
  },

  // System roles created for every tenant. Owner and Admin pass every permission
  // inside their own tenant, but never a disabled module.
  TENANT_ROLES: {
    OWNER: "owner",
    ADMIN: "admin",
    MANAGER: "manager",
    STAFF: "staff",
  },

  // Home page layouts a shop can pick.
  LAYOUT_TEMPLATES: [
    "classic", "minimal", "electro", "fashion", "default",
    "home-living", "grocery",
  ],

  // Former layouts that are now optional home sections. A shop still stored with one of
  // these keys renders `layout` with `addons` switched on (scripts/migrate-retired-layouts.js).
  RETIRED_LAYOUTS: {
    "mega-sale": { layout: "default", addons: ["sale_banner", "deal_countdown"] },
    "multi-banner": { layout: "default", addons: ["promo_banners"] },
    "deal-corner": { layout: "default", addons: ["deal_countdown"] },
    "offer-countdown": { layout: "default", addons: ["flash_sale"] },
    "category-showcase": { layout: "default", addons: ["category_showcase"] },
    "brand-showcase": { layout: "default", addons: ["brand_showcase"] },
  },

  // Never usable as a tenant slug / subdomain
  RESERVED_SLUGS: ["www", "admin", "api", "app", "platform", "mail", "static", "cdn", "tenants"],

  PAGINATION: {
    DEFAULT_PAGE: 1,
    DEFAULT_LIMIT: 20,
    MAX_LIMIT: 100,
  },
};
