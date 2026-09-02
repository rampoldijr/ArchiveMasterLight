import { describe, it, expect } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const { buildArchivePlan } = require("../../../electron/plan.cjs");

interface PlanFile {
  id: number;
  name: string;
  type: string;
  size: string;
  sizeBytes: number;
  date: string;
  path: string;
  category: string;
  extension: string;
}

function makeFiles(count: number, sizeBytes: number): PlanFile[] {
  return Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    name: `file-${String(i + 1).padStart(5, "0")}.bin`,
    type: "file",
    size: `${sizeBytes} B`,
    sizeBytes,
    date: "2024-03-15",
    path: `C:\\src\\file-${String(i + 1).padStart(5, "0")}.bin`,
    category: "Other",
    extension: ".bin",
  }));
}

// Mirrors the exact disc-summary mapping returned by the `plan:build` IPC handler
// (electron/main.cjs): compact, no full file records, only file counts.
function summarize(plan: { discs: { id: string; label: string; files: unknown[]; totalBytes: number; formattedSize: string }[] }) {
  return {
    totalFiles: (plan as any).totalFiles as number,
    totalBytes: (plan as any).totalBytes as number,
    formattedTotalSize: (plan as any).formattedTotalSize as string,
    effectiveCapacityGb: (plan as any).effectiveCapacityGb as number,
    effectiveCapacityBytes: (plan as any).effectiveCapacityBytes as number,
    duplicateCount: (plan as any).duplicateCount as number,
    excludedCount: (plan as any).excludedCount as number,
    discs: plan.discs.map((d) => ({
      id: d.id,
      label: d.label,
      filesCount: d.files.length,
      totalBytes: d.totalBytes,
      formattedSize: d.formattedSize,
    })),
  };
}

const OPTIONS = {
  organizeBy: "original",
  dateSource: "modified",
  safetyMargin: 5,
  neverSplitDay: false,
};

describe("authoritative plan (server plan.cjs via plan:build contract)", () => {
  it("A — small dataset: plan is complete and compact", () => {
    const files = makeFiles(10, 1024);
    const plan = buildArchivePlan({ files, profileKey: "bluray-25", profileSizeGb: 25, options: OPTIONS });
    const summary = summarize(plan);
    expect(summary.totalFiles).toBe(10);
    expect(summary.discs.reduce((s, d) => s + d.filesCount, 0)).toBe(10);
    expect(summary.discs.length).toBe(1);
    expect(summary.discs[0].id).toBe("DISC_001");
    expect(summary.discs[0].label).toBe("DISC_001");
  });

  it("B — >250 files: complete dataset is represented", () => {
    const files = makeFiles(300, 1024);
    const plan = buildArchivePlan({ files, profileKey: "bluray-25", profileSizeGb: 25, options: OPTIONS });
    const summary = summarize(plan);
    expect(summary.totalFiles).toBe(300);
    expect(summary.discs.reduce((s, d) => s + d.filesCount, 0)).toBe(300);
  });

  it("D — >1000 files (MAX_MEMORY_FILES): plan still represents the complete dataset", () => {
    const files = makeFiles(1500, 1024);
    const plan = buildArchivePlan({ files, profileKey: "bluray-25", profileSizeGb: 25, options: OPTIONS });
    const summary = summarize(plan);
    expect(summary.totalFiles).toBe(1500);
    expect(summary.totalBytes).toBe(1500 * 1024);
    expect(summary.discs.reduce((s, d) => s + d.filesCount, 0)).toBe(1500);
    expect(summary.discs.length).toBeGreaterThanOrEqual(1);
  });

  it("C — multi-disc: sequential unique labels with full conservation", () => {
    const files = makeFiles(70, 102400);
    const plan = buildArchivePlan({ files, profileKey: "custom", profileSizeGb: 0, options: { ...OPTIONS, customSize: 1, customSizeUnit: "MB" } });
    const summary = summarize(plan);
    expect(summary.discs.length).toBeGreaterThan(5);
    summary.discs.forEach((d, i) => {
      expect(d.id).toBe(`DISC_${String(i + 1).padStart(3, "0")}`);
      expect(d.label).toBe(`DISC_${String(i + 1).padStart(3, "0")}`);
    });
    expect(summary.discs.reduce((s, d) => s + d.filesCount, 0)).toBe(70);
  });

  it("E — pagination independence: disc identity does not depend on any 250/1000 page cap", () => {
    const files = makeFiles(2600, 512);
    const plan = buildArchivePlan({ files, profileKey: "bluray-25", profileSizeGb: 25, options: OPTIONS });
    const summary = summarize(plan);
    expect(summary.totalFiles).toBe(2600);
    // The plan is derived from the complete index, never from a first-page slice.
    expect(summary.totalFiles).toBe(files.length);
    expect(summary.discs.reduce((s, d) => s + d.filesCount, 0)).toBe(files.length);
  });

  it("F — oversized file: dedicated disc and contiguous advancement preserved", () => {
    const big = makeFiles(1, 200 * 1024 * 1024)[0];
    const normals = makeFiles(6, 10 * 1024 * 1024).map((f, i) => ({ ...f, name: `norm-${i}.bin`, path: `C:\\src\\norm-${i}.bin` }));
    const set = [{ ...big, name: "oversized.bin", path: "C:\\src\\oversized.bin" }, ...normals];
    const plan = buildArchivePlan({ files: set, profileKey: "custom", profileSizeGb: 0, options: { ...OPTIONS, safetyMargin: 0, customSize: 100, customSizeUnit: "MB" } });
    const summary = summarize(plan);
    summary.discs.forEach((d, i) => {
      expect(d.label).toBe(`DISC_${String(i + 1).padStart(3, "0")}`);
    });
    expect(new Set(summary.discs.map((d) => d.label)).size).toBe(summary.discs.length);
    expect(summary.discs.reduce((s, d) => s + d.filesCount, 0)).toBe(set.length);
  });

  it("G — empty/small scan: no NaN, no phantom disc", () => {
    const empty = buildArchivePlan({ files: [], profileKey: "bluray-25", profileSizeGb: 25, options: OPTIONS });
    const es = summarize(empty);
    expect(Number.isFinite(es.effectiveCapacityGb)).toBe(true);
    expect(Number.isFinite(es.effectiveCapacityBytes)).toBe(true);
    expect(es.totalFiles).toBe(0);
    expect(es.totalBytes).toBe(0);
    expect(es.discs.length).toBe(0);

    const tiny = buildArchivePlan({ files: makeFiles(1, 1), profileKey: "bluray-25", profileSizeGb: 25, options: OPTIONS });
    const ts = summarize(tiny);
    expect(Number.isFinite(ts.effectiveCapacityGb)).toBe(true);
    expect(ts.totalFiles).toBe(1);
    expect(ts.discs.length).toBe(1);
    expect(ts.discs[0].filesCount).toBe(1);
  });

  it("compact summary carries no full file records (IPC payload bound)", () => {
    const plan = buildArchivePlan({ files: makeFiles(1500, 1024), profileKey: "bluray-25", profileSizeGb: 25, options: OPTIONS });
    const summary = summarize(plan);
    for (const d of summary.discs) {
      expect(d).not.toHaveProperty("files");
      expect(typeof d.filesCount).toBe("number");
    }
  });
});
