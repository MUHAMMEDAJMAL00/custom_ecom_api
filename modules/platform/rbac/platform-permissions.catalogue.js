"use strict";

// Platform (Super Admin) permissions. These are separate from tenant staff
// permissions because they govern the control plane, not a shop.

const PLATFORM_PERMISSIONS = [
  { module: "dashboard", action: "read", description: "View the platform dashboard" },

  { module: "tenants", action: "read", description: "View shops" },
  { module: "tenants", action: "create", description: "Create shops" },
  { module: "tenants", action: "update", description: "Edit shop profile and owner" },
  { module: "tenants", action: "delete", description: "Delete shops" },
  { module: "tenants", action: "suspend", description: "Suspend and activate shops" },

  { module: "tenant_modules", action: "read", description: "View shop module entitlements" },
  { module: "tenant_modules", action: "update", description: "Change shop module entitlements" },

  { module: "tenant_domains", action: "read", description: "View shop domains" },
  { module: "tenant_domains", action: "update", description: "Add, verify and remove shop domains" },

  { module: "tenant_settings", action: "read", description: "View shop settings" },
  { module: "tenant_settings", action: "update", description: "Change shop settings" },

  { module: "subscriptions", action: "read", description: "View shop subscriptions and payments" },
  { module: "subscriptions", action: "update", description: "Change, extend, reset and cancel shop subscriptions; record payments" },

  { module: "plans", action: "read", description: "View subscription plan templates" },
  { module: "plans", action: "update", description: "Create, edit, archive and restore subscription plan templates" },
  { module: "billing", action: "read", description: "View billing settings and subscription invoices" },
  { module: "payments", action: "read", description: "View the payment gateway and every shop's online payments" },
  { module: "payments", action: "update", description: "Change the platform Razorpay account (keys, test/live)" },
  { module: "billing", action: "update", description: "Change billing settings (company, GST, invoice numbering); cancel invoices" },

  { module: "provisioning", action: "read", description: "View provisioning runs" },
  { module: "provisioning", action: "retry", description: "Retry failed provisioning" },

  { module: "modules", action: "read", description: "View the platform module catalogue" },
  { module: "modules", action: "update", description: "Edit module catalogue entries" },

  { module: "platform_users", action: "read", description: "View platform users" },
  { module: "platform_users", action: "create", description: "Create platform users" },
  { module: "platform_users", action: "update", description: "Edit platform users" },
  { module: "platform_users", action: "delete", description: "Delete platform users" },

  { module: "platform_roles", action: "read", description: "View platform roles" },
  { module: "platform_roles", action: "create", description: "Create platform roles" },
  { module: "platform_roles", action: "update", description: "Edit platform roles" },
  { module: "platform_roles", action: "delete", description: "Delete platform roles" },
  { module: "platform_roles", action: "permissions", description: "Assign role permissions" },

  { module: "audit_log", action: "read", description: "View the platform audit log" },
];

const SYSTEM_PLATFORM_ROLES = [
  {
    name: "platform_owner",
    label: "Super Admin",
    description: "Full access to every platform feature and shop.",
    is_system: true,
    permissions: "*",
  },
  {
    name: "platform_operations",
    label: "Operations",
    description: "Onboard and manage shops, modules and domains; no users, roles or deletes.",
    is_system: true,
    permissions: [
      "dashboard:read",
      "tenants:read",
      "tenants:create",
      "tenants:update",
      "tenants:suspend",
      "tenant_modules:read",
      "tenant_modules:update",
      "tenant_domains:read",
      "tenant_domains:update",
      "tenant_settings:read",
      "subscriptions:read",
      "subscriptions:update",
      "plans:read",
      "billing:read",
      "payments:read",
      "provisioning:read",
      "provisioning:retry",
      "modules:read",
      "audit_log:read",
    ],
  },
  {
    name: "platform_support",
    label: "Support",
    description: "Read-only access to shops, modules, dashboard and audit log.",
    is_system: true,
    permissions: ["dashboard:read", "tenants:read", "subscriptions:read", "plans:read", "modules:read", "audit_log:read"],
  },
];

const keyOf = (permission) => `${permission.module}:${permission.action}`;

module.exports = { PLATFORM_PERMISSIONS, SYSTEM_PLATFORM_ROLES, keyOf };
