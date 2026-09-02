// Design System — Badge (neutral chip). Semantic statuses use StatusBadge.
import * as React from "react";
import { cn } from "../utils";

type Variant = "neutral" | "strong" | "outline";

const STYLES: Record<Variant, string> = {
  neutral: "bg-surface-secondary text-foreground-muted",
  strong: "bg-accent text-white",
  outline: "bg-transparent border border-border-subtle text-foreground-muted",
};

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: Variant;
}

export function Badge({ variant = "neutral", className, ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-caption font-medium leading-none",
        STYLES[variant],
        className,
      )}
      {...props}
    />
  );
}
