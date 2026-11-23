"use strict";

const BaseModel = require("sequelize").Model;
const { currentTenantId } = require("../utils/tenantContext");

// Defence in depth for tenant isolation (task1.md §5.4). Every model with a tenant_id
// column is filtered to the request's tenant on find/count/update/destroy/restore, and
// new rows get the tenant's id. Model.increment/decrement and aggregate/sum/max/min
// bypass Sequelize hooks, so those static methods are scoped below as well.
// This lets MySkin services be copied without editing each query.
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
  // Model.increment/decrement and Model.aggregate (sum/max/min) update/read through the
  // query interface and never fire beforeFind/beforeBulkUpdate, so scope them explicitly.
  const increment = BaseModel.increment;
  BaseModel.increment = function scopedIncrement(fields, options) {
    const opts = options || {};
    // Static increment requires a where clause; keep that requirement instead of
    // silently turning a missing filter into "every row in this shop".
    if (opts.where) scopeWhere(this, opts);
    return increment.call(this, fields, opts);
  };

  const aggregate = BaseModel.aggregate;
  BaseModel.aggregate = function scopedAggregate(attribute, aggregateFunction, options) {
    const opts = options || {};
    if (opts.where) scopeWhere(this, opts);
    return aggregate.call(this, attribute, aggregateFunction, opts);
  };

  sequelize.addHook("beforeFind", function (options) { scopeWhere(this, options); });
  sequelize.addHook("beforeCount", function (options) { scopeWhere(this, options); });
  sequelize.addHook("beforeBulkUpdate", function (options) {
    scopeWhere(options.model || this, options);
    if (options.attributes) delete options.attributes.tenant_id; // tenant_id never changes
  });
  sequelize.addHook("beforeBulkDestroy", function (options) { scopeWhere(options.model || this, options); });
  sequelize.addHook("beforeBulkRestore", function (options) { scopeWhere(options.model || this, options); });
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
