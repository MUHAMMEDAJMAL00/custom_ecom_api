"use strict";

const { PAGINATION } = require("../config/constants");

/** Reads page/limit from a query string, clamped to the platform limits. */
function pageParams(query = {}) {
  const page = Math.max(parseInt(query.page, 10) || PAGINATION.DEFAULT_PAGE, 1);
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || PAGINATION.DEFAULT_LIMIT, 1), PAGINATION.MAX_LIMIT);
  return { page, limit, offset: (page - 1) * limit };
}

/** Same paging shape as MySkin: { total, page, limit, total_pages, data }. */
function pageResult({ count, rows }, { page, limit }) {
  return { total: count, page, limit, total_pages: Math.ceil(count / limit), data: rows };
}

module.exports = { pageParams, pageResult };
