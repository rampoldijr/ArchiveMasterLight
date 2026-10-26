import { describe, expect, it } from "vitest";
import { formatQuotaVolume } from "../engine/format";

describe("P0.2: formatQuotaVolume Unit Tests", () => {
  describe("1. Zero Legítimo", () => {
    it("formats 0 bytes as 0 MB in default/English", () => {
      expect(formatQuotaVolume(0)).toBe("0 MB");
      expect(formatQuotaVolume(0, "en")).toBe("0 MB");
      expect(formatQuotaVolume(0, "pt")).toBe("0 MB");
      expect(formatQuotaVolume(0, "es")).toBe("0 MB");
      expect(formatQuotaVolume(0, "de")).toBe("0 MB");
    });

    it("formats 0 bytes as 0 Mo in French", () => {
      expect(formatQuotaVolume(0, "fr")).toBe("0 Mo");
    });
  });

  describe("2. Volumes Positivos Ínfimos (< 500.000 bytes)", () => {
    it("formats 1 byte as <1 MB (not 0 MB)", () => {
      expect(formatQuotaVolume(1)).toBe("<1 MB");
      expect(formatQuotaVolume(1, "pt")).toBe("<1 MB");
      expect(formatQuotaVolume(1, "fr")).toBe("<1 Mo");
    });

    it("formats 499,999 bytes as <1 MB (not 0 MB)", () => {
      expect(formatQuotaVolume(499_999)).toBe("<1 MB");
      expect(formatQuotaVolume(499_999, "fr")).toBe("<1 Mo");
    });
  });

  describe("3. Faixa de Megabytes (500.000 a < 1.000.000.000 bytes)", () => {
    it("rounds 500,000 bytes to 1 MB", () => {
      expect(formatQuotaVolume(500_000)).toBe("1 MB");
      expect(formatQuotaVolume(500_000, "fr")).toBe("1 Mo");
    });

    it("rounds 999,999 bytes to 1 MB", () => {
      expect(formatQuotaVolume(999_999)).toBe("1 MB");
      expect(formatQuotaVolume(999_999, "fr")).toBe("1 Mo");
    });

    it("formats 1,000,000 bytes as 1 MB", () => {
      expect(formatQuotaVolume(1_000_000)).toBe("1 MB");
      expect(formatQuotaVolume(1_000_000, "fr")).toBe("1 Mo");
    });

    it("rounds 1,500,000 bytes to 2 MB", () => {
      expect(formatQuotaVolume(1_500_000)).toBe("2 MB");
      expect(formatQuotaVolume(1_500_000, "fr")).toBe("2 Mo");
    });

    it("formats 50,000,000 bytes as 50 MB", () => {
      expect(formatQuotaVolume(50_000_000)).toBe("50 MB");
      expect(formatQuotaVolume(50_000_000, "fr")).toBe("50 Mo");
    });

    it("formats 999,499,999 bytes as 999 MB", () => {
      expect(formatQuotaVolume(999_499_999)).toBe("999 MB");
      expect(formatQuotaVolume(999_499_999, "fr")).toBe("999 Mo");
    });

    it("caps 999,999,999 bytes at 999 MB (avoids displaying 1000 MB before 1 GB)", () => {
      expect(formatQuotaVolume(999_999_999)).toBe("999 MB");
      expect(formatQuotaVolume(999_999_999, "fr")).toBe("999 Mo");
    });
  });

  describe("4. Faixa de Gigabytes (>= 1.000.000.000 bytes)", () => {
    it("formats 1,000,000,000 bytes as 1.0 GB", () => {
      expect(formatQuotaVolume(1_000_000_000)).toBe("1.0 GB");
      expect(formatQuotaVolume(1_000_000_000, "fr")).toBe("1.0 Go");
    });

    it("formats 1,000,000,001 bytes as 1.0 GB", () => {
      expect(formatQuotaVolume(1_000_000_001)).toBe("1.0 GB");
      expect(formatQuotaVolume(1_000_000_001, "fr")).toBe("1.0 Go");
    });

    it("formats 125,000,000,000 bytes as 125.0 GB", () => {
      expect(formatQuotaVolume(125_000_000_000)).toBe("125.0 GB");
      expect(formatQuotaVolume(125_000_000_000, "fr")).toBe("125.0 Go");
    });

    it("formats 249,999,999,999 bytes as 250.0 GB", () => {
      expect(formatQuotaVolume(249_999_999_999)).toBe("250.0 GB");
      expect(formatQuotaVolume(249_999_999_999, "fr")).toBe("250.0 Go");
    });

    it("formats exact 250,000,000,000 bytes quota limit as 250.0 GB", () => {
      expect(formatQuotaVolume(250_000_000_000)).toBe("250.0 GB");
      expect(formatQuotaVolume(250_000_000_000, "fr")).toBe("250.0 Go");
    });
  });

  describe("5. Entradas Inválidas (Tratamento Seguro de Contrato)", () => {
    it("throws RangeError on negative values to avoid silently masking invalid data", () => {
      expect(() => formatQuotaVolume(-1)).toThrow(RangeError);
      expect(() => formatQuotaVolume(-500)).toThrow(RangeError);
      expect(() => formatQuotaVolume(-1_000_000)).toThrow(RangeError);
    });

    it("throws RangeError on NaN and non-finite values", () => {
      expect(() => formatQuotaVolume(NaN)).toThrow(RangeError);
      expect(() => formatQuotaVolume(Infinity)).toThrow(RangeError);
      expect(() => formatQuotaVolume(-Infinity)).toThrow(RangeError);
    });

    it("throws RangeError if non-number is passed in runtime bypass", () => {
      // @ts-expect-error Testing runtime invalid argument
      expect(() => formatQuotaVolume(null)).toThrow(RangeError);
      // @ts-expect-error Testing runtime invalid argument
      expect(() => formatQuotaVolume(undefined)).toThrow(RangeError);
      // @ts-expect-error Testing runtime invalid argument
      expect(() => formatQuotaVolume("100")).toThrow(RangeError);
    });
  });
});
