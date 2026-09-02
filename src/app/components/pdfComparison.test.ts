import { describe, it, expect } from "vitest";
import { isPdfFile, resolveComparisonType } from "./comparisonMath";

describe("comparisonMath — PDF detection", () => {
  it("recognizes .pdf (case-insensitive)", () => {
    expect(isPdfFile(".pdf")).toBe(true);
    expect(isPdfFile(".PDF")).toBe(true);
    expect(isPdfFile(".Pdf")).toBe(true);
  });

  it("rejects non-PDF extensions", () => {
    expect(isPdfFile(".txt")).toBe(false);
    expect(isPdfFile(".docx")).toBe(false);
    expect(isPdfFile(".png")).toBe(false);
  });

  it("rejects empty/null/undefined", () => {
    expect(isPdfFile("")).toBe(false);
    expect(isPdfFile(null)).toBe(false);
    expect(isPdfFile(undefined)).toBe(false);
  });
});

describe("comparisonMath — resolveComparisonType routing", () => {
  it("routes .pdf to 'pdf'", () => {
    expect(resolveComparisonType("document", ".pdf")).toBe("pdf");
    expect(resolveComparisonType("file", ".pdf")).toBe("pdf");
  });

  it("preserves image routing", () => {
    expect(resolveComparisonType("image", ".jpg")).toBe("image");
    expect(resolveComparisonType("image", ".png")).toBe("image");
  });

  it("preserves video routing", () => {
    expect(resolveComparisonType("video", ".mp4")).toBe("video");
    expect(resolveComparisonType("video", ".mov")).toBe("video");
  });

  it("preserves text routing", () => {
    expect(resolveComparisonType("document", ".txt")).toBe("text");
    expect(resolveComparisonType("code", ".js")).toBe("text");
  });

  it("routes non-text, non-PDF documents to generic", () => {
    expect(resolveComparisonType("document", ".docx")).toBe("generic");
    expect(resolveComparisonType("document", ".xlsx")).toBe("generic");
  });

  it("routes audio to generic", () => {
    expect(resolveComparisonType("audio", ".mp3")).toBe("generic");
  });

  it("routes unknown to generic", () => {
    expect(resolveComparisonType("file", ".xyz")).toBe("generic");
  });
});
