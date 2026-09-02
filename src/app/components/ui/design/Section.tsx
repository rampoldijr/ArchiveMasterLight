// Design System — Section. Card-based container with optional header (title,
// description, actions). Presentation-only; consumes children/handlers.
import * as React from "react";
import { cn } from "../utils";
import { Tooltip, TooltipTrigger, TooltipContent } from "../tooltip";

export interface SectionHeaderProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "title"> {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  tooltip?: React.ReactNode;
}

export function SectionHeader({ title, description, actions, tooltip, className, ...props }: SectionHeaderProps) {
  // Descriptions are surfaced on demand as a "Note" tooltip on the title instead
  // of staying permanently visible — hover/keyboard focus reveals the info.
  const note = tooltip ?? description;
  return (
    <div className={cn("flex items-start justify-between gap-4", className)} {...props}>
      <div className="min-w-0">
        <div className="text-section-title font-semibold text-foreground inline-flex items-center gap-1.5">
          {note ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="cursor-help">{title}</span>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={4} className="max-w-xs text-body-secondary">
                <span className="font-semibold text-foreground">Note:</span> {note}
              </TooltipContent>
            </Tooltip>
          ) : title}
        </div>
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}

export interface SectionProps extends Omit<React.HTMLAttributes<HTMLElement>, "title"> {
  title?: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  tooltip?: React.ReactNode;
  padding?: "none" | "md" | "lg";
}

const PADDING: Record<NonNullable<SectionProps["padding"]>, string> = {
  none: "",
  md: "p-4",
  lg: "p-6",
};

export function Section({ title, description, actions, tooltip, padding = "lg", className, children, ...props }: SectionProps) {
  return (
    <section className={cn("rounded-lg border border-border-subtle bg-surface", className)} {...props}>
      {(title || actions) && (
        <SectionHeader
          title={title}
          description={description}
          actions={actions}
          tooltip={tooltip}
          className={padding === "none" ? "p-0" : "px-4 pt-4"}
        />
      )}
      <div className={cn(padding === "none" ? "" : PADDING[padding], title || actions ? "pt-3" : "")}>{children}</div>
    </section>
  );
}
