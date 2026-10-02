// MB41 — Results selection + primary actions source-lock regression.
// Contract: toolbar order; keeper-aware selection; Delete Marked Files is a thin
// integration over the EXISTING cleanup pipeline (executeCleanup), never a new
// delete mechanism; no renderer filesystem authority.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const page = readFileSync(join(__dirname, "FindDuplicatesPage.tsx"), "utf8");
const resultsView = readFileSync(join(__dirname, "DuplicateResultsView.tsx"), "utf8");
const full = page + "\n" + resultsView;

describe("MB41 — results selection & actions contract", () => {
  it("renders the toolbar in the mandated order", () => {
    const sel = resultsView.indexOf("Select all groups");
    // Anchor from the toolbar occurrence (a comment mentions Delete Marked Files earlier).
    const pos = resultsView.indexOf("Select possible duplicates", sel);
    const clear = resultsView.indexOf("Clear selection", pos);
    const del = resultsView.indexOf("Delete Marked Files", clear);
    const actions = resultsView.indexOf("File Actions", del);
    expect(sel).toBeGreaterThan(-1);
    expect(pos).toBeGreaterThan(sel);
    expect(clear).toBeGreaterThan(pos);
    expect(del).toBeGreaterThan(clear);
    expect(actions).toBeGreaterThan(del);
  });

  it("select possible duplicates is keeper-aware (never selects the keeper)", () => {
    expect(page).toMatch(/selectPossibleDuplicates/);
    expect(page).toMatch(/keeper/);
    // The pure helper excludes the keeper.
    const model = readFileSync(join(__dirname, "selectionModel.ts"), "utf8");
    expect(model).toMatch(/f\.path === keeper/);
    expect(model).toMatch(/continue/);
  });

  it("Delete Marked Files is a thin integration over executeCleanup (no new delete)", () => {
    expect(page).toMatch(/Delete Marked Files/);
    expect(page).toMatch(/deleteMarkedFiles/);
    expect(page).toMatch(/requestCleanup/);
    expect(page).toMatch(/executeCleanup/);
    // No new destructive IPC channel introduced in the renderer.
    expect(page).not.toMatch(/files:delete/);
    expect(page).not.toMatch(/files:move/);
  });

  it("confirmation gate is the existing cleanup confirmation", () => {
    expect(page).toMatch(/Confirm Duplicate Cleanup/);
    expect(page).toMatch(/pendingCleanup/);
    expect(page).toMatch(/cleanupConfirm/);
  });

  it("no renderer filesystem/PowerShell/shell authority added", () => {
    expect(full).not.toMatch(/require\(['"]fs['"]\)/);
    expect(full).not.toMatch(/child_process/);
    expect(full).not.toMatch(/powershell/);
    expect(full).not.toMatch(/ipcRenderer/);
  });
});