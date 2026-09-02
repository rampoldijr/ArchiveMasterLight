import { describe, it, expect } from "vitest";
import { computeImageSignals } from "../fileAnalysis";
import type { FileAnalysisResult } from "../fileAnalysis";
import {
  DeterministicLocalProvider, DETERMINISTIC_PROVIDER_ID,
  buildComparisonEvidence, buildComparisonAnalysisResult, classifyRecommendationRelation,
  type ComparisonEvidence, type ComparisonFileFact,
} from "./index";

function fact(overrides: Partial<ComparisonFileFact> = {}): ComparisonFileFact {
  return {
    path: "/a.jpg", name: "a.jpg", size: 1000, extension: ".jpg",
    width: null, height: null, pixelCount: null, megapixels: null, format: null, duration: null,
    ...overrides,
  };
}

function evidence(overrides: Partial<ComparisonEvidence> = {}): ComparisonEvidence {
  return {
    comparisonType: "image",
    files: [fact(), fact({ path: "/b.jpg", name: "b.jpg" })],
    text: null,
    duplicate: null,
    ...overrides,
  };
}

function imageFiles(dims: Array<[number, number, number]>): ComparisonFileFact[] {
  return dims.map(([w, h, size], i) =>
    fact({ path: `/${i}.jpg`, name: `${i}.jpg`, width: w, height: h, pixelCount: w * h, megapixels: Math.round((w * h) / 100000) / 10, format: "jpeg", size }),
  );
}

describe("comparison-analysis — capability", () => {
  it("exposes comparison-analysis as a capability", () => {
    const p = new DeterministicLocalProvider();
    expect(p.info.capabilities).toContain("comparison-analysis");
    expect(p.info.kind).toBe("deterministic");
  });
});

describe("comparison-analysis — text", () => {
  it("explains identical text", () => {
    const r = buildComparisonAnalysisResult(evidence({
      comparisonType: "text",
      text: { identical: true, leftLines: 3, rightLines: 3, additions: 0, removals: 0, changes: 0 },
    }));
    expect(r.explanation).toBe("These text files are identical.");
    expect(r.recommendedPath).toBeNull();
  });

  it("explains additions and changes", () => {
    const r = buildComparisonAnalysisResult(evidence({
      comparisonType: "text",
      text: { identical: false, leftLines: 3, rightLines: 4, additions: 1, removals: 0, changes: 1 },
    }));
    expect(r.explanation).toBe("The files differ by 1 addition and 1 changed line.");
  });

  it("explains deletions and mixed changes", () => {
    const r = buildComparisonAnalysisResult(evidence({
      comparisonType: "text",
      text: { identical: false, leftLines: 5, rightLines: 4, additions: 2, removals: 3, changes: 1 },
    }));
    expect(r.explanation).toBe("The files differ by 2 additions, 3 removals and 1 changed line.");
  });
});

describe("comparison-analysis — image", () => {
  it("explains pixel-count difference", () => {
    const r = buildComparisonAnalysisResult(evidence({ files: imageFiles([[400, 300, 2000], [100, 100, 500]]) }));
    expect(r.explanation).toBe("Image A contains 120,000 pixels compared with 10,000 pixels in Image B.");
  });

  it("explains dimension difference at equal pixel count", () => {
    const r = buildComparisonAnalysisResult(evidence({ files: imageFiles([[400, 300, 1000], [300, 400, 1000]]) }));
    expect(r.explanation).toBe("Image A is 400×300 while Image B is 300×400.");
  });

  it("explains format difference", () => {
    const r = buildComparisonAnalysisResult(evidence({
      files: [
        fact({ width: 100, height: 100, pixelCount: 10000, format: "png" }),
        fact({ path: "/b.png", name: "b.png", width: 100, height: 100, pixelCount: 10000, format: "jpeg" }),
      ],
    }));
    expect(r.explanation).toBe("The files use different image formats: png and jpeg.");
  });

  it("explains size difference", () => {
    const r = buildComparisonAnalysisResult(evidence({
      files: [
        fact({ width: 100, height: 100, pixelCount: 10000, format: "png", size: 2400000 }),
        fact({ path: "/b.png", name: "b.png", width: 100, height: 100, pixelCount: 10000, format: "png", size: 820000 }),
      ],
    }));
    expect(r.explanation).toBe("Image A is 2.3 MB compared with 800.8 KB for Image B.");
  });

  it("reports identical metadata", () => {
    const r = buildComparisonAnalysisResult(evidence({
      files: [
        fact({ width: 100, height: 100, pixelCount: 10000, format: "png", size: 1000 }),
        fact({ path: "/b.png", name: "b.png", width: 100, height: 100, pixelCount: 10000, format: "png", size: 1000 }),
      ],
    }));
    expect(r.explanation).toBe("The images have identical measurable metadata.");
    expect(r.recommendedPath).toBeNull();
  });
});

describe("comparison-analysis — video / pdf / generic", () => {
  it("explains video duration when available", () => {
    const r = buildComparisonAnalysisResult(evidence({
      comparisonType: "video",
      files: [
        fact({ duration: 134 }),
        fact({ path: "/b.mp4", name: "b.mp4", duration: 118 }),
      ],
    }));
    expect(r.explanation).toBe("Video A is 2m 14s while Video B is 1m 58s.");
  });

  it("falls back conservatively when video metadata unavailable", () => {
    const r = buildComparisonAnalysisResult(evidence({
      comparisonType: "video",
      files: [fact({ duration: null }), fact({ path: "/b.mp4", name: "b.mp4", duration: null })],
    }));
    expect(r.explanation).toBe("Insufficient local metadata to provide a detailed video comparison.");
  });

  it("explains PDF conservatively (no fabricated page analysis)", () => {
    const r = buildComparisonAnalysisResult(evidence({ comparisonType: "pdf" }));
    expect(r.explanation).toBe("Both files are PDFs, but page-level content analysis is not available locally.");
    expect(r.recommendedPath).toBeNull();
  });

  it("explains generic conservatively", () => {
    const r = buildComparisonAnalysisResult(evidence({ comparisonType: "generic" }));
    expect(r.explanation).toContain("local evidence is insufficient");
  });
});

describe("comparison-analysis — duplicate context", () => {
  it("appends duplicate similarity without recalculating", () => {
    const r = buildComparisonAnalysisResult(evidence({
      comparisonType: "text",
      text: { identical: false, leftLines: 3, rightLines: 4, additions: 1, removals: 0, changes: 0 },
      duplicate: { type: "similar", similarity: 95 },
    }));
    expect(r.explanation).toContain("similar (95%)");
  });

  it("appends exact-match context", () => {
    const r = buildComparisonAnalysisResult(evidence({ comparisonType: "text", duplicate: { type: "exact", similarity: 100 } }));
    expect(r.explanation).toContain("exact matches");
  });
});

describe("comparison-analysis — recommendation", () => {
  it("recommends the higher-resolution image", () => {
    const r = buildComparisonAnalysisResult(evidence({ files: imageFiles([[400, 300, 2000], [100, 100, 500]]) }));
    expect(r.recommendedPath).toBe("/0.jpg");
  });

  it("returns no recommendation for non-image types", () => {
    const r = buildComparisonAnalysisResult(evidence({ comparisonType: "text", text: { identical: false, leftLines: 1, rightLines: 1, additions: 0, removals: 0, changes: 1 } }));
    expect(r.recommendedPath).toBeNull();
  });

  it("returns no recommendation for identical images", () => {
    const r = buildComparisonAnalysisResult(evidence({
      files: [fact({ width: 100, height: 100, pixelCount: 10000 }), fact({ path: "/b.png", name: "b.png", width: 100, height: 100, pixelCount: 10000 })],
    }));
    expect(r.recommendedPath).toBeNull();
  });
});

describe("comparison-analysis — provider", () => {
  const provider = new DeterministicLocalProvider();

  it("produces a result with confidence null and provider kind deterministic", async () => {
    const out = await provider.analyze({
      type: "comparison-analysis",
      subject: [],
      evidence: evidence({ comparisonType: "text", text: { identical: true, leftLines: 1, rightLines: 1, additions: 0, removals: 0, changes: 0 } }),
    });
    expect(out.ok).toBe(true);
    expect(out.provider).toBe(DETERMINISTIC_PROVIDER_ID);
    expect(out.providerKind).toBe("deterministic");
    expect(out.confidence).toBeNull();
    expect(out.explanation).toBe("These text files are identical.");
  });

  it("throws invalid request when evidence missing", async () => {
    await expect(provider.analyze({ type: "comparison-analysis", subject: [] })).rejects.toThrow(/No comparison evidence/);
  });

  it("throws when already cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      provider.analyze({ type: "comparison-analysis", subject: [], evidence: evidence() }, controller.signal),
    ).rejects.toThrow(/cancelled/i);
  });

  it("is deterministic", () => {
    const e = evidence({ files: imageFiles([[400, 300, 2000], [100, 100, 500]]) });
    expect(buildComparisonAnalysisResult(e)).toEqual(buildComparisonAnalysisResult(e));
  });

  it("produces read-only result fields", () => {
    const r = buildComparisonAnalysisResult(evidence());
    expect(Object.keys(r).sort()).toEqual(["evidenceSummary", "explanation", "recommendedPath"]);
  });
});

describe("comparison-analysis — recommendation relationship (Duplicate Detection vs Local Intelligence)", () => {
  it("classifies agreement", () => {
    expect(classifyRecommendationRelation("/a.jpg", "/a.jpg")).toBe("agreement");
  });

  it("classifies disagreement", () => {
    expect(classifyRecommendationRelation("/a.jpg", "/b.jpg")).toBe("disagreement");
  });

  it("classifies only-detection and only-intelligence", () => {
    expect(classifyRecommendationRelation("/a.jpg", null)).toBe("only-detection");
    expect(classifyRecommendationRelation(null, "/b.jpg")).toBe("only-intelligence");
  });

  it("classifies none", () => {
    expect(classifyRecommendationRelation(null, null)).toBe("none");
    expect(classifyRecommendationRelation(undefined, undefined)).toBe("none");
  });

  it("does not mutate the evidence or DuplicateGroup", () => {
    const g: DuplicateGroup = { id: "g", type: "similar", similarity: 95, files: [{ path: "/a.jpg", name: "a.jpg", size: 1 }, { path: "/b.jpg", name: "b.jpg", size: 1 }], totalSize: 2, potentialSavings: 1, recommendedIdx: 0 };
    const snapshot = JSON.stringify(g);
    const e = evidence({ files: imageFiles([[400, 300, 2000], [100, 100, 500]]) });
    const eSnapshot = JSON.stringify(e);
    buildComparisonAnalysisResult(e);
    classifyRecommendationRelation("/a.jpg", "/b.jpg");
    expect(JSON.stringify(g)).toBe(snapshot);
    expect(JSON.stringify(e)).toBe(eSnapshot);
  });
});

describe("comparison-analysis — evidence assembler", () => {
  it("builds file facts from File Analysis results", () => {
    const analyses: FileAnalysisResult[] = [
      {
        ok: true, path: "/a.jpg", analyzedAt: "", warnings: [],
        signals: {
          category: "image",
          metadata: { name: "a.jpg", extension: ".jpg", fileType: "image", size: 2000, modifiedAt: null, createdAt: null, kind: "file", isRegularFile: true, metadataAvailable: true },
          image: computeImageSignals({ available: true, width: 400, height: 300, format: "jpeg" }, null),
          text: null, video: null, pdf: null,
        },
      },
    ];
    const e = buildComparisonEvidence("image", analyses, null, null);
    expect(e.files).toHaveLength(1);
    expect(e.files[0].name).toBe("a.jpg");
    expect(e.files[0].pixelCount).toBe(120000);
    expect(e.files[0].format).toBe("jpeg");
  });
});
