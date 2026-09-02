// MB43 — Shared File Actions command model (unit). The command definitions,
// enabled-state computation and keyboard matching are pure and UI-independent:
// toolbar, context menu and shortcuts all consume this single model.
import { describe, expect, it } from "vitest";
import {
  FILE_ACTION_DEFS, definitionOf, computeFileActionState,
  shortcutIdFor, isEditingTarget, type FileActionId,
} from "./fileActionCommands";

const ALL_IDS: FileActionId[] = ["moveToTrash", "moveTo", "copyTo", "removeFromResults", "addToIgnore", "openDefault", "openContainingFolder", "rename"];

describe("fileActionCommands — definitions", () => {
  it("exposes exactly the eight mandated commands in order", () => {
    expect(FILE_ACTION_DEFS.map((d) => d.id)).toEqual(ALL_IDS);
  });

  it("has the exact labels and shortcuts", () => {
    const byId = Object.fromEntries(FILE_ACTION_DEFS.map((d) => [d.id, d]));
    expect(byId.moveToTrash).toMatchObject({ label: "Move Marked to Trash", shortcut: "Ctrl+D" });
    expect(byId.moveTo).toMatchObject({ label: "Move Marked to…", shortcut: "Ctrl+M" });
    expect(byId.copyTo).toMatchObject({ label: "Copy Marked to…", shortcut: "Ctrl+Shift+M" });
    expect(byId.removeFromResults).toMatchObject({ label: "Remove Selection from Results", shortcut: "Ctrl+Del" });
    expect(byId.addToIgnore).toMatchObject({ label: "Add Selection to Ignore List", shortcut: "Ctrl+Shift+Del" });
    expect(byId.openDefault).toMatchObject({ label: "Open Selection with Default App", shortcut: "Ctrl+O" });
    expect(byId.openContainingFolder).toMatchObject({ label: "Open Folder of Selection / File", shortcut: "Ctrl+Shift+O" });
    expect(byId.rename).toMatchObject({ label: "Rename Selection", shortcut: "F2" });
  });

  it("flags destructive actions and selection requirements", () => {
    expect(definitionOf("moveToTrash").destructive).toBe(true);
    expect(definitionOf("moveTo").destructive).toBe(true);
    expect(definitionOf("rename").destructive).toBe(true);
    expect(definitionOf("copyTo").destructive).toBe(false);
    expect(definitionOf("removeFromResults").destructive).toBe(false);
    expect(definitionOf("addToIgnore").destructive).toBe(false);
    expect(definitionOf("openDefault").destructive).toBe(false);
    expect(definitionOf("openContainingFolder").destructive).toBe(false);
    expect(definitionOf("moveToTrash").selectionRequirement).toBe("cleanable");
    expect(definitionOf("rename").selectionRequirement).toBe("single");
    expect(definitionOf("openDefault").selectionRequirement).toBe("any");
  });
});

describe("fileActionCommands — enabled states", () => {
  const empty = { hasResult: true, selectedCount: 0, cleanableCount: 0 };
  const withSel = { hasResult: true, selectedCount: 3, cleanableCount: 2 };
  const single = { hasResult: true, selectedCount: 1, cleanableCount: 1 };
  const noResult = { hasResult: false, selectedCount: 0, cleanableCount: 0 };

  it("no selection → File Actions disabled (all commands disabled)", () => {
    const s = computeFileActionState(empty);
    for (const id of ALL_IDS) expect(s[id].enabled).toBe(false);
  });

  it("no result → everything disabled even with stale counts", () => {
    const s = computeFileActionState(noResult);
    for (const id of ALL_IDS) expect(s[id].enabled).toBe(false);
  });

  it("selection → move/copy/remove/ignore/open enabled; rename only with exactly one", () => {
    const s = computeFileActionState(withSel);
    expect(s.moveTo.enabled).toBe(true);
    expect(s.copyTo.enabled).toBe(true);
    expect(s.removeFromResults.enabled).toBe(true);
    expect(s.addToIgnore.enabled).toBe(true);
    expect(s.openDefault.enabled).toBe(true);
    expect(s.openContainingFolder.enabled).toBe(true);
    expect(s.rename.enabled).toBe(false);
  });

  it("single selection → rename enabled", () => {
    expect(computeFileActionState(single).rename.enabled).toBe(true);
  });

  it("trash requires cleanable candidates (keeper protection)", () => {
    expect(computeFileActionState(withSel).moveToTrash.enabled).toBe(true);
    expect(computeFileActionState({ hasResult: true, selectedCount: 3, cleanableCount: 0 }).moveToTrash.enabled).toBe(false);
  });
});

describe("fileActionCommands — keyboard matching (scoped)", () => {
  const ev = (key: string, extra: Partial<{ ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean }> = {}) => ({
    key, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...extra,
  });

  it("maps every mandated shortcut to its command", () => {
    expect(shortcutIdFor(ev("d", { ctrlKey: true }))).toBe("moveToTrash");
    expect(shortcutIdFor(ev("m", { ctrlKey: true }))).toBe("moveTo");
    expect(shortcutIdFor(ev("M", { ctrlKey: true, shiftKey: true }))).toBe("copyTo");
    expect(shortcutIdFor(ev("Delete", { ctrlKey: true }))).toBe("removeFromResults");
    expect(shortcutIdFor(ev("Delete", { ctrlKey: true, shiftKey: true }))).toBe("addToIgnore");
    expect(shortcutIdFor(ev("o", { ctrlKey: true }))).toBe("openDefault");
    expect(shortcutIdFor(ev("O", { ctrlKey: true, shiftKey: true }))).toBe("openContainingFolder");
    expect(shortcutIdFor(ev("F2"))).toBe("rename");
  });

  it("returns null for unhandled keys / modifier combos", () => {
    expect(shortcutIdFor(ev("a", { ctrlKey: true }))).toBeNull();
    expect(shortcutIdFor(ev("d"))).toBeNull();
    expect(shortcutIdFor(ev("d", { ctrlKey: true, altKey: true }))).toBeNull();
    expect(shortcutIdFor(ev("F2", { ctrlKey: true }))).toBeNull();
    expect(shortcutIdFor(ev("Enter"))).toBeNull();
  });

  it("Ctrl+O maps to openDefault (the Duplicate Results scope), not Open Project", () => {
    // The App.tsx global Ctrl+O (Open Project) is bypassed only while the
    // results page is mounted and its capture-phase listener owns the combo —
    // see FindDuplicatesPage keydown wiring. The command model itself maps it
    // to the file action.
    expect(shortcutIdFor(ev("o", { ctrlKey: true }))).toBe("openDefault");
  });
});

describe("fileActionCommands — editing-target guard", () => {
  it("never triggers while typing in text inputs/textarea/select/contenteditable", () => {
    const mk = (tag: string, type = "text", editable = false) => ({ tagName: tag, type, isContentEditable: editable } as unknown as HTMLElement);
    expect(isEditingTarget(mk("INPUT"))).toBe(true);
    expect(isEditingTarget(mk("INPUT", "number"))).toBe(true);
    expect(isEditingTarget(mk("INPUT", "date"))).toBe(true);
    expect(isEditingTarget(mk("TEXTAREA"))).toBe(true);
    expect(isEditingTarget(mk("SELECT"))).toBe(true);
    expect(isEditingTarget(mk("DIV", "text", true))).toBe(true);
  });

  it("allows shortcuts when a checkbox/button/body is focused", () => {
    const mk = (tag: string, type = "text", editable = false) => ({ tagName: tag, type, isContentEditable: editable } as unknown as HTMLElement);
    expect(isEditingTarget(mk("INPUT", "checkbox"))).toBe(false);
    expect(isEditingTarget(mk("BUTTON"))).toBe(false);
    expect(isEditingTarget(mk("BODY"))).toBe(false);
    expect(isEditingTarget(null)).toBe(false);
  });
});