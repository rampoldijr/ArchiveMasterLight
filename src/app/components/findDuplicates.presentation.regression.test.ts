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
const model = readFileSync(join(__dirname, "resultsPresentation.ts"), "utf8");

describe("MB42 — presentation contract", () => {
  it("toolbar exposes View / Filters / Sort / Group / Compare", () => {
    expect(page).toContain("Result view");
    expect(page).toContain("Filters");
    expect(page).toContain("Result sort");
    expect(page).toContain("Result group");
    expect(page).toContain("Compare");
  });

  it("presentation operates on the loaded result only (no re-analysis)", () => {
    // The page derives rows via pure helpers; presentation never calls the engine IPC.
    expect(page).toMatch(/filterRows\(/);
    expect(page).toMatch(/sortRows\(/);
    expect(page).toMatch(/groupRows\(/);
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
    expect(page).toContain("File Name");
    expect(page).toContain("Folder");
    expect(page).toContain("Drive");
    expect(page).toContain("File Created");
    expect(page).toContain("File Modified");
    expect(page).toContain("File Type");
    expect(page).toMatch(/<Table>/);
  });

  it("quick filters reuse the canonical extension classification", () => {
    expect(model).toMatch(/getFileType/);
    expect(model).toMatch(/images/);
    expect(model).toMatch(/documents/);
  });

  it("no renderer filesystem/PowerShell/shell authority added", () => {
    expect(page).not.toMatch(/require\(['"]fs['"]\)/);
    expect(page).not.toMatch(/child_process/);
    expect(page).not.toMatch(/powershell/);
    expect(page).not.toMatch(/ipcRenderer/);
  });
});