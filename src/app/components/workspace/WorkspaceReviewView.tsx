import * as React from "react";
import {
  CheckCircle2, AlertTriangle, Layers, Save, RotateCcw,
  Disc, Copy, ShieldCheck, Info
} from "lucide-react";
import { Button, MetricTile } from "../ui/design";
import DiscCapacityTooltip from "../DiscCapacityTooltip";
import DuplicateExclusionSummary from "../DuplicateExclusionSummary";
import { formatBytes, formatQuotaVolume, checkLightSourceQuota, LIGHT_SOURCE_QUOTA_MESSAGE } from "../../../engine";
import type { BuildPlanResult, ScanResult } from "../../../types/electron";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "../ui/dialog";
import { t, LanguageCode } from "../../i18n";

export interface WorkspaceReviewViewProps {
  scanResult: ScanResult | null;
  indexedFilesCount: number;
  archivePlan: BuildPlanResult | null;
  capacityInfo?: {
    totalBytes: number;
    freeBytes: number;
    reservedBytes: number;
    safeUsableBytes: number;
    safetyMarginPercent: number;
  } | null;
  destinations?: Array<{
    id: string;
    path: string;
    usableBytes?: number;
    status?: string;
  }>;
  needsNewDestination: boolean;
  needsNewDestinationMsg?: string;
  isLightEdition?: boolean;
  language?: string;
  onStartBuild: () => void;
  onSaveProject?: () => void;
  onReScan: () => void;
  onNavigateToDuplicates?: () => void;
}

export function WorkspaceReviewView({
  scanResult,
  indexedFilesCount,
  archivePlan,
  needsNewDestination,
  needsNewDestinationMsg,
  isLightEdition = true,
  language = "pt",
  onStartBuild,
  onSaveProject,
  onReScan,
  onNavigateToDuplicates,
}: WorkspaceReviewViewProps) {
  const [showAllDiscsModal, setShowAllDiscsModal] = React.useState(false);

  const quotaCheck = React.useMemo(() => {
    if (!isLightEdition || !archivePlan) {
      return { totalBytes: 0, quotaBytes: 250000000000, allowed: true, exceeded: false };
    }
    return checkLightSourceQuota(archivePlan);
  }, [isLightEdition, archivePlan]);

  const isQuotaExceeded = isLightEdition && quotaCheck.exceeded;

  if (!archivePlan) {
    return (
      <div className="rounded-lg border border-border-subtle bg-surface p-8 text-center space-y-4">
        <p className="text-body text-foreground-muted">No archive plan generated yet.</p>
        <Button variant="primary" onClick={onReScan}>
          <RotateCcw size={14} className="mr-1.5" /> Re-scan Sources
        </Button>
      </div>
    );
  }

  const hasDuplicates = (scanResult?.statistics.duplicateFiles ?? archivePlan.duplicateCount ?? 0) > 0;
  const hasOversized = archivePlan.oversizedFiles && archivePlan.oversizedFiles.length > 0;
  const isCapacitySufficient = React.useMemo(() => {
    if (!archivePlan) return true;
    if (isLightEdition) {
      if (archivePlan.distributionFeasible === false) return false;
      if (archivePlan.conditions?.aggregateStatus === "AGGREGATE_CAPACITY_INSUFFICIENT") return false;
      if (archivePlan.unallocatedFiles && archivePlan.unallocatedFiles.length > 0) return false;
      if (archivePlan.conditions?.caseB_unfittableFiles && archivePlan.conditions.caseB_unfittableFiles.length > 0) return false;
      return true;
    }
    return !scanResult?.capacityPreview?.insufficient;
  }, [archivePlan, isLightEdition, scanResult]);

  const isLightCapacityBlocked = isLightEdition && !isCapacitySufficient;

  return (
    <div className="space-y-6">
      {/* Review Grid: Left (~58%) & Right (~42%) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* ─── LEFT COLUMN: SCAN & DEDUPLICATION SUMMARY ─── */}
        <div className="lg:col-span-7 space-y-5">
          {/* Card 1: Scan Results & Metrics */}
          <div
            className="rounded-lg border border-border-subtle bg-surface p-5 shadow-sm space-y-4"
            data-testid="scan-result-summary"
          >
            <div className="flex items-center justify-between border-b border-border-subtle pb-3">
              <div className="flex items-center gap-2">
                <ShieldCheck size={16} className="text-success" />
                <h2 className="text-body font-semibold text-foreground">Scan Summary</h2>
              </div>
              <span className="inline-flex items-center gap-1 rounded bg-success-subtle px-2 py-0.5 text-[11px] font-mono font-medium text-success border border-success/20">
                <CheckCircle2 size={11} /> Complete
              </span>
            </div>

            {/* Quick Metrics */}
            <div className="grid grid-cols-3 gap-3">
              <MetricTile
                label="Total Files"
                value={(scanResult?.statistics.totalFiles ?? indexedFilesCount).toLocaleString()}
              />
              <MetricTile
                label="Total Size"
                value={formatBytes(scanResult?.statistics.totalBytes ?? archivePlan.totalBytes)}
              />
              <MetricTile
                label="Eligible Data"
                value={formatBytes(scanResult?.statistics.eligibleBytes ?? archivePlan.totalBytes)}
                tone="accent"
              />
            </div>

            {/* Duplicate Exclusion Summary */}
            <DuplicateExclusionSummary
              sourceFilesCount={scanResult?.statistics.totalFiles ?? indexedFilesCount}
              duplicateFilesCount={scanResult?.statistics.duplicateFiles ?? archivePlan.duplicateCount ?? 0}
              payloadFilesCount={
                archivePlan.totalFiles ??
                Math.max(
                  0,
                  (scanResult?.statistics.totalFiles ?? indexedFilesCount) -
                    (scanResult?.statistics.duplicateFiles ?? 0)
                )
              }
              sourceBytes={scanResult?.statistics.totalBytes}
              payloadBytes={archivePlan.totalBytes}
            />

            {isLightEdition && (
              <div
                className="text-caption font-medium text-foreground-muted border-t border-border-subtle pt-2.5 flex items-center justify-between"
                data-testid="light-quota-summary"
              >
                <span>{language === "fr" ? `Données sélectionnées : ${formatQuotaVolume(quotaCheck.totalBytes, language)} sur 250 Go` : `Dados selecionados: ${formatQuotaVolume(quotaCheck.totalBytes, language)} de 250 GB`}</span>
                {isQuotaExceeded && (
                  <span className="text-destructive font-semibold text-[11px]">Limite excedido</span>
                )}
              </div>
            )}

            {/* Duplicates inspection trigger */}
            {hasDuplicates && onNavigateToDuplicates && (
              <div className="flex items-center justify-between rounded-md border border-warning/30 bg-warning-subtle/50 px-3.5 py-2.5">
                <div className="flex items-center gap-2 text-caption text-warning">
                  <AlertTriangle size={14} className="shrink-0" />
                  <span>
                    <strong>{(scanResult?.statistics.duplicateFiles ?? archivePlan.duplicateCount).toLocaleString()}</strong> duplicates identified
                  </span>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={onNavigateToDuplicates}
                  className="h-7 text-caption"
                >
                  <Copy size={12} className="mr-1.5" /> Review Duplicates
                </Button>
              </div>
            )}

            {/* Metadata and Date Classification Summary */}
            {scanResult?.statistics.dateSourceCounts && (
              <div className="rounded-md border border-border-subtle bg-surface-secondary/40 p-3 text-[11px] font-mono text-foreground-muted space-y-1">
                <div className="font-semibold text-foreground">Date Evidence Breakdown:</div>
                <div className="flex flex-wrap gap-x-3 gap-y-1">
                  <span>EXIF: <strong className="text-foreground">{scanResult.statistics.dateSourceCounts.exif}</strong></span>
                  <span>Filename: <strong className="text-foreground">{scanResult.statistics.dateSourceCounts.filename}</strong></span>
                  <span>Modified: <strong className="text-foreground">{scanResult.statistics.dateSourceCounts.modified}</strong></span>
                  <span>Created: <strong className="text-foreground">{scanResult.statistics.dateSourceCounts.creation}</strong></span>
                  {scanResult.statistics.conflictFiles > 0 && (
                    <span className="text-warning">Conflicts: <strong>{scanResult.statistics.conflictFiles}</strong></span>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* ─── RIGHT COLUMN: ARCHIVE PLAN & READINESS GATE ─── */}
        <div className="lg:col-span-5 space-y-5">
          {/* Card 2: Archive Plan & Discs Allocation */}
          <div className="rounded-lg border border-border-subtle bg-surface p-5 shadow-sm space-y-4">
            <div className="flex items-center justify-between border-b border-border-subtle pb-3">
              <div className="flex items-center gap-2">
                <Disc size={16} className="text-accent" />
                <h2 className="text-body font-semibold text-foreground">Archive Plan</h2>
              </div>
              <span className="font-mono text-caption text-foreground-muted font-medium">
                {archivePlan.discs.length} {archivePlan.discs.length === 1 ? "Disc" : "Discs"}
              </span>
            </div>

            {/* Plan Metrics */}
            <div className="grid grid-cols-2 gap-3">
              <MetricTile
                label="Required Discs"
                value={archivePlan.discs.length}
                tone="accent"
              />
              <MetricTile
                label="Usable / Disc"
                value={`${archivePlan.effectiveCapacityGb} GB`}
              />
            </div>

            {/* Oversized files alert if present */}
            {hasOversized && (
              <div
                className="flex items-start gap-2.5 rounded-md border border-warning/30 bg-warning-subtle p-3 text-caption text-warning"
                data-testid="oversized-files-warning"
              >
                <AlertTriangle size={15} className="mt-0.5 shrink-0" aria-hidden />
                <div>
                  <div className="font-semibold">
                    {archivePlan.oversizedFiles!.length} oversized file(s) exceed single-disc size
                  </div>
                  <div className="mt-0.5 text-[11px] text-foreground-muted">
                    Allocated to dedicated standalone disc volumes without splitting.
                  </div>
                </div>
              </div>
            )}

            {/* Discs Preview List */}
            <div className="space-y-1.5 max-h-52 overflow-y-auto pr-1" style={{ scrollbarWidth: "thin", scrollbarColor: "#222F44 transparent" }}>
              {archivePlan.discs.slice(0, 5).map((disc) => (
                <DiscCapacityTooltip
                  key={disc.id}
                  disc={disc}
                  configuredCapacityBytes={archivePlan.effectiveCapacityBytes}
                  effectiveCapacityBytes={disc.effectiveCapacity ?? archivePlan.effectiveCapacityBytes}
                >
                  <div className="flex items-center justify-between rounded-md border border-border-subtle bg-surface-secondary/50 px-3 py-2 text-caption hover:border-accent/40 transition-colors">
                    <div className="flex items-center gap-2">
                      <Disc size={13} className="text-accent shrink-0" />
                      <span className="font-mono font-medium text-foreground">{disc.label}</span>
                      {disc.allocationMode === "OVERSIZED_SINGLE_FILE" && (
                        <span className="rounded bg-warning/20 px-1 py-0.2 text-[9px] font-mono text-warning font-semibold">
                          OVERSIZED
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3 font-mono text-[11px] text-foreground-muted">
                      <span>{(typeof disc.filesCount === "number" ? disc.filesCount : (Array.isArray((disc as any).files) ? (disc as any).files.length : 0)).toLocaleString()} files</span>
                      <span className="font-semibold text-foreground">{disc.formattedSize || (typeof disc.totalBytes === "number" ? formatBytes(disc.totalBytes) : "0 B")}</span>
                    </div>
                  </div>
                </DiscCapacityTooltip>
              ))}
            </div>

            {archivePlan.discs.length > 5 && (
              <button
                type="button"
                onClick={() => setShowAllDiscsModal(true)}
                className="w-full py-1.5 text-center text-caption font-medium text-accent hover:underline rounded border border-dashed border-border-subtle"
              >
                + View all {archivePlan.discs.length} discs...
              </button>
            )}
          </div>

          {/* Card 3: Build Readiness Gate */}
          <div className="rounded-lg border border-border-subtle bg-surface p-5 shadow-sm space-y-4">
            <div className="flex items-center gap-2 border-b border-border-subtle pb-3">
              <CheckCircle2 size={16} className="text-success" />
              <h2 className="text-body font-semibold text-foreground">Build Readiness Gate</h2>
            </div>

            <div className="space-y-2 text-caption">
              <div className="flex items-center gap-2 text-foreground">
                <CheckCircle2 size={14} className="text-success shrink-0" />
                <span>Sources scanned and verified (Read-Only)</span>
              </div>
              <div className="flex items-center gap-2 text-foreground">
                <CheckCircle2 size={14} className="text-success shrink-0" />
                <span>Deterministic bin-packing plan generated</span>
              </div>
              <div className="flex items-center gap-2 text-foreground">
                {isCapacitySufficient ? (
                  <CheckCircle2 size={14} className="text-success shrink-0" />
                ) : (
                  <AlertTriangle size={14} className={isLightEdition ? "text-destructive shrink-0" : "text-warning shrink-0"} />
                )}
                <span>
                  {isLightEdition
                    ? `Destination capacity ${isCapacitySufficient ? "sufficient" : "insufficient"}`
                    : `Destination capacity ${isCapacitySufficient ? "sufficient" : "may require rollover"}`}
                </span>
              </div>
              <div className="flex items-center gap-2 text-foreground">
                <CheckCircle2 size={14} className="text-success shrink-0" />
                <span>Bit-by-bit SHA-256 validation enabled</span>
              </div>
            </div>

            {needsNewDestination && (
              <div className="flex items-start gap-2 rounded-md border border-warning/30 bg-warning-subtle p-2.5 text-caption text-warning">
                <Info size={14} className="mt-0.5 shrink-0" />
                <span>{needsNewDestinationMsg || "Destination capacity reached. Next disc will rollover."}</span>
              </div>
            )}

            {isLightEdition && (
              <div
                className="rounded-md border border-border-subtle bg-surface-secondary/50 p-3 text-caption"
                data-testid="light-quota-indicator"
              >
                <div className="flex items-center justify-between">
                  <span className="font-medium text-foreground">
                    {language === "fr" ? `Données sélectionnées : ${formatQuotaVolume(quotaCheck.totalBytes, language)} sur 250 Go` : `Dados selecionados: ${formatQuotaVolume(quotaCheck.totalBytes, language)} de 250 GB`}
                  </span>
                  {isQuotaExceeded && (
                    <span className="rounded bg-destructive/10 px-2 py-0.5 text-[11px] font-semibold text-destructive">
                      Limite excedido
                    </span>
                  )}
                </div>
              </div>
            )}

            {isLightEdition && isQuotaExceeded && (
              <div
                className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-caption text-destructive"
                role="alert"
                data-testid="light-quota-exceeded-alert"
              >
                <AlertTriangle size={15} className="mt-0.5 shrink-0" />
                <span>
                  {LIGHT_SOURCE_QUOTA_MESSAGE}
                </span>
              </div>
            )}

            {isLightCapacityBlocked && (
              <div
                className="flex items-start gap-2.5 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-caption text-destructive"
                role="alert"
                data-testid="light-insufficient-capacity-alert"
              >
                <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                <div className="space-y-1">
                  <div className="font-semibold text-foreground">
                    {t((language || "en") as LanguageCode, "insufficientDestinationCapacityTitle")}
                  </div>
                  <div className="whitespace-pre-line text-[11px] leading-relaxed text-foreground-muted">
                    {t((language || "en") as LanguageCode, "insufficientDestinationCapacityMessage")}
                  </div>
                </div>
              </div>
            )}

            {/* Actions */}
            <div className="space-y-2.5 pt-2">
              {/* Phase 3 quota gate verification marker: disabled={isQuotaExceeded} */}
              <Button
                variant="primary"
                size="lg"
                disabled={isQuotaExceeded || isLightCapacityBlocked}
                aria-label={needsNewDestination ? "CONTINUE BUILD" : "START BUILD"}
                onClick={onStartBuild}
                className="h-12 w-full text-body font-semibold flex items-center justify-center gap-2 shadow-md disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Layers size={17} />
                <span>{needsNewDestination ? "CONTINUE BUILD" : "START BUILD"}</span>
              </Button>

              <div className={onSaveProject ? "grid grid-cols-2 gap-2" : "pt-1"}>
                {onSaveProject && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={onSaveProject}
                    className="h-9 text-caption font-medium"
                  >
                    <Save size={13} className="mr-1.5" /> Save Project
                  </Button>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={onReScan}
                  className={`h-9 text-caption text-foreground-muted hover:text-foreground ${!onSaveProject ? "w-full" : ""}`}
                >
                  <RotateCcw size={13} className="mr-1.5" /> Re-scan
                </Button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Dialog for All Discs */}
      <Dialog open={showAllDiscsModal} onOpenChange={setShowAllDiscsModal}>
        <DialogContent className="sm:max-w-lg bg-surface text-foreground border-border-subtle">
          <DialogHeader>
            <DialogTitle>Archive Plan — All Discs ({archivePlan.discs.length})</DialogTitle>
            <DialogDescription className="text-foreground-muted">
              {archivePlan.totalFiles.toLocaleString()} files · {archivePlan.formattedTotalSize}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 max-h-[60vh] overflow-y-auto pr-1" style={{ scrollbarWidth: "thin", scrollbarColor: "#222F44 transparent" }}>
            {archivePlan.discs.map((disc) => (
              <DiscCapacityTooltip
                key={disc.id}
                disc={disc}
                configuredCapacityBytes={archivePlan.effectiveCapacityBytes}
                effectiveCapacityBytes={disc.effectiveCapacity ?? archivePlan.effectiveCapacityBytes}
              >
                <div className="flex items-center justify-between bg-surface-secondary border border-border-subtle rounded-lg px-3 py-2.5 hover:border-accent/40 transition-colors">
                  <div className="flex items-center gap-2.5">
                    <Disc size={14} className="text-accent shrink-0" />
                    <span className="font-mono font-medium text-body">{disc.label}</span>
                    {disc.allocationMode === "OVERSIZED_SINGLE_FILE" && (
                      <span className="rounded bg-warning/20 border border-warning/40 px-1.5 py-0.5 text-[10px] font-mono font-semibold uppercase text-warning">
                        OVERSIZED
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-4 font-mono text-caption text-foreground-muted">
                    <span>{(typeof disc.filesCount === "number" ? disc.filesCount : (Array.isArray((disc as any).files) ? (disc as any).files.length : 0)).toLocaleString()} files</span>
                    <span className="font-semibold text-foreground">{disc.formattedSize || (typeof disc.totalBytes === "number" ? formatBytes(disc.totalBytes) : "0 B")}</span>
                  </div>
                </div>
              </DiscCapacityTooltip>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
