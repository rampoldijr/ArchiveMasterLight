import { describe, expect, it } from "vitest";
import {
  buildRows, filterRows, sortRows,
  computeSummaryMetrics, computeRootPairMatrix, formatCacheTelemetry,
  hasSignalConflict, getClassificationBadgeInfo,
  DEFAULT_RESULT_FILTERS, type PresentationGroup,
} from "./resultsPresentation";

describe("FD2.07 — Visual Duplicate UX & Results Presentation Tests (Frontend)", () => {
  const sampleGroups: PresentationGroup[] = [
    {
      id: "group-1",
      type: "exact",
      classification: "exact",
      similarity: 100,
      potentialSavings: 1024,
      signals: {
        dctSimilarity: 100,
        dHashSimilarity: 100,
        signalAgreement: "strong",
        signalConflict: false,
        confidence: "high",
        confidenceScore: 100,
        qualityScore: 100,
      },
      files: [
        { path: "C:\\Photos\\2025\\img1.jpg", name: "img1.jpg", size: 1024, mtime: 1700000000000, root: "C:\\Photos" },
        { path: "C:\\Backup\\2025\\img1_copy.jpg", name: "img1_copy.jpg", size: 1024, mtime: 1700000000000, root: "C:\\Backup" },
      ],
    },
    {
      id: "group-2",
      type: "similar",
      classification: "exact_visual",
      similarity: 99,
      potentialSavings: 2048,
      signals: {
        dctSimilarity: 99,
        dHashSimilarity: 98,
        signalAgreement: "strong",
        signalConflict: false,
        confidence: "high",
        confidenceScore: 99,
        qualityScore: 99,
        bestOrientation: 0,
        bestOrientationLabel: "0° (Original)",
      },
      files: [
        { path: "C:\\Photos\\Nature\\forest.png", name: "forest.png", size: 3000, mtime: 1700001000000, root: "C:\\Photos" },
        { path: "C:\\Photos\\Nature\\forest_opt.webp", name: "forest_opt.webp", size: 952, mtime: 1700002000000, root: "C:\\Photos" },
      ],
    },
    {
      id: "group-3",
      type: "similar",
      classification: "near",
      similarity: 92,
      potentialSavings: 5000,
      signals: {
        dctSimilarity: 94,
        dHashSimilarity: 90,
        signalAgreement: "moderate",
        signalConflict: false,
        confidence: "medium",
        confidenceScore: 91,
        qualityScore: 92,
        bestOrientation: 90,
        bestOrientationLabel: "90° rotation",
      },
      files: [
        { path: "C:\\Photos\\Events\\party.jpg", name: "party.jpg", size: 5000, mtime: 1700003000000, root: "C:\\Photos" },
        { path: "C:\\Backup\\Old\\party_rotated.jpg", name: "party_rotated.jpg", size: 4800, mtime: 1700004000000, root: "C:\\Backup" },
      ],
    },
    {
      id: "group-4",
      type: "similar",
      classification: "possible",
      similarity: 78,
      potentialSavings: 8000,
      signals: {
        dctSimilarity: 88,
        dHashSimilarity: 68,
        signalAgreement: "conflict",
        signalConflict: true,
        confidence: "low",
        confidenceScore: 72,
        qualityScore: 78,
        qualityPenalty: 8,
      },
      files: [
        { path: "C:\\Photos\\Drafts\\sketch1.jpg", name: "sketch1.jpg", size: 8000, mtime: 1700005000000, root: "C:\\Photos" },
        { path: "C:\\Photos\\Drafts\\sketch2_crop.jpg", name: "sketch2_crop.jpg", size: 6000, mtime: 1700006000000, root: "C:\\Photos" },
      ],
    },
  ];

  // UX-01: Summary Metrics Computation (4-tier breakdown)
  it("UX-01: correctly calculates 4-tier counts and summary metrics", () => {
    const metrics = computeSummaryMetrics(sampleGroups);
    expect(metrics.totalFiles).toBe(8);
    expect(metrics.totalGroups).toBe(4);
    expect(metrics.totalSavings).toBe(1024 + 2048 + 5000 + 8000);
    expect(metrics.tierCounts.exact).toBe(1);
    expect(metrics.tierCounts.exact_visual).toBe(1);
    expect(metrics.tierCounts.near).toBe(1);
    expect(metrics.tierCounts.possible).toBe(1);
    expect(metrics.crossRootGroupsCount).toBe(2); // group-1 and group-3 span C:\Photos and C:\Backup
    expect(metrics.uniqueRoots.length).toBe(2);
    expect(metrics.uniqueRoots).toContain("C:\\Photos");
    expect(metrics.uniqueRoots).toContain("C:\\Backup");
  });

  // UX-02: Row Generation & Metadata Propagation
  it("UX-02: correctly builds ResultRow objects with tier, confidence, and signal metadata", () => {
    const rows = buildRows(sampleGroups);
    expect(rows.length).toBe(8);

    const row1 = rows.find((r) => r.path === "C:\\Photos\\2025\\img1.jpg");
    expect(row1).toBeDefined();
    expect(row1?.classification).toBe("exact");
    expect(row1?.confidence).toBe("high");
    expect(row1?.root).toBe("C:\\Photos");

    const rowRotated = rows.find((r) => r.path === "C:\\Backup\\Old\\party_rotated.jpg");
    expect(rowRotated).toBeDefined();
    expect(rowRotated?.classification).toBe("near");
    expect(rowRotated?.confidence).toBe("medium");
    expect(rowRotated?.bestOrientation).toBe(90);
    expect(rowRotated?.bestOrientationLabel).toBe("90° rotation");

    const rowConflict = rows.find((r) => r.path === "C:\\Photos\\Drafts\\sketch1.jpg");
    expect(rowConflict).toBeDefined();
    expect(rowConflict?.classification).toBe("possible");
    expect(rowConflict?.confidence).toBe("low");
    expect(rowConflict?.signalConflict).toBe(true);
    expect(rowConflict?.signalAgreement).toBe("conflict");
  });

  // UX-03: Classification Filtering
  it("UX-03: filters rows by classification tier", () => {
    const rows = buildRows(sampleGroups);
    const exactRows = filterRows(rows, { ...DEFAULT_RESULT_FILTERS, classification: "exact" });
    expect(exactRows.length).toBe(2);
    expect(exactRows.every((r) => r.classification === "exact")).toBe(true);

    const nearRows = filterRows(rows, { ...DEFAULT_RESULT_FILTERS, classification: "near" });
    expect(nearRows.length).toBe(2);
    expect(nearRows.every((r) => r.classification === "near")).toBe(true);
  });

  // UX-04: Confidence Filtering
  it("UX-04: filters rows by confidence level", () => {
    const rows = buildRows(sampleGroups);
    const highConf = filterRows(rows, { ...DEFAULT_RESULT_FILTERS, confidence: "high" });
    expect(highConf.length).toBe(4); // 2 in exact + 2 in exact_visual

    const lowConf = filterRows(rows, { ...DEFAULT_RESULT_FILTERS, confidence: "low" });
    expect(lowConf.length).toBe(2); // 2 in possible
    expect(lowConf.every((r) => r.groupId === "group-4")).toBe(true);
  });

  // UX-05: Root Folder Origin Filtering
  it("UX-05: filters rows by root directory origin", () => {
    const rows = buildRows(sampleGroups);
    const backupRows = filterRows(rows, { ...DEFAULT_RESULT_FILTERS, root: "C:\\Backup" });
    expect(backupRows.length).toBe(2);
    expect(backupRows.map((r) => r.name)).toEqual(["img1_copy.jpg", "party_rotated.jpg"]);
  });

  // UX-06: Text Search Query (filename, relativePath, root, folder)
  it("UX-06: searches rows across name, path, folder, and root", () => {
    const rows = buildRows(sampleGroups);

    // Search by file name substring
    const forest = filterRows(rows, { ...DEFAULT_RESULT_FILTERS, searchQuery: "forest" });
    expect(forest.length).toBe(2);

    // Search by folder substring
    const nature = filterRows(rows, { ...DEFAULT_RESULT_FILTERS, searchQuery: "Nature" });
    expect(nature.length).toBe(2);

    // Search by extension
    const webp = filterRows(rows, { ...DEFAULT_RESULT_FILTERS, searchQuery: "webp" });
    expect(webp.length).toBe(1);
    expect(webp[0].name).toBe("forest_opt.webp");
  });

  // UX-07: Combined Filters
  it("UX-07: combines multiple filter dimensions seamlessly", () => {
    const rows = buildRows(sampleGroups);
    const combined = filterRows(rows, {
      ...DEFAULT_RESULT_FILTERS,
      root: "C:\\Photos",
      confidence: "high",
      quick: "images",
    });
    expect(combined.length).toBe(3); // img1.jpg, forest.png, forest_opt.webp
  });

  // UX-08: Sorting by Quality Score (Desc & Asc)
  it("UX-08: sorts rows by quality / similarity score", () => {
    const rows = buildRows(sampleGroups);
    const desc = sortRows(rows, "quality_desc");
    expect(desc[0].qualityScore).toBe(100);
    expect(desc[desc.length - 1].qualityScore).toBe(78);

    const asc = sortRows(rows, "quality_asc");
    expect(asc[0].qualityScore).toBe(78);
    expect(asc[asc.length - 1].qualityScore).toBe(100);
  });

  // UX-09: Sorting by Size (Desc & Asc)
  it("UX-09: sorts rows by file size", () => {
    const rows = buildRows(sampleGroups);
    const desc = sortRows(rows, "size_desc");
    expect(desc[0].size).toBe(8000);
    expect(desc[desc.length - 1].size).toBe(952);

    const asc = sortRows(rows, "size_asc");
    expect(asc[0].size).toBe(952);
    expect(asc[asc.length - 1].size).toBe(8000);
  });

  // UX-10: Sorting by Classification Hierarchy
  it("UX-10: sorts rows in canonical classification order (exact -> exact_visual -> near -> possible)", () => {
    const rows = buildRows(sampleGroups);
    const sorted = sortRows(rows, "classification");
    const classOrder = sorted.map((r) => r.classification);
    expect(classOrder.slice(0, 2)).toEqual(["exact", "exact"]);
    expect(classOrder.slice(2, 4)).toEqual(["exact_visual", "exact_visual"]);
    expect(classOrder.slice(4, 6)).toEqual(["near", "near"]);
    expect(classOrder.slice(6, 8)).toEqual(["possible", "possible"]);
  });

  // UX-11: Signal Conflict Identification
  it("UX-11: identifies signal conflicts accurately", () => {
    expect(hasSignalConflict(sampleGroups[0].signals)).toBe(false);
    expect(hasSignalConflict(sampleGroups[1].signals)).toBe(false);
    expect(hasSignalConflict(sampleGroups[2].signals)).toBe(false);
    expect(hasSignalConflict(sampleGroups[3].signals)).toBe(true);
    expect(hasSignalConflict(null)).toBe(false);
    expect(hasSignalConflict({ signalConflict: true })).toBe(true);
    expect(hasSignalConflict({ signalAgreement: "conflict" })).toBe(true);
  });

  // UX-12: Cross-Root Pair Distribution Matrix
  it("UX-12: computes cross-root pair matrix properly", () => {
    const rows = buildRows(sampleGroups);
    const matrix = computeRootPairMatrix(rows);
    expect(matrix.length).toBeGreaterThanOrEqual(1);
    const crossPair = matrix.find((p) => p.crossRoot);
    expect(crossPair).toBeDefined();
    expect(crossPair?.count).toBe(2); // 2 cross-root groups
  });

  // UX-13: Cache Telemetry Formatting
  it("UX-13: formats visual cache telemetry nicely", () => {
    expect(formatCacheTelemetry(null)).toBe("");
    expect(formatCacheTelemetry({ cacheHits: 0, cacheMisses: 0 })).toBe("");
    expect(formatCacheTelemetry({ cacheHits: 80, cacheMisses: 20 })).toBe("80 hits / 20 misses (80% cached)");
  });

  // UX-14: Classification Badge Metadata
  it("UX-14: returns accurate badge labels, categories, and tones", () => {
    const exactBadge = getClassificationBadgeInfo("exact");
    expect(exactBadge.tone).toBe("success");
    expect(exactBadge.label).toBe("Exact");

    const visualBadge = getClassificationBadgeInfo("exact_visual");
    expect(visualBadge.tone).toBe("info");
    expect(visualBadge.label).toBe("Exact Visual");

    const nearBadge = getClassificationBadgeInfo("near");
    expect(nearBadge.tone).toBe("info");
    expect(nearBadge.label).toBe("Near Match");

    const possibleBadge = getClassificationBadgeInfo("possible");
    expect(possibleBadge.tone).toBe("warning");
    expect(possibleBadge.label).toBe("Possible");
  });
});
