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

  LAYOUT_TEMPLATES: ["classic", "minimal", "electro"],

  // Never usable as a tenant slug / subdomain
  RESERVED_SLUGS: ["www", "admin", "api", "app", "platform", "mail", "static", "cdn", "tenants"],

  PAGINATION: {
    DEFAULT_PAGE: 1,
    DEFAULT_LIMIT: 20,
    MAX_LIMIT: 100,
  },
};
