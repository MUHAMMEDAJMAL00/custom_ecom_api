"use strict";

/**
 * Sequelize serialises timestamps as createdAt/updatedAt/deletedAt even when the
 * database columns are snake_case. The copied MySkin screens and some platform
 * screens read created_at/updated_at. Add snake_case aliases recursively without
 * removing the original keys, so both conventions keep working.
 */
function withSnakeTimestamps(value) {
  if (Array.isArray(value)) return value.map(withSnakeTimestamps);
  if (!value || typeof value !== "object") return value;
  if (value instanceof Date || Buffer.isBuffer(value)) return value;

  const result = {};
  for (const [key, child] of Object.entries(value)) {
    result[key] = withSnakeTimestamps(child);
    if (key === "createdAt" || key === "updatedAt" || key === "deletedAt") {
      result[key.replace("At", "_at")] = child;
    }
  }
  return result;
}

module.exports = { withSnakeTimestamps };
