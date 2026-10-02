import type { DuplicateDecisionAction, DuplicateDecisionRecord, DuplicateKeeperRecord } from "./projectSchema";

export type { DuplicateKeeperRecord };

export function buildDuplicateExceptionKeyFromPaths(paths: string[]): string {
  return paths
    .map((p) => String(p || "").replace(/\\/g, "/").toLowerCase())
    .filter(Boolean)
    .sort()
    .join("|");
}

export function persistKeeperState(
  prevKeepers: DuplicateKeeperRecord[] = [],
  payload: { groupKey: string; keeperPath: string | null; timestamp?: string },
): DuplicateKeeperRecord[] {
  const groupKey = String(payload.groupKey || "");
  if (!groupKey) return prevKeepers || [];
  const filtered = (prevKeepers || []).filter((k) => k.groupKey !== groupKey);
  if (!payload.keeperPath) return filtered;
  const timestamp = payload.timestamp || new Date().toISOString();
  return [...filtered, { groupKey, keeperPath: payload.keeperPath, timestamp }];
}

export function persistDecisionState(
  prevDecisions: DuplicateDecisionRecord[],
  prevExceptions: string[],
  payload: {
    action: DuplicateDecisionAction;
    files: string[];
    exceptionKey?: string;
    groupKey?: string;
    timestamp?: string;
    id?: string;
    reason?: string;
  },
): { decisions: DuplicateDecisionRecord[]; exceptions: string[] } {
  const id = payload.id || `dup_${Date.now().toString(36)}_${Math.random().toString(16).slice(2, 8)}`;
  const timestamp = payload.timestamp || new Date().toISOString();
  const action = payload.action;

  const nextDecision: DuplicateDecisionRecord = {
    id,
    timestamp,
    action,
    files: [...payload.files],
    reason: payload.reason,
  };

  const decisions = [...prevDecisions, nextDecision].slice(-1000);
  let exceptions = prevExceptions;
  const key = payload.exceptionKey || payload.groupKey;
  if (action === "keep-both" && key) {
    if (!prevExceptions.includes(key)) {
      exceptions = [...prevExceptions, key];
    }
  }

  return { decisions, exceptions };
}
