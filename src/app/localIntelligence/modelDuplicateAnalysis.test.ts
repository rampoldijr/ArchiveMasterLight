// Tests for model-backed duplicate analysis prompt/evidence builders.
// Pure + deterministic: no Ollama, no HTTP, no Electron.

import { describe, it, expect } from "vitest";
import { buildDuplicateEvidenceSummary, buildDuplicatePrompt } from "./modelDuplicateAnalysis";
import type { FileAnalysisResult } from "../fileAnalysis";

function group(overrides: Partial<DuplicateGroup> = {}): DuplicateGroup {
  return {
    id: "similar_0",
    type: "similar",
    similarity: 90,
    files: [
      { path: "/a.jpg", name: "a.jpg", size: 2048, extension: "jpg" },
      { path: "/b.jpg", name: "b.jpg", size: 1024, extension: "jpg" },
    ],
    totalSize: 3072,
    potentialSavings: 1024,
    recommendedIdx: 0,
    ...overrides,
  };
}

function imageAnalysis(path: string, name: string, size: number, width: number, height: number): FileAnalysisResult {
  return {
    ok: true,
    path,
    analyzedAt: "t",
    warnings: [],
    signals: {
      category: "image",
      metadata: { name, extension: "jpg", fileType: "image", size, modifiedAt: null, createdAt: null, kind: "file", isRegularFile: true, metadataAvailable: true },
      image: {
        width, height, pixelCount: width * height, megapixels: null, aspectRatio: null,
        orientation: "landscape", format: "JPEG", colourSpace: null, bitDepth: null, hasAlpha: null,
        orientationRaw: null, exifAvailable: false, dateTaken: null, camera: null, lens: null,
        iso: null, exposure: null, aperture: null, focalLength: null, flash: null, gpsAvailable: null,
      },
      text: null, video: null, pdf: null,
    },
  };
}

describe("modelDuplicateAnalysis — buildDuplicateEvidenceSummary", () => {
  it("emits authoritative group facts + available file signals", () => {
    const s = buildDuplicateEvidenceSummary(group(), [
      imageAnalysis("/a.jpg", "a.jpg", 2048, 400, 300),
      imageAnalysis("/b.jpg", "b.jpg", 1024, 200, 150),
    ]);
    const joined = s.join("\n");
    expect(joined).toContain("type: similar");
    expect(joined).toContain("similarity: 90%");
    expect(joined).toContain("files: 2");
    expect(joined).toContain("a.jpg");
    expect(joined).toContain("400×300");
  });

  it("marks exact matches distinctly (no similarity %)", () => {
    const s = buildDuplicateEvidenceSummary(group({ type: "exact", similarity: 100 }), []);
    expect(s).toContain("type: exact");
    expect(s).toContain("match: exact");
    expect(s.join("\n")).not.toContain("similarity:");
  });

  it("does not include raw full filesystem paths", () => {
    const s = buildDuplicateEvidenceSummary(group(), []);
    expect(s.join("\n")).not.toContain("/a.jpg");
    expect(s.join("\n")).not.toContain("/b.jpg");
  });

  it("handles missing analyses without crashing", () => {
    const s = buildDuplicateEvidenceSummary(group(), []);
    expect(s).toContain("files: 2");
    expect(s.join("\n")).toContain("a.jpg");
  });

  it("handles a null group safely", () => {
    expect(buildDuplicateEvidenceSummary(null as unknown as DuplicateGroup, [])).toEqual([]);
  });

  it("is deterministic", () => {
    const a = buildDuplicateEvidenceSummary(group(), [imageAnalysis("/a.jpg", "a.jpg", 1, 10, 10)]);
    const b = buildDuplicateEvidenceSummary(group(), [imageAnalysis("/a.jpg", "a.jpg", 1, 10, 10)]);
    expect(a).toEqual(b);
  });
});

describe("modelDuplicateAnalysis — buildDuplicatePrompt", () => {
  it("states Duplicate Detection is authoritative and forbids decisions", () => {
    const p = buildDuplicatePrompt(group(), []);
    expect(p).toContain("ALREADY classified");
    expect(p).toContain("NOT asked to determine whether they are duplicates");
    expect(p).toContain("must NOT recommend which file to keep or delete");
    expect(p).toContain("must NOT make a keep/delete decision");
  });

  it("includes deterministic evidence and stays bounded", () => {
    const p = buildDuplicatePrompt(group(), [imageAnalysis("/a.jpg", "a.jpg", 2048, 400, 300)]);
    expect(p).toContain("similarity: 90%");
    expect(p.length).toBeLessThanOrEqual(2000);
  });

  it("is deterministic", () => {
    expect(buildDuplicatePrompt(group(), [])).toBe(buildDuplicatePrompt(group(), []));
  });
});
