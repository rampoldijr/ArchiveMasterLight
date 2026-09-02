// Design System — Field. Labelled form row (label + control + optional hint).
import * as React from "react";
import { cn } from "../utils";

export interface FieldProps extends React.HTMLAttributes<HTMLDivElement> {
  label: React.ReactNode;
  hint?: React.ReactNode;
}

export function Field({ label, hint, className, children, ...props }: FieldProps) {
  return (
    <div className={cn("space-y-1.5", className)} {...props}>
      <label className="block text-label font-medium text-foreground-muted">{label}</label>
      {children}
      {hint && <p className="text-caption text-foreground-subtle">{hint}</p>}
    </div>
  );
}
