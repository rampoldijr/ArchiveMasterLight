import { describe, it, expect } from "vitest";
import { parseSizeToBytes, formatBytes, gbToBytes, effectiveCapacityGb } from "../format";

function resolveParallelCopies(value: unknown): number {
  const valid = new Set([1, 2, 4, 8, 16]);
  const n = Number(value);
  return valid.has(n) ? n : 4;
}

describe("format", () => {
  describe("parallel copy threads", () => {
    it("resolves valid values 1, 2, 4, 8, 16", () => {
      expect(resolveParallelCopies(1)).toBe(1);
      expect(resolveParallelCopies(2)).toBe(2);
      expect(resolveParallelCopies(4)).toBe(4);
      expect(resolveParallelCopies(8)).toBe(8);
      expect(resolveParallelCopies(16)).toBe(16);
    });
    it("falls back to 4 for invalid values", () => {
      expect(resolveParallelCopies(0)).toBe(4);
      expect(resolveParallelCopies(-1)).toBe(4);
      expect(resolveParallelCopies(3)).toBe(4);
      expect(resolveParallelCopies(999)).toBe(4);
      expect(resolveParallelCopies(NaN)).toBe(4);
      expect(resolveParallelCopies(null)).toBe(4);
      expect(resolveParallelCopies(undefined)).toBe(4);
      expect(resolveParallelCopies("4")).toBe(4);
    });
    it("default of 4 is the standard value", () => {
      expect(resolveParallelCopies(undefined)).toBe(4);
    });
  });

  describe("parseSizeToBytes", () => {
    it("parses bytes", () => {
      expect(parseSizeToBytes("100 B")).toBe(100);
    });

    it("parses kilobytes", () => {
      expect(parseSizeToBytes("1.5 KB")).toBe(1536);
    });

    it("parses megabytes", () => {
      expect(parseSizeToBytes("2 MB")).toBe(2 * 1024 ** 2);
    });

    it("parses gigabytes", () => {
      expect(parseSizeToBytes("1.2 GB")).toBe(Math.round(1.2 * 1024 ** 3));
    });

    it("returns 0 for invalid input", () => {
      expect(parseSizeToBytes("invalid")).toBe(0);
      expect(parseSizeToBytes("")).toBe(0);
    });
  });

  describe("formatBytes", () => {
    it("formats bytes", () => {
      expect(formatBytes(512)).toBe("512 B");
    });

    it("formats kilobytes", () => {
      expect(formatBytes(1536)).toBe("1.50 KB");
    });

    it("formats megabytes", () => {
      expect(formatBytes(2 * 1024 ** 2)).toBe("2.00 MB");
    });

    it("formats gigabytes", () => {
      expect(formatBytes(1.5 * 1024 ** 3)).toBe("1.50 GB");
    });

    it("handles zero", () => {
      expect(formatBytes(0)).toBe("0 B");
    });
  });

  describe("gbToBytes", () => {
    it("converts gb to bytes", () => {
      expect(gbToBytes(1)).toBe(1024 ** 3);
    });
  });

  describe("effectiveCapacityGb", () => {
    it("applies safety margin", () => {
      expect(effectiveCapacityGb(100, 5)).toBe(95);
    });

    it("handles zero margin", () => {
      expect(effectiveCapacityGb(25, 0)).toBe(25);
    });
  });
});
