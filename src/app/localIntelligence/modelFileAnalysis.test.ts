// Tests for model-backed file analysis prompt/evidence builders.
// Pure + deterministic: no Ollama, no HTTP, no Electron.

import { describe, it, expect } from "vitest";
import { buildFileAnalysisPrompt, buildFileEvidenceSummary } from "./modelFileAnalysis";
import type { FileAnalysisResult } from "../fileAnalysis";

function imageResult(): FileAnalysisResult {
  return {
    ok: true,
    path: "/a.jpg",
    analyzedAt: "t",
    warnings: [],
    signals: {
      category: "image",
      metadata: { name: "a.jpg", extension: "jpg", fileType: "image", size: 2048, modifiedAt: "2024-01-01", createdAt: null, kind: "file", isRegularFile: true, metadataAvailable: true },
      image: {
        width: 400, height: 300, pixelCount: 120000, megapixels: 0.1, aspectRatio: 1.3333,
        orientation: "landscape", format: "JPEG", colourSpace: "sRGB", bitDepth: "8", hasAlpha: false,
        orientationRaw: 1, exifAvailable: false, dateTaken: null, camera: null, lens: null,
        iso: null, exposure: null, aperture: null, focalLength: null, flash: null, gpsAvailable: null,
      },
      text: null, video: null, pdf: null,
    },
  };
}

function videoResult(): FileAnalysisResult {
  return {
    ok: true,
    path: "/a.mp4",
    analyzedAt: "t",
    warnings: ["Video duration/codec metadata unavailable."],
    signals: {
      category: "video",
      metadata: { name: "a.mp4", extension: "mp4", fileType: "video", size: 999, modifiedAt: null, createdAt: null, kind: "file", isRegularFile: true, metadataAvailable: true },
      image: null, text: null,
      video: { duration: null, width: null, height: null, aspectRatio: null, codec: null },
      pdf: null,
    },
  };
}

describe("modelFileAnalysis — buildFileEvidenceSummary", () => {
  it("emits only available deterministic image fields", () => {
    const s = buildFileEvidenceSummary(imageResult());
    expect(s).toContain("category: image");
    expect(s).toContain("dimensions: 400×300");
    expect(s).toContain("pixels: 120000");
    expect(s).toContain("format: JPEG");
    // unavailable values are NOT fabricated
    expect(s.join("\n")).not.toContain("camera:");
    expect(s.join("\n")).not.toContain("ISO:");
  });

  it("does not fabricate unavailable video signals", () => {
    const s = buildFileEvidenceSummary(videoResult());
    expect(s).toContain("category: video");
    expect(s.join("\n")).not.toMatch(/duration|codec|width×/);
  });

  it("is deterministic for identical input", () => {
    expect(buildFileEvidenceSummary(imageResult())).toEqual(buildFileEvidenceSummary(imageResult()));
  });

  it("handles a missing/empty result safely", () => {
    expect(buildFileEvidenceSummary({} as FileAnalysisResult)).toEqual([]);
  });
});

describe("modelFileAnalysis — buildFileAnalysisPrompt", () => {
  it("produces a bounded, evidence-grounded prompt with safety instructions", () => {
    const p = buildFileAnalysisPrompt(imageResult());
    expect(p).toContain("deterministic file evidence");
    expect(p).toContain("Do not invent facts");
    expect(p).toContain("must NOT make deletion or keep/delete decisions");
    expect(p).toContain("dimensions: 400×300");
    expect(p.length).toBeLessThanOrEqual(2000);
  });

  it("is deterministic and has no hidden state", () => {
    expect(buildFileAnalysisPrompt(imageResult())).toBe(buildFileAnalysisPrompt(imageResult()));
  });

  it("does not contain internal architecture details or raw paths", () => {
    const p = buildFileAnalysisPrompt(imageResult());
    expect(p).not.toContain("/a.jpg"); // full path is not exposed
    expect(p).not.toContain("InferenceSafetyGate");
    expect(p).not.toContain("Ollama");
  });
});
