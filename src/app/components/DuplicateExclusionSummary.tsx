import { Layers, Info } from "lucide-react";
import { formatBytes } from "../../engine";

export interface DuplicateExclusionSummaryProps {
  sourceFilesCount: number;
  duplicateFilesCount: number;
  payloadFilesCount: number;
  sourceBytes?: number;
  payloadBytes?: number;
}

export default function DuplicateExclusionSummary({
  sourceFilesCount,
  duplicateFilesCount,
  payloadFilesCount,
  sourceBytes,
  payloadBytes
}: DuplicateExclusionSummaryProps) {
  if (sourceFilesCount <= 0) return null;

  return (
    <div
      data-testid="duplicate-exclusion-summary"
      className="rounded-lg border border-border-subtle bg-surface-secondary/60 p-4 space-y-3 mb-4"
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-body font-medium text-foreground">
          <Layers size={16} className="text-accent" />
          <span>Archive Payload Summary</span>
        </div>
        <span className="text-[11px] font-mono text-foreground-muted">
          SHA-256 Deduplication
        </span>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-md border border-border-subtle bg-surface p-2.5 text-center">
          <div className="text-[11px] font-medium uppercase tracking-wide text-foreground-subtle">
            Source Files
          </div>
          <div className="mt-1 font-mono text-body font-semibold text-foreground">
            {sourceFilesCount.toLocaleString()}
          </div>
          {sourceBytes !== undefined && (
            <div className="text-[10px] font-mono text-foreground-muted mt-0.5">
              {formatBytes(sourceBytes)}
            </div>
          )}
        </div>

        <div className="rounded-md border border-warning/30 bg-warning-subtle/50 p-2.5 text-center">
          <div className="text-[11px] font-medium uppercase tracking-wide text-warning">
            Exact Duplicates
          </div>
          <div className="mt-1 font-mono text-body font-semibold text-warning">
            {duplicateFilesCount.toLocaleString()}
          </div>
          <div className="text-[10px] font-mono text-warning/80 mt-0.5">
            Excluded
          </div>
        </div>

        <div className="rounded-md border border-accent/40 bg-accent-subtle/40 p-2.5 text-center">
          <div className="text-[11px] font-medium uppercase tracking-wide text-accent">
            Archive Payload
          </div>
          <div className="mt-1 font-mono text-body font-semibold text-accent">
            {payloadFilesCount.toLocaleString()}
          </div>
          {payloadBytes !== undefined && (
            <div className="text-[10px] font-mono text-foreground-muted mt-0.5">
              {formatBytes(payloadBytes)}
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface px-3 py-2 text-caption">
        <div className="flex items-center gap-2 font-mono font-medium text-foreground">
          <span className="text-foreground-muted">Deduplication Formula:</span>
          <span>{sourceFilesCount.toLocaleString()}</span>
          <span className="text-warning">−</span>
          <span className="text-warning">{duplicateFilesCount.toLocaleString()}</span>
          <span className="text-accent">=</span>
          <span className="text-accent font-semibold">{payloadFilesCount.toLocaleString()}</span>
        </div>
        <div className="flex items-center gap-1 text-[11px] text-foreground-muted">
          <Info size={12} className="shrink-0" />
          <span>Excluded duplicates will not be copied</span>
        </div>
      </div>
    </div>
  );
}