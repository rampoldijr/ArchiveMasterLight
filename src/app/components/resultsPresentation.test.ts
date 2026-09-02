// MB42 — presentation helpers (pure). Filters/sort/group never touch the result
// data; selection (path-based) is preserved independently.
import { describe, expect, it } from "vitest";
import {
  buildRows, filterRows, sortRows, groupRows, duplicateGroupBuckets,
  DEFAULT_RESULT_FILTERS, fileTypeToIconType,
} from "./resultsPresentation";

const groups = [
  { id: "g1", type: "exact", classification: "exact", files: [
    { path: "C:\\Photos\\a.jpg", name: "a.jpg", size: 100, mtime: 1700000000000, birthtime: 1600000000000 },
    { path: "C:\\Photos\\a - Copy.jpg", name: "a - Copy.jpg", size: 100, mtime: 1700000000000 },
    { path: "C:\\Docs\\b.txt", name: "b.txt", size: 50, mtime: 1710000000000 },
  ] },
  { id: "g2", type: "similar", similarity: 70, files: [
    { path: "D:\\v\\c.mp4", name: "c.mp4", size: 2000, mtime: 1720000000000 },
  ] },
];

const rows = buildRows(groups);

describe("buildRows", () => {
  it("derives folder, drive, group, classification, fileType, dates", () => {
    const a = rows.find((r) => r.path === "C:\\Photos\\a.jpg")!;
    expect(a.folder).toBe("C:\\Photos");
    expect(a.drive).toBe("C:");
    expect(a.groupId).toBe("g1");
    expect(a.classification).toBe("exact");
    expect(a.fileType).toBe("image");
    expect(a.created).toBe(1600000000000);
    expect(a.modified).toBe(1700000000000);
    const c = rows.find((r) => r.path === "D:\\v\\c.mp4")!;
    expect(c.drive).toBe("D:");
    expect(c.classification).toBe("possible"); // similarity 70 < 95
  });

  it("missing metadata does not crash (empty groups)", () => {
    expect(buildRows([])).toEqual([]);
    const r = buildRows([{ id: "x", files: [{ path: "C:\\a" }] }]);
    expect(r[0].name).toBe("a");
    expect(r[0].fileType).toBe("file");
  });
});

describe("filterRows", () => {
  it("quick filter images keeps only image rows", () => {
    const f = { ...DEFAULT_RESULT_FILTERS, quick: "images" as const };
    expect(filterRows(rows, f).map((r) => r.name)).toEqual(["a.jpg", "a - Copy.jpg"]);
  });

  it("quick filter documents includes doc/pdf/sheet", () => {
    const f = { ...DEFAULT_RESULT_FILTERS, quick: "documents" as const };
    expect(filterRows(rows, f).map((r) => r.name)).toEqual(["b.txt"]);
  });

  it("quick filter custom extensions uses the canonical ext set", () => {
    const f = { ...DEFAULT_RESULT_FILTERS, quick: "custom" as const, customExtensions: ["txt"] };
    expect(filterRows(rows, f).map((r) => r.name)).toEqual(["b.txt"]);
  });

  it("MB43 quick filter ignored items shows only rows on the Ignore List (no re-analysis)", () => {
    const f = { ...DEFAULT_RESULT_FILTERS, quick: "ignored" as const, ignoredPaths: new Set<string>(["C:\\PHOTOS\\A.JPG".toLowerCase()]) };
    expect(filterRows(rows, f).map((r) => r.name)).toEqual(["a.jpg"]);
    const none = { ...DEFAULT_RESULT_FILTERS, quick: "ignored" as const, ignoredPaths: new Set<string>() };
    expect(filterRows(rows, none)).toEqual([]);
  });

  it("classification filter", () => {
    const f = { ...DEFAULT_RESULT_FILTERS, classification: "exact" };
    expect(filterRows(rows, f).length).toBe(3);
  });

  it("size bounds are inclusive", () => {
    const f = { ...DEFAULT_RESULT_FILTERS, minSize: 50, maxSize: 100 };
    expect(filterRows(rows, f).length).toBe(3); // 50,100,100
  });

  it("date bounds on modified (inclusive)", () => {
    const f = { ...DEFAULT_RESULT_FILTERS, startDate: "2023-11-15", endDate: "2023-11-15" };
    expect(filterRows(rows, f).length).toBe(0); // no rows on that date
    const f2 = { ...DEFAULT_RESULT_FILTERS, startDate: "2023-11-14", endDate: "2023-11-16" };
    // a.jpg modified 1700000000000 = 2023-11-14 (approx) → included
    expect(filterRows(rows, f2).some((r) => r.name === "a.jpg")).toBe(true);
  });

  it("all filters off → all rows", () => {
    expect(filterRows(rows, DEFAULT_RESULT_FILTERS).length).toBe(4);
  });
});

describe("sortRows", () => {
  it("name / size / date / type / group are deterministic and stable", () => {
    expect(sortRows(rows, "name").map((r) => r.name).join(",")).toBe("a - Copy.jpg,a.jpg,b.txt,c.mp4");
    expect(sortRows(rows, "size").map((r) => r.name)).toEqual(["b.txt", "a - Copy.jpg", "a.jpg", "c.mp4"]);
    expect(sortRows(rows, "type")[0].fileType.localeCompare(sortRows(rows, "type")[1].fileType)).toBeLessThanOrEqual(0);
    expect(sortRows(rows, "group").map((r) => r.groupId).join(",")).toBe("g1,g1,g1,g2");
  });
});

describe("groupRows / duplicateGroupBuckets", () => {
  it("group by duplicate group preserves engine group order", () => {
    const buckets = duplicateGroupBuckets(rows);
    expect(buckets.map((b) => b.key)).toEqual(["g1", "g2"]);
    expect(buckets[0].rows.map((r) => r.name)).toEqual(["a - Copy.jpg", "a.jpg", "b.txt"]);
  });

  it("group by folder / type / date buckets visually only", () => {
    expect(groupRows(rows, "folder").map((b) => b.key).sort()).toEqual(["C:\\Docs", "C:\\Photos", "D:\\v"].sort());
    expect(groupRows(rows, "type").some((b) => b.key === "image")).toBe(true);
    expect(groupRows(rows, "date").every((b) => b.label.length >= 4)).toBe(true);
  });
});

describe("fileTypeToIconType", () => {
  it("maps canonical types to icon types", () => {
    expect(fileTypeToIconType("image")).toBe("image");
    expect(fileTypeToIconType("doc")).toBe("document");
    expect(fileTypeToIconType("pdf")).toBe("document");
    expect(fileTypeToIconType("sheet")).toBe("document");
    expect(fileTypeToIconType("archive")).toBe("archive");
    expect(fileTypeToIconType("file")).toBe("file");
  });
});