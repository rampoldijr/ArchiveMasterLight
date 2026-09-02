import { describe, it, expect } from "vitest";
import { buildReportJson, buildReportCsv } from "./duplicateReport";
import type { ReportResult, ReportOptions } from "./duplicateReport";

const opts: ReportOptions = { recursive: true, minSize: 0, maxSize: 0 };

function sampleResult(overrides: Partial<ReportResult> = {}): ReportResult {
  return {
    ok: true,
    status: "success",
    cancelled: false,
    hasErrors: false,
    totalFiles: 3,
    groups: [
      {
        id: "exact_0",
        type: "exact",
        classification: "exact",
        similarity: 100,
        files: [
          { path: "C:\\Data\\A.txt", name: "A.txt", size: 100, sha256: "aa11" },
          { path: "C:\\Data\\copy, & more\\A (2).txt", name: "A (2).txt", size: 100, sha256: "aa11" },
        ],
        totalSize: 200,
        potentialSavings: 100,
        recommendedIdx: 0,
      },
    ],
    errors: [],
    cacheHits: 1,
    cacheMisses: 2,
    hashOperations: 2,
    ...overrides,
  };
}

describe("duplicateReport JSON", () => {
  it("produces a stable, machine-readable structure", () => {
    const r = buildReportJson(sampleResult(), ["C:\\Data"], opts);
    expect(r.reportType).toBe("duplicate-analysis");
    expect(r.version).toBeTruthy();
    expect(r.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(r.status).toBe("success");
    expect(r.sources).toEqual(["C:\\Data"]);
    expect(r.options).toEqual(opts);
  });

  it("summarises exact/near/possible and savings correctly", () => {
    const r = buildReportJson(sampleResult(), ["C:\\Data"], opts);
    expect(r.summary).toMatchObject({
      totalFiles: 3,
      duplicateGroups: 1,
      exactGroups: 1,
      nearGroups: 0,
      possibleGroups: 0,
      totalDuplicateFiles: 2,
      potentialSavings: 100,
      errors: 0,
      cacheHits: 1,
      cacheMisses: 2,
      hashOperations: 2,
    });
  });

  it("carries group + file details incl. optional fields only when present", () => {
    const r = buildReportJson(sampleResult(), [], opts);
    const g = r.groups[0];
    expect(g.groupNumber).toBe(1);
    expect(g.classification).toBe("exact");
    expect(g.fileCount).toBe(2);
    expect(g.files[0]).toMatchObject({ path: "C:\\Data\\A.txt", name: "A.txt", size: 100, sha256: "aa11" });
    // optional fields (mtime/extension) omitted when absent
    expect(g.files[0].mtime).toBeUndefined();
    expect(g.files[0].extension).toBeUndefined();
  });

  it("marks cancelled and partial statuses and reports errors", () => {
    const cancelled = buildReportJson(sampleResult({ status: "cancelled", cancelled: true }), [], opts);
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.cancelled).toBe(true);
    const partial = buildReportJson(sampleResult({
      status: "partial", hasErrors: true,
      errors: [{ path: "C:\\x.txt", error: "Cannot read file" }],
    }), [], opts);
    expect(partial.status).toBe("partial");
    expect(partial.hasErrors).toBe(true);
    expect(partial.errors).toEqual([{ path: "C:\\x.txt", error: "Cannot read file" }]);
    expect(partial.summary.errors).toBe(1);
  });

  it("handles an empty result (no groups) without fabricating values", () => {
    const r = buildReportJson(sampleResult({ groups: [], totalFiles: 0 }), [], opts);
    expect(r.summary.duplicateGroups).toBe(0);
    expect(r.summary.potentialSavings).toBe(0);
    expect(r.groups).toEqual([]);
  });
});

describe("duplicateReport CSV", () => {
  it("emits a header + one row per duplicate file", () => {
    const csv = buildReportCsv(sampleResult());
    const lines = csv.replace(/^\uFEFF/, "").trim().split(/\r\n/);
    expect(lines[0]).toBe("Group,Classification,Filename,Full Path,Size,SHA-256,Group Savings");
    expect(lines.length).toBe(3); // header + 2 files
    expect(lines[1]).toContain("1,exact,A.txt,");
    expect(lines[1]).toContain("100");
    expect(lines[1]).toContain("aa11");
  });

  it("escapes commas, quotes and newlines and preserves Windows paths", () => {
    const csv = buildReportCsv(sampleResult());
    // The second file's path contains a comma -> must be quoted.
    expect(csv).toContain('"C:\\Data\\copy, & more\\A (2).txt"');
  });

  it("starts with a UTF-8 BOM for Excel/Unicode", () => {
    const csv = buildReportCsv(sampleResult());
    expect(csv.charCodeAt(0)).toBe(0xFEFF);
  });

  it("escapes embedded quotes", () => {
    const csv = buildReportCsv(sampleResult({
      groups: [{ type: "exact", files: [{ path: 'C:\\a"b.txt', name: 'a"b.txt', size: 1 }] }],
    }));
    expect(csv).toContain('"C:\\a""b.txt"');
  });

  it("marks classification per group (near/possible)", () => {
    const csv = buildReportCsv(sampleResult({
      groups: [
        { type: "similar", classification: "near", similarity: 96, files: [{ path: "C:\\i1.jpg", name: "i1.jpg", size: 5 }] },
        { type: "similar", classification: "possible", similarity: 88, files: [{ path: "C:\\i2.jpg", name: "i2.jpg", size: 6 }] },
      ],
    }));
    expect(csv).toContain("1,near,i1.jpg");
    expect(csv).toContain("2,possible,i2.jpg");
  });
});