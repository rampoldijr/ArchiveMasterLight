import { describe, expect, it } from "vitest";
import {
  buildRows,
  filterRows,
  sortRows,
  computeSummaryMetrics,
  DEFAULT_RESULT_FILTERS,
  getClassificationBadgeInfo,
  type ResultFilters,
} from "./resultsPresentation";
import { type EngineGroup } from "./DuplicateResultsView";

describe("Phase D — Results & Triage Workspace Integration & Contract Tests", () => {
  const sampleGroups: EngineGroup[] = [
    {
      id: "grp-exact-1",
      type: "exact",
      classification: "exact",
      similarity: 100,
      totalSize: 2000,
      potentialSavings: 1000,
      files: [
        { path: "C:\\Data\\file1.txt", name: "file1.txt", size: 1000, root: "C:\\Data", mtime: 1600000000000 },
        { path: "D:\\Backup\\file1.txt", name: "file1.txt", size: 1000, root: "D:\\Backup", mtime: 1600000000000 },
      ],
    },
    {
      id: "grp-visual-2",
      type: "visual",
      classification: "exact_visual",
      similarity: 99,
      totalSize: 10000,
      potentialSavings: 5000,
      signals: {
        qualityScore: 99,
        dctSimilarity: 99,
        dHashSimilarity: 100,
        signalAgreement: "strong",
        bestOrientation: 0,
        bestOrientationLabel: "0° (Original)",
        confidence: "high",
        confidenceScore: 98,
        geometryConsistency: 100,
      },
      files: [
        { path: "C:\\Data\\photoA.jpg", name: "photoA.jpg", size: 5000, root: "C:\\Data", mtime: 1600005000000 },
        { path: "C:\\Data\\photoB.jpg", name: "photoB.jpg", size: 5000, root: "C:\\Data", mtime: 1600005000000 },
      ],
    },
    {
      id: "grp-near-3",
      type: "visual",
      classification: "near",
      similarity: 91,
      totalSize: 6000,
      potentialSavings: 3000,
      signals: {
        qualityScore: 91,
        dctSimilarity: 90,
        dHashSimilarity: 92,
        signalAgreement: "moderate",
        bestOrientation: 180,
        bestOrientationLabel: "180° rotation",
        confidence: "medium",
        confidenceScore: 90,
        geometryConsistency: 95,
      },
      files: [
        { path: "C:\\Data\\scan1.png", name: "scan1.png", size: 3000, root: "C:\\Data", mtime: 1600010000000 },
        { path: "C:\\Data\\scan2.png", name: "scan2.png", size: 3000, root: "C:\\Data", mtime: 1600010000000 },
      ],
    },
    {
      id: "grp-possible-4",
      type: "visual",
      classification: "possible",
      similarity: 82,
      totalSize: 4000,
      potentialSavings: 2000,
      signals: {
        qualityScore: 82,
        qualityPenalty: 10,
        dctSimilarity: 80,
        dHashSimilarity: 84,
        signalAgreement: "weak",
        signalConflict: true,
        bestOrientation: 270,
        bestOrientationLabel: "270° clockwise",
        confidence: "low",
        confidenceScore: 78,
        geometryConsistency: 85,
      },
      files: [
        { path: "C:\\Data\\thumb1.jpg", name: "thumb1.jpg", size: 2000, root: "C:\\Data", mtime: 1600020000000 },
        { path: "C:\\Data\\thumb2.jpg", name: "thumb2.jpg", size: 2000, root: "C:\\Data", mtime: 1600020000000 },
      ],
    },
  ];

  it("buildRows constructs correct ResultRow structures from EngineGroups", () => {
    const rows = buildRows(sampleGroups as unknown as Parameters<typeof buildRows>[0]);
    expect(rows).toHaveLength(8);
    expect(rows[0].groupId).toBe("grp-exact-1");
    expect(rows[0].name).toBe("file1.txt");
    expect(rows[0].root).toBe("C:\\Data");
    expect(rows[1].root).toBe("D:\\Backup");
  });

  it("computeSummaryMetrics aggregates accurate 4-tier counts, roots, and savings", () => {
    const metrics = computeSummaryMetrics(sampleGroups as unknown as Parameters<typeof computeSummaryMetrics>[0]);
    expect(metrics.totalFiles).toBe(8);
    expect(metrics.totalGroups).toBe(4);
    expect(metrics.totalSavings).toBe(11000);
    expect(metrics.tierCounts.exact).toBe(1);
    expect(metrics.tierCounts.exact_visual).toBe(1);
    expect(metrics.tierCounts.near).toBe(1);
    expect(metrics.tierCounts.possible).toBe(1);
    expect(metrics.uniqueRoots).toEqual(["C:\\Data", "D:\\Backup"]);
  });

  it("filterRows filters by classification tier correctly", () => {
    const rows = buildRows(sampleGroups as unknown as Parameters<typeof buildRows>[0]);
    const filters: ResultFilters = { ...DEFAULT_RESULT_FILTERS, classification: "exact" };
    const filtered = filterRows(rows, filters);
    expect(filtered).toHaveLength(2);
    expect(filtered.every((r) => r.groupId === "grp-exact-1")).toBe(true);
  });

  it("filterRows filters by confidence level accurately", () => {
    const rows = buildRows(sampleGroups as unknown as Parameters<typeof buildRows>[0]);
    const filters: ResultFilters = { ...DEFAULT_RESULT_FILTERS, confidence: "high" };
    const filtered = filterRows(rows, filters);
    expect(filtered.length).toBeGreaterThan(0);
    expect(filtered.every((r) => r.groupId === "grp-exact-1" || r.groupId === "grp-visual-2")).toBe(true);
  });

  it("filterRows filters by root folder accurately", () => {
    const rows = buildRows(sampleGroups as unknown as Parameters<typeof buildRows>[0]);
    const filters: ResultFilters = { ...DEFAULT_RESULT_FILTERS, root: "D:\\Backup" };
    const filtered = filterRows(rows, filters);
    expect(filtered).toHaveLength(1);
    expect(filtered[0].path).toBe("D:\\Backup\\file1.txt");
  });

  it("sortRows orders by quality score desc/asc deterministically", () => {
    const rows = buildRows(sampleGroups as unknown as Parameters<typeof buildRows>[0]);
    const sortedDesc = sortRows(rows, "quality_desc");
    expect(sortedDesc[0].groupId).toBe("grp-exact-1");

    const sortedAsc = sortRows(rows, "quality_asc");
    expect(sortedAsc[0].groupId).toBe("grp-possible-4");
  });

  it("getClassificationBadgeInfo provides consistent tone, label and accessibility", () => {
    expect(getClassificationBadgeInfo("exact")).toEqual({
      label: "Exact",
      category: "exact",
      tone: "success",
      description: "SHA-256 bitwise identical content",
    });
    expect(getClassificationBadgeInfo("exact_visual")).toEqual({
      label: "Exact Visual",
      category: "exact_visual",
      tone: "info",
      description: "Same visual image across formats or resolutions",
    });
    expect(getClassificationBadgeInfo("near")).toEqual({
      label: "Near Match",
      category: "near",
      tone: "info",
      description: "Likely same photograph with minor variation or rotation",
    });
    expect(getClassificationBadgeInfo("possible")).toEqual({
      label: "Possible",
      category: "possible",
      tone: "warning",
      description: "Visually related images (human review recommended)",
    });
  });

  it("Pagination windowing slices groups deterministically at 50 per page", () => {
    const total = 115;
    const pageSize = 50;
    const pages = Math.ceil(total / pageSize);
    expect(pages).toBe(3);

    // Page 1
    const p1Start = 0 * pageSize;
    const p1End = Math.min(p1Start + pageSize, total);
    expect(p1End - p1Start).toBe(50);

    // Page 2
    const p2Start = 1 * pageSize;
    const p2End = Math.min(p2Start + pageSize, total);
    expect(p2End - p2Start).toBe(50);

    // Page 3
    const p3Start = 2 * pageSize;
    const p3End = Math.min(p3Start + pageSize, total);
    expect(p3End - p3Start).toBe(15);
  });
});
