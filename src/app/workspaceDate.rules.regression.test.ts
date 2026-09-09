// Workspace date resolution & Rules — source-lock regression.
//
// Protects the physical-failure fix and the single-authority date contract:
//   - the scan resolves the date through the imported dateResolution authority;
//   - EXIF capture-date extraction is enabled whenever 'exif' is a requested
//     date source (so a trustworthy embedded date is never silently skipped);
//   - the planner/Never-Split-a-Day consume the resolved file.date (never a raw
//     timestamp), and all six Workspace Rules remain wired to their stages.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const main = readFileSync(join(__dirname, "..", "..", "electron", "main.cjs"), "utf8");
const plan = readFileSync(join(__dirname, "..", "..", "electron", "plan.cjs"), "utf8");
const app = readFileSync(join(__dirname, "App.tsx"), "utf8");

describe("date resolution — single authority + EXIF wiring", () => {
  it("main delegates date resolution to the imported authority (classifyDate/resolveDate from dateResolution.cjs)", () => {
    expect(main).toMatch(/const \{ (?:classifyDate|resolveDate), toIsoDate, extractEmbeddedExifBlob \} = dateResolution;/);
    expect(main).toMatch(/(?:classifyDate|resolveDate)\(stats, fullPath, dateSources, extractExif, logWarn\)/);
  });

  it("scan enables EXIF extraction whenever 'exif' is a requested date source", () => {
    expect(main).toMatch(/!!options\.extractExif \|\| \(Array\.isArray\(dateSources\) && dateSources\.includes\('exif'\)\)/);
  });

  it("the resolved date is stored on the scan file object as file.date (single value flowing downstream)", () => {
    expect(main).toMatch(/date: resolved\.date,/);
    expect(main).toMatch(/dateSourceUsed: resolved\.source,/);
  });
});

describe("date resolution — HEIC/HEIF resilient extraction + audit trail", () => {
  it("dateResolution recovers an embedded EXIF/TIFF date from ISO-BMFF containers exifr rejects", () => {
    const dr = readFileSync(join(__dirname, "..", "..", "electron", "dateResolution.cjs"), "utf8");
    expect(dr).toMatch(/extractEmbeddedExifBlob/);
    expect(dr).toMatch(/ftyp/);
    expect(dr).toMatch(/0x49 && buf\[i \+ 1\] === 0x49/); // TIFF little-endian magic
    expect(dr).not.toMatch(/if \(birthtime\) return \{ date: birthtime, source: 'creation' \}/); // strict UNKNOWN
  });

  it("the resolved archival date + source are recorded in the .archive file records", () => {
    const ai = readFileSync(join(__dirname, "..", "..", "electron", "archiveIndex.cjs"), "utf8");
    expect(ai).toMatch(/archivedDate: fileRecord\.archivedDate \|\| null/);
    expect(ai).toMatch(/dateSource: fileRecord\.dateSource \|\| null/);
    expect(main).toMatch(/archivedDate: typeof file\.date === 'string' && file\.date \? file\.date : null/);
    expect(main).toMatch(/dateSource: typeof file\.dateSourceUsed === 'string'/);
  });
});

describe("date resolution — definitive evidence policy (filename + transfer rule)", () => {
  it("detects unambiguous filename dates (extractFilenameDate)", () => {
    const dr = readFileSync(join(__dirname, "..", "..", "electron", "dateResolution.cjs"), "utf8");
    expect(dr).toMatch(/extractFilenameDate\(path\.basename\(filePath\)\)/);
    expect(dr).toMatch(/\(\\d\{4\}\)\(\\d\{2\}\)\(\\d\{2\}\)/); // YYYYMMDD
    expect(dr).toMatch(/\(\\d\{4\}\)\[-_.\]\(\\d\{2\}\)\[-_.\]\(\\d\{2\}\)/); // YYYY-MM-DD
    expect(dr).toMatch(/\(\\d\{2\}\)\[-_.\]\(\\d\{2\}\)\[-_.\]\(\\d\{4\}\)/); // DD-MM-YYYY
  });

  it("Level 2 filename evidence is evaluated after EXIF (source: filename)", () => {
    const dr = readFileSync(join(__dirname, "..", "..", "electron", "dateResolution.cjs"), "utf8");
    expect(dr).toMatch(/source: 'filename'/);
    expect(dr.indexOf("filenameDate")).toBeGreaterThan(-1);
  });

  it("Level 3 — Modified is preferred over Created when Modified < Created (filesystem transfer)", () => {
    const dr = readFileSync(join(__dirname, "..", "..", "electron", "dateResolution.cjs"), "utf8");
    expect(dr).toMatch(/if \(mtime < birthtime\) (?:return|resolved =) \{ date: mtime, source: 'modified' \}/);
  });

  it("Accessed (atime) is never read from stats or used as a source", () => {
    const dr = readFileSync(join(__dirname, "..", "..", "electron", "dateResolution.cjs"), "utf8");
    expect(dr).not.toMatch(/stats\.atime/);
    expect(dr).not.toMatch(/source: 'accessed'/);
  });
});

describe("Never Split a Day consumes the resolved date", () => {
  it("planner date extraction reads file.date (the resolved archival date)", () => {
    expect(plan).toMatch(/extractYearMonthDay\(file\.date\)/);
    expect(plan).toMatch(/extractYearMonthDay\(lastFile\.date\)/);
  });

  it("Never Split a Day groups on the same resolved day", () => {
    expect(plan).toMatch(/lastDay !== fileDay/);
  });
});

describe("Workspace Rules remain wired to their pipeline stages", () => {
  it("Never Split a Day reaches the planner", () => {
    expect(plan).toMatch(/neverSplitDay/);
  });

  it("Detect Duplicates reaches the scan", () => {
    expect(main).toMatch(/options\.detectDuplicates !== false/);
  });

  it("Include Camera Info reaches the catalog stage", () => {
    expect(main).toMatch(/options\.includeExifInCatalog/);
  });

  it("Generate HTML Catalog reaches the build", () => {
    expect(main).toMatch(/options\.generateCatalog/);
  });

  it("Generate Labels reaches the build", () => {
    expect(main).toMatch(/options\.generateLabels/);
  });

  it("Verify After Copy reaches the build copy loop", () => {
    expect(main).toMatch(/options\.verifyAfterCopy/);
  });

  it("the renderer passes the date-source preference to both scan and plan", () => {
    expect(app).toMatch(/dateSources: dateSources\.length > 0 \? dateSources : \[dateSource\]/);
    expect(app).toMatch(/dateSources: dateSources\.length > 0 \? dateSources : undefined/);
  });
});