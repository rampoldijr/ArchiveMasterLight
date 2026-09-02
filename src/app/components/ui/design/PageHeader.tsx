// Design System — PageHeader. Reusable page header pattern (title + optional
// description + contextual actions). Presentation-only.
import * as React from "react";
import { cn } from "../utils";
import { Tooltip, TooltipTrigger, TooltipContent } from "../tooltip";

export interface PageHeaderProps extends Omit<React.HTMLAttributes<HTMLElement>, "title"> {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  tooltip?: React.ReactNode;
}

export function PageHeader({ title, description, actions, tooltip, className, ...props }: PageHeaderProps) {
  const note = tooltip ?? description;
  return (
    <header className={cn("flex items-start justify-between gap-4 px-6 pt-6 pb-4", className)} {...props}>
      <div className="min-w-0">
        <h1 className="text-page-title font-semibold text-foreground inline-flex items-center gap-1.5">
          {note ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="cursor-help">{title}</span>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={4} className="max-w-sm text-body-secondary">
                <span className="font-semibold text-foreground">Note:</span> {note}
              </TooltipContent>
            </Tooltip>
          ) : title}
        </h1>
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </header>
  );
}
