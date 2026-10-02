// MB49 — physical-correction source-lock regression.
// Verifies each P0–P3 correction is present and that no safety contract was
// weakened (exact-only cleanup, validated open, explicit cancellation only).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const page = readFileSync(join(__dirname, "FindDuplicatesPage.tsx"), "utf8");
const resultsView = readFileSync(join(__dirname, "DuplicateResultsView.tsx"), "utf8");
const full = page + "\n" + resultsView;
const progress = readFileSync(join(__dirname, "ui", "design", "ProgressBar.tsx"), "utf8");
const ws = readFileSync(join(__dirname, "ComparisonWorkspace.tsx"), "utf8");
const img = readFileSync(join(__dirname, "ImageComparison.tsx"), "utf8");
const app = readFileSync(join(__dirname, "..", "App.tsx"), "utf8");
const catalog = readFileSync(join(__dirname, "CatalogViewer.tsx"), "utf8");

describe("MB49 P1 — real progress", () => {
  it("indeterminate bar never renders full width (no false completion)", () => {
    expect(progress).toMatch(/indeterminate && "animate-pulse"/);
    expect(progress).toMatch(/indeterminate \? \{ width: "35%" \}/);
  });
});

describe("MB49 P1 — cancellation confirmation", () => {
  it("cancel opens a confirmation dialog; confirming issues the existing cancel", () => {
    expect(page).toMatch(/Cancel Analysis\?/);
    expect(page).toMatch(/Continue/);
    expect(page).toMatch(/setCancelConfirm\(true\)/);
    expect(page).toMatch(/Cancelling…/);
  });
});

describe("MB49 P1 — selection model", () => {
  it("row click / Ctrl-click / Shift-click selection wired (intent only)", () => {
    expect(full).toMatch(/handleRowClick/);
    expect(full).toMatch(/e\.ctrlKey \|\| e\.metaKey/);
    expect(full).toMatch(/e\.shiftKey/);
    expect(full).toMatch(/onSelectRow=\{handleRowClick\}/);
    expect(full).toMatch(/Select possible duplicates/);
  });
});

describe("MB49 P0 — comparison workspace layout", () => {
  it("Model Analysis sits ABOVE the grid (collapsed) and never overlaps images", () => {
    const gridIdx = ws.indexOf("Multi-file layout");
    const modelIdx = ws.indexOf("Model Analysis");
    expect(modelIdx).toBeGreaterThan(-1);
    expect(modelIdx).toBeLessThan(gridIdx);
  });

  it("persistent bottom action bar: Keep All / Skip / Delete Marked Files / Close", () => {
    expect(ws).toMatch(/Keep All/);
    expect(ws).toMatch(/Skip/);
    expect(ws).toMatch(/Delete Marked Files/);
    expect(ws).toMatch(/Close/);
  });

  it("image grid scrolls horizontally at narrow widths (no overlap), min column width", () => {
    expect(img).toMatch(/overflow-auto p-4/);
    expect(img).toMatch(/minWidth: `\$\{columns \* 280\}px`/);
  });

  it("recommended label does not wrap (aligned across columns)", () => {
    expect(img).toMatch(/whitespace-nowrap/);
    expect(img).toMatch(/· RECOMMENDED/);
  });

  it("per-column Keep/Delete/Set-as-Keeper actions via validated commands", () => {
    expect(img).toMatch(/DecisionControls/);
    expect(img).toMatch(/Set as Keeper/);
    expect(img).toMatch(/onDecision/);
  });
});

describe("MB49 P2 — workspace duplicated scan text + rename popup", () => {
  it("redundant Scan explanatory text removed while SCAN SOURCE remains", () => {
    expect(app).not.toMatch(/Scan the source folders to build the archive plan/);
    expect(app).toMatch(/SCAN SOURCE/);
    expect(app).toMatch(/void startScan\(\)/);
  });
});

describe("MB49 P3 — catalog viewer view", () => {
  it("Catalog Viewer exposes Details/List/Thumbnails/Compact via a native select", () => {
    expect(catalog).toMatch(/aria-label="Catalog view"/);
    expect(catalog).toMatch(/<option value="details">Details<\/option>/);
    expect(catalog).toMatch(/<option value="list">List<\/option>/);
    expect(catalog).toMatch(/<option value="large">Thumbnails<\/option>/);
    expect(catalog).toMatch(/<option value="small">Compact<\/option>/);
  });
});

describe("MB49 — safety preserved", () => {
  it("no renderer fs/shell/PowerShell surface", () => {
    expect(page).not.toMatch(/require\(['"]fs['"]\)/);
    expect(page).not.toMatch(/require\(['"]child_process['"]\)/);
  });
  it("destructive cleanup stays exact-only via the existing pipeline", () => {
    expect(page).toMatch(/Delete Marked Files/);
    expect(page).toMatch(/Move to Recycle Bin/);
    expect(page).toMatch(/executeCleanup/);
  });
});

describe("MB49-C — Re-run cancellation", () => {
  it("cancelling flag is reset when a new run starts (Re-run stays cancellable)", () => {
    expect(page).toMatch(/setCancelling\(false\)/);
    expect(page).toMatch(/setCancelConfirm\(false\)/);
  });
  it("Cancel Analysis button is enabled unless cancelling", () => {
    expect(page).toMatch(/disabled=\{cancelling\}/);
  });
});

describe("MB49-C — Catalog Viewer corrections", () => {
  it("Find Duplicates button removed from Catalog Viewer; details scroll horizontally", () => {
    expect(catalog).not.toMatch(/Find Duplicates<\/Button>/);
    // MB49-D: Details is a contained scroll region (max-h + overflow-auto) with a
    // min-w-max table for horizontal scrolling and a sticky header.
    expect(catalog).toMatch(/max-h-\[55vh\] overflow-auto rounded-lg border border-border bg-surface/);
    expect(catalog).toMatch(/w-full min-w-max/);
    expect(catalog).toMatch(/whitespace-nowrap/);
    expect(catalog).toMatch(/sticky top-0 z-10 bg-surface/);
  });
});

describe("MB49-C/MB49-E — Workspace Scan section removed (F1)", () => {
  it("no standalone Scan section; the Build Archive area keeps the single scan representation", () => {
    expect(app).not.toMatch(/<Section title="Scan"/);
    expect(app).toMatch(/Scanning Source/);   // single representation lives in Build Archive
    expect(app).toMatch(/SCAN SOURCE/);
    expect(app).toMatch(/startScan\(\)/);
  });
});

describe("MB49-C — Model Analysis above the grid", () => {
  it("Model Analysis block appears before the multi-file grid in the workspace", () => {
    const modelIdx = ws.indexOf("Model Analysis (MB49: above the grid");
    const gridIdx = ws.indexOf("Multi-file layout");
    expect(modelIdx).toBeGreaterThan(-1);
    expect(gridIdx).toBeGreaterThan(-1);
    expect(modelIdx).toBeLessThan(gridIdx);
  });
});