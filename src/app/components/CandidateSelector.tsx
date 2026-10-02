import React, { useRef, useCallback } from "react";
import { formatBytes } from "../../engine/format";
import { fileTypeIcon } from "./comparisonShared";
import { cn } from "./ui/utils";
import { ShieldCheck, ChevronDown } from "lucide-react";

export interface CandidateItem {
  path: string;
  name: string;
  size?: number;
  fileType?: string;
  extension?: string;
  mtime?: number;
  isKeeper?: boolean;
  status?: "keeper" | "candidate" | "undecided" | "keep" | "delete" | string;
  badgeText?: string;
  label?: string;
}

export interface CandidateSelectorProps {
  candidates: CandidateItem[];
  selectedPath: string;
  onSelect: (path: string) => void;
  keeperPath?: string | null;
  disabled?: boolean;
  className?: string;
  label?: string;
  thresholdForDropdown?: number; // defaults to 4
}

/**
 * CandidateSelector — Phase A Fluent Primitive
 * Pure, accessible, keyboard-navigable component for selecting candidates
 * in 3+ file comparisons while preserving comparison viewport state.
 */
export function CandidateSelector({
  candidates = [],
  selectedPath,
  onSelect,
  keeperPath = null,
  disabled = false,
  className,
  label = "Select candidate file for comparison",
  thresholdForDropdown = 4,
}: CandidateSelectorProps) {
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // Find index of currently selected candidate
  const selectedIdx = Math.max(
    0,
    candidates.findIndex((c) => c.path === selectedPath)
  );

  const selectedCandidate = candidates[selectedIdx] || null;
  const isDropdownMode = candidates.length > thresholdForDropdown;

  // Keyboard navigation for segmented pill view
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent, index: number) => {
      if (disabled || candidates.length === 0) return;

      let nextIndex = index;

      switch (e.key) {
        case "ArrowRight":
        case "ArrowDown":
          e.preventDefault();
          nextIndex = (index + 1) % candidates.length;
          break;
        case "ArrowLeft":
        case "ArrowUp":
          e.preventDefault();
          nextIndex = (index - 1 + candidates.length) % candidates.length;
          break;
        case "Home":
          e.preventDefault();
          nextIndex = 0;
          break;
        case "End":
          e.preventDefault();
          nextIndex = candidates.length - 1;
          break;
        case "Enter":
        case " ":
          e.preventDefault();
          if (candidates[index] && candidates[index].path !== selectedPath) {
            onSelect(candidates[index].path);
          }
          return;
        default:
          return;
      }

      if (candidates[nextIndex]) {
        onSelect(candidates[nextIndex].path);
        itemRefs.current[nextIndex]?.focus();
      }
    },
    [disabled, candidates, selectedPath, onSelect]
  );

  if (!candidates || candidates.length === 0) {
    return (
      <div
        className={cn(
          "flex items-center gap-2 rounded-lg border border-dashed border-border-subtle p-3 text-caption text-foreground-muted",
          className
        )}
        role="status"
        aria-label="No candidates available"
      >
        <span>No candidate files available for comparison.</span>
      </div>
    );
  }

  // Large candidate sets (> 4): Dropdown mode with detailed header/summary
  if (isDropdownMode) {
    return (
      <div
        className={cn(
          "flex flex-col sm:flex-row sm:items-center gap-2.5 rounded-lg border border-border-subtle bg-surface-secondary/60 p-2.5",
          disabled && "opacity-60 cursor-not-allowed",
          className
        )}
        role="region"
        aria-label={label}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <label
            htmlFor="candidate-selector-dropdown"
            className="text-caption font-semibold uppercase tracking-wider text-foreground-muted shrink-0"
          >
            Candidate:
          </label>
          <div className="relative flex-1 min-w-[200px]">
            <select
              id="candidate-selector-dropdown"
              value={selectedPath}
              disabled={disabled}
              onChange={(e) => onSelect(e.target.value)}
              aria-label={label}
              className={cn(
                "w-full appearance-none rounded-md border border-border-subtle bg-surface px-3 py-1.5 pr-8 text-body font-medium text-foreground",
                "focus:border-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                "disabled:cursor-not-allowed disabled:opacity-50"
              )}
            >
              {candidates.map((c, idx) => {
                const isKeeper = c.isKeeper || c.path === keeperPath;
                const sizeStr = typeof c.size === "number" ? ` (${formatBytes(c.size)})` : "";
                const keeperTag = isKeeper ? " [KEEPER]" : "";
                return (
                  <option key={c.path} value={c.path}>
                    {`#${idx + 1}: ${c.name}${sizeStr}${keeperTag}`}
                  </option>
                );
              })}
            </select>
            <ChevronDown
              size={16}
              className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-foreground-muted"
              aria-hidden
            />
          </div>
        </div>

        {selectedCandidate && (
          <div className="flex items-center gap-2 shrink-0 text-caption text-foreground-muted bg-surface px-2.5 py-1 rounded border border-border-subtle">
            <span className="font-semibold text-foreground">
              Candidate {selectedIdx + 1} of {candidates.length}
            </span>
            {typeof selectedCandidate.size === "number" && (
              <span className="text-foreground-subtle">• {formatBytes(selectedCandidate.size)}</span>
            )}
            {(selectedCandidate.isKeeper || selectedCandidate.path === keeperPath) && (
              <span className="inline-flex items-center gap-1 rounded bg-success-subtle px-1.5 py-0.5 text-[11px] font-semibold text-success">
                <ShieldCheck size={12} aria-hidden />
                Keeper
              </span>
            )}
          </div>
        )}
      </div>
    );
  }

  // Normal mode (<= 4 candidates): Segmented pill bar
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-1.5 p-1 rounded-lg border border-border-subtle bg-surface-secondary/70",
        disabled && "opacity-60 cursor-not-allowed",
        className
      )}
      role="radiogroup"
      aria-label={label}
    >
      <span className="sr-only">{label}</span>
      {candidates.map((candidate, idx) => {
        const isSelected = candidate.path === selectedPath;
        const isKeeper = candidate.isKeeper || candidate.path === keeperPath;
        const fileType = candidate.fileType || "file";
        const sizeFormatted = typeof candidate.size === "number" ? formatBytes(candidate.size) : null;

        return (
          <button
            key={candidate.path}
            ref={(el) => {
              itemRefs.current[idx] = el;
            }}
            type="button"
            role="radio"
            aria-checked={isSelected}
            tabIndex={isSelected ? 0 : -1}
            disabled={disabled}
            onClick={() => !disabled && onSelect(candidate.path)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            title={candidate.path}
            className={cn(
              "group relative flex items-center gap-2 rounded-md px-3 py-1.5 text-caption font-medium transition-all duration-150",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
              isSelected
                ? "bg-surface text-foreground shadow-sm border border-accent/40 font-semibold ring-1 ring-accent/20"
                : "text-foreground-muted hover:bg-surface-hover hover:text-foreground border border-transparent",
              disabled && "cursor-not-allowed opacity-60"
            )}
          >
            {/* Candidate Index Badge */}
            <span
              className={cn(
                "inline-flex size-4 items-center justify-center rounded-full text-[10px] font-bold shrink-0",
                isSelected
                  ? "bg-accent text-white"
                  : "bg-surface-tertiary text-foreground-muted group-hover:bg-border-strong"
              )}
              aria-hidden
            >
              {idx + 1}
            </span>

            {/* File Icon */}
            <span className="shrink-0 flex items-center" aria-hidden>
              {fileTypeIcon(fileType, 13)}
            </span>

            {/* File Name */}
            <span className="max-w-[140px] truncate text-body-sm font-medium" title={candidate.name}>
              {candidate.label || candidate.name}
            </span>

            {/* File Size (Non-color cue) */}
            {sizeFormatted && (
              <span className="text-[11px] text-foreground-subtle shrink-0 hidden md:inline">{sizeFormatted}</span>
            )}

            {/* Keeper Badge (Non-color cue) */}
            {isKeeper && (
              <span
                className={cn(
                  "inline-flex items-center gap-0.5 rounded px-1.5 py-0.2 text-[10px] font-bold uppercase tracking-wider shrink-0",
                  isSelected ? "bg-success text-white" : "bg-success-subtle text-success border border-success/30"
                )}
                title="Designated Keeper file"
                aria-label="Keeper file"
              >
                <ShieldCheck size={11} aria-hidden />
                Keeper
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export default CandidateSelector;
