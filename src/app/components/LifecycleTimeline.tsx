import { Check, Clock, AlertTriangle, Lock, Loader2 } from "lucide-react";

export type StageState = "pending" | "running" | "completed" | "failed" | "closed";

export interface LifecycleTimelineProps {
  buildState: StageState;
  verificationState: StageState;
  reconciliationState: StageState;
  closureState: StageState;
  currentStepMessage?: string;
}

interface StageConfig {
  id: string;
  name: string;
  description: string;
  state: StageState;
}

export default function LifecycleTimeline({
  buildState,
  verificationState,
  reconciliationState,
  closureState,
  currentStepMessage
}: LifecycleTimelineProps) {
  const stages: StageConfig[] = [
    {
      id: "build",
      name: "1. Build Execution",
      description: "Copy files and write disc payloads",
      state: buildState
    },
    {
      id: "verification",
      name: "2. Post-Build Verification",
      description: "Level 1–6 SHA-256 integrity inspection",
      state: verificationState
    },
    {
      id: "reconciliation",
      name: "3. Reconciliation",
      description: "Plan ↔ State ↔ Disk 3-way synchronization",
      state: reconciliationState
    },
    {
      id: "closure",
      name: "4. Final Closure",
      description: "8-pillar gatekeeper & manifest sealing",
      state: closureState
    }
  ];

  const getStatusBadge = (state: StageState) => {
    switch (state) {
      case "closed":
        return (
          <span className="flex items-center gap-1 rounded bg-slate-700/60 border border-slate-500/40 px-2 py-0.5 text-[11px] font-mono font-medium text-slate-200">
            <Lock size={11} className="shrink-0" />
            CLOSED
          </span>
        );
      case "completed":
        return (
          <span className="flex items-center gap-1 rounded bg-emerald-950/60 border border-emerald-500/40 px-2 py-0.5 text-[11px] font-mono font-medium text-emerald-400">
            <Check size={11} className="shrink-0" />
            COMPLETED
          </span>
        );
      case "running":
        return (
          <span className="flex items-center gap-1 rounded bg-sky-950/60 border border-sky-500/40 px-2 py-0.5 text-[11px] font-mono font-medium text-sky-400">
            <Loader2 size={11} className="shrink-0 animate-spin" />
            RUNNING
          </span>
        );
      case "failed":
        return (
          <span className="flex items-center gap-1 rounded bg-rose-950/60 border border-rose-500/40 px-2 py-0.5 text-[11px] font-mono font-medium text-rose-400">
            <AlertTriangle size={11} className="shrink-0" />
            FAILED
          </span>
        );
      case "pending":
      default:
        return (
          <span className="flex items-center gap-1 rounded bg-surface-secondary border border-border-subtle px-2 py-0.5 text-[11px] font-mono font-medium text-foreground-muted">
            <Clock size={11} className="shrink-0" />
            PENDING
          </span>
        );
    }
  };

  const getStageBorderTone = (state: StageState) => {
    switch (state) {
      case "closed":
        return "border-slate-500/50 bg-slate-900/30";
      case "completed":
        return "border-emerald-500/40 bg-emerald-950/20";
      case "running":
        return "border-sky-500/50 bg-sky-950/20 shadow-sm shadow-sky-500/10";
      case "failed":
        return "border-rose-500/50 bg-rose-950/20";
      case "pending":
      default:
        return "border-border-subtle bg-surface-secondary/40";
    }
  };

  return (
    <div
      data-testid="lifecycle-timeline"
      className="rounded-lg border border-border-subtle bg-surface p-4 space-y-3 mb-4"
      aria-live="polite"
    >
      <div className="flex items-center justify-between">
        <div className="text-body font-medium text-foreground">
          Archive Lifecycle Progression
        </div>
        {currentStepMessage && (
          <div className="text-caption font-mono text-foreground-muted truncate max-w-[280px]">
            {currentStepMessage}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        {stages.map((stage) => (
          <div
            key={stage.id}
            className={`rounded-md border p-3 flex flex-col justify-between gap-2 transition-all ${getStageBorderTone(stage.state)}`}
          >
            <div>
              <div className="flex items-center justify-between gap-1 mb-1">
                <span className="text-[12px] font-semibold text-foreground">
                  {stage.name}
                </span>
              </div>
              <p className="text-[11px] text-foreground-muted leading-relaxed">
                {stage.description}
              </p
            ></div>
            <div className="pt-1 flex items-center justify-between">
              {getStatusBadge(stage.state)}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}