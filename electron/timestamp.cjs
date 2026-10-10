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

function pad(n, w = 2) {
  return String(n).padStart(w, "0");
}

/**
 * RFC-3339-style UTC offset component derived from a numeric UTC offset in
 * minutes (e.g. 60 -> "+01:00", -240 -> "-04:00", -330 -> "-05:30", 0 -> "+00:00").
 * The offset is never hard-coded: it is the exact local offset of the provided
 * instant, so daylight-saving periods resolve automatically.
 *
 * @param {number} offsetMinutes
 * @returns {string}
 */
function tzOffsetString(offsetMinutes) {
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const abs = Math.abs(offsetMinutes);
  return `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/**
 * Local-time ISO-8601 with explicit UTC offset and millisecond precision,
 * e.g. "2026-10-10T06:15:12.773+01:00". The instant is identical to
 * date.toISOString(); only the rendering zone is local.
 *
 * Used by the main-process logging service so human-readable log lines show the
 * machine's actual local timezone. Machine-level instants stay canonical UTC via
 * toIsoTimestamp.
 *
 * @param {Date|number|string|*} value
 * @returns {string|null}
 */
function formatLocalIsoTimestamp(value) {
  const date = toDate(value);
  if (!date) return null;
  return [
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`,
    tzOffsetString(-date.getTimezoneOffset()),
  ].join("");
}

/**
 * ISO-8601 local timestamp in seconds precision (no milliseconds), e.g.
 * "2026-10-10T06:15:12+01:00".
 *
 * @param {Date|number|string|*} value
 * @returns {string|null}
 */
function formatLocalIsoSeconds(value) {
  const date = toDate(value);
  if (!date) return null;
  const ms = formatLocalIsoTimestamp(date);
  return ms ? ms.replace(/\.\d{3}/, "") : null;
}

module.exports = { toIsoTimestamp, toIsoDay, tzOffsetString, formatLocalIsoTimestamp, formatLocalIsoSeconds };
