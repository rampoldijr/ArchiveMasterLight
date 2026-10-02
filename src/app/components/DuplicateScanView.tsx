import { Button, ProgressBar, Spinner, StatusBadge, type Status } from "./ui/design";
import { Play, Square, RefreshCw, AlertCircle, Search, Hash, Layers } from "lucide-react";

export interface DuplicateScanProgress {
  phase?: string;
  current?: number;
  total?: number;
  scanned?: number;
  groups?: number;
  candidates?: number;
  skipped?: number;
}

export interface DuplicateScanViewProps {
  page: "setup" | "running" | "done";
  progress: DuplicateScanProgress | null;
  cancelling: boolean;
  foldersCount: number;
  errorMsg?: string | null;
  onStartScan: () => void;
  onRequestCancel: () => void;
  onRerun?: () => void;
}

export const progressLabel = (phase: string | undefined): string => {
  switch (phase) {
    case "scanning":
      return "Scanning";
    case "scanned":
      return "Indexing";
    case "grouped":
      return "Grouping";
    case "hashing":
      return "Hashing";
    case "complete":
      return "Complete";
    default:
      return phase || "Preparing";
  }
};

export const progressPhaseDescription = (phase: string | undefined, cancelling: boolean): string => {
  if (cancelling) return "Stopping scan gracefully — preserving partial results…";
  switch (phase) {
    case "scanning":
      return "Traversing directory trees and collecting candidate file entries";
    case "scanned":
      return "Sorting and indexing candidate files by size";
    case "grouped":
      return "Clustering files with matching size boundaries into candidate groups";
    case "hashing":
      return "Computing authoritative SHA-256 hashes and perceptual signatures";
    case "complete":
      return "Finalizing analysis and constructing duplicate group metrics";
    default:
      return "Initializing duplicate scan engine…";
  }
};

export function DuplicateScanView({
  page,
  progress,
  cancelling,
  foldersCount,
  errorMsg,
  onStartScan,
  onRequestCancel,
  onRerun,
}: DuplicateScanViewProps) {
  const isRunning = page === "running";
  const phase = progress?.phase;
  const isHashing = phase === "hashing";
  const hasTotal = typeof progress?.total === "number" && progress.total > 0;
  const currentHashed = progress?.current ?? 0;
  const totalFiles = progress?.total ?? 0;
  const scannedFiles = typeof progress?.scanned === "number" ? progress.scanned : 0;
  const candidateGroups = progress?.groups ?? progress?.candidates ?? 0;

  const progressPercent = isHashing && hasTotal ? Math.round((currentHashed / totalFiles) * 100) : undefined;

  const getStatusBadgeType = (): Status => {
    if (cancelling) return "warning";
    if (isRunning) return "info";
    if (page === "done") return errorMsg ? "error" : "success";
    return "neutral";
  };

  return (
    <div className="space-y-4" data-testid="duplicate-scan-view">
      {isRunning ? (
        <div
          className="rounded-xl border border-border-subtle bg-surface-secondary/40 p-4 shadow-sm transition-all"
          role="region"
          aria-label="Scan in progress"
        >
          {/* Level 1: Primary State Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-border-subtle">
            <div className="flex items-center gap-3">
              <div className="flex size-9 items-center justify-center rounded-lg bg-surface border border-border-subtle shadow-xs">
                {cancelling ? (
                  <AlertCircle size={18} className="text-warning animate-pulse" aria-hidden />
                ) : (
                  <Spinner className="size-4.5 text-accent" />
                )}
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-body font-semibold text-foreground">
                    {cancelling ? "Cancelling…" : progressLabel(phase)}
                  </h3>
                  <StatusBadge
                    status={getStatusBadgeType()}
                    label={cancelling ? "Cancelling" : isRunning ? "Running" : "Idle"}
                  />
                </div>
                <p className="text-caption text-foreground-muted">
                  {progressPhaseDescription(phase, cancelling)}
                </p>
              </div>
            </div>

            <Button
              variant="danger"
              size="sm"
              onClick={onRequestCancel}
              disabled={cancelling}
              className="shrink-0"
            >
              <Square size={14} aria-hidden />
              {cancelling ? "Cancelling…" : "Cancel analysis"}
            </Button>
          </div>

          {/* Level 2: Progress Metric Cards & Visual Bar */}
          <div className="pt-3 space-y-3">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {/* Discovery Metric */}
              <div className="flex items-center gap-2.5 rounded-lg border border-border-subtle bg-surface px-3 py-2">
                <Search size={16} className="text-foreground-subtle shrink-0" aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-medium text-foreground-muted uppercase tracking-wider">
                    Files Discovered
                  </div>
                  <div className="font-mono text-body font-semibold text-foreground">
                    {scannedFiles.toLocaleString()} files discovered
                  </div>
                </div>
              </div>

              {/* Hashing Metric */}
              <div className="flex items-center gap-2.5 rounded-lg border border-border-subtle bg-surface px-3 py-2">
                <Hash size={16} className="text-accent shrink-0" aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-medium text-foreground-muted uppercase tracking-wider">
                    Content Hashed
                  </div>
                  <div className="font-mono text-body font-semibold text-foreground">
                    {isHashing && hasTotal ? `${currentHashed} / ${totalFiles} hashed` : isHashing ? `${currentHashed} hashed` : "—"}
                  </div>
                </div>
              </div>

              {/* Candidate Groups Metric */}
              <div className="flex items-center gap-2.5 rounded-lg border border-border-subtle bg-surface px-3 py-2">
                <Layers size={16} className="text-foreground-subtle shrink-0" aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-medium text-foreground-muted uppercase tracking-wider">
                    Candidate Groups
                  </div>
                  <div className="font-mono text-body font-semibold text-foreground">
                    {candidateGroups > 0 ? `${candidateGroups} candidate group(s)` : "—"}
                  </div>
                </div>
              </div>
            </div>

            {/* Level 2: Progress Bar */}
            <div className="space-y-1.5" role="status" aria-live="polite">
              <div className="flex items-center justify-between text-caption font-mono text-foreground-muted">
                <span>
                  {isHashing && progressPercent !== undefined
                    ? `Phase 2/2: Hashing content (${progressPercent}%)`
                    : phase === "scanning"
                    ? `Phase 1/2: Discovering files (${scannedFiles} found)`
                    : phase === "grouped"
                    ? "Evaluating duplicate candidates…"
                    : "Preparing…"}
                </span>
                {progressPercent !== undefined && <span className="font-bold text-accent">{progressPercent}%</span>}
              </div>
              <ProgressBar
                value={progressPercent}
                status={isHashing ? "in-progress" : "info"}
                aria-label="Scan progress bar"
              />
            </div>
          </div>
        </div>
      ) : (
        /* Setup / Ready Actions */
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="primary"
            onClick={onStartScan}
            disabled={foldersCount === 0}
          >
            <Play size={16} aria-hidden /> Start analysis
          </Button>
          {page === "done" && onRerun && (
            <Button
              variant="secondary"
              onClick={onRerun}
            >
              <RefreshCw size={14} aria-hidden /> Re-run
            </Button>
          )}
          {foldersCount === 0 && (
            <span className="text-caption text-foreground-muted">
              Select at least one folder or drive above to start.
            </span>
          )}
        </div>
      )}

      {/* Level 3: Error Banner */}
      {errorMsg && (
        <div
          className="flex items-center gap-2.5 rounded-lg border border-error/30 bg-error-subtle px-3.5 py-2.5 text-caption text-error"
          role="alert"
        >
          <AlertCircle size={16} className="shrink-0 text-error" aria-hidden />
          <span className="font-medium">{errorMsg}</span>
        </div>
      )}
    </div>
  );
}
