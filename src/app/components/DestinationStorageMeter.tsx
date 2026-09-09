import { HardDrive, AlertTriangle, CheckCircle, Info } from "lucide-react";
import { formatBytes } from "../../engine";

export interface DestinationStorageMeterProps {
  destinationPath?: string;
  availableBytes?: number | null;
  projectedArchiveBytes?: number | null;
  safeUsableBytes?: number | null;
  className?: string;
}

export default function DestinationStorageMeter({
  destinationPath,
  availableBytes,
  projectedArchiveBytes,
  className = ""
}: DestinationStorageMeterProps) {
  if (!destinationPath) {
    return (
      <div
        data-testid="destination-storage-meter"
        className={`rounded-md border border-border-subtle bg-surface-secondary/40 p-3 text-caption text-foreground-muted ${className}`}
      >
        <div className="flex items-center gap-2">
          <HardDrive size={15} className="text-foreground-subtle" />
          <span>Select a destination folder to view storage volume capacity.</span>
        </div>
      </div>
    );
  }

  const hasCapacityData = typeof availableBytes === "number" && availableBytes > 0;
  const hasProjectData = typeof projectedArchiveBytes === "number" && projectedArchiveBytes > 0;

  if (!hasCapacityData) {
    return (
      <div
        data-testid="destination-storage-meter"
        className={`rounded-md border border-border-subtle bg-surface-secondary/40 p-3 text-caption text-foreground-muted ${className}`}
      >
        <div className="flex items-center gap-2">
          <Info size={15} className="text-foreground-subtle" />
          <span>Storage capacity information is currently unavailable for this path.</span>
        </div>
      </div>
    );
  }

  const avail = availableBytes!;
  const projected = projectedArchiveBytes ?? 0;
  const isSufficient = !hasProjectData || avail >= projected;
  const percentUsedByArchive = hasProjectData ? Math.min(100, Math.round((projected / avail) * 100)) : 0;
  const projectedRemaining = Math.max(0, avail - projected);

  return (
    <div
      data-testid="destination-storage-meter"
      className={`rounded-lg border border-border-subtle bg-surface-secondary/50 p-3.5 space-y-2.5 ${className}`}
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-caption font-medium text-foreground">
          <HardDrive size={15} className="text-accent" />
          <span>Destination Storage Meter</span>
        </div>
        {hasProjectData && (
          <div className="flex items-center gap-1 font-mono text-[11px]">
            {isSufficient ? (
              <span className="flex items-center gap-1 text-emerald-400">
                <CheckCircle size={12} />
                Sufficient Space
              </span>
            ) : (
              <span className="flex items-center gap-1 text-rose-400 font-semibold">
                <AlertTriangle size={12} />
                Insufficient Space
              </span>
            )}
          </div>
        )}
      </div>

      <div className="grid grid-cols-3 gap-2.5 text-center font-mono text-caption">
        <div className="rounded-md border border-border bg-surface p-2">
          <div className="text-[10px] text-foreground-subtle uppercase">Available Space</div>
          <div className="text-body font-semibold text-foreground mt-0.5">{formatBytes(avail)}</div>
        </div>

        <div className="rounded-md border border-border bg-surface p-2">
          <div className="text-[10px] text-foreground-subtle uppercase">Estimated Archive</div>
          <div className="text-body font-semibold text-accent mt-0.5">
            {hasProjectData ? formatBytes(projected) : "—"}
          </div>
        </div>

        <div className="rounded-md border border-border bg-surface p-2">
          <div className="text-[10px] text-foreground-subtle uppercase">Projected Remaining</div>
          <div className={`text-body font-semibold mt-0.5 ${isSufficient ? "text-emerald-400" : "text-rose-400"}`}>
            {hasProjectData ? formatBytes(projectedRemaining) : "—"}
          </div>
        </div>
      </div>

      {hasProjectData && (
        <div>
          <div className="flex justify-between text-[11px] font-mono text-foreground-muted mb-1">
            <span>Archive Output: {percentUsedByArchive}% of available space</span>
            <span>{formatBytes(projected)} / {formatBytes(avail)}</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-surface-secondary border border-border-subtle">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                !isSufficient ? "bg-rose-500" : percentUsedByArchive > 85 ? "bg-warning" : "bg-emerald-500"
              }`}
              style={{ width: `${percentUsedByArchive}%` }}
            />
          </div>
        </div>
      )}
    </div>
  );
}