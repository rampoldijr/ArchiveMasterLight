import {
  CheckCircle2, Search, FileText, FolderOpen,
  RotateCcw, ShieldCheck
} from "lucide-react";
import { Button } from "../ui/design";
import { formatBytes } from "../../../engine";
import type { BuildPlanResult } from "../../../types/electron";

export interface CompletedMetricsInput {
  archivePlan: BuildPlanResult | null;
  indexedFilesCount: number;
  completedFilesCount?: number;
  completedBytes?: number;
  completedDiscsCount?: number;
}

export interface CompletedMetrics {
  totalFiles: number;
  totalBytes: number;
  totalDiscs: number;
}

export function resolveCompletedMetrics(input: CompletedMetricsInput): CompletedMetrics {
  const totalFiles =
    typeof input.completedFilesCount === "number"
      ? input.completedFilesCount
      : (input.archivePlan?.totalFiles ?? input.indexedFilesCount);

  const totalBytes =
    typeof input.completedBytes === "number"
      ? input.completedBytes
      : (input.archivePlan?.totalBytes ?? 0);

  const totalDiscs =
    typeof input.completedDiscsCount === "number"
      ? input.completedDiscsCount
      : (input.archivePlan?.discs?.length ?? 1);

  return { totalFiles, totalBytes, totalDiscs };
}

export interface WorkspaceCompletedViewProps {
  projectName: string;
  archivePlan: BuildPlanResult | null;
  indexedFilesCount: number;
  lastBuildOutputPath?: string | null;
  completedFilesCount?: number;
  completedBytes?: number;
  completedDiscsCount?: number;
  onOpenGlobalSearch?: () => void;
  onOpenReports?: () => void;
  onOpenOutputFolder: () => void;
  onNewProject: () => void;
}

export function WorkspaceCompletedView({
  projectName,
  archivePlan,
  indexedFilesCount,
  lastBuildOutputPath,
  completedFilesCount,
  completedBytes,
  completedDiscsCount,
  onOpenGlobalSearch,
  onOpenReports,
  onOpenOutputFolder,
  onNewProject,
}: WorkspaceCompletedViewProps) {
  const { totalFiles, totalBytes, totalDiscs } = resolveCompletedMetrics({
    archivePlan,
    indexedFilesCount,
    completedFilesCount,
    completedBytes,
    completedDiscsCount,
  });

  return (
    <div className="mx-auto max-w-3xl py-8 space-y-6">
      {/* ─── HERO COMPLETION CARD ─── */}
      <div className="rounded-xl border border-success/30 bg-surface p-8 shadow-elevation-2 text-center space-y-6">
        <div className="mx-auto flex size-20 items-center justify-center rounded-2xl bg-success/15 text-success ring-1 ring-success/30">
          <ShieldCheck size={44} strokeWidth={2} />
        </div>

        <div className="space-y-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-success-subtle px-3 py-1 text-caption font-mono font-medium text-success border border-success/30">
            <CheckCircle2 size={13} /> 100% SHA-256 Verified Bit-by-Bit
          </span>
          <h1 className="text-display font-bold text-foreground tracking-tight">
            Archive Build Complete &amp; Verified
          </h1>
          <p className="text-body text-foreground-muted max-w-lg mx-auto">
            All files for <strong className="text-foreground">"{projectName}"</strong> were written to disc volumes and verified cryptographically against master hashes.
          </p>
        </div>

        {/* Aggregate Final Metrics */}
        <div className="grid grid-cols-3 gap-4 border-y border-border-subtle py-5">
          <div className="rounded-lg bg-surface-secondary/60 p-4 text-center">
            <div className="text-label font-medium uppercase tracking-wider text-foreground-subtle">
              Preserved Files
            </div>
            <div className="mt-1 font-mono text-2xl font-bold text-foreground">
              {totalFiles.toLocaleString()}
            </div>
          </div>

          <div className="rounded-lg bg-surface-secondary/60 p-4 text-center">
            <div className="text-label font-medium uppercase tracking-wider text-foreground-subtle">
              Physical Volumes
            </div>
            <div className="mt-1 font-mono text-2xl font-bold text-accent">
              {totalDiscs} {totalDiscs === 1 ? "Disc" : "Discs"}
            </div>
          </div>

          <div className="rounded-lg bg-surface-secondary/60 p-4 text-center">
            <div className="text-label font-medium uppercase tracking-wider text-foreground-subtle">
              Archived Data
            </div>
            <div className="mt-1 font-mono text-2xl font-bold text-success">
              {formatBytes(totalBytes)}
            </div>
          </div>
        </div>

        {/* Primary Action Buttons */}
        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          {onOpenGlobalSearch && (
            <Button
              variant="primary"
              size="lg"
              onClick={onOpenGlobalSearch}
              className="h-12 px-6 text-body font-semibold flex items-center gap-2 shadow-md"
            >
              <Search size={16} />
              <span>Open Global Search</span>
            </Button>
          )}

          {onOpenReports && (
            <Button
              variant="secondary"
              size="lg"
              onClick={onOpenReports}
              className="h-12 px-5 text-body font-medium flex items-center gap-2"
            >
              <FileText size={16} />
              <span>Audit Reports</span>
            </Button>
          )}

          {lastBuildOutputPath && (
            <Button
              variant={!onOpenGlobalSearch ? "primary" : "outline"}
              size="lg"
              onClick={onOpenOutputFolder}
              className={`h-12 px-6 text-body font-semibold flex items-center gap-2 ${!onOpenGlobalSearch ? "shadow-md" : ""}`}
            >
              <FolderOpen size={16} />
              <span>Open Target Folder</span>
            </Button>
          )}
        </div>

        <div className="pt-3 border-t border-border-subtle/60">
          <Button
            variant="ghost"
            size="sm"
            onClick={onNewProject}
            className="text-caption text-foreground-muted hover:text-foreground"
          >
            <RotateCcw size={13} className="mr-1.5" /> Start New Archive Project
          </Button>
        </div>
      </div>
    </div>
  );
}
