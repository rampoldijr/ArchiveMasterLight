import { describe, it, expect } from "vitest";
import { toIsoTimestamp, toIsoDay } from "../../../electron/timestamp.cjs";

describe("toIsoTimestamp", () => {
  it("preserves full timestamp precision (milliseconds + timezone)", () => {
    const date = new Date("2026-08-09T14:37:52.123Z");
    expect(toIsoTimestamp(date)).toBe("2026-08-09T14:37:52.123Z");
  });

  it("preserves sub-day precision beyond the calendar date", () => {
    const morning = new Date("2026-08-09T09:00:00.000Z");
    const evening = new Date("2026-08-09T21:00:00.000Z");
    expect(toIsoTimestamp(morning)).not.toBe(toIsoTimestamp(evening));
  });

  it("is deterministic across repeated calls", () => {
    const date = new Date("2026-08-09T14:37:52.123Z");
    expect(toIsoTimestamp(date)).toBe(toIsoTimestamp(new Date(date.getTime())));
  });

  it("round-trips through a string deterministically", () => {
    const original = new Date("2026-08-09T14:37:52.123Z");
    const serialized = toIsoTimestamp(original);
    const reserialized = toIsoTimestamp(new Date(serialized!));
    expect(reserialized).toBe(serialized);
  });

  it("accepts a numeric epoch (mtimeMs) preserving its precision", () => {
    const ms = Date.parse("2026-08-09T14:37:52.123Z");
    expect(toIsoTimestamp(ms)).toBe("2026-08-09T14:37:52.123Z");
  });

  it("returns null for invalid input", () => {
    expect(toIsoTimestamp(null)).toBeNull();
    expect(toIsoTimestamp(undefined)).toBeNull();
    expect(toIsoTimestamp(new Date("not-a-date"))).toBeNull();
    expect(toIsoTimestamp("not-a-date")).toBeNull();
  });
});

describe("toIsoDay", () => {
  it("keeps day-granularity for the organizational date", () => {
    const date = new Date("2026-08-09T14:37:52.123Z");
    expect(toIsoDay(date)).toBe("2026-08-09");
  });

  it("returns null for invalid input", () => {
    expect(toIsoDay(null)).toBeNull();
    expect(toIsoDay(new Date("not-a-date"))).toBeNull();
  });
});
