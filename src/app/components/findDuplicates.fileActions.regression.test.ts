// MB43 — File Actions / Ignore List source-lock regression.
// The toolbar, context menu and keyboard shortcuts must all call ONE shared
// command model; destructive/mutating operations go through the existing
// main-validated authorities; the renderer never gains fs/shell access and the
// Ignore List is persisted by main only.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const page = readFileSync(join(__dirname, "FindDuplicatesPage.tsx"), "utf8");
const resultsView = readFileSync(join(__dirname, "DuplicateResultsView.tsx"), "utf8");
const full = page + "\n" + resultsView;
const commands = readFileSync(join(__dirname, "fileActionCommands.ts"), "utf8");

describe("MB43 — shared command model", () => {
  it("page imports and uses the single command model", () => {
    expect(page).toContain('from "./fileActionCommands"');
    expect(page).toMatch(/FILE_ACTION_DEFS/);
    expect(page).toMatch(/computeFileActionState/);
    expect(page).toMatch(/shortcutIdFor/);
    expect(page).toMatch(/isEditingTarget/);
  });

  it("command model is the single source for labels + shortcuts", () => {
    expect(commands).toContain('label: "Move Marked to Trash"');
    expect(commands).toContain('shortcut: "Ctrl+D"');
    expect(commands).toContain('label: "Move Marked to…"');
    expect(commands).toContain('label: "Copy Marked to…"');
    expect(commands).toContain('label: "Remove Selection from Results"');
    expect(commands).toContain('label: "Add Selection to Ignore List"');
    expect(commands).toContain('label: "Open Selection with Default App"');
    expect(commands).toContain('label: "Open Folder of Selection / File"');
    expect(commands).toContain('label: "Rename Selection"');
  });
});

describe("MB43 — toolbar File Actions", () => {
  it("File Actions button is no longer a disabled placeholder and is selection-gated", () => {
    expect(full).not.toContain("File actions arrive in a later update");
    expect(full).toMatch(/File Actions/);
    expect(full).toMatch(/disabled={!hasSelection \|\| actionBusy}/);
    expect(full).toMatch(/aria-haspopup="menu"/);
  });

  it("menu items come from the shared command definitions", () => {
    expect(full).toMatch(/FILE_ACTION_DEFS\.map/);
    expect(full).toMatch(/fileActionHandlers\[def\.id\]/);
  });

  it("context menu reuses the same command model", () => {
    expect(full).toMatch(/onContextMenu/);
    expect(full).toMatch(/FILE_ACTION_DEFS\.map/);
    expect(full).toMatch(/aria-label="File context menu"/);
  });

  it("keyboard shortcuts are scoped (capture-phase, editing-target guard, stopImmediatePropagation)", () => {
    expect(page).toMatch(/addEventListener\("keydown", onKey, true\)/);
    expect(page).toMatch(/isEditingTarget\(e\.target\)/);
    expect(page).toMatch(/stopImmediatePropagation\(\)/);
  });
});

describe("MB43 — Move/Copy/Rename/Open routing", () => {
  it("Move/Copy use the main-validated fileActions IPC (never duplicate cleanup)", () => {
    expect(page).toMatch(/api\.moveMarkedTo!?\(/);
    expect(page).toMatch(/api\.copyMarkedTo!?\(/);
  });

  it("Rename is single-file and routes through the existing files:rename authority", () => {
    expect(page).toMatch(/api\.renameItem!?\(/);
    expect(page).toMatch(/selectedPathsArray\.length !== 1/);
  });

  it("Open uses the validated shell:openPath; multiple selection opens the first target only", () => {
    expect(page).toMatch(/api\.openPath!?\(/);
    expect(page).toMatch(/selectedPathsArray\[0\]/);
  });

  it("no renderer fs / shell / PowerShell surface is introduced", () => {
    expect(page).not.toMatch(/require\(['"]fs['"]\)/);
    expect(page).not.toMatch(/require\(['"]child_process['"]\)/);
    expect(page).not.toMatch(/require\(['"]electron['"]\)/);
  });
});

describe("MB43 — Ignore List", () => {
  it("Ignored items quick filter is enabled and uses the loaded ignore set", () => {
    expect(full).not.toContain("Ignored items require the Ignore List");
    expect(full).toMatch(/quick: "ignored"/);
    expect(full).toMatch(/ignoredPaths/);
  });

  it("ignore operations are main-authoritative via dedicated IPC", () => {
    expect(page).toMatch(/api\?\.listIgnoreList\?\.\(/);
    expect(page).toMatch(/api\.addToIgnoreList!?\(/);
  });

  it("Remove from Results is session-only (no settings/history/IPC writes)", () => {
    expect(page).toMatch(/setHiddenPaths/);
    expect(page).toMatch(/files stay on disk/);
    const removeHandler = page.slice(page.indexOf("removeSelectionFromResults = useCallback"), page.indexOf("const addSelectionToIgnore"));
    expect(removeHandler).not.toMatch(/writeSettingsFile|addToIgnoreList|moveMarkedTo|copyMarkedTo|renameItem|openPath/);
  });
});