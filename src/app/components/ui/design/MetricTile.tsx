// Design System — MetricTile. Compact stat tile (label + prominent value).
import * as React from "react";
import { cn } from "../utils";

export interface MetricTileProps extends React.HTMLAttributes<HTMLDivElement> {
  label: string;
  value: React.ReactNode;
  tone?: "default" | "accent";
}

export function MetricTile({ label, value, tone = "default", className, ...props }: MetricTileProps) {
  return (
    <div
      className={cn(
        "rounded-lg border border-border-subtle bg-surface-secondary p-3 text-center",
        className,
      )}
      {...props}
    >
      <div className="text-label font-medium uppercase tracking-wide text-foreground-subtle">{label}</div>
      <div className={cn("mt-1 text-xl font-mono font-semibold", tone === "accent" ? "text-accent" : "text-foreground")}>{value}</div>
    </div>
  );
}
