// MB42 — Results presentation source-lock regression.
// View / Filters / Sort / Group are presentation-only: they operate on the loaded
// result (no re-analysis, no filesystem), selection stays path-based, and Compare
// reuses the existing workspace.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const page = readFileSync(join(__dirname, "FindDuplicatesPage.tsx"), "utf8");
const resultsView = readFileSync(join(__dirname, "DuplicateResultsView.tsx"), "utf8");
const full = page + "\n" + resultsView;
const model = readFileSync(join(__dirname, "resultsPresentation.ts"), "utf8");

describe("MB42 — presentation contract", () => {
  it("toolbar exposes View / Filters / Sort / Group / Compare", () => {
    expect(full).toContain("Result view");
    expect(full).toContain("Filters");
    expect(full).toContain("Result sort");
    expect(full).toContain("Result group");
    expect(full).toContain("Compare");
  });

  it("presentation operates on the loaded result only (no re-analysis)", () => {
    // The page derives rows via pure helpers; presentation never calls the engine IPC.
    expect(full).toMatch(/filterRows\(/);
    expect(full).toMatch(/sortRows\(/);
    expect(full).toMatch(/groupRows\(/);
    // no extra analyzeDuplicates invocation for presentation
    const calls = (page.match(/api\.analyzeDuplicates\?\.\(/g) || []).length;
    expect(calls).toBeLessThanOrEqual(1);
  });

  it("selection is path-based and preserved (selection ≠ visibility)", () => {
    expect(page).toMatch(/Set<string>/);
    expect(page).toMatch(/visiblePaths/);
    expect(page).toMatch(/selectedPaths.has/);
  });

  it("columns + explorer table are present", () => {
    expect(full).toContain("File Name");
    expect(full).toContain("Folder");
    expect(full).toContain("Drive");
    expect(full).toContain("File Created");
    expect(full).toContain("File Modified");
    expect(full).toContain("File Type");
    expect(full).toMatch(/<Table>/);
  });

  it("quick filters reuse the canonical extension classification", () => {
    expect(model).toMatch(/getFileType/);
    expect(model).toMatch(/images/);
    expect(model).toMatch(/documents/);
  });

  it("no renderer filesystem/PowerShell/shell authority added", () => {
    expect(full).not.toMatch(/require\(['"]fs['"]\)/);
    expect(full).not.toMatch(/child_process/);
    expect(full).not.toMatch(/powershell/);
    expect(full).not.toMatch(/ipcRenderer/);
  });
});