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

/**
 * Normalizes a persisted build-state plan (from `buildStateProbe`) into the
 * renderer's `BuildPlanResult` shape. Shared by `openProject` restore and the
 * Resume Build path so that both buttons resolve the exact same restored plan
 * before invoking the engine (`build:start` requires a matching `requestedPlan`
 * for `evaluateResume`; passing null produces the "No matching plan" rejection).
 *
 * @param plan raw persisted plan object (or null/undefined).
 * @param formatBytes bytes -> label formatter (App.tsx engine `formatBytes`).
 */
export function normalizeRestoredPlan(plan: any, formatBytes: (n: number) => string): any {
  if (!plan || typeof plan !== "object") return plan;
  const rawDiscs = Array.isArray(plan.discs) ? plan.discs : [];
  const normalizedDiscs = rawDiscs.map((d: any, idx: number) => {
    if (!d || typeof d !== "object") return d;
    const files = Array.isArray(d.files) ? d.files : [];
    const filesCount = typeof d.filesCount === "number" ? d.filesCount : files.length;
    const totalBytes = typeof d.totalBytes === "number" ? d.totalBytes : (typeof d.sizeBytes === "number" ? d.sizeBytes : 0);
    return {
      ...d,
      id: d.id || `disc_${idx + 1}`,
      label: d.label || `DISC_${String(idx + 1).padStart(3, "0")}`,
      filesCount,
      totalBytes,
      formattedSize: typeof d.formattedSize === "string" && d.formattedSize.length > 0 ? d.formattedSize : formatBytes(totalBytes),
    };
  });
  const planTotalFiles = typeof plan.totalFiles === "number"
    ? plan.totalFiles
    : normalizedDiscs.reduce((acc: number, d: any) => acc + (d?.filesCount || 0), 0);
  const planTotalBytes = typeof plan.totalBytes === "number"
    ? plan.totalBytes
    : (typeof plan.projectedTotalBytes === "number" ? plan.projectedTotalBytes : normalizedDiscs.reduce((acc: number, d: any) => acc + (d?.totalBytes || 0), 0));
  return {
    ...plan,
    discs: normalizedDiscs,
    totalFiles: planTotalFiles,
    totalBytes: planTotalBytes,
    formattedSize: typeof plan.formattedSize === "string" && plan.formattedSize.length > 0 ? plan.formattedSize : formatBytes(planTotalBytes),
  };
}
