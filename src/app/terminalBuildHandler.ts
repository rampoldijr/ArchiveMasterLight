// AM-F1 — Pure handler for terminal build progress status transitions.
// Extracted to enable deterministic behavioral testing of build terminal states
// (complete, completed-with-exclusions, completed-with-errors, cancelled, error)
// while keeping production logic in App.tsx strictly coupled and identical.

export type TerminalBuildOutcome =
  | "completed"
  | "completed-with-exclusions"
  | "failed"
  | "cancelled"
  | "interrupted"
  | null
  | undefined;

export interface TerminalBuildInputContext {
  activeBuildId: string | null;
  lastBuildOutcome: TerminalBuildOutcome;
  projectName?: string;
}

export interface TerminalBuildLogEntry {
  severity: "info" | "warn" | "error" | "success";
  message: string;
}

export interface TerminalBuildResult {
  action: "ignore" | "terminal-processed";
  buildStatus?: "complete" | "idle";
  buildPercent?: number;
  currentStepName?: string;
  lastBuildOutcome?: "completed" | "completed-with-exclusions" | "failed" | "cancelled";
  isBuildCompleted: boolean;
  statusBadgeText: string | null;
  filesArchived: number;
  filesExcluded: number;
  bytesArchived?: number;
  discsCount?: number;
  logs: TerminalBuildLogEntry[];
  destinationOutputPath?: string | null;
}

export function sanitizeProjectName(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, "_").trim() || "Archive";
}

export interface HistoryFoldersUpdateResult {
  updated: boolean;
  nextFolders: string[];
  parent: string | null;
}

export function computeHistoryFoldersUpdate(
  currentFolders: string[] = [],
  destinationOutputPath: string | null | undefined
): HistoryFoldersUpdateResult {
  if (!destinationOutputPath) {
    return { updated: false, nextFolders: currentFolders ?? [], parent: null };
  }
  const parent = destinationOutputPath.split(/[\\/]/).slice(0, -1).join("\\");
  const existing = currentFolders ?? [];
  if (parent && !existing.includes(parent)) {
    return { updated: true, nextFolders: [...existing, parent], parent };
  }
  return { updated: false, nextFolders: existing, parent: parent || null };
}

export interface HistoryFolderRegistrationContext {
  currentHistoryFolders: string[];
  destinationOutputPath: string | null | undefined;
  setAppSettings: (updater: (prev: any) => any) => void;
  writeSettingsFile?: (settings: Record<string, unknown>) => Promise<any> | void;
}

export function handleBuildCompletionHistoryFolders(
  context: HistoryFolderRegistrationContext
): HistoryFoldersUpdateResult {
  const result = computeHistoryFoldersUpdate(
    context.currentHistoryFolders,
    context.destinationOutputPath
  );
  if (result.updated) {
    context.setAppSettings((s: any) => ({ ...s, historyFolders: result.nextFolders }));
    void context.writeSettingsFile?.({ historyFolders: result.nextFolders });
  }
  return result;
}

export function isBuildCompletedStatus(
  buildStatus: string,
  lastBuildOutcome: TerminalBuildOutcome
): boolean {
  return (
    buildStatus === "complete" ||
    lastBuildOutcome === "completed" ||
    lastBuildOutcome === "completed-with-exclusions"
  );
}

export function getBuildStatusBadge(
  buildStatus: string,
  lastBuildOutcome: TerminalBuildOutcome
): { text: string; variant: "success" | "warning" | "error" } | null {
  if (lastBuildOutcome === "completed-with-exclusions") {
    return { text: "COMPLETED (EXCLUSIONS)", variant: "success" };
  }
  if (buildStatus === "complete" || lastBuildOutcome === "completed") {
    return { text: "COMPLETED", variant: "success" };
  }
  return null;
}

export function processTerminalBuildProgress(
  payload: {
    status: string;
    currentStepName?: string;
    filesArchived?: number;
    filesExcluded?: number;
    filesCopied?: number;
    totalFiles?: number;
    bytesCopied?: number;
    totalBytes?: number;
    discs?: string[];
    errors?: any[];
    error?: string;
    destinationMapping?: Record<string, string>;
  },
  context: TerminalBuildInputContext
): TerminalBuildResult {
  const isTerminalStatus =
    payload.status === "complete" ||
    payload.status === "completed-with-exclusions" ||
    payload.status === "canceled" ||
    payload.status === "error" ||
    payload.status === "completed-with-errors";

  if (!isTerminalStatus) {
    return {
      action: "ignore",
      isBuildCompleted: isBuildCompletedStatus("", context.lastBuildOutcome),
      statusBadgeText: null,
      filesArchived: 0,
      filesExcluded: 0,
      logs: [],
    };
  }

  // Cancellation guard: if previously cancelled or no active build, ignore late completion
  if (
    payload.status === "complete" ||
    payload.status === "completed-with-exclusions"
  ) {
    if (context.lastBuildOutcome === "cancelled" || !context.activeBuildId) {
      return {
        action: "ignore",
        isBuildCompleted: isBuildCompletedStatus("", context.lastBuildOutcome),
        statusBadgeText: null,
        filesArchived: 0,
        filesExcluded: 0,
        logs: [],
      };
    }

    const isWithExclusions = payload.status === "completed-with-exclusions";
    const outcome: "completed" | "completed-with-exclusions" = isWithExclusions
      ? "completed-with-exclusions"
      : "completed";

    const discList = payload.discs?.join(", ") ?? "unknown";
    const logs: TerminalBuildLogEntry[] = [];

    const filesArchived = payload.filesArchived ?? payload.filesCopied ?? 0;
    const filesExcluded = payload.filesExcluded ?? 0;
    const bytesArchived =
      typeof payload.bytesCopied === "number"
        ? payload.bytesCopied
        : (typeof payload.totalBytes === "number" ? payload.totalBytes : 0);
    const discsCount =
      Array.isArray(payload.discs) && payload.discs.length > 0
        ? payload.discs.length
        : 1;

    if (isWithExclusions) {
      logs.push({
        severity: "warn",
        message: `Archive build completed with ${filesExcluded} excluded file(s).`,
      });
      logs.push({
        severity: "success",
        message: `${payload.discs?.length ?? 0} discs created: ${discList}`,
      });
      logs.push({
        severity: "info",
        message: `Archived: ${filesArchived.toLocaleString()} files. Excluded: ${filesExcluded.toLocaleString()}.`,
      });
    } else {
      logs.push({
        severity: "success",
        message: `Archive build completed successfully.`,
      });
      logs.push({
        severity: "success",
        message: `${payload.discs?.length ?? 0} discs created: ${discList}`,
      });
      logs.push({
        severity: "info",
        message: `Total: ${payload.totalFiles?.toLocaleString() ?? "0"} files copied.`,
      });
    }

    let destinationOutputPath: string | null = null;
    const mapping = payload.destinationMapping;
    if (mapping && payload.discs && payload.discs[0] && mapping[payload.discs[0]]) {
      const disc1Dest = String(mapping[payload.discs[0]]).trim();
      const base = sanitizeProjectName(context.projectName || "");
      const disc1Clean = disc1Dest.replace(/[\\/]+$/, "");
      destinationOutputPath = disc1Clean.split(/[\\/]/).pop() === base ? disc1Clean : `${disc1Clean}\\${base}`;
    }

    return {
      action: "terminal-processed",
      buildStatus: "complete",
      buildPercent: 100,
      currentStepName: isWithExclusions
        ? (payload.currentStepName || "Completed with exclusions")
        : "Complete",
      lastBuildOutcome: outcome,
      isBuildCompleted: true,
      statusBadgeText: isWithExclusions ? "COMPLETED (EXCLUSIONS)" : "COMPLETED",
      filesArchived,
      filesExcluded,
      bytesArchived,
      discsCount,
      logs,
      destinationOutputPath,
    };
  }

  if (payload.status === "canceled") {
    return {
      action: "terminal-processed",
      buildStatus: "idle",
      lastBuildOutcome: "cancelled",
      isBuildCompleted: false,
      statusBadgeText: null,
      filesArchived: 0,
      filesExcluded: 0,
      logs: [
        {
          severity: "warn",
          message: "Build canceled by user.",
        },
      ],
    };
  }

  // Error or completed-with-errors
  const logs: TerminalBuildLogEntry[] = [];
  if (!payload.error && Array.isArray(payload.errors) && payload.errors.length > 0) {
    logs.push({
      severity: "error",
      message: `Build completed with errors (${payload.errors.length}). Check the build report for details.`,
    });
  } else {
    logs.push({
      severity: "error",
      message: payload.error || "Build failed.",
    });
  }

  return {
    action: "terminal-processed",
    buildStatus: "idle",
    lastBuildOutcome: "failed",
    isBuildCompleted: false,
    statusBadgeText: null,
    filesArchived: 0,
    filesExcluded: 0,
    logs,
  };
}
