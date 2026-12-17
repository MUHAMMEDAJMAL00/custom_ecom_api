"use strict";

const { Op } = require("sequelize");
const { sequelize, Tenant, TenantDomain, PlatformModule, TenantSubscription } = require("../../../database/index");
const { present } = require("../subscriptions/status");
const { TENANT_STATUS } = require("../../../config/constants");
const { usageCounts } = require("../modules/modules.routes");

const UNVERIFIED_ALERT_MS = 48 * 60 * 60 * 1000;
const TREND_DAYS = 7;

function localDateKey(value) {
  const date = new Date(value);
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function trendWindow() {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = [];
  for (let offset = TREND_DAYS - 1; offset >= 0; offset -= 1) {
    const day = new Date(today);
    day.setDate(day.getDate() - offset);
    days.push(day);
  }
  return days;
}

/** Screen 02: counts, recent tenants, things needing attention, module usage. */
async function overview() {
  const days = trendWindow();
  const trendStart = days[0];
  const statusRows = await Tenant.findAll({
    attributes: ["status", [sequelize.fn("COUNT", sequelize.col("id")), "count"]],
    group: ["status"],
    raw: true,
  });
  const byStatus = Object.fromEntries(statusRows.map((r) => [r.status, Number(r.count)]));
  const counts = {
    total: Object.entries(byStatus).filter(([s]) => s !== TENANT_STATUS.DELETED).reduce((sum, [, n]) => sum + n, 0),
    active: byStatus[TENANT_STATUS.ACTIVE] || 0,
    suspended: byStatus[TENANT_STATUS.SUSPENDED] || 0,
    provisioning: byStatus[TENANT_STATUS.PROVISIONING] || 0,
    provisioning_failed: byStatus[TENANT_STATUS.PROVISIONING_FAILED] || 0,
  };

  const [recent, failed, unverified, modules, usage, signups] = await Promise.all([
    Tenant.findAll({
      where: { status: { [Op.ne]: TENANT_STATUS.DELETED } },
      attributes: ["id", "name", "slug", "status", "created_at"],
      order: [["created_at", "DESC"], ["id", "DESC"]],
      limit: 10,
    }),
    Tenant.findAll({ where: { status: TENANT_STATUS.PROVISIONING_FAILED }, attributes: ["id", "name", "slug"] }),
    TenantDomain.findAll({
      where: { verified_at: null, type: "custom", created_at: { [Op.lt]: new Date(Date.now() - UNVERIFIED_ALERT_MS) } },
      attributes: ["tenant_id", "domain"],
    }),
    PlatformModule.findAll({ where: { is_core: false, status: "active" }, attributes: ["key", "label"], order: [["sort_order", "ASC"]] }),
    usageCounts(),
    Tenant.findAll({
      where: {
        status: { [Op.ne]: TENANT_STATUS.DELETED },
        created_at: { [Op.gte]: trendStart },
      },
      attributes: ["created_at"],
      raw: true,
    }),
  ]);

  const subscriptions = await subscriptionSummary();

  const signupCounts = new Map(days.map((day) => [localDateKey(day), 0]));
  for (const row of signups) {
    const key = localDateKey(row.created_at);
    if (signupCounts.has(key)) signupCounts.set(key, signupCounts.get(key) + 1);
  }

  return {
    counts,
    signup_trend: days.map((day) => {
      const date = localDateKey(day);
      return { date, count: signupCounts.get(date) || 0 };
    }),
    recent_tenants: recent,
    attention: [
      ...failed.map((t) => ({ tenant_id: t.id, type: "provisioning_failed", detail: `${t.name} (${t.slug})` })),
      ...unverified.map((d) => ({ tenant_id: d.tenant_id, type: "domain_unverified", detail: d.domain })),
    ],
    module_usage: modules.map((m) => ({ key: m.key, label: m.label, tenants: usage.get(m.key) || 0 })),
    subscriptions,
  };
}

/** Plan counts and the shops that need a renewal soon (ending in 7 days, in grace, ended). */
async function subscriptionSummary() {
  const rows = await TenantSubscription.findAll({
    include: [{ model: Tenant, attributes: ["name", "slug", "public_id", "status"], where: { status: { [Op.ne]: TENANT_STATUS.DELETED } }, required: true }],
  });
  const counts = { ending_soon: 0, trial: 0, grace: 0, expired: 0, cancelled: 0 };
  const attention = [];
  for (const row of rows) {
    const sub = present(row);
    if (sub.ending_soon) counts.ending_soon += 1;
    if (sub.status === "trial") counts.trial += 1;
    if (counts[sub.status] !== undefined && sub.status !== "trial") counts[sub.status] += 1;
    if (sub.ending_soon || ["grace", "expired"].includes(sub.status)) {
      attention.push({
        name: row.Tenant.name,
        slug: row.Tenant.slug,
        public_id: row.Tenant.public_id,
        plan_name: sub.plan_name,
        status: sub.status,
        ends_at: sub.ends_at,
        days_left: sub.days_left,
      });
    }
  }
  attention.sort((a, b) => new Date(a.ends_at) - new Date(b.ends_at));
  return { counts, attention: attention.slice(0, 20) };
}

module.exports = { overview };
