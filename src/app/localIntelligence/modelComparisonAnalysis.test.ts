// Tests for model-backed comparison analysis prompt/evidence builders.
// Pure + deterministic: no Ollama, no HTTP, no Electron.

import { describe, it, expect } from "vitest";
import { buildComparisonEvidenceSummary, buildModelComparisonPrompt } from "./modelComparisonAnalysis";
import type { ComparisonEvidence, ComparisonFileFact } from "./types";

function fact(overrides: Partial<ComparisonFileFact> = {}): ComparisonFileFact {
  return { path: "/x.jpg", name: "x.jpg", size: 1000, extension: "jpg", width: null, height: null, pixelCount: null, megapixels: null, format: null, duration: null, ...overrides };
}

function textEvidence(identical: boolean): ComparisonEvidence {
  return {
    comparisonType: "text",
    files: [fact({ path: "/a.txt", name: "a.txt", extension: "txt", size: 100 }), fact({ path: "/b.txt", name: "b.txt", extension: "txt", size: 120 })],
    text: { identical, leftLines: 10, rightLines: 12, additions: 2, removals: 0, changes: 1 },
    duplicate: null,
  };
}

function imageEvidence(): ComparisonEvidence {
  return {
    comparisonType: "image",
    files: [fact({ path: "/a.jpg", name: "a.jpg", size: 2048, width: 400, height: 300, pixelCount: 120000, megapixels: 0.1, format: "JPEG" })],
    text: null,
    duplicate: null,
  };
}

function videoEvidence(duration: number | null): ComparisonEvidence {
  return {
    comparisonType: "video",
    files: [fact({ path: "/a.mp4", name: "a.mp4", extension: "mp4", size: 999, duration })],
    text: null,
    duplicate: null,
  };
}

describe("modelComparisonAnalysis — buildComparisonEvidenceSummary", () => {
  it("emits text diff evidence", () => {
    const s = buildComparisonEvidenceSummary(textEvidence(false));
    expect(s).toContain("comparison type: text");
    expect(s.join("\n")).toContain("+2 additions");
    expect(s.join("\n")).toContain("-0 removals");
  });

  it("marks identical text", () => {
    const s = buildComparisonEvidenceSummary(textEvidence(true));
    expect(s).toContain("text: identical");
  });

  it("emits image facts without raw paths", () => {
    const s = buildComparisonEvidenceSummary(imageEvidence());
    expect(s.join("\n")).toContain("a.jpg");
    expect(s.join("\n")).toContain("400×300");
    expect(s.join("\n")).toContain("JPEG");
    expect(s.join("\n")).not.toContain("/a.jpg"); // no full path
  });

  it("emits video duration when available, omits when null", () => {
    const withDur = buildComparisonEvidenceSummary(videoEvidence(12.5));
    expect(withDur.join("\n")).toContain("duration 12.5s");
    const without = buildComparisonEvidenceSummary(videoEvidence(null));
    expect(without.join("\n")).not.toContain("duration");
  });

  it("emits duplicate context without recalculation", () => {
    const ev: ComparisonEvidence = { ...imageEvidence(), duplicate: { type: "similar", similarity: 88 } };
    const s = buildComparisonEvidenceSummary(ev);
    expect(s).toContain("duplicate context: similar (88%)");
  });

  it("handles null evidence safely", () => {
    expect(buildComparisonEvidenceSummary(null as unknown as ComparisonEvidence)).toEqual([]);
  });

  it("is deterministic", () => {
    expect(buildComparisonEvidenceSummary(imageEvidence())).toEqual(buildComparisonEvidenceSummary(imageEvidence()));
  });
});

describe("modelComparisonAnalysis — buildModelComparisonPrompt", () => {
  it("states comparison is authoritative and forbids decisions", () => {
    const p = buildModelComparisonPrompt(textEvidence(false));
    expect(p).toContain("ALREADY been performed");
    expect(p).toContain("NOT asked to recompute it");
    expect(p).toContain("must NOT recommend which file to keep or delete");
  });

  it("does not expose raw filesystem paths", () => {
    const p = buildModelComparisonPrompt(imageEvidence());
    expect(p).not.toContain("/a.jpg");
  });

  it("includes deterministic evidence and stays bounded", () => {
    const p = buildModelComparisonPrompt(imageEvidence());
    expect(p).toContain("400×300");
    expect(p.length).toBeLessThanOrEqual(2000);
  });

  it("is deterministic", () => {
    expect(buildModelComparisonPrompt(imageEvidence())).toBe(buildModelComparisonPrompt(imageEvidence()));
  });
});
