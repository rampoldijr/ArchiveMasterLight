// Design System — StatusBadge. Semantic status with icon + colour, never colour alone.
import * as React from "react";
import { Check, AlertTriangle, Info, XCircle, Loader2 } from "lucide-react";
import { cn } from "../utils";

export type Status = "success" | "warning" | "error" | "info" | "neutral" | "in-progress";

const CONFIG: Record<Status, { icon: React.ElementType; text: string; bg: string; fg: string; spin?: boolean }> = {
  success: { icon: Check, text: "text-success", bg: "bg-success-subtle", fg: "" },
  warning: { icon: AlertTriangle, text: "text-warning", bg: "bg-warning-subtle", fg: "" },
  error: { icon: XCircle, text: "text-error", bg: "bg-error-subtle", fg: "" },
  info: { icon: Info, text: "text-info", bg: "bg-info-subtle", fg: "" },
  neutral: { icon: Info, text: "text-foreground-muted", bg: "bg-surface-secondary", fg: "" },
  "in-progress": { icon: Loader2, text: "text-in-progress", bg: "bg-in-progress-subtle", fg: "", spin: true },
};

export interface StatusBadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  status: Status;
  label?: string;
}

export function StatusBadge({ status, label, className, children, ...props }: StatusBadgeProps) {
  const c = CONFIG[status];
  const Icon = c.icon;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-caption font-medium",
        c.bg,
        c.text,
        className,
      )}
      {...props}
    >
      <Icon size={12} aria-hidden className={cn("shrink-0", c.spin && "animate-spin")} />
      <span>{label ?? children}</span>
    </span>
  );
}
