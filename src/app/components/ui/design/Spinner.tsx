// Design System — Spinner. Accessible indeterminate loading indicator.
import * as React from "react";
import { Loader2 } from "lucide-react";
import { cn } from "../utils";

export interface SpinnerProps extends React.HTMLAttributes<HTMLDivElement> {
  size?: number;
  label?: string;
}

export function Spinner({ size = 16, label = "Loading", className, ...props }: SpinnerProps) {
  return (
    <div role="status" aria-live="polite" className={cn("inline-flex items-center gap-2", className)} {...props}>
      <Loader2 size={size} aria-hidden className="animate-spin text-foreground-subtle" />
      {label && <span className="sr-only">{label}</span>}
    </div>
  );
}
