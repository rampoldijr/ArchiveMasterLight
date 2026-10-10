// DEFECT-003A — pure decision helpers for the interrupted-build resume path.
// Extracted so the routing rules (restored vs live build, invalid checkpoint,
// duplicate-click guard, engine IPC rejection) are unit-testable independently
// of the React/Electron runtime.

/**
 * - "in-memory": a live build controller exists in the main process; use the
 *   pause/resume IPC for that build id.
 * - "engine": no live handle (e.g. restored from a saved project); route into
 *   the real continuation engine (evaluateResume + buildExecution).
 * - "not-resumable": the checkpoint does not exist, is not resumable, is
 *   completed, or belongs to another project.
 * - "no-output": no previous build output location is known.
 * - "busy": a resume attempt is already in flight (prevents duplicate workers).
 */
export type ResumeDecision = "in-memory" | "engine" | "not-resumable" | "no-output" | "busy";

export interface ResumeRoutingInput {
  resumeInFlight?: boolean;
  hasActiveBuildId?: boolean;
  outputPath?: string | null;
  targetStatus?: { exists: boolean; isResumable: boolean } | null;
}

export function decideResumePath(input: ResumeRoutingInput): ResumeDecision {
  if (input.resumeInFlight) return "busy";
  if (input.hasActiveBuildId) return "in-memory";
  if (!input.outputPath) return "no-output";
  if (input.targetStatus) {
    if (!input.targetStatus.exists || !input.targetStatus.isResumable) {
      return "not-resumable";
    }
  }
  return "engine";
}

export interface ResumeInterpretation {
  ok: boolean;
  message: string;
}

export function interpretResumeResult(res: { ok: boolean; error?: string } | null | undefined): ResumeInterpretation {
  if (!res) return { ok: false, message: "Build resume returned no response." };
  if (res.ok === false) {
    return { ok: false, message: res.error || "Build resume was rejected by the engine." };
  }
  return { ok: true, message: "" };
}
