import { describe, it, expect } from "vitest";
import { FileAnalyzer, computeImageSignals } from "../fileAnalysis";
import type { FileAnalysisResult } from "../fileAnalysis";
import {
  DeterministicLocalProvider, DETERMINISTIC_PROVIDER_ID, buildDuplicateResult, DUPLICATE_RANKING_CRITERIA,
  createDefaultService,
  type DuplicateAnalysisResult,
} from "./index";

function faResult(
  path: string,
  opts: { width?: number; height?: number; size?: number; metadataAvailable?: boolean } = {},
): FileAnalysisResult {
  const isImage = opts.width != null && opts.height != null;
  return {
    ok: true,
    path,
    analyzedAt: "2024-01-01T00:00:00.000Z",
    signals: {
      category: isImage ? "image" : "other",
      metadata: {
        name: path.split(/[\\/]/).pop() ?? path,
        extension: isImage ? ".jpg" : ".bin",
        fileType: isImage ? "image" : "file",
        size: opts.size ?? 0,
        modifiedAt: null,
        createdAt: null,
        kind: "file",
        isRegularFile: true,
        metadataAvailable: opts.metadataAvailable ?? true,
      },
      image: isImage ? computeImageSignals({ available: true, width: opts.width, height: opts.height, format: "jpeg" }, null) : null,
      text: null,
      video: null,
      pdf: null,
    },
    warnings: [],
  };
}

function group(overrides: Partial<DuplicateGroup> = {}): DuplicateGroup {
  return {
    id: "similar_0",
    type: "similar",
    similarity: 90,
    files: [
      { path: "/a.jpg", name: "a.jpg", size: 1000 },
      { path: "/b.jpg", name: "b.jpg", size: 1000 },
    ],
    totalSize: 2000,
    potentialSavings: 1000,
    recommendedIdx: 0,
    ...overrides,
  };
}

describe("duplicate-analysis — capability discovery", () => {
  it("exposes duplicate-analysis as a capability", () => {
    const provider = new DeterministicLocalProvider();
    expect(provider.info.capabilities).toContain("duplicate-analysis");
    expect(provider.info.capabilities).toContain("file-recommendation");
  });

  it("service resolves a provider for duplicate-analysis", () => {
    const service = createDefaultService();
    expect(service.isAvailable("duplicate-analysis")).toBe(true);
  });
});

describe("duplicate-analysis — buildDuplicateResult", () => {
  it("recommends the higher-resolution image", () => {
    const r = buildDuplicateResult([
      faResult("/big.jpg", { width: 4000, height: 3000, size: 2000 }),
      faResult("/small.jpg", { width: 1000, height: 750, size: 500 }),
    ]);
    expect(r.recommendedPath).toBe("/big.jpg");
    expect(r.ranking.map((e) => e.path)).toEqual(["/big.jpg", "/small.jpg"]);
    expect(r.criteria).toEqual(DUPLICATE_RANKING_CRITERIA);
    expect(r.reason).toContain("higher image resolution");
  });

  it("explains a size-based recommendation for non-image files", () => {
    const r = buildDuplicateResult([
      faResult("/large.bin", { size: 9000 }),
      faResult("/small.bin", { size: 1000 }),
    ]);
    expect(r.recommendedPath).toBe("/large.bin");
    expect(r.reason).toContain("larger source file");
  });

  it("returns insufficient evidence for indistinguishable files", () => {
    const r = buildDuplicateResult([
      faResult("/a.jpg", { width: 1000, height: 1000, size: 500 }),
      faResult("/b.jpg", { width: 1000, height: 1000, size: 500 }),
    ]);
    expect(r.recommendedPath).toBeNull();
    expect(r.reason).toContain("Insufficient local metadata");
  });

  it("handles a single file", () => {
    const r = buildDuplicateResult([faResult("/only.jpg", { width: 100, height: 100 })]);
    expect(r.recommendedPath).toBe("/only.jpg");
    expect(r.reason).toContain("only file");
  });

  it("handles empty input", () => {
    const r = buildDuplicateResult([]);
    expect(r.recommendedPath).toBeNull();
    expect(r.reason).toContain("Insufficient local metadata");
  });

  it("ranks three+ files deterministically", () => {
    const files = [
      faResult("/c.jpg", { width: 800, height: 600 }),
      faResult("/a.jpg", { width: 4000, height: 3000 }),
      faResult("/b.jpg", { width: 1600, height: 1200 }),
    ];
    const r = buildDuplicateResult(files);
    expect(r.recommendedPath).toBe("/a.jpg");
    expect(r.ranking.map((e) => e.path)).toEqual(["/a.jpg", "/b.jpg", "/c.jpg"]);
    expect(r.ranking).toHaveLength(3);
  });

  it("uses a stable path tie-breaker", () => {
    const mk = (path: string) => faResult(path, { width: 1000, height: 1000, size: 999 });
    // identical resolution + size → ties broken by path (ascending)
    const r = buildDuplicateResult([mk("/b.jpg"), mk("/a.jpg")]);
    expect(r.ranking.map((e) => e.path)).toEqual(["/a.jpg", "/b.jpg"]);
  });

  it("is deterministic", () => {
    const files = [
      faResult("/c.jpg", { width: 800, height: 600 }),
      faResult("/a.jpg", { width: 4000, height: 3000 }),
      faResult("/b.jpg", { width: 1600, height: 1200 }),
    ];
    expect(buildDuplicateResult(files)).toEqual(buildDuplicateResult(files));
  });
});

describe("duplicate-analysis — provider", () => {
  const provider = new DeterministicLocalProvider();

  it("produces an analysis result with confidence null", async () => {
    const g = group();
    const out = await provider.analyze({
      type: "duplicate-analysis",
      subject: [],
      group: g,
      analyses: [
        faResult("/a.jpg", { width: 4000, height: 3000 }),
        faResult("/b.jpg", { width: 1000, height: 750 }),
      ],
    });
    expect(out.ok).toBe(true);
    expect(out.provider).toBe(DETERMINISTIC_PROVIDER_ID);
    expect(out.confidence).toBeNull();
    expect(out.explanation).toBeTruthy();
    const result = out.result as DuplicateAnalysisResult;
    expect(result.recommendedPath).toBe("/a.jpg");
  });

  it("throws invalid request when analyses missing", async () => {
    await expect(
      provider.analyze({ type: "duplicate-analysis", subject: [], group: group() }),
    ).rejects.toThrow(/No file analysis results/);
  });

  it("does not mutate the DuplicateGroup", async () => {
    const g = group();
    const snapshot = JSON.stringify(g);
    await provider.analyze({
      type: "duplicate-analysis",
      subject: [],
      group: g,
      analyses: [faResult("/a.jpg", { width: 100, height: 100 })],
    });
    expect(JSON.stringify(g)).toBe(snapshot);
  });

  it("produces only read-only result fields (no mutation instructions)", async () => {
    const out = await provider.analyze({
      type: "duplicate-analysis",
      subject: [],
      group: group(),
      analyses: [faResult("/a.jpg", { width: 100, height: 100 })],
    });
    const result = out.result as DuplicateAnalysisResult;
    expect(Object.keys(result).sort()).toEqual(["criteria", "ranking", "reason", "recommendedPath"]);
  });
});

describe("duplicate-analysis — File Analysis bridge", () => {
  it("bridges DuplicateGroup → FileAnalysisResult[] → provider", async () => {
    const analyzer = new FileAnalyzer({
      getMetadata: (p) =>
        Promise.resolve({
          ok: true,
          kind: "file",
          name: p.split(/[\\/]/).pop() ?? p,
          path: p,
          fileType: "image",
          extension: ".jpg",
          size: p.includes("big") ? 2000 : 500,
          modifiedAt: "2024-01-01T00:00:00.000Z",
          image: p.includes("big")
            ? { available: true, width: 4000, height: 3000, format: "jpeg" }
            : { available: true, width: 1000, height: 750, format: "jpeg" },
        }),
      readText: () => Promise.resolve({ ok: true, content: "" }),
    });

    const analyses = await analyzer.analyzeFiles([{ path: "/big.jpg" }, { path: "/small.jpg" }]);

    const provider = new DeterministicLocalProvider();
    const out = await provider.analyze({
      type: "duplicate-analysis",
      subject: [],
      group: group({ files: [{ path: "/big.jpg", name: "big.jpg", size: 2000 }, { path: "/small.jpg", name: "small.jpg", size: 500 }] }),
      analyses,
    });
    expect(out.ok).toBe(true);
    expect((out.result as DuplicateAnalysisResult).recommendedPath).toBe("/big.jpg");
  });
});
