"use strict";

// Calendar dates in the shop's own time zone (Asia/Kolkata etc.), not the server's.

const DEFAULT_TZ = "Asia/Kolkata";

function safeTz(tz) {
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: tz || DEFAULT_TZ });
    return tz || DEFAULT_TZ;
  } catch {
    return DEFAULT_TZ;
  }
}

/** "YYYY-MM-DD" of `date` as seen in time zone `tz`. */
function localDate(date = new Date(), tz = DEFAULT_TZ) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: safeTz(tz), year: "numeric", month: "2-digit", day: "2-digit",
  }).format(date);
}

// Offset (ms) of `tz` from UTC at instant `date`
function tzOffsetMs(date, tz) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: safeTz(tz), hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(date).reduce((acc, p) => ({ ...acc, [p.type]: p.value }), {});
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** UTC instants for the start and end of calendar day `ymd` ("YYYY-MM-DD") in `tz`. */
function dayBounds(ymd, tz = DEFAULT_TZ) {
  const [y, m, d] = String(ymd).split("-").map(Number);
  const startGuess = new Date(Date.UTC(y, m - 1, d));
  const start = new Date(startGuess.getTime() - tzOffsetMs(startGuess, tz));
  const endGuess = new Date(Date.UTC(y, m - 1, d + 1));
  const end = new Date(endGuess.getTime() - tzOffsetMs(endGuess, tz) - 1);
  return { start, end };
}

module.exports = { localDate, dayBounds, DEFAULT_TZ };
