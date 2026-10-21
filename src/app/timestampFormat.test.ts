import { describe, it, expect } from "vitest";
import { parseTimestamp, formatLogTime, formatErrorTimestamp } from "./timestampFormat";

const PREV_TZ = process.env.TZ;
function withTZ<T>(tz: string, fn: () => T): T {
  process.env.TZ = tz;
  try {
    return fn();
  } finally {
    if (PREV_TZ === undefined) delete process.env.TZ;
    else process.env.TZ = PREV_TZ;
  }
}

describe("SYS1.04 — parseTimestamp", () => {
  it("parses canonical ISO-8601 UTC strings", () => {
    const d = parseTimestamp("2026-10-18T22:56:15.123Z");
    expect(d).toBeInstanceOf(Date);
    expect(d?.toISOString()).toBe("2026-10-18T22:56:15.123Z");
  });

  it("parses ISO strings with explicit offsets", () => {
    const d = parseTimestamp("2026-10-18T23:56:15.123+01:00");
    expect(d).toBeInstanceOf(Date);
    expect(d?.toISOString()).toBe("2026-10-18T22:56:15.123Z");
  });

  it("parses numeric epoch timestamps", () => {
    const epoch = 1760828175123;
    const d = parseTimestamp(epoch);
    expect(d).toBeInstanceOf(Date);
    expect(d?.getTime()).toBe(epoch);
  });

  it("accepts valid Date instances", () => {
    const orig = new Date("2026-10-18T12:00:00Z");
    const d = parseTimestamp(orig);
    expect(d).toBe(orig);
  });

  it("rejects invalid values safely", () => {
    expect(parseTimestamp(null)).toBeNull();
    expect(parseTimestamp(undefined)).toBeNull();
    expect(parseTimestamp("")).toBeNull();
    expect(parseTimestamp("   ")).toBeNull();
    expect(parseTimestamp("not-a-date")).toBeNull();
    expect(parseTimestamp(NaN)).toBeNull();
    expect(parseTimestamp(Infinity)).toBeNull();
    expect(parseTimestamp(new Date("invalid"))).toBeNull();
  });
});

describe("SYS1.04 — formatLogTime (Local Timezone Alignment)", () => {
  const INSTANT = "2026-10-18T22:56:15.123Z";

  it("converts UTC instant to local time in Europe/London (+01:00 BST)", () => {
    withTZ("Europe/London", () => {
      const formatted = formatLogTime(INSTANT);
      expect(formatted).toBe("23:56:15");
    });
  });

  it("converts UTC instant to local time in America/New_York (-04:00 EDT)", () => {
    withTZ("America/New_York", () => {
      const formatted = formatLogTime(INSTANT);
      expect(formatted).toBe("18:56:15");
    });
  });

  it("converts UTC instant to local time in Asia/Tokyo (+09:00 JST, next day rollover)", () => {
    withTZ("Asia/Tokyo", () => {
      const formatted = formatLogTime(INSTANT);
      expect(formatted).toBe("07:56:15");
    });
  });

  it("renders UTC itself as 22:56:15 when in UTC zone", () => {
    withTZ("UTC", () => {
      const formatted = formatLogTime(INSTANT);
      expect(formatted).toBe("22:56:15");
    });
  });

  it("preserves exact instant when input already has explicit local offset", () => {
    const withOffset = "2026-10-18T23:56:15.123+01:00";
    withTZ("Europe/London", () => {
      expect(formatLogTime(withOffset)).toBe("23:56:15");
    });
    withTZ("UTC", () => {
      expect(formatLogTime(withOffset)).toBe("22:56:15");
    });
  });

  it("handles midnight transition in 24-hour format (00:00:00)", () => {
    const midnightUtc = "2026-10-18T00:00:00.000Z";
    withTZ("UTC", () => {
      expect(formatLogTime(midnightUtc)).toBe("00:00:00");
    });
  });

  it("falls back safely for null, undefined, and empty string", () => {
    expect(formatLogTime(null)).toBe("-");
    expect(formatLogTime(undefined)).toBe("-");
    expect(formatLogTime("")).toBe("-");
    expect(formatLogTime("   ")).toBe("-");
  });

  it("falls back safely without throwing or returning 'Invalid Date' for corrupted strings", () => {
    expect(formatLogTime("corrupted_timestamp")).toBe("corrupted_timestamp");
    expect(formatLogTime("2026-99-99T99:99:99")).toBe("2026-99-99T99:99:99");
  });
});

describe("SYS1.04 — formatErrorTimestamp (Error History Presentation)", () => {
  const INSTANT = "2026-10-18T22:56:15.123Z";

  it("formats date and time in local timezone", () => {
    withTZ("UTC", () => {
      const formatted = formatErrorTimestamp(INSTANT, { locale: "en-GB" });
      expect(formatted).toContain("18/10/2026");
      expect(formatted).toContain("22:56:15");
    });

    withTZ("Asia/Tokyo", () => {
      const formatted = formatErrorTimestamp(INSTANT, { locale: "en-GB" });
      // Day rolls over to 19th in Tokyo (+9h)
      expect(formatted).toContain("19/10/2026");
      expect(formatted).toContain("07:56:15");
    });
  });

  it("falls back safely for null, undefined, empty, and invalid strings", () => {
    expect(formatErrorTimestamp(null)).toBe("-");
    expect(formatErrorTimestamp(undefined)).toBe("-");
    expect(formatErrorTimestamp("")).toBe("-");
    expect(formatErrorTimestamp("   ")).toBe("-");
    expect(formatErrorTimestamp("malformed_entry")).toBe("malformed_entry");
  });
});

describe("SYS1.04 — Canonical UTC Invariance", () => {
  it("does not mutate original timestamp or string input", () => {
    const original = "2026-10-18T22:56:15.123Z";
    const frozen = Object.freeze({ ts: original });
    const formatted = formatLogTime(frozen.ts);
    expect(typeof formatted).toBe("string");
    expect(frozen.ts).toBe("2026-10-18T22:56:15.123Z");
  });

  it("produces identical instant from both UTC and offset forms", () => {
    const utcForm = "2026-10-18T22:56:15.123Z";
    const offsetForm = "2026-10-18T23:56:15.123+01:00";
    withTZ("Europe/London", () => {
      expect(formatLogTime(utcForm)).toBe(formatLogTime(offsetForm));
      expect(formatErrorTimestamp(utcForm)).toBe(formatErrorTimestamp(offsetForm));
    });
  });
});
