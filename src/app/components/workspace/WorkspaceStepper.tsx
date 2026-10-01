// Workspace Stepper — Interactive and informative 5-step status line
import * as React from "react";
import { Check, Loader2 } from "lucide-react";
import { cn } from "../ui/utils";

export type WorkspaceStep = "setup" | "scan" | "review" | "build" | "catalog";

interface WorkspaceStepperProps {
  currentStep: WorkspaceStep;
  completedSteps: WorkspaceStep[];
  onStepClick?: (step: WorkspaceStep) => void;
  canNavigateTo?: (step: WorkspaceStep) => boolean;
}

const STEPS: { id: WorkspaceStep; label: string; number: number }[] = [
  { id: "setup",   label: "Setup",        number: 1 },
  { id: "scan",    label: "Scan",         number: 2 },
  { id: "review",  label: "Review & Plan", number: 3 },
  { id: "build",   label: "Build",        number: 4 },
  { id: "catalog", label: "Catalog",      number: 5 },
];

export function WorkspaceStepper({
  currentStep,
  completedSteps,
  onStepClick,
  canNavigateTo,
}: WorkspaceStepperProps) {
  return (
    <nav
      aria-label="Workflow progress"
      className="w-full rounded-lg border border-border-subtle bg-surface px-4 py-2.5 shadow-sm"
    >
      <ol className="flex items-center justify-between gap-2">
        {STEPS.map((step, idx) => {
          const isCurrent = currentStep === step.id;
          const isCompleted = completedSteps.includes(step.id);
          const isClickable = canNavigateTo ? canNavigateTo(step.id) : false;

          return (
            <React.Fragment key={step.id}>
              <li className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!isClickable && !isCurrent}
                  onClick={() => isClickable && onStepClick?.(step.id)}
                  className={cn(
                    "group flex items-center gap-2 rounded-md px-2.5 py-1 text-caption font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                    isCurrent && "bg-accent/15 text-accent ring-1 ring-accent/30",
                    isCompleted && !isCurrent && "text-foreground-muted hover:text-foreground",
                    !isCurrent && !isCompleted && "text-foreground-subtle cursor-default",
                    isClickable && "cursor-pointer",
                  )}
                >
                  <span
                    className={cn(
                      "flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-mono font-semibold transition-colors",
                      isCurrent && "bg-accent text-white",
                      isCompleted && !isCurrent && "bg-success/20 text-success ring-1 ring-success/30",
                      !isCurrent && !isCompleted && "bg-surface-secondary text-foreground-subtle border border-border-subtle",
                    )}
                  >
                    {isCompleted && !isCurrent ? (
                      <Check size={11} strokeWidth={2.5} />
                    ) : isCurrent && step.id === "scan" ? (
                      <Loader2 size={11} className="animate-spin" />
                    ) : (
                      step.number
                    )}
                  </span>
                  <span className="whitespace-nowrap font-medium">{step.label}</span>
                </button>
              </li>
              {idx < STEPS.length - 1 && (
                <div
                  aria-hidden
                  className={cn(
                    "h-px flex-1 transition-colors",
                    completedSteps.includes(STEPS[idx + 1].id) || isCompleted
                      ? "bg-accent/40"
                      : "bg-border-subtle",
                  )}
                />
              )}
            </React.Fragment>
          );
        })}
      </ol>
    </nav>
  );
}
