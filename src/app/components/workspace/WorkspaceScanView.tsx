// Workspace Scan View — Focused scanning execution view
import { Square, Loader2, Folder, Pause, Play } from "lucide-react";
import { Button } from "../ui/design";

interface WorkspaceScanViewProps {
  scanProgress: {
    filesCount: number;
    directories: number;
    currentFolder?: string;
  };
  sourceFolders?: string[];
  isPaused?: boolean;
  onPauseScan?: () => void;
  onResumeScan?: () => void;
  onCancelScan: () => void;
  isCancelling?: boolean;
}

export function WorkspaceScanView({
  scanProgress,
  isPaused = false,
  onPauseScan,
  onResumeScan,
  onCancelScan,
  isCancelling = false,
}: WorkspaceScanViewProps) {
  return (
    <div className="mx-auto max-w-2xl py-12 space-y-8">
      {/* Central Scanning Card */}
      <div className="rounded-xl border border-border-subtle bg-surface p-8 shadow-elevation-2 text-center space-y-6">
        <div className="mx-auto flex size-16 items-center justify-center rounded-2xl bg-accent/15 text-accent ring-1 ring-accent/30">
          {isPaused ? (
            <Pause size={32} className="text-warning" />
          ) : (
            <Loader2 size={32} className="animate-spin" />
          )}
        </div>

        <div className="space-y-2">
          <h2 className="text-display font-semibold text-foreground tracking-tight">
            {isPaused ? "Scan Paused" : "Scanning Sources..."}
          </h2>
          <p className="text-caption text-foreground-muted">
            {isPaused
              ? "The scan is temporarily suspended. You can resume or cancel at any time."
              : "Indexing directory trees, timestamps, and file metadata non-destructively."}
          </p>
        </div>

        {/* Live Metrics Grid */}
        <div className="grid grid-cols-2 gap-4 border-y border-border-subtle py-5">
          <div className="rounded-lg bg-surface-secondary/60 p-3.5 text-center">
            <div className="text-label font-medium uppercase tracking-wider text-foreground-subtle">
              Files Discovered
            </div>
            <div className="mt-1 font-mono text-2xl font-bold text-foreground">
              {scanProgress.filesCount.toLocaleString()}
            </div>
          </div>
          <div className="rounded-lg bg-surface-secondary/60 p-3.5 text-center">
            <div className="text-label font-medium uppercase tracking-wider text-foreground-subtle">
              Folders Traversed
            </div>
            <div className="mt-1 font-mono text-2xl font-bold text-accent">
              {scanProgress.directories.toLocaleString()}
            </div>
          </div>
        </div>

        {/* Current Folder Info */}
        {scanProgress.currentFolder && (
          <div className="flex items-center gap-2 rounded-md bg-surface-secondary/40 px-3 py-2 text-caption text-foreground-muted truncate">
            <Folder size={14} className="text-accent shrink-0" />
            <span className="font-mono text-xs truncate" title={scanProgress.currentFolder}>
              {scanProgress.currentFolder}
            </span>
          </div>
        )}

        {/* Actions Bar (Pause/Resume + Cancel) */}
        <div className="pt-2 flex items-center justify-center gap-3">
          {isPaused ? (
            <Button
              variant="primary"
              size="lg"
              onClick={onResumeScan}
              disabled={isCancelling}
              className="h-11 px-6 text-caption font-semibold flex items-center gap-2"
            >
              <Play size={14} />
              <span>Resume Scan</span>
            </Button>
          ) : (
            <Button
              variant="secondary"
              size="lg"
              onClick={onPauseScan}
              disabled={isCancelling}
              className="h-11 px-6 text-caption font-semibold flex items-center gap-2"
            >
              <Pause size={14} />
              <span>Pause Scan</span>
            </Button>
          )}

          <Button
            variant="danger"
            size="lg"
            onClick={onCancelScan}
            disabled={isCancelling}
            className="h-11 px-6 text-caption font-semibold flex items-center gap-2"
          >
            <Square size={14} />
            <span>{isCancelling ? "Cancelling..." : "Cancel Scan"}</span>
          </Button>
        </div>
      </div>
    </div>
  );
}
