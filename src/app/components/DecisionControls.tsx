import { Check, Trash2 } from "lucide-react";
import type { Decision } from "./comparisonDecisions";

interface DecisionControlsProps {
  decision: Decision;
  deletable: boolean;
  onDecision: (decision: Decision) => void;
}

export default function DecisionControls({ decision, deletable, onDecision }: DecisionControlsProps) {
  const toggleKeep = () => onDecision(decision === "keep" ? "undecided" : "keep");
  const toggleDelete = () => {
    if (!deletable) return;
    onDecision(decision === "delete" ? "undecided" : "delete");
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <button
          onClick={toggleKeep}
          className={`flex-1 px-2 py-1 text-caption rounded-md border transition-colors flex items-center justify-center gap-1 ${
            decision === "keep"
              ? "border-success/50 bg-success-subtle text-success"
              : "border-border-subtle bg-surface-secondary text-foreground-muted hover:text-foreground"
          }`}
        >
          <Check size={12} />
          Keep
        </button>
        <button
          onClick={toggleDelete}
          disabled={!deletable}
          title={deletable ? "Mark for deletion" : "Directories cannot be deleted here"}
          className={`flex-1 px-2 py-1 text-caption rounded-md border transition-colors flex items-center justify-center gap-1 disabled:opacity-30 disabled:cursor-default ${
            decision === "delete"
              ? "border-error/50 bg-error-subtle text-error"
              : "border-border-subtle bg-surface-secondary text-foreground-muted hover:text-foreground"
          }`}
        >
          <Trash2 size={12} />
          Delete
        </button>
      </div>
      <div
        className={`text-caption font-mono uppercase tracking-wider ${
          decision === "keep"
            ? "text-success"
            : decision === "delete"
              ? "text-error"
              : "text-foreground-muted/60"
        }`}
      >
        {decision === "keep" ? "Keeping" : decision === "delete" ? "Marked for deletion" : "No decision"}
      </div>
    </div>
  );
}
