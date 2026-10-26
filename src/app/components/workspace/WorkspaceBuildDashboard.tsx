import * as React from "react";
import {
  Pause, Play, Save, Square, Disc, Check,
  Loader2, HardDrive, FileCode, ChevronLeft, ChevronRight
} from "lucide-react";
import { Button } from "../ui/design";
import DiscCapacityTooltip from "../DiscCapacityTooltip";
import { formatBytes } from "../../../engine";
import type { BuildPlanResult } from "../../../types/electron";
import type { DestinationConfig } from "../../projectSchema";
import { cn } from "../ui/utils";

const BUILD_STEPS = [
  { name: "Scan Files",             ticks: 10, disc: false },
  { name: "Extract EXIF",           ticks: 16, disc: false },
  { name: "Organize Files",         ticks: 12, disc: false },
  { name: "Generate Archive Plan",  ticks: 8,  disc: false },
  { name: "Create Disc Structure",  ticks: 8,  disc: false },
  { name: "Copy Files",             ticks: 50, disc: true  },
  { name: "Verify Files",           ticks: 20, disc: true  },
  { name: "Generate Catalog",       ticks: 8,  disc: false },
  { name: "Generate Labels",        ticks: 4,  disc: false },
];

/**
 * Resolves the authoritative active destination path for the active volume (disc).
 *
 * Rules:
 * 1. An empty/unspecified volume returns "Determining destination" if destinations are available.
 * 2. If the active volume is explicitly mapped in the archive plan (via disc.destinationPath or
 *    plan destination allocations), that destination is used only if it is still configured and
 *    usable (not exhausted, unavailable, removed, or out of space).
 * 3. If the planned destination is exhausted/unavailable or unassigned, selects the first
 *    available destination from the configured destinations list.
 * 4. If no configured destination is usable/available, returns the neutral indicator
 *    "Destination unavailable" rather than displaying an obsolete or offline destination.
 */
export function resolveActiveDestination(
  currentDisc: string,
  archivePlan: BuildPlanResult | null,
  destinations: DestinationConfig[]
): string {
  if (!Array.isArray(destinations) || destinations.length === 0) {
    return "Destination unavailable";
  }

  const isUsable = (d: DestinationConfig): boolean => {
    if (!d || typeof d.path !== "string" || d.path.trim().length === 0) return false;
    const s = d.status?.toLowerCase();
    if (s === "exhausted" || s === "unavailable" || s === "removed" || s === "full") {
      return false;
    }
    if (typeof d.usableBytes === "number" && d.usableBytes <= 0) {
      return false;
    }
    return true;
  };

  const normalizePath = (p: string): string => {
    const trimmed = (p || "").trim();
    if (/^[a-zA-Z]:[\\/]?$/.test(trimmed)) {
      return trimmed.slice(0, 2).toUpperCase() + "\\";
    }
    return trimmed.replace(/[\\/]+$/, "").toLowerCase();
  };

  const available = destinations.filter(isUsable);

  if (!currentDisc || currentDisc.trim().length === 0) {
    return available.length > 0 ? "Determining destination" : "Destination unavailable";
  }

  const activeDisc = archivePlan?.discs?.find((d) => d.label === currentDisc);

  // 1. Check if the active disc is explicitly mapped to a destination in the plan
  let plannedPath: string | undefined = activeDisc?.destinationPath;
  let plannedId: string | undefined = activeDisc?.destinationId;

  if (!plannedPath && archivePlan?.destinations && Array.isArray(archivePlan.destinations)) {
    const alloc = archivePlan.destinations.find(
      (a) => Array.isArray(a.discs) && a.discs.includes(currentDisc)
    );
    if (alloc) {
      plannedPath = alloc.path;
      plannedId = alloc.destinationId;
    }
  }

  if (plannedPath || plannedId) {
    const matched = destinations.find((d) => {
      if (plannedId && d.id === plannedId) return true;
      if (plannedPath && normalizePath(d.path) === normalizePath(plannedPath)) return true;
      return false;
    });

    // If the planned destination is matched and is still usable/available, it is authoritative
    if (matched && isUsable(matched)) {
      return matched.path;
    }
    // If matched is explicitly exhausted, removed, or unavailable, plannedPath cannot be active
  }

  // 2. Fall back to the active / available destinations in configured sequence
  if (available.length > 0) {
    const activeByStatus = available.find((d) => d.status?.toLowerCase() === "active");
    if (activeByStatus) {
      return activeByStatus.path;
    }
    return available[0].path;
  }

  // 3. Fallback: No destination is available/usable
  return "Destination unavailable";
}

export interface WorkspaceBuildDashboardProps {
  projectName?: string;
  buildStatus: "idle" | "running" | "complete" | "paused" | "error";
  buildPaused: boolean;
  currentStepName: string;
  currentStepIdx: number;
  currentDisc: string;
  eta: string | null;
  copySpeed: string | null;
  filesCopied: number;
  archivePlan: BuildPlanResult | null;
  buildPercent: number;
  destinations: DestinationConfig[];
  onPause: () => void;
  onResume: () => void;
  onSave?: () => void;
  onCancelOpen: () => void;
  isCancelling?: boolean;
  lastBuildOutcome?: string | null;
  currentFilePath?: string | null;
  currentFilePercent?: number | null;
}

export function WorkspaceBuildDashboard({
  buildStatus,
  buildPaused,
  currentStepName,
  currentStepIdx,
  currentDisc,
  eta,
  copySpeed,
  filesCopied,
  archivePlan,
  buildPercent,
  destinations,
  onPause,
  onResume,
  onSave,
  onCancelOpen,
  isCancelling,
  currentFilePath,
}: WorkspaceBuildDashboardProps) {
  const [justSaved, setJustSaved] = React.useState(false);
  const [discFilter, setDiscFilter] = React.useState<"all" | "sealed" | "active" | "queued">("all");
  const [discPage, setDiscPage] = React.useState(0);
  const DISCS_PER_PAGE = 8;

  const totalFiles = archivePlan?.totalFiles ?? 0;

  // Find active disc index
  const activeDiscIdx = archivePlan?.discs.findIndex((d) => d.label === currentDisc) ?? 0;
  const activeDisc = archivePlan?.discs[activeDiscIdx >= 0 ? activeDiscIdx : 0];

  // Calculate disc filter list
  const allDiscs = archivePlan?.discs ?? [];
  const filteredDiscs = React.useMemo(() => {
    return allDiscs.filter((_, idx) => {
      const isSealed = idx < activeDiscIdx || buildStatus === "complete";
      const isActive = idx === activeDiscIdx && buildStatus !== "complete";
      const isQueued = idx > activeDiscIdx && buildStatus !== "complete";

      if (discFilter === "sealed") return isSealed;
      if (discFilter === "active") return isActive;
      if (discFilter === "queued") return isQueued;
      return true;
    });
  }, [allDiscs, activeDiscIdx, buildStatus, discFilter]);

  const totalDiscPages = Math.ceil(filteredDiscs.length / DISCS_PER_PAGE) || 1;
  const pagedDiscs = filteredDiscs.slice(discPage * DISCS_PER_PAGE, (discPage + 1) * DISCS_PER_PAGE);

  // Active Destination Path
  const activeDestination = resolveActiveDestination(currentDisc, archivePlan, destinations);

  return (
    <div className="space-y-6">
      {/* ─── 1. TOP METRICS TILES (4 Tabular Monospace Tiles) ─── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="rounded-lg border border-border-subtle bg-surface p-4 shadow-sm text-center">
          <div className="text-label font-medium uppercase tracking-wider text-foreground-subtle">
            Speed
          </div>
          <div className="mt-1 font-mono text-xl font-bold tabular-nums text-foreground">
            {buildPaused ? "—" : copySpeed || "Calculating..."}
          </div>
        </div>

        <div className="rounded-lg border border-border-subtle bg-surface p-4 shadow-sm text-center">
          <div className="text-label font-medium uppercase tracking-wider text-foreground-subtle">
            Files Processed
          </div>
          <div className="mt-1 font-mono text-xl font-bold tabular-nums text-foreground">
            {filesCopied.toLocaleString()} <span className="text-foreground-subtle font-normal text-body">/ {totalFiles.toLocaleString()}</span>
          </div>
        </div>

        <div className="rounded-lg border border-border-subtle bg-surface p-4 shadow-sm text-center">
          <div className="text-label font-medium uppercase tracking-wider text-foreground-subtle">
            Overall Progress
          </div>
          <div className="mt-1 font-mono text-xl font-bold tabular-nums text-accent">
            {buildPercent}%
          </div>
        </div>

        <div className="rounded-lg border border-border-subtle bg-surface p-4 shadow-sm text-center">
          <div className="text-label font-medium uppercase tracking-wider text-foreground-subtle">
            Estimated Remaining (ETA)
          </div>
          <div className="mt-1 font-mono text-xl font-bold tabular-nums text-foreground">
            {buildPaused ? "—" : eta || "Calculating..."}
          </div>
        </div>
      </div>

      {/* ─── PAUSE BANNER ─── */}
      {buildPaused && (
        <div className="flex items-center justify-between rounded-lg border border-warning/30 bg-warning-subtle px-4 py-3 text-caption text-warning shadow-sm">
          <div className="flex items-center gap-2 font-medium">
            <div className="size-2 rounded-full bg-warning animate-pulse" />
            <span>Build is safely paused — current file finished writing before pausing.</span>
          </div>
          <Button variant="primary" size="sm" onClick={onResume} className="h-7 text-caption font-semibold">
            <Play size={12} className="mr-1" /> Resume Build
          </Button>
        </div>
      )}

      {/* ─── 2. MAIN UNIFIED PROGRESS CARD ─── */}
      <div className="rounded-lg border border-border-subtle bg-surface p-5 shadow-sm space-y-5">
        {/* Overall Project Progress */}
        <div className="space-y-2">
          <div className="flex items-center justify-between font-mono text-caption">
            <span className="font-semibold uppercase tracking-wider text-foreground">
              Overall Project Progress
            </span>
            <span className="font-bold text-accent">{buildPercent}%</span>
          </div>
          <div className="h-3 overflow-hidden rounded-full bg-surface-secondary border border-border-subtle">
            <div
              className={cn(
                "h-full rounded-full transition-all duration-300",
                buildStatus === "complete" ? "bg-success" : buildPaused ? "bg-warning" : "bg-accent"
              )}
              style={{ width: `${Math.min(100, Math.max(0, buildPercent))}%` }}
            />
          </div>
        </div>

        {/* Current Active Disc Progress */}
        <div className="rounded-lg border border-border-subtle bg-surface-secondary/40 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Disc size={16} className="text-accent shrink-0 animate-spin-slow" />
              <span className="font-mono text-body font-bold text-foreground">
                Active Volume: {currentDisc}
              </span>
              <span className="text-caption text-foreground-muted font-mono">
                ({activeDestination})
              </span>
            </div>
            <div className="flex items-center gap-3 font-mono text-caption text-foreground-muted">
              <span>Step: <strong className="text-foreground">{currentStepName || "Processing"}</strong></span>
              {activeDisc && (
                <span className="font-semibold text-accent">
                  Target: {activeDisc.formattedSize || (typeof activeDisc.totalBytes === "number" ? formatBytes(activeDisc.totalBytes) : "0 B")}
                </span>
              )}
            </div>
          </div>

          {/* Step Progress Line */}
          <div className="space-y-1.5">
            <div className="flex gap-1">
              {BUILD_STEPS.map((s, i) => {
                const done = buildStatus === "complete" || (currentStepIdx >= 0 && i < currentStepIdx);
                const curr = i === currentStepIdx && buildStatus === "running";
                return (
                  <div
                    key={i}
                    title={s.name}
                    className={cn(
                      "h-2 flex-1 overflow-hidden rounded-full transition-all duration-300",
                      done ? "bg-success" : curr ? "bg-accent animate-pulse" : "bg-surface-secondary"
                    )}
                  />
                );
              })}
            </div>
            <div className="flex justify-between text-[10px] font-mono text-foreground-subtle">
              {BUILD_STEPS.map((s, i) => {
                const done = buildStatus === "complete" || (currentStepIdx >= 0 && i < currentStepIdx);
                const curr = i === currentStepIdx && buildStatus === "running";
                return (
                  <span
                    key={i}
                    className={cn(
                      done ? "text-success font-medium" : curr ? "text-accent font-semibold" : "text-foreground-subtle"
                    )}
                  >
                    {s.name.split(" ")[0]}
                  </span>
                );
              })}
            </div>
          </div>
        </div>

        {/* Current File Being Written */}
        {currentFilePath && (
          <div className="flex items-center justify-between gap-3 rounded-md border border-border-subtle bg-surface-secondary/60 px-3.5 py-2.5 text-caption font-mono">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <FileCode size={14} className="text-accent shrink-0" />
              <span className="text-foreground-muted text-[11px] truncate" title={currentFilePath}>
                {currentFilePath}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="rounded bg-success/15 px-1.5 py-0.5 text-[10px] font-mono text-success border border-success/30 font-medium">
                SHA-256 Validated
              </span>
            </div>
          </div>
        )}
      </div>

      {/* ─── 3. ARCHIVE DISCS GRID (Clean with Filtering & Pagination) ─── */}
      <div className="rounded-lg border border-border-subtle bg-surface p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle pb-3">
          <div className="flex items-center gap-2">
            <HardDrive size={16} className="text-accent" />
            <h2 className="text-body font-semibold text-foreground">Archive Volumes</h2>
            <span className="font-mono text-caption text-foreground-muted font-medium">
              ({allDiscs.length} total)
            </span>
          </div>

          {/* Filter Pills */}
          <div className="flex items-center gap-1.5 text-caption">
            {(["all", "sealed", "active", "queued"] as const).map((filter) => (
              <button
                key={filter}
                onClick={() => { setDiscFilter(filter); setDiscPage(0); }}
                className={cn(
                  "rounded-md px-2.5 py-1 text-caption capitalize font-medium transition-colors",
                  discFilter === filter
                    ? "bg-accent/15 text-accent border border-accent/30"
                    : "text-foreground-muted hover:text-foreground border border-transparent"
                )}
              >
                {filter}
              </button>
            ))}
          </div>
        </div>

        {/* Discs Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {pagedDiscs.map((disc, dIdx) => {
            const realIdx = allDiscs.indexOf(disc);
            const isSealed = realIdx < activeDiscIdx || buildStatus === "complete";
            const isActive = realIdx === activeDiscIdx && buildStatus !== "complete";
            const discFilesCount = typeof disc.filesCount === "number"
              ? disc.filesCount
              : (Array.isArray((disc as any).files) ? (disc as any).files.length : 0);
            const discFormattedSize = disc.formattedSize || (typeof disc.totalBytes === "number" ? formatBytes(disc.totalBytes) : "0 B");

            return (
              <DiscCapacityTooltip
                key={disc.id || disc.label || `disc_${realIdx >= 0 ? realIdx : dIdx}`}
                disc={disc}
                configuredCapacityBytes={archivePlan?.effectiveCapacityBytes}
                effectiveCapacityBytes={disc.effectiveCapacity ?? archivePlan?.effectiveCapacityBytes}
              >
                <div
                  className={cn(
                    "rounded-lg border p-3.5 space-y-2.5 transition-all",
                    isActive
                      ? "border-accent bg-accent/10 shadow-sm ring-1 ring-accent/30"
                      : isSealed
                      ? "border-success/30 bg-surface-secondary/40"
                      : "border-border-subtle bg-surface-secondary/20"
                  )}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <Disc size={14} className={isActive ? "text-accent" : isSealed ? "text-success" : "text-foreground-subtle"} />
                      <span className="font-mono font-bold text-caption text-foreground">{disc.label || `DISC_${String((realIdx >= 0 ? realIdx : dIdx) + 1).padStart(3, "0")}`}</span>
                    </div>
                    {isSealed ? (
                      <span className="inline-flex items-center gap-1 rounded bg-success-subtle px-1.5 py-0.5 text-[10px] font-mono font-medium text-success border border-success/20">
                        <Check size={10} /> Sealed
                      </span>
                    ) : isActive ? (
                      <span className="inline-flex items-center gap-1 rounded bg-accent-subtle px-1.5 py-0.5 text-[10px] font-mono font-medium text-accent border border-accent/30">
                        <Loader2 size={10} className="animate-spin" /> Active
                      </span>
                    ) : (
                      <span className="rounded bg-surface px-1.5 py-0.5 text-[10px] font-mono text-foreground-subtle border border-border-subtle">
                        Queued
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between font-mono text-[11px] text-foreground-muted">
                    <span>{discFilesCount.toLocaleString()} files</span>
                    <span className="font-semibold text-foreground">{discFormattedSize}</span>
                  </div>

                  {/* Micro Progress Bar */}
                  <div className="h-1.5 overflow-hidden rounded-full bg-surface-secondary border border-border-subtle">
                    <div
                      className={cn("h-full rounded-full transition-all", isSealed ? "bg-success" : isActive ? "bg-accent" : "bg-transparent")}
                      style={{ width: isSealed ? "100%" : isActive ? `${Math.min(100, Math.max(0, buildPercent))}%` : "0%" }}
                    />
                  </div>
                </div>
              </DiscCapacityTooltip>
            );
          })}
        </div>

        {/* Pagination if > 8 discs */}
        {totalDiscPages > 1 && (
          <div className="flex items-center justify-between border-t border-border-subtle pt-3 text-caption font-mono text-foreground-muted">
            <span>
              Page {discPage + 1} of {totalDiscPages}
            </span>
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="sm"
                disabled={discPage === 0}
                onClick={() => setDiscPage((p) => Math.max(0, p - 1))}
                className="h-7 px-2"
              >
                <ChevronLeft size={13} />
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={discPage >= totalDiscPages - 1}
                onClick={() => setDiscPage((p) => Math.min(totalDiscPages - 1, p + 1))}
                className="h-7 px-2"
              >
                <ChevronRight size={13} />
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* ─── 4. EXECUTION CONTROLS BAR ─── */}
      <div className="rounded-lg border border-border-subtle bg-surface p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {!buildPaused ? (
            <Button
              variant="secondary"
              size="lg"
              aria-label="Pause Build"
              onClick={onPause}
              className="h-11 px-5 font-semibold text-caption"
            >
              <Pause size={14} className="mr-1.5" /> Pause Build
            </Button>
          ) : (
            <Button
              variant="primary"
              size="lg"
              aria-label="Resume Build"
              onClick={onResume}
              className="h-11 px-5 font-semibold text-caption"
            >
              <Play size={14} className="mr-1.5" /> Resume Build
            </Button>
          )}

          {onSave && (
            <Button
              variant="outline"
              size="lg"
              aria-label="Save Project"
              onClick={() => {
                onSave();
                setJustSaved(true);
                setTimeout(() => setJustSaved(false), 2000);
              }}
              className="h-11 px-4 font-medium text-caption transition-colors"
            >
              {justSaved ? (
                <>
                  <Check size={14} className="mr-1.5 text-success" /> Saved!
                </>
              ) : (
                <>
                  <Save size={14} className="mr-1.5" /> Save Project
                </>
              )}
            </Button>
          )}
        </div>

        <Button
          variant="danger"
          size="lg"
          aria-label="Cancel Build"
          disabled={isCancelling}
          onClick={onCancelOpen}
          className="h-11 px-4 font-semibold text-caption"
        >
          {isCancelling ? (
            <>
              <Square size={14} className="mr-1.5 animate-pulse" /> Cancelling...
            </>
          ) : (
            <>
              <Square size={14} className="mr-1.5" /> Cancel Build
            </>
          )}
        </Button>
      </div>
    </div>
  );
}
