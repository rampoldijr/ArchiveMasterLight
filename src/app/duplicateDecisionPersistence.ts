import type { DuplicateDecisionRecord } from "./projectSchema";

export function buildDuplicateExceptionKeyFromPaths(paths: string[]): string {
  return paths
    .map((p) => String(p || "").replace(/\\/g, "/").toLowerCase())
    .filter(Boolean)
    .sort()
    .join("|");
}

export function persistDecisionState(
  prevDecisions: DuplicateDecisionRecord[],
  prevExceptions: string[],
  payload: { action: "keep-both" | "skipped"; files: string[]; exceptionKey?: string; timestamp?: string; id?: string },
): { decisions: DuplicateDecisionRecord[]; exceptions: string[] } {
  const id = payload.id || `dup_${Date.now().toString(36)}_${Math.random().toString(16).slice(2, 8)}`;
  const timestamp = payload.timestamp || new Date().toISOString();
  const action = payload.action;

  const nextDecision: DuplicateDecisionRecord = {
    id,
    timestamp,
    action,
    files: [...payload.files],
  };

  const decisions = [...prevDecisions, nextDecision].slice(-1000);
  let exceptions = prevExceptions;
  if (action === "keep-both" && payload.exceptionKey) {
    if (!prevExceptions.includes(payload.exceptionKey)) {
      exceptions = [...prevExceptions, payload.exceptionKey];
    }
  }

  return { decisions, exceptions };
}
