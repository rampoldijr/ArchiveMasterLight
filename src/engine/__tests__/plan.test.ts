import { describe, it, expect } from "vitest";
import { buildArchivePlan, organizeByUsesDate } from "../plan";
import type { FileRecord, PlanOptions } from "../types";

function makeFile(overrides: Partial<FileRecord> = {}): FileRecord {
  return {
    id: 1,
    name: "file.jpg",
    type: "image",
    size: "1 MB",
    sizeBytes: 1024 ** 2,
    date: "2024-03-15",
    path: "/a/file.jpg",
    category: "Photos",
    extension: ".jpg",
    ...overrides,
  };
}

const DEFAULT_OPTIONS: PlanOptions = {
  organizeBy: "year-month-day",
  dateSource: "modified",
  safetyMargin: 0,
  neverSplitDay: false,
};

describe("buildArchivePlan", () => {
  it("distributes files across discs by capacity", () => {
    const files = Array.from({ length: 10 }, (_, i) =>
      makeFile({ id: i + 1, name: `file${i}.jpg`, sizeBytes: 100 * 1024 ** 2 })
    );
    const plan = buildArchivePlan({
      files,
      profileKey: "custom",
      profileSizeGb: 0.25,
      options: DEFAULT_OPTIONS,
    });
    expect(plan.discs.length).toBeGreaterThan(1);
    plan.discs.forEach((disc) => {
      expect(disc.totalBytes).toBeLessThanOrEqual(plan.effectiveCapacityBytes);
    });
  });

  it("groups files by year", () => {
    const files = [
      makeFile({ id: 1, name: "a.jpg", date: "2023-12-01" }),
      makeFile({ id: 2, name: "b.jpg", date: "2024-01-01" }),
      makeFile({ id: 3, name: "c.jpg", date: "2024-02-01" }),
    ];
    const plan = buildArchivePlan({
      files,
      profileKey: "bluray-25",
      profileSizeGb: 25,
      options: { ...DEFAULT_OPTIONS, organizeBy: "year" },
    });
    expect(plan.totalFiles).toBe(3);
    expect(plan.discs.length).toBe(1);
    const firstFile = plan.discs[0].files[0];
    expect(firstFile.destPath).toMatch(/^\d{4}\//);
  });

  it("respects duplicateCount input", () => {
    const files = [
      makeFile({ id: 1, name: "a.jpg", path: "/a/a.jpg" }),
      makeFile({ id: 2, name: "a.jpg", path: "/b/a.jpg" }),
    ];
    const plan = buildArchivePlan({
      files,
      profileKey: "bluray-25",
      profileSizeGb: 25,
      options: DEFAULT_OPTIONS,
      duplicateCount: 1,
    });
    expect(plan.duplicateCount).toBe(1);
    expect(plan.totalFiles).toBe(2);
  });

  it("preserves original structure", () => {
    const files = [makeFile({ id: 1, name: "a.jpg", path: "/photos/2024/a.jpg" })];
    const plan = buildArchivePlan({
      files,
      profileKey: "bluray-25",
      profileSizeGb: 25,
      options: { ...DEFAULT_OPTIONS, organizeBy: "original" },
    });
    expect(plan.discs[0].files[0].destPath).toBe("/photos/2024/a.jpg");
  });

  it("disambiguates duplicate destination paths from shared relative layouts", () => {
    const files = [
      makeFile({ id: 1, name: "file-x.txt", path: "/srcA/sub/file-x.txt" }),
      makeFile({ id: 2, name: "file-x.txt", path: "/srcB/sub/file-x.txt" }),
      makeFile({ id: 3, name: "top.txt", path: "/srcA/top.txt" }),
    ];
    const plan = buildArchivePlan({
      files,
      profileKey: "bluray-25",
      profileSizeGb: 25,
      options: {
        ...DEFAULT_OPTIONS,
        organizeBy: "original",
        sourceRoots: ["/srcA", "/srcB"],
      },
    });
    const dests = plan.discs.flatMap((d) => d.files.map((f) => f.destPath));
    expect(new Set(dests).size).toBe(dests.length);
    expect(dests).toContain("sub/file-x.txt");
    expect(dests).toContain("sub/file-x (2).txt");

    // Deterministic across replans.
    const plan2 = buildArchivePlan({
      files,
      profileKey: "bluray-25",
      profileSizeGb: 25,
      options: {
        ...DEFAULT_OPTIONS,
        organizeBy: "original",
        sourceRoots: ["/srcA", "/srcB"],
      },
    });
    expect(plan2.discs.flatMap((d) => d.files.map((f) => f.destPath))).toEqual(dests);
  });

  it("supports TB custom capacity", () => {
    const files = [makeFile({ id: 1, name: "a.jpg", sizeBytes: 1024 ** 3 })];
    const plan = buildArchivePlan({
      files,
      profileKey: "custom",
      profileSizeGb: 0,
      options: { ...DEFAULT_OPTIONS, customSize: 2, customSizeUnit: "TB", safetyMargin: 0 },
    });
    expect(plan.effectiveCapacityGb).toBe(2048);
    expect(plan.rawCapacityGb).toBe(2048);
    expect(plan.effectiveCapacityBytes).toBe(2 * 1024 ** 4);
  });

  it("filters files by custom extensions", () => {
    const files = [
      makeFile({ id: 1, name: "a.jpg", extension: ".jpg" }),
      makeFile({ id: 2, name: "b.mp4", extension: ".mp4" }),
      makeFile({ id: 3, name: "c.pdf", extension: ".pdf" }),
    ];
    const plan = buildArchivePlan({
      files,
      profileKey: "bluray-25",
      profileSizeGb: 25,
      options: {
        ...DEFAULT_OPTIONS,
        organizeBy: "custom-extensions",
        customExtensions: [".jpg", ".mp4"],
      },
    });
    expect(plan.totalFiles).toBe(2);
    expect(plan.excludedCount).toBe(1);
    const names = plan.discs[0].files.map((f) => f.name).sort();
    expect(names).toEqual(["a.jpg", "b.mp4"]);
  });

  it("allocates files to exactly N discs when capacity requires it", () => {
    const files = Array.from({ length: 15 }, (_, i) =>
      makeFile({
        id: i + 1,
        name: `file-${String(i + 1).padStart(2, "0")}.txt`,
        path: `/src/file-${String(i + 1).padStart(2, "0")}.txt`,
        sizeBytes: 25 * 1024 * 1024,
      })
    );
    const plan = buildArchivePlan({
      files,
      profileKey: "custom",
      profileSizeGb: 0,
      options: { ...DEFAULT_OPTIONS, organizeBy: "original", customSize: 100, customSizeUnit: "MB" },
    });
    expect(plan.discs.length).toBeGreaterThanOrEqual(3);
    const ids = plan.discs.map((d) => d.id);
    const labels = plan.discs.map((d) => d.label);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(labels);
    let total = 0;
    for (const disc of plan.discs) {
      total += disc.files.length;
      expect(disc.totalBytes).toBeLessThanOrEqual(plan.effectiveCapacityBytes);
    }
    expect(total).toBe(files.length);
  });
});

describe("organizeByUsesDate", () => {
  it("returns true for date-based modes", () => {
    expect(organizeByUsesDate("year")).toBe(true);
    expect(organizeByUsesDate("year-month")).toBe(true);
    expect(organizeByUsesDate("year-month-day")).toBe(true);
    expect(organizeByUsesDate("category-year")).toBe(true);
  });

  it("returns false for non-date modes", () => {
    expect(organizeByUsesDate("original")).toBe(false);
    expect(organizeByUsesDate("extension")).toBe(false);
    expect(organizeByUsesDate("category")).toBe(false);
  });
});
