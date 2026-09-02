// Shared File Actions command model (MEGA BATCH 43).
//
// ONE command set is the single source of truth for the File Actions toolbar
// menu, the results context menu and the page-level keyboard shortcuts. Every
// surface points at the same definition + the same enabled-state computation;
// handlers are wired once in FindDuplicatesPage.
//
// IMPORTANT: this model is NOT a filesystem authority. It only ORCHESTRATES the
// existing authorities (cleanup pipeline, files:rename, fileActions:moveTo /
// fileActions:copyTo, validated shell:openPath). Selection is intent, never
// permission: every execution is re-validated by main.
import type { KeyboardEvent } from "react";

export type FileActionId =
  | "moveToTrash"
  | "moveTo"
  | "copyTo"
  | "removeFromResults"
  | "addToIgnore"
  | "openDefault"
  | "openContainingFolder"
  | "rename";

export type SelectionRequirement = "any" | "cleanable" | "single";

export interface FileActionDefinition {
  id: FileActionId;
  label: string;
  shortcut: string | null;
  destructive: boolean;
  selectionRequirement: SelectionRequirement;
}

export const FILE_ACTION_DEFS: readonly FileActionDefinition[] = [
  { id: "moveToTrash", label: "Move Marked to Trash", shortcut: "Ctrl+D", destructive: true, selectionRequirement: "cleanable" },
  { id: "moveTo", label: "Move Marked to…", shortcut: "Ctrl+M", destructive: true, selectionRequirement: "any" },
  { id: "copyTo", label: "Copy Marked to…", shortcut: "Ctrl+Shift+M", destructive: false, selectionRequirement: "any" },
  { id: "removeFromResults", label: "Remove Selection from Results", shortcut: "Ctrl+Del", destructive: false, selectionRequirement: "any" },
  { id: "addToIgnore", label: "Add Selection to Ignore List", shortcut: "Ctrl+Shift+Del", destructive: false, selectionRequirement: "any" },
  { id: "openDefault", label: "Open Selection with Default App", shortcut: "Ctrl+O", destructive: false, selectionRequirement: "any" },
  { id: "openContainingFolder", label: "Open Folder of Selection / File", shortcut: "Ctrl+Shift+O", destructive: false, selectionRequirement: "any" },
  { id: "rename", label: "Rename Selection", shortcut: "F2", destructive: true, selectionRequirement: "single" },
];

export function definitionOf(id: FileActionId): FileActionDefinition {
  return FILE_ACTION_DEFS.find((d) => d.id === id)!;
}

export interface FileActionContext {
  hasResult: boolean;
  selectedCount: number;
  cleanableCount: number;
}

export interface FileActionState {
  enabled: boolean;
}

// Deterministic, UI-independent enabled-state computation. The UI must never
// contradict main: these rules mirror the main-side validation for each action.
export function computeFileActionState(ctx: FileActionContext): Record<FileActionId, FileActionState> {
  const { hasResult, selectedCount, cleanableCount } = ctx;
  const any = hasResult && selectedCount > 0;
  const state = {} as Record<FileActionId, FileActionState>;
  for (const def of FILE_ACTION_DEFS) {
    let enabled = false;
    if (def.selectionRequirement === "cleanable") enabled = hasResult && cleanableCount > 0;
    else if (def.selectionRequirement === "single") enabled = hasResult && selectedCount === 1;
    else enabled = any;
    state[def.id] = { enabled };
  }
  return state;
}

// Keyboard mapping (used only when the Duplicate Analysis Results context is
// active/focused). Pure: given the event, returns the command id or null.
// Callers MUST first guard against typing in inputs/textarea/select.
export function shortcutIdFor(event: { key: string; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean }): FileActionId | null {
  const ctrl = event.ctrlKey || event.metaKey;
  const key = event.key;
  const shift = event.shiftKey;
  if (!ctrl && key !== "F2") return null;
  if (key === "F2" && !ctrl && !shift && !event.altKey) return "rename";
  if (!ctrl) return null;
  if (event.altKey) return null;
  // Shift-aware: some keyboards/automation send the lowercase key with shiftKey
  // set (e.g. Ctrl+Shift+M → key "m" + shift) rather than the shifted glyph.
  if (key === "d" || key === "D") return "moveToTrash";
  if (key === "m" && !shift) return "moveTo";
  if ((key === "M" || key === "m") && shift) return "copyTo";
  if (key === "Delete" && !shift) return "removeFromResults";
  if (key === "Delete" && shift) return "addToIgnore";
  if (key === "o" && !shift) return "openDefault";
  if ((key === "O" || key === "o") && shift) return "openContainingFolder";
  return null;
}

// True when the keyboard event originates from a text-editing control; these
// must never trigger File Actions (rename input, option inputs, selects…).
// Checkboxes/buttons/body do NOT count — selecting via a checkbox then pressing
// Ctrl+M must work.
const TEXT_INPUT_TYPES = new Set(["text", "number", "date", "datetime-local", "email", "month", "password", "search", "tel", "time", "url", "week"]);
export function isEditingTarget(target: unknown): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const t = (el as HTMLInputElement).type || "text";
    return TEXT_INPUT_TYPES.has(t);
  }
  return el.isContentEditable === true;
}

// Event type used by the pure matcher (avoid importing DOM KeyboardEvent in tests).
export type ShortcutKey = Pick<KeyboardEvent, "key" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey">;