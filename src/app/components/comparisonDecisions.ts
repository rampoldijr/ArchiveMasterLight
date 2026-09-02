// Pure Keep/Delete decision logic (no React, no DOM, no Electron).
// Unit-testable in a Node environment.

export type Decision = "keep" | "delete" | "undecided";

// Minimal structural contract so callers (FileSystemEntry, test fixtures, etc.)
// are accepted without requiring the full Electron/DOM merged type.
export interface DecisionTarget {
  path: string;
  kind: string;
}

export interface DeletionSummary {
  requested: number;
  deletedCount: number;
  failed: Array<{ path: string; error: string }>;
}

export function initialDecisions(paths: string[]): Record<string, Decision> {
  const out: Record<string, Decision> = {};
  for (const p of paths) out[p] = "undecided";
  return out;
}

export function setDecision(
  decisions: Record<string, Decision>,
  path: string,
  decision: Decision,
): Record<string, Decision> {
  return { ...decisions, [path]: decision };
}

export function countDeleteMarked(decisions: Record<string, Decision>): number {
  let n = 0;
  for (const k in decisions) if (decisions[k] === "delete") n++;
  return n;
}

// Only explicitly "delete"-marked regular files may ever be passed to deleteItems().
export function shouldAttemptDelete(target: DecisionTarget, decision: Decision): boolean {
  return target.kind === "file" && decision === "delete";
}

export function markedForDeletion(
  targets: DecisionTarget[],
  decisions: Record<string, Decision>,
): string[] {
  return targets
    .filter((t) => shouldAttemptDelete(t, decisions[t.path] ?? "undecided"))
    .map((t) => t.path);
}

// Remove deleted paths from a list, preserving order and type.
export function removePaths<T extends { path: string }>(files: T[], deletedPaths: string[]): T[] {
  const s = new Set(deletedPaths);
  return files.filter((f) => !s.has(f.path));
}

export function summarizeDeletion(
  requestedPaths: string[],
  result: { deleted: string[]; errors: Array<{ path: string; error: string }> },
): DeletionSummary {
  return {
    requested: requestedPaths.length,
    deletedCount: result.deleted.length,
    failed: result.errors,
  };
}
