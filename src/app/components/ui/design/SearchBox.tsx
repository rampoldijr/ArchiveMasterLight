// Design System — SearchBox. Input with leading search icon and optional clear.
import * as React from "react";
import { Search, X } from "lucide-react";
import { Input } from "../input";
import { cn } from "../utils";

export interface SearchBoxProps extends React.ComponentProps<typeof Input> {
  onClear?: () => void;
}

export function SearchBox({ value, onClear, className, ...props }: SearchBoxProps) {
  const hasValue = typeof value === "string" && value.length > 0;
  return (
    <div className={cn("relative", className)}>
      <Search size={14} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-foreground-subtle" />
      <Input value={value} className="pl-9 pr-8" {...props} />
      {hasValue && onClear && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={onClear}
          className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 text-foreground-subtle hover:text-foreground focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <X size={13} aria-hidden />
        </button>
      )}
    </div>
  );
}
