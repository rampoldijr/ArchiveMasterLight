import { describe, it, expect } from "vitest";
import { buildArchivePlan } from "../plan";

function mkFile(name: string, ext: string, type: string, size = 1000) {
  return { id: 1, name, type, size: `${size} B`, sizeBytes: size, date: "2024-01-15", createdAt: "2024-01-15", modifiedAt: "2024-01-15", path: `C:/src/${name}`, category: type, extension: ext, sha256: "abc" } as never;
}

function planWith(files: unknown[], customExtensions?: string[]) {
  return buildArchivePlan({
    files: files as never[],
    profileKey: "custom",
    profileSizeGb: 25,
    options: { organizeBy: "year-month-day" as never, dateSource: "modified" as never, safetyMargin: 5, neverSplitDay: true, customExtensions, sourceRoots: ["C:/src"], customSize: 25, customSizeUnit: "GB" as never },
  });
}

describe("catalog scope — All Files vs Custom Extensions (14.2.1 BLOCK A)", () => {
  const allTypes = [
    mkFile("photo.jpg", "jpg", "image"),
    mkFile("photo.heic", "heic", "image"),
    mkFile("doc.pdf", "pdf", "document"),
    mkFile("video.mp4", "mp4", "video"),
    mkFile("notes.txt", "txt", "document"),
    mkFile("app.exe", "exe", "executable"),
    mkFile("archive.zip", "zip", "archive"),
    mkFile("noext", "", "file"),
    mkFile("unknown.xyz", "xyz", "file"),
    mkFile("script.js", "js", "document"),
  ];

  it("All Files (customExtensions undefined) catalogs every file", () => {
    const plan = planWith(allTypes, undefined);
    expect(plan.totalFiles).toBe(allTypes.length);
    expect(plan.excludedCount).toBe(0);
    expect(plan.discs[0].files).toHaveLength(allTypes.length);
  });

  it("All Files catalogs image", () => {
    const plan = planWith([mkFile("a.jpg","jpg","image")], undefined);
    expect(plan.totalFiles).toBe(1);
  });

  it("All Files catalogs HEIC", () => {
    const plan = planWith([mkFile("a.heic","heic","image")], undefined);
    expect(plan.totalFiles).toBe(1);
  });

  it("All Files catalogs PDF", () => {
    const plan = planWith([mkFile("a.pdf","pdf","document")], undefined);
    expect(plan.totalFiles).toBe(1);
  });

  it("All Files catalogs video", () => {
    const plan = planWith([mkFile("a.mp4","mp4","video")], undefined);
    expect(plan.totalFiles).toBe(1);
  });

  it("All Files catalogs text/document", () => {
    const plan = planWith([mkFile("a.txt","txt","document")], undefined);
    expect(plan.totalFiles).toBe(1);
  });

  it("All Files catalogs executable/binary", () => {
    const plan = planWith([mkFile("a.exe","exe","executable"), mkFile("b.bin","bin","file")], undefined);
    expect(plan.totalFiles).toBe(2);
  });

  it("All Files catalogs extensionless and unknown", () => {
    const plan = planWith([mkFile("noext","","file"), mkFile("u.xyz","xyz","file")], undefined);
    expect(plan.totalFiles).toBe(2);
  });

  it("All Files does not exclude files without thumbnails", () => {
    const plan = planWith([mkFile("a.exe","exe","executable")], undefined);
    expect(plan.estimatedThumbnailBytes).toBe(0);
    expect(plan.totalFiles).toBe(1);
  });

  it("Preview unavailable does NOT remove catalog entry", () => {
    // exe has no thumbnail, but must still be cataloged
    const plan = planWith([mkFile("a.exe","exe","executable")], undefined);
    const hasExe = plan.discs[0].files.some(f=>f.name==="a.exe");
    expect(hasExe).toBe(true);
  });

  it("Custom Extensions filters correctly (only selected)", () => {
    const plan = planWith(allTypes, ["jpg","pdf"]);
    expect(plan.totalFiles).toBe(2);
    expect(plan.excludedCount).toBe(allTypes.length-2);
    const names = plan.discs.flatMap(d=>d.files.map(f=>f.name));
    expect(names).toContain("photo.jpg");
    expect(names).toContain("doc.pdf");
    expect(names).not.toContain("video.mp4");
  });

  it("Custom Extensions empty => excludes all", () => {
    const plan = planWith(allTypes, []);
    expect(plan.totalFiles).toBe(0);
    expect(plan.excludedCount).toBe(allTypes.length);
  });

  it("All Files and Custom Extensions produce different scopes", () => {
    const all = planWith(allTypes, undefined);
    const custom = planWith(allTypes, ["jpg"]);
    expect(all.totalFiles).not.toBe(custom.totalFiles);
    expect(all.totalFiles).toBeGreaterThan(custom.totalFiles);
  });

  it("catalog entry count matches expected scope", () => {
    const files = [mkFile("a.jpg","jpg","image"), mkFile("b.pdf","pdf","document"), mkFile("c.exe","exe","executable")];
    const all = planWith(files, undefined);
    expect(all.discs.reduce((s,d)=>s+d.files.length,0)).toBe(3);
    const custom = planWith(files, ["jpg"]);
    expect(custom.discs.reduce((s,d)=>s+d.files.length,0)).toBe(1);
  });

  it("All Files not dependent on thumbnail existence (jpg + exe both present)", () => {
    const plan = planWith([mkFile("thumb.jpg","jpg","image"), mkFile("nothumb.exe","exe","executable")], undefined);
    expect(plan.totalFiles).toBe(2);
  });
});
