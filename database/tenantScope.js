"use strict";

const { currentTenantId } = require("../utils/tenantContext");

// Defence in depth for tenant isolation (task1.md §5.4). Every model with a tenant_id
// column is filtered to the request's tenant on find/count/update/destroy, and new rows
// get the tenant's id. This lets MySkin services be copied without editing each query.
// Raw SQL (sequelize.query) is NOT covered: those queries must filter tenant_id themselves.

const hasTenant = (model) => !!(model && model.rawAttributes && model.rawAttributes.tenant_id);

function scopeWhere(model, options) {
  const tenantId = currentTenantId();
  if (!tenantId || !hasTenant(model)) return;
  options.where = options.where ? { ...options.where, tenant_id: tenantId } : { tenant_id: tenantId };
}

function stampRow(model, instance) {
  const tenantId = currentTenantId();
  if (!tenantId || !hasTenant(model)) return;
  instance.set("tenant_id", tenantId);
}

function install(sequelize) {
  sequelize.addHook("beforeFind", function (options) { scopeWhere(this, options); });
  sequelize.addHook("beforeCount", function (options) { scopeWhere(this, options); });
  sequelize.addHook("beforeBulkUpdate", function (options) {
    scopeWhere(options.model || this, options);
    if (options.attributes) delete options.attributes.tenant_id; // tenant_id never changes
  });
  sequelize.addHook("beforeBulkDestroy", function (options) { scopeWhere(options.model || this, options); });
  // Validation runs before beforeCreate, so new rows are stamped in beforeValidate too
  sequelize.addHook("beforeValidate", (instance) => { if (instance.isNewRecord) stampRow(instance.constructor, instance); });
  sequelize.addHook("beforeCreate", (instance) => stampRow(instance.constructor, instance));
  sequelize.addHook("beforeBulkCreate", (instances) => instances.forEach((i) => stampRow(i.constructor, i)));
  sequelize.addHook("beforeUpsert", (values, options) => {
    const tenantId = currentTenantId();
    if (tenantId && hasTenant(options.model)) values.tenant_id = tenantId;
  });
  // Included tenant models are joined through ids of rows already in this tenant, so
  // they cannot reach another tenant; a filter there would also break `required: false`.
}

module.exports = { install };
