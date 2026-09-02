// Timestamp formatting helpers extracted from main.cjs so they can be
// unit-tested without booting the Electron main process.
//
// The `date` field used for year/month/day organization stays at day
// granularity (toIsoDay). The source `modifiedAt` field used by the build
// identity fingerprint preserves FULL filesystem mtime precision (toIsoTimestamp)
// so that same-day source modifications remain distinguishable.

/**
 * Full-precision ISO-8601 timestamp (millisecond precision), deterministic
 * across serialization/deserialization.
 *
 * @param {Date|number|string|null|undefined} value
 * @returns {string|null} e.g. "2026-08-09T14:37:52.123Z", or null when invalid.
 */
function toIsoTimestamp(value) {
  const date = toDate(value);
  if (!date) return null;
  return date.toISOString();
}

/**
 * Day-granularity ISO date (YYYY-MM-DD), used for folder organization and
 * legacy-format compatibility.
 *
 * @param {Date|number|string|null|undefined} value
 * @returns {string|null} e.g. "2026-08-09", or null when invalid.
 */
function toIsoDay(value) {
  const date = toDate(value);
  if (!date) return null;
  return date.toISOString().slice(0, 10);
}

function toDate(value) {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return value;
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

module.exports = { toIsoTimestamp, toIsoDay };
