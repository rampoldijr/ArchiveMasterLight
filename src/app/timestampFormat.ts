/**
 * SYS1.04 — Timestamp Presentation & Timezone Alignment
 *
 * Provides pure, resilient formatting functions for converting stored timestamps
 * (typically canonical ISO-8601 UTC strings) into human-readable local time and
 * date-time strings, respecting the user's system locale and timezone.
 *
 * Architectural Invariant: Machine storage and persistence remain canonical ISO-8601 UTC.
 * Only the presentation layer converts instants to the local timezone.
 */

export interface TimestampFormatOptions {
  locale?: string | string[];
  hour12?: boolean;
}

/**
 * Parses any incoming timestamp candidate into a valid Date object, or null.
 *
 * Accepts:
 * - Date instances (verified via !isNaN(date.getTime()))
 * - Epoch timestamps (finite numbers)
 * - ISO-8601 strings (with or without Z or offset)
 * - Standard date strings
 *
 * Rejects:
 * - null, undefined
 * - Empty or whitespace-only strings
 * - Non-date strings (e.g. "invalid", "unknown")
 * - Invalid Date instances, NaN, Infinity
 */
export function parseTimestamp(value: unknown): Date | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === "number") {
    if (Number.isNaN(value) || !Number.isFinite(value)) return null;
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const d = new Date(trimmed);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

/**
 * Formats a timestamp into local 24-hour time (HH:mm:ss) for log lines.
 *
 * Used primarily in the Recent Logs diagnostic tab.
 *
 * Fallback policy:
 * - If value is null, undefined, or empty: returns "-"
 * - If value cannot be parsed as a valid instant: returns String(value).trim() (never "Invalid Date")
 * - If value is a valid instant: returns local time in 24-hour format
 *
 * @param value Stored timestamp (e.g. "2026-10-18T22:56:15.123Z")
 * @param options Optional formatting overrides
 * @returns Local time string, e.g. "23:56:15"
 */
export function formatLogTime(value: unknown, options?: TimestampFormatOptions): string {
  if (value === null || value === undefined) {
    return "-";
  }
  if (typeof value === "string" && !value.trim()) {
    return "-";
  }

  const date = parseTimestamp(value);
  if (!date) {
    // Return sanitized raw string representation as safe fallback, never "Invalid Date"
    return typeof value === "string" ? value.trim() : String(value);
  }

  return date.toLocaleTimeString(options?.locale || [], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: options?.hour12 ?? false,
  });
}

/**
 * Formats a timestamp into full local date and 24-hour time for error records.
 *
 * Used primarily in the Error History diagnostic tab.
 *
 * Fallback policy:
 * - If value is null, undefined, or empty: returns "-"
 * - If value cannot be parsed as a valid instant: returns String(value).trim() (never "Invalid Date")
 * - If value is a valid instant: returns local date & time
 *
 * @param value Stored timestamp (e.g. "2026-10-18T22:56:15.123Z")
 * @param options Optional formatting overrides
 * @returns Local date & time string
 */
export function formatErrorTimestamp(value: unknown, options?: TimestampFormatOptions): string {
  if (value === null || value === undefined) {
    return "-";
  }
  if (typeof value === "string" && !value.trim()) {
    return "-";
  }

  const date = parseTimestamp(value);
  if (!date) {
    return typeof value === "string" ? value.trim() : String(value);
  }

  return date.toLocaleString(options?.locale || [], {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: options?.hour12 ?? false,
  });
}
