"use strict";

// Many list services read ?page/&limit straight into findAll, so clamp them once here.
// The ceiling stays above the admin pickers that load whole lists (limit=999/9999 → 5000)
// while stopping ?limit=10000000 table dumps and the negative offset from page=0.
const MAX_LIST_LIMIT = 5000;

module.exports = function clampPaging(req, _res, next) {
  const q = req.query;
  if (q && q.limit !== undefined) {
    const n = parseInt(q.limit, 10);
    q.limit = String(Number.isFinite(n) ? Math.min(Math.max(n, 1), MAX_LIST_LIMIT) : 20);
  }
  if (q && q.page !== undefined) {
    const n = parseInt(q.page, 10);
    q.page = String(Number.isFinite(n) && n >= 1 ? Math.min(n, 1000000) : 1);
  }
  next();
};
