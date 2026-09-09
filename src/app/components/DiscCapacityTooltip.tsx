import { useState, type ReactNode } from "react";
import { Disc, AlertTriangle } from "lucide-react";
import { formatBytes } from "../../engine";
import type { BuildPlanDiscInfo } from "../../types/electron";

export interface DiscCapacityTooltipProps {
  disc: BuildPlanDiscInfo;
  configuredCapacityBytes?: number;
  effectiveCapacityBytes?: number;
  safetyMarginMb?: number;
  children: ReactNode;
}

export default function DiscCapacityTooltip({
  disc,
  configuredCapacityBytes,
  effectiveCapacityBytes,
  safetyMarginMb = 5,
  children
}: DiscCapacityTooltipProps) {
  const [isVisible, setIsVisible] = useState(false);

  const isOversized = disc.allocationMode === "OVERSIZED_SINGLE_FILE" || !!disc.warning;
  const configuredCap = disc.configuredCapacity ?? configuredCapacityBytes ?? 0;
  const effectiveCap = disc.effectiveCapacity ?? effectiveCapacityBytes ?? 0;
  const payloadSize = disc.totalBytes ?? (disc as { size?: number }).size ?? 0;
  const safetyMarginBytes = (disc as { safetyMarginBytes?: number }).safetyMarginBytes ?? (safetyMarginMb * 1024 * 1024);
  const remainingBytes = Math.max(0, effectiveCap - payloadSize);

  return (
    <div
      className="relative w-full"
      onMouseEnter={() => setIsVisible(true)}
      onMouseLeave={() => setIsVisible(false)}
      onFocus={() => setIsVisible(true)}
      onBlur={() => setIsVisible(false)}
      tabIndex={0}
      role="region"
      aria-label={`Capacity details for ${disc.label}`}
      data-testid="disc-capacity-tooltip-trigger"
    >
      {children}

      {isVisible && (
        <div
          data-testid="disc-capacity-tooltip"
          role="tooltip"
          className="absolute z-50 bottom-full left-1/2 -translate-x-1/2 mb-2 w-72 rounded-lg border border-border bg-surface p-3 text-caption text-foreground shadow-xl pointer-events-none transition-all animate-in fade-in-0 zoom-in-95"
        >
          <div className="flex items-center justify-between border-b border-border-subtle pb-2 mb-2">
            <div className="flex items-center gap-1.5 font-mono font-semibold text-foreground">
              <Disc size={13} className="text-accent" />
              <span>{disc.label}</span>
            </div>
            {isOversized ? (
              <span className="flex items-center gap-1 rounded bg-warning/20 border border-warning/40 px-1.5 py-0.5 text-[10px] font-mono font-bold uppercase text-warning">
                <AlertTriangle size={10} />
                OVERSIZED
              </span>
            ) : (
              <span className="rounded bg-surface-secondary border border-border-subtle px-1.5 py-0.5 text-[10px] font-mono text-foreground-muted">
                STANDARD
              </span>
            )}
          </div>

          <div className="space-y-1 font-mono text-[11px]">
            <div className="flex justify-between">
              <span className="text-foreground-muted">Allocation Mode:</span>
              <span className={isOversized ? "text-warning font-medium" : "text-foreground"}>
                {isOversized ? "Oversized Single File" : "Standard Multi-File"}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-foreground-muted">Configured Cap:</span>
              <span className="text-foreground">{formatBytes(configuredCap)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-foreground-muted">Effective Cap:</span>
              <span className="text-accent">{formatBytes(effectiveCap)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-foreground-muted">Payload Size:</span>
              <span className="text-foreground font-semibold">
                {disc.formattedSize || formatBytes(payloadSize)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-foreground-muted">Safety Margin:</span>
              <span className="text-foreground">{formatBytes(safetyMarginBytes)}</span>
            </div>
            <div className="flex justify-between border-t border-border-subtle pt-1 mt-1 font-medium">
              <span className="text-foreground-muted">Remaining Space:</span>
              <span className={remainingBytes > 0 ? "text-emerald-400" : "text-warning"}>
                {formatBytes(remainingBytes)}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}