// MB46-B — source-lock regression for the MB46 problem list (P1–P15).
// Verifies the new defaults/UI/architecture are present and that safety
// invariants (exact-only cleanup, selection ≠ permission, validated open) remain.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const page = readFileSync(join(__dirname, "FindDuplicatesPage.tsx"), "utf8");
const resultsView = readFileSync(join(__dirname, "DuplicateResultsView.tsx"), "utf8");
const scanView = readFileSync(join(__dirname, "DuplicateScanView.tsx"), "utf8");
const full = page + "\n" + resultsView + "\n" + scanView;
const img = readFileSync(join(__dirname, "ImageComparison.tsx"), "utf8");
const ws = readFileSync(join(__dirname, "ComparisonWorkspace.tsx"), "utf8");

describe("MB46 — P1/P2 defaults", () => {
  it("ignore checkboxes default ON (zero/readonly/system/hidden)", () => {
    expect(page).toMatch(/zeroByte: true, readOnly: true, system: true, hidden: true/);
  });

  it("minimum size defaults to 1 KB; maximum 0 (unlimited)", () => {
    expect(page).toMatch(/value: "1", unit: "KB"/);
    expect(page).toMatch(/minSize: 1024, maxSize: 0/);
    expect(page).toMatch(/Maximum size \(0 = unlimited\)/);
  });
});

describe("MB46 — P3 custom extensions", () => {
  it("categorizes + searches extensions (images first, other last)", () => {
    expect(page).toMatch(/categorizeExtensions/);
    expect(page).toMatch(/filterExtensionGroups/);
    expect(page).toMatch(/aria-label="Search extensions"/);
  });
});

describe("MB46 — P4 sensitivity", () => {
  it("UI offers Duplicate Sensitivity below Include subfolders (10%–100%, 10% steps)", () => {
    expect(page).toMatch(/Duplicate Sensitivity/);
    expect(page).toMatch(/\[10, 20, 30, 40, 50, 60, 70, 80, 90, 100\]/);
    const after = page.slice(page.indexOf("Include subfolders"), page.indexOf("Duplicate Sensitivity"));
    expect(after.length).toBeLessThan(600); // immediately below
  });
});

describe("MB46 — P5/P14 scan history + jobs", () => {
  it("page exposes scan history + job reconnection", () => {
    expect(page).toMatch(/listScanHistory/);
    expect(page).toMatch(/listJobs/);
    expect(page).toMatch(/getJob/);
    expect(page).toMatch(/Scan History/);
  });

  it("reconnection queries current state on mount (not a stale subscription)", () => {
    expect(page).toMatch(/api\.listJobs\(\).then/);
    expect(page).toMatch(/status === "running"/);
  });
});

describe("MB46 — P11/P12 File Actions + double-click", () => {
  it("File Actions dropdown is fixed-positioned (no clipping)", () => {
    expect(full).toMatch(/className="fixed z-50 max-h-\[70vh\]/);
    expect(full).toMatch(/fileActionsPos/);
  });

  it("double-click opens via the validated openPath authority", () => {
    expect(full).toMatch(/onDoubleClick/);
    expect(full).toMatch(/openSingleFile/);
    expect(full).toMatch(/api\.openPath/);
  });
});

describe("MB46 — P13 comparison workspace", () => {
  it("ImageComparison supports 2–6 columns with A–F slots", () => {
    expect(img).toMatch(/const \[columns, setColumns\]/);
    expect(img).toMatch(/\[2, 3, 4, 5, 6\]/);
    expect(img).toMatch(/Image \{String.fromCharCode\(65 \+ slot\)\}/);
    expect(img).toMatch(/gridTemplateColumns: `repeat\(\$\{columns\}, minmax\(0, 1fr\)\)`/);
  });

  it("per-file actions sit directly beneath each image column", () => {
    expect(img).toMatch(/Open File/);
    // MB49 authoritative column contract labels this action "Open Folder".
    expect(img).toMatch(/Open Folder/);
    expect(img).toMatch(/onOpenFile/);
  });

  it("Camera Info (EXIF) is collapsed by default", () => {
    expect(img).toMatch(/Camera Info/);
    expect(img).toMatch(/defaultOpen=\{false\}/);
  });

  it("Model Analysis is minimized by default in the workspace", () => {
    expect(ws).toMatch(/Model Analysis/);
    expect(ws).toMatch(/Collapsible defaultOpen=\{false\}/);
  });
});

describe("MB46 — P6/P7 real progress", () => {
  it("progress UI shows real counts and a real bar value", () => {
    expect(full).toMatch(/files discovered/);
    expect(full).toMatch(/hashed/);
    expect(full).toMatch(/ProgressBar\s+value=/);
  });
});

describe("MB46 — P8 thumbnail virtualization", () => {
  it("thumbnails load lazily via IntersectionObserver with a bounded cache", () => {
    expect(full).toMatch(/LazyThumb/);
    expect(full).toMatch(/THUMB_CACHE_CAP/);
  });
});

describe("MB46 — P9/P10 selection UX messaging", () => {
  it("explains keeper-first / exact-only gating without weakening safety", () => {
    expect(full).toMatch(/Selection is intent, never permission/);
    expect(full).toMatch(/EXACT duplicate candidates/);
  });
});

describe("MB46 — safety invariants preserved", () => {
  it("no renderer fs/shell/PowerShell surface", () => {
    expect(full).not.toMatch(/require\(['"]fs['"]\)/);
    expect(full).not.toMatch(/require\(['"]child_process['"]\)/);
  });
  it("File Actions still uses the shared command model (no second model)", () => {
    expect(full).toMatch(/FILE_ACTION_DEFS\.map/);
  });
});