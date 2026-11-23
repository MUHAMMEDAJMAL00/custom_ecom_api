"use strict";

// Locks one account after repeated wrong passwords, whichever login screen is used.
// Works with any model that has failed_logins / locked_until (users, customers, sellers).

const MAX_FAILURES = 5;
const LOCK_MINUTES = 15;

/** Throws 429 while the account is locked. */
function assertNotLocked(record) {
  if (!record || !record.locked_until) return;
  const ms = new Date(record.locked_until).getTime() - Date.now();
  if (ms > 0) {
    const minutes = Math.ceil(ms / 60000);
    throw { status: 429, statusCode: 429, message: `Too many failed sign-in attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.` };
  }
}

/** Counts a wrong password; the fifth in a row locks the account. */
async function recordFailure(record) {
  if (!record) return;
  const failures = (parseInt(record.failed_logins, 10) || 0) + 1;
  const values = failures >= MAX_FAILURES
    ? { failed_logins: 0, locked_until: new Date(Date.now() + LOCK_MINUTES * 60000) }
    : { failed_logins: failures };
  await record.constructor.update(values, { where: { id: record.id } });
}

/** A correct password clears the count. */
async function recordSuccess(record) {
  if (!record || (!record.failed_logins && !record.locked_until)) return;
  await record.constructor.update({ failed_logins: 0, locked_until: null }, { where: { id: record.id } });
}

module.exports = { assertNotLocked, recordFailure, recordSuccess, MAX_FAILURES, LOCK_MINUTES };
