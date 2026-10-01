// Design System — OptionCard. Selectable card used for radio/checkbox-style
// configuration choices (profiles, organize-by, file types, date source, rules).
// Presentation-only: the whole card is a button; the indicator is decorative.
import * as React from "react";
import { Check } from "lucide-react";
import { cn } from "../utils";

export interface OptionCardProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "title"> {
  selected: boolean;
  indicator?: "radio" | "checkbox" | "none";
  icon?: React.ReactNode;
  title: React.ReactNode;
  hint?: React.ReactNode;
  tone?: "accent" | "success";
}

function RadioIndicator({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border",
        checked ? "border-accent" : "border-border-strong",
      )}
    >
      {checked && <span className="size-2 rounded-full bg-accent" />}
    </span>
  );
}

function CheckboxIndicator({ checked, tone = "accent" }: { checked: boolean; tone?: "accent" | "success" }) {
  return (
    <span
      aria-hidden
      className={cn(
        "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded border transition-colors",
        checked
          ? tone === "success"
            ? "border-success bg-success text-white"
            : "border-accent bg-accent text-white"
          : "border-border-strong bg-transparent",
      )}
    >
      {checked && <Check size={11} strokeWidth={3} />}
    </span>
  );
}

export function OptionCard({
  selected,
  indicator = "radio",
  icon,
  title,
  hint,
  tone = "accent",
  className,
  ...props
}: OptionCardProps) {
  const border = selected
    ? tone === "success"
      ? "border-success/40 bg-success-subtle"
      : "border-accent/40 bg-accent-subtle"
    : "border-border bg-surface-secondary hover:bg-surface-hover hover:border-border-strong";
  return (
    <button
      type="button"
      aria-pressed={selected}
      className={cn(
        "relative flex w-full items-start gap-3 rounded-md border p-3 text-left transition-colors focus-visible:ring-2 focus-visible:ring-focus-ring",
        border,
        className,
      )}
      {...props}
    >
      {icon && <span className="mt-0.5 shrink-0">{icon}</span>}
      {indicator === "radio" && <RadioIndicator checked={selected} />}
      {indicator === "checkbox" && <CheckboxIndicator checked={selected} tone={tone} />}
      <div className="min-w-0 flex-1">
        <div className={cn("text-body font-medium", selected ? "text-foreground" : "text-foreground-muted")}>{title}</div>
        {hint && <div className="mt-0.5 text-caption text-foreground-muted">{hint}</div>}
      </div>
      {indicator === "none" && selected && (
        <span aria-hidden className="absolute right-2.5 top-2.5 size-1.5 rounded-full bg-accent" />
      )}
    </button>
  );
}
