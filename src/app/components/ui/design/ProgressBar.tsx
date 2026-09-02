// Design System — ProgressBar. Dependency-free; supports indeterminate + status.
// MB49: an indeterminate bar NEVER renders full-width (that visually implied
// completion). Indeterminate renders a partial, pulsing segment; the bar only
// reaches 100% width when a real `value` is supplied.
import * as React from "react";
import { cn } from "../utils";
import type { Status } from "./StatusBadge";

const STATUS_COLOR: Partial<Record<Status, string>> = {
  success: "bg-success",
  warning: "bg-warning",
  error: "bg-error",
  info: "bg-info",
  "in-progress": "bg-in-progress",
};

export interface ProgressBarProps extends React.HTMLAttributes<HTMLDivElement> {
  value?: number; // 0..100; omit for indeterminate
  status?: Status;
}

export function ProgressBar({ value, status = "info", className, ...props }: ProgressBarProps) {
  const pct = Math.max(0, Math.min(100, value ?? 0));
  const indeterminate = typeof value !== "number";
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={indeterminate ? undefined : pct}
      className={cn("h-2.5 w-full overflow-hidden rounded-full bg-surface-secondary", className)}
      {...props}
    >
      <div
        className={cn(
          "h-full rounded-full transition-[width] duration-200 ease-out",
          STATUS_COLOR[status] ?? "bg-accent",
          indeterminate && "animate-pulse",
        )}
        style={indeterminate ? { width: "35%" } : { width: `${pct}%` }}
      />
    </div>
  );
}