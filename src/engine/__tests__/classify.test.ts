import { describe, it, expect } from "vitest";
import { extractExtension, getFileType, getCategory, extractYear, extractYearMonth, extractYearMonthDay } from "../classify";

describe("classify", () => {
  describe("extractExtension", () => {
    it("extracts extension with dot preserving case", () => {
      expect(extractExtension("photo.JPG")).toBe(".JPG");
      expect(extractExtension("photo.jpg")).toBe(".jpg");
    });

    it("returns empty string when no extension", () => {
      expect(extractExtension("README")).toBe("");
    });

    it("handles hidden files", () => {
      expect(extractExtension(".gitignore")).toBe("");
    });
  });

  describe("getFileType", () => {
    it("classifies images", () => {
      expect(getFileType(".jpg")).toBe("image");
      expect(getFileType(".png")).toBe("image");
    });

    it("classifies videos", () => {
      expect(getFileType(".mp4")).toBe("video");
    });

    it("classifies documents", () => {
      expect(getFileType(".pdf")).toBe("pdf");
      expect(getFileType(".docx")).toBe("doc");
    });

    it("defaults to file", () => {
      expect(getFileType(".xyz")).toBe("file");
    });
  });

  describe("getCategory", () => {
    it("categorizes photos", () => {
      expect(getCategory(".jpg")).toBe("Photos");
    });

    it("categorizes videos", () => {
      expect(getCategory(".mp4")).toBe("Videos");
    });

    it("categorizes archives", () => {
      expect(getCategory(".zip")).toBe("Archives");
    });

    it("defaults to Other", () => {
      expect(getCategory(".xyz")).toBe("Other");
    });
  });

  describe("date extraction", () => {
    it("extracts year", () => {
      expect(extractYear("2024-03-15")).toBe("2024");
    });

    it("extracts year/month", () => {
      expect(extractYearMonth("2024-03-15")).toBe("2024/03");
    });

    it("extracts year/month/day", () => {
      expect(extractYearMonthDay("2024-03-15")).toBe("2024/03/15");
    });

    it("returns null for invalid dates", () => {
      expect(extractYear("")).toBeNull();
      expect(extractYearMonth("invalid")).toBeNull();
    });
  });
});
