const Joi = require("joi");
const { layoutTemplate } = require("../../../config/layouts");
const { schema: themeSchema } = require("../../settings/theme");

const optional = (max) => Joi.string().trim().max(max).allow("", null);
const slug = Joi.string().trim().lowercase().min(3).max(40);
const email = (max) =>
  Joi.string().trim().email().max(max).required().messages({
    "string.email": "Enter a valid email address",
    "string.empty": "Email is required",
    "any.required": "Email is required",
  });
const gstin = Joi.string().trim().uppercase().pattern(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/).allow("", null)
  .messages({ "string.pattern.base": "GSTIN must be a valid 15-character GSTIN" });

// Wizard payload (screen 04). Partial theme values are merged over the defaults.
const createTenant = Joi.object({
  profile: Joi.object({
    name: Joi.string().trim().min(2).max(150).required(),
    slug: slug.required(),
    legal_name: optional(200),
    gstin,
    email: email(150),
    phone: optional(20),
    currency: Joi.string().trim().uppercase().length(3).default("INR"),
    timezone: Joi.string().trim().max(50).default("Asia/Kolkata"),
    locale: Joi.string().trim().max(10).default("en-IN"),
    logo_url: optional(500),
    favicon_url: optional(500),
  }).required(),
  design: Joi.object({
    layout_template: layoutTemplate().default("default"),
    theme: themeSchema.fork(Object.keys(themeSchema.describe().keys), (s) => s.optional()).default({}),
  }).default(),
  modules: Joi.array().items(Joi.string().trim().max(50)).max(100).default([]),
  owner: Joi.object({
    name: Joi.string().trim().min(2).max(100).required(),
    email: Joi.string().trim().email().max(100).required().messages({
      "string.email": "Enter a valid owner email address",
      "string.empty": "Owner email is required",
      "any.required": "Owner email is required",
    }),
    phone: optional(20),
    mode: Joi.string().valid("invite", "password").default("invite"),
    password: Joi.when("mode", {
      is: "password",
      then: Joi.string().min(8).max(255).required(),
      otherwise: Joi.forbidden(),
    }),
  }).required(),
  starter_content: Joi.boolean().default(true),
  demo_catalogue: Joi.boolean().default(false),
  route: Joi.object({
    subdomain: slug.allow("", null),
    custom_domain: Joi.string().trim().lowercase().max(253).allow("", null),
  }).default({}),
  // Plan template to start the shop's subscription from; values here override it.
  // Left out: the default plan (or Free with no end date when there is none).
  subscription: Joi.object({
    plan_id: Joi.alternatives(Joi.number().integer(), Joi.string().trim().max(32)).allow(null),
    price: Joi.number().min(0).max(99999999).precision(2),
    ends_at: Joi.date().iso().allow(null),
    notes: Joi.string().trim().max(1000).allow("", null),
  }).default({}),
});

const checkSlug = Joi.object({ slug: Joi.string().trim().max(60).required() });

const updateTenant = Joi.object({
  name: Joi.string().trim().min(2).max(150),
  legal_name: optional(200),
  gstin,
  email: Joi.string().trim().email().max(150),
  phone: optional(20),
  currency: Joi.string().trim().uppercase().length(3),
  timezone: Joi.string().trim().max(50),
  locale: Joi.string().trim().max(10),
  layout_template: layoutTemplate(),
  logo_url: optional(500),
  favicon_url: optional(500),
}).min(1);

const suspend = Joi.object({ reason: Joi.string().trim().min(10).max(500).required() });
const remove = Joi.object({ confirm_slug: Joi.string().trim().required() });
const setModules = Joi.object({ modules: Joi.array().items(Joi.string().trim().max(50)).max(100).required() });
const addDomain = Joi.object({ domain: Joi.string().trim().max(253).required() });
// Either make the domain primary, or rename a platform subdomain ("voltix" or "voltix.<root>")
const updateDomain = Joi.object({
  is_primary: Joi.boolean().valid(true),
  domain: Joi.string().trim().lowercase().max(253),
  subdomain: Joi.string().trim().lowercase().max(253),
}).xor("is_primary", "domain", "subdomain");

// Shop roles from the shop edit screen (same name rule as the shop's own roles screen)
const roleName = Joi.string().trim().pattern(/^[a-z0-9_ -]+$/i).min(2).max(50)
  .messages({ "string.pattern.base": "Role name may contain letters, numbers, spaces, underscore and hyphen" });
const permissionIds = Joi.array().items(Joi.number().integer().positive()).max(1000);
const createRole = Joi.object({
  name: roleName.required(),
  description: Joi.string().trim().max(500).allow("", null),
  permission_ids: permissionIds,
  copy_from_role_id: Joi.number().integer().positive(),
});
const updateRole = Joi.object({ name: roleName, description: Joi.string().trim().max(500).allow("", null) }).min(1);
const setRolePermissions = Joi.object({ permission_ids: permissionIds.required() });

module.exports = { createTenant, checkSlug, updateTenant, suspend, remove, setModules, addDomain, updateDomain, createRole, updateRole, setRolePermissions };
