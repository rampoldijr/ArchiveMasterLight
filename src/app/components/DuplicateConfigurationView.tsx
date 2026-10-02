import React from "react";
import {
  FolderPlus,
  FolderX,
  Search,
  HardDrive,
  Sliders,
  EyeOff,
  FileType,
  Play,
  History,
  Sparkles,
} from "lucide-react";
import {
  Button,
  StatusBadge,
  Section,
} from "./ui/design";
import { allExtensions } from "../../engine/extensions";
import {
  categorizeExtensions,
  filterExtensionGroups,
  SIZE_UNITS,
  type SizeUnit,
} from "./customExtensions";

export interface DuplicateConfigurationViewProps {
  folders: string[];
  volumes: Array<{ id: string; name: string; path: string; isDrive?: boolean }>;
  isDriveSelected: (path: string) => boolean;
  toggleDrive: (path: string) => void;
  addFolders: () => void;
  removeFolder: (idx: number) => void;
  options: { recursive: boolean; minSize?: number; maxSize?: number };
  setOptions: React.Dispatch<React.SetStateAction<{ recursive: boolean; minSize: number; maxSize: number }>> | React.Dispatch<React.SetStateAction<any>>;
  sensitivity: { enabled: boolean; value: number };
  setSensitivity: React.Dispatch<React.SetStateAction<{ enabled: boolean; value: number }>>;
  sizeMin: { value: string; unit: SizeUnit };
  sizeMax: { value: string; unit: SizeUnit };
  onMinSizeChange: (val: string, unit: SizeUnit) => void;
  onMaxSizeChange: (val: string, unit: SizeUnit) => void;
  dateFilter: { anyDate: boolean; startDate: string; endDate: string };
  setDateFilter: React.Dispatch<React.SetStateAction<{ anyDate: boolean; startDate: string; endDate: string }>>;
  ignoreAttrs: { zeroByte: boolean; readOnly: boolean; system: boolean; hidden: boolean };
  setIgnoreAttrs: React.Dispatch<React.SetStateAction<{ zeroByte: boolean; readOnly: boolean; system: boolean; hidden: boolean }>>;
  fileTypes: { mode: "all" | "custom"; customExtensions: string[] };
  setFileTypes: React.Dispatch<React.SetStateAction<{ mode: "all" | "custom"; customExtensions: string[] }>>;
  extSearch: string;
  setExtSearch: (q: string) => void;
  customExtInput: string;
  setCustomExtInput: (v: string) => void;
  customExtMsg: string | null;
  onAddCustomExtension: () => void;
  toggleExtension: (ext: string) => void;
  onStartScan: () => void;
  historyCount?: number;
  onOpenHistory?: () => void;
  latestScan?: { id: string; type: string; status: string; startedAt: number; counters?: Record<string, number | undefined> } | null;
  scanHistoryCount?: number;
  onOpenScanHistory?: () => void;
}

export default function DuplicateConfigurationView({
  folders,
  volumes,
  isDriveSelected,
  toggleDrive,
  addFolders,
  removeFolder,
  options,
  setOptions,
  sensitivity,
  setSensitivity,
  sizeMin,
  sizeMax,
  onMinSizeChange,
  onMaxSizeChange,
  dateFilter,
  setDateFilter,
  ignoreAttrs,
  setIgnoreAttrs,
  fileTypes,
  setFileTypes,
  extSearch,
  setExtSearch,
  customExtInput,
  setCustomExtInput,
  customExtMsg,
  onAddCustomExtension,
  toggleExtension,
  onStartScan,
  historyCount = 0,
  onOpenHistory,
  latestScan = null,
  scanHistoryCount = 0,
  onOpenScanHistory,
}: DuplicateConfigurationViewProps) {
  const canStart = folders.length > 0;

  return (
    <div className="space-y-6" data-testid="duplicate-configuration-view">
      {/* ── Top Hero / Action Card ── */}
      <div className="rounded-xl border border-border-subtle bg-gradient-to-r from-surface to-surface-secondary/60 p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-md bg-accent/15 px-2 py-0.5 text-caption font-semibold text-accent ring-1 ring-accent/30">
                <Sparkles size={13} />
                Configuration Workspace
              </span>
              <StatusBadge
                status={canStart ? "success" : "neutral"}
                label={canStart ? `${folders.length} Location${folders.length === 1 ? "" : "s"} Ready` : "No Locations Selected"}
              />
            </div>
            <h2 className="text-h3 font-semibold text-foreground">Find Duplicate & Similar Files</h2>
            <p className="max-w-2xl text-caption text-foreground-muted">
              Configure analysis parameters, target folders, and matching sensitivity.
              Exact duplicates are verified by live bitwise SHA-256 hash matching.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenHistory && (
              <Button variant="secondary" size="md" onClick={onOpenHistory} title="View previous cleanup operations and recovery records">
                <History size={16} /> Cleanup History {historyCount > 0 && `(${historyCount})`}
              </Button>
            )}
            <Button
              variant="primary"
              size="md"
              disabled={!canStart}
              onClick={onStartScan}
              className="shadow-sm"
              aria-label="Start analysis"
            >
              <Play size={16} /> Start analysis
            </Button>
          </div>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* ── Left Column: Folders & Drives (5 cols) ── */}
        <div className="space-y-6 lg:col-span-5">
          <Section
            title="Folders to analyse"
            tooltip="Choose one or more folders (or entire drives) to scan for duplicate and similar files."
          >
            <div className="space-y-4">
              {/* Drive Selection Area */}
              {volumes.length > 0 && (
                <div className="rounded-lg border border-border-subtle bg-surface-secondary/40 p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-caption font-medium uppercase tracking-wide text-foreground-subtle">
                      This PC · Available Drives
                    </span>
                    <span className="text-metadata text-foreground-muted">Click to add entire drive</span>
                  </div>
                  <div className="grid gap-1.5 sm:grid-cols-2">
                    {volumes.map((v) => {
                      const selected = isDriveSelected(v.path);
                      return (
                        <label
                          key={v.id}
                          className={`flex cursor-pointer items-center gap-2.5 rounded-lg border p-2 text-caption transition-colors ${
                            selected
                              ? "border-accent/50 bg-accent-subtle/40 text-accent font-medium"
                              : "border-border-subtle bg-surface hover:bg-surface-hover text-foreground"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={selected}
                            onChange={() => toggleDrive(v.path)}
                            className="size-4 rounded border-border-subtle text-accent"
                            aria-label={`Select drive ${v.name}`}
                          />
                          <HardDrive size={15} className={selected ? "text-accent" : "text-foreground-muted"} aria-hidden />
                          <div className="min-w-0 flex-1 truncate">
                            <span className="block truncate">{v.name}</span>
                            <span className="font-mono text-metadata text-foreground-muted">{v.path}</span>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Selected Folder List */}
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-caption font-medium uppercase tracking-wide text-foreground-subtle">
                    Selected Locations ({folders.length})
                  </span>
                  <Button variant="secondary" size="sm" onClick={() => void addFolders()} aria-label="Add folder">
                    <FolderPlus size={14} /> Add folder
                  </Button>
                </div>

                {folders.length === 0 ? (
                  <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border bg-surface-secondary/30 px-4 py-8 text-center text-caption text-foreground-muted">
                    <Search size={20} className="mb-2 text-foreground-subtle" />
                    <p className="font-medium text-foreground">No locations selected</p>
                    <p className="text-metadata text-foreground-muted">Click "Add folder" or select a drive above to begin.</p>
                  </div>
                ) : (
                  <div className="max-h-60 space-y-1.5 overflow-y-auto pr-1">
                    {folders.map((folder, idx) => (
                      <div
                        key={folder}
                        className="flex items-center gap-2 rounded-lg border border-border-subtle bg-surface px-3 py-2 text-caption shadow-xs"
                      >
                        <HardDrive size={14} className="shrink-0 text-accent" aria-hidden />
                        <span className="min-w-0 flex-1 truncate font-mono text-foreground" title={folder}>
                          {folder}
                        </span>
                        <button
                          type="button"
                          onClick={() => removeFolder(idx)}
                          className="shrink-0 rounded-md p-1 text-foreground-muted transition-colors hover:bg-surface-hover hover:text-error"
                          title="Remove folder"
                          aria-label={`Remove ${folder}`}
                        >
                          <FolderX size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Subfolders Switch */}
              <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-border-subtle bg-surface p-2.5 text-caption text-foreground hover:bg-surface-hover">
                <input
                  type="checkbox"
                  checked={options.recursive}
                  onChange={(e) => setOptions((o) => ({ ...o, recursive: e.target.checked }))}
                  className="size-4 rounded border-border-subtle text-accent"
                />
                <div>
                  <span className="font-medium text-foreground">Include subfolders recursively</span>
                  <span className="block text-metadata text-foreground-muted">Traverse all nested directories inside the selected folders</span>
                </div>
              </label>
            </div>
          </Section>
        </div>

        {/* ── Right Column: Structured Options & Sensitivity (7 cols) ── */}
        <div className="space-y-6 lg:col-span-7">
          <Section
            title="Analysis options"
            tooltip="Configure comparison sensitivity, size ranges, date bounds, and file extensions."
          >
            <div className="space-y-5">
              {/* Sensitivity Control Card */}
              <div className="rounded-lg border border-border-subtle bg-surface p-4 shadow-xs">
                <div className="flex items-start justify-between gap-2 mb-3">
                  <div className="flex items-center gap-2">
                    <Sliders size={16} className="text-accent" />
                    <div>
                      <span className="font-semibold text-foreground text-caption">Duplicate Sensitivity</span>
                      <span className="block text-metadata text-foreground-muted">
                        Control perceptual visual similarity threshold for images
                      </span>
                    </div>
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer text-caption">
                    <input
                      type="checkbox"
                      checked={sensitivity.enabled}
                      onChange={(e) => setSensitivity((s) => ({ ...s, enabled: e.target.checked }))}
                      className="size-4 rounded border-border-subtle text-accent"
                    />
                    <span className="font-medium">{sensitivity.enabled ? "Enabled" : "Off"}</span>
                  </label>
                </div>

                {sensitivity.enabled && (
                  <div className="space-y-3 pt-2 border-t border-border-subtle">
                    <div className="flex items-center justify-between gap-4">
                      <input
                        type="range"
                        min={10}
                        max={100}
                        step={10}
                        value={sensitivity.value}
                        onChange={(e) => setSensitivity((s) => ({ ...s, value: Number(e.target.value) }))}
                        className="h-2 flex-1 cursor-pointer appearance-none rounded-lg bg-surface-secondary accent-accent"
                        aria-label="Duplicate sensitivity slider"
                      />
                      <select
                        value={sensitivity.value}
                        onChange={(e) => setSensitivity((s) => ({ ...s, value: Number(e.target.value) }))}
                        aria-label="Duplicate sensitivity"
                        className="rounded-lg border border-border-subtle bg-surface-secondary px-2.5 py-1 font-mono text-caption font-semibold text-accent focus:border-accent focus:outline-none"
                      >
                        {[10, 20, 30, 40, 50, 60, 70, 80, 90, 100].map((v) => (
                          <option key={v} value={v}>
                            {v}%
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="rounded-md bg-surface-secondary/40 p-2.5 text-metadata text-foreground-muted">
                      {sensitivity.value >= 100 ? (
                        <p className="font-medium text-success">
                          🛡️ <strong>100% (Strict)</strong> — Matches confirmed exact bitwise twins & near-identical duplicates only.
                        </p>
                      ) : sensitivity.value >= 80 ? (
                        <p className="font-medium text-cyan-400">
                          ✨ <strong>{sensitivity.value}% (Standard)</strong> — Detects compressed, resized, and rotated image variations (similarity ≥ {sensitivity.value}%).
                        </p>
                      ) : (
                        <p className="font-medium text-warning">
                          🔍 <strong>{sensitivity.value}% (Broad)</strong> — Detects transformed, cropped, or recolored images (human review recommended).
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* File Size & Date Ranges Grid */}
              <div className="grid gap-4 sm:grid-cols-2">
                {/* Size Bounds */}
                <div className="rounded-lg border border-border-subtle bg-surface p-3.5 shadow-xs">
                  <span className="mb-2.5 block text-caption font-medium uppercase tracking-wide text-foreground-subtle">
                    File Size Bounds
                  </span>
                  <div className="space-y-2.5">
                    <label className="block text-metadata text-foreground-muted">
                      Minimum size
                      <div className="mt-1 flex gap-1.5">
                        <input
                          type="number"
                          min={0}
                          value={sizeMin.value}
                          onChange={(e) => onMinSizeChange(e.target.value, sizeMin.unit)}
                          className="min-w-0 flex-1 rounded-md border border-border-subtle bg-surface-secondary px-2.5 py-1.5 font-mono text-caption text-foreground focus:border-accent focus:outline-none"
                          aria-label="Minimum size value"
                        />
                        <select
                          value={sizeMin.unit}
                          onChange={(e) => onMinSizeChange(sizeMin.value, e.target.value as SizeUnit)}
                          className="rounded-md border border-border-subtle bg-surface-secondary px-2 py-1.5 font-mono text-caption text-foreground focus:border-accent focus:outline-none"
                          aria-label="Minimum size unit"
                        >
                          {(Object.keys(SIZE_UNITS) as SizeUnit[]).map((u) => (
                            <option key={u} value={u}>
                              {u}
                            </option>
                          ))}
                        </select>
                      </div>
                    </label>

                    <label className="block text-metadata text-foreground-muted">
                      Maximum size (0 = unlimited)
                      <div className="mt-1 flex gap-1.5">
                        <input
                          type="number"
                          min={0}
                          value={sizeMax.value}
                          onChange={(e) => onMaxSizeChange(e.target.value, sizeMax.unit)}
                          className="min-w-0 flex-1 rounded-md border border-border-subtle bg-surface-secondary px-2.5 py-1.5 font-mono text-caption text-foreground focus:border-accent focus:outline-none"
                          aria-label="Maximum size value"
                        />
                        <select
                          value={sizeMax.unit}
                          onChange={(e) => onMaxSizeChange(sizeMax.value, e.target.value as SizeUnit)}
                          className="rounded-md border border-border-subtle bg-surface-secondary px-2 py-1.5 font-mono text-caption text-foreground focus:border-accent focus:outline-none"
                          aria-label="Maximum size unit"
                        >
                          {(Object.keys(SIZE_UNITS) as SizeUnit[]).map((u) => (
                            <option key={u} value={u}>
                              {u}
                            </option>
                          ))}
                        </select>
                      </div>
                    </label>
                  </div>
                </div>

                {/* Date Bounds */}
                <div className="rounded-lg border border-border-subtle bg-surface p-3.5 shadow-xs">
                  <div className="mb-2.5 flex items-center justify-between">
                    <span className="text-caption font-medium uppercase tracking-wide text-foreground-subtle">
                      Modified Date
                    </span>
                    <label className="flex items-center gap-1.5 cursor-pointer text-metadata text-foreground-muted">
                      <input
                        type="checkbox"
                        checked={dateFilter.anyDate}
                        onChange={(e) => setDateFilter((d) => ({ ...d, anyDate: e.target.checked }))}
                        className="size-3.5 rounded border-border-subtle text-accent"
                      />
                      Any date
                    </label>
                  </div>

                  {!dateFilter.anyDate ? (
                    <div className="space-y-2">
                      <label className="block text-metadata text-foreground-muted">
                        Start date (inclusive)
                        <input
                          type="date"
                          value={dateFilter.startDate}
                          onChange={(e) => setDateFilter((d) => ({ ...d, startDate: e.target.value }))}
                          className="mt-1 w-full rounded-md border border-border-subtle bg-surface-secondary px-2.5 py-1.5 font-mono text-caption text-foreground focus:border-accent focus:outline-none"
                          aria-label="Start date"
                        />
                      </label>
                      <label className="block text-metadata text-foreground-muted">
                        End date (inclusive)
                        <input
                          type="date"
                          value={dateFilter.endDate}
                          onChange={(e) => setDateFilter((d) => ({ ...d, endDate: e.target.value }))}
                          className="mt-1 w-full rounded-md border border-border-subtle bg-surface-secondary px-2.5 py-1.5 font-mono text-caption text-foreground focus:border-accent focus:outline-none"
                          aria-label="End date"
                        />
                      </label>
                    </div>
                  ) : (
                    <div className="flex h-28 items-center justify-center rounded-md border border-dashed border-border-subtle bg-surface-secondary/20 text-center text-metadata text-foreground-muted">
                      Scanning all files regardless of creation or modification date.
                    </div>
                  )}
                </div>
              </div>

              {/* Ignore Attributes */}
              <div className="rounded-lg border border-border-subtle bg-surface p-3.5 shadow-xs">
                <div className="mb-2 flex items-center gap-2">
                  <EyeOff size={15} className="text-foreground-muted" />
                  <span className="text-caption font-medium uppercase tracking-wide text-foreground-subtle">
                    Ignore Attributes
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {[
                    ["zeroByte", "Zero-byte", ignoreAttrs.zeroByte],
                    ["readOnly", "Read-only", ignoreAttrs.readOnly],
                    ["system", "System", ignoreAttrs.system],
                    ["hidden", "Hidden", ignoreAttrs.hidden],
                  ].map(([k, label, checked]) => (
                    <label
                      key={k as string}
                      className={`flex cursor-pointer items-center gap-2 rounded-md border p-2 text-caption transition-colors ${
                        checked
                          ? "border-accent/40 bg-accent-subtle/30 text-accent font-medium"
                          : "border-border-subtle bg-surface-secondary/30 text-foreground-muted hover:bg-surface-secondary"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked as boolean}
                        onChange={(e) => setIgnoreAttrs((a) => ({ ...a, [k as string]: e.target.checked }))}
                        className="size-3.5 rounded border-border-subtle text-accent"
                      />
                      <span>{label as string}</span>
                    </label>
                  ))}
                </div>
              </div>

              {/* File Types & Custom Extensions */}
              <div className="rounded-lg border border-border-subtle bg-surface p-3.5 shadow-xs">
                <div className="mb-3 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <FileType size={15} className="text-foreground-muted" />
                    <span className="text-caption font-medium uppercase tracking-wide text-foreground-subtle">
                      File Types
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <label className="flex cursor-pointer items-center gap-1.5 text-caption">
                      <input
                        type="radio"
                        name="file-types-mode"
                        checked={fileTypes.mode === "all"}
                        onChange={() => setFileTypes((f) => ({ ...f, mode: "all" }))}
                        className="size-3.5 text-accent"
                      />
                      All Files
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5 text-caption">
                      <input
                        type="radio"
                        name="file-types-mode"
                        checked={fileTypes.mode === "custom"}
                        onChange={() => setFileTypes((f) => ({ ...f, mode: "custom" }))}
                        className="size-3.5 text-accent"
                      />
                      Custom Extensions ({fileTypes.customExtensions.length})
                    </label>
                  </div>
                </div>

                {fileTypes.mode === "custom" && (
                  <div className="space-y-3 pt-2 border-t border-border-subtle">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative flex-1 min-w-[200px]">
                        <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-foreground-muted" />
                        <input
                          type="search"
                          value={extSearch}
                          onChange={(e) => setExtSearch(e.target.value)}
                          placeholder="Search extensions (e.g. jpg, doc, mkv)…"
                          aria-label="Search extensions"
                          className="w-full rounded-md border border-border-subtle bg-surface-secondary pl-8 pr-3 py-1.5 font-mono text-caption text-foreground focus:border-accent focus:outline-none"
                        />
                      </div>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={customExtInput}
                          onChange={(e) => setCustomExtInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              onAddCustomExtension();
                            }
                          }}
                          placeholder="Add ext (e.g. raw)"
                          aria-label="Custom extension input"
                          className="w-32 rounded-md border border-border-subtle bg-surface-secondary px-2.5 py-1.5 font-mono text-caption text-foreground focus:border-accent focus:outline-none"
                        />
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={onAddCustomExtension}
                          disabled={!customExtInput.trim()}
                        >
                          Add
                        </Button>
                      </div>
                    </div>

                    {customExtMsg && <p className="text-caption text-warning">{customExtMsg}</p>}

                    {/* Categorized Extensions Cloud */}
                    <div className="max-h-48 space-y-2.5 overflow-y-auto pr-1">
                      {(() => {
                        const known = allExtensions();
                        const all = Array.from(new Set([...fileTypes.customExtensions, ...known]));
                        const groups = filterExtensionGroups(categorizeExtensions(all), extSearch);
                        if (groups.length === 0) {
                          return <p className="text-caption text-foreground-muted py-2">No extensions match "{extSearch}".</p>;
                        }
                        return groups.map((g) => (
                          <div key={g.key}>
                            <div className="mb-1 text-metadata font-medium uppercase tracking-wide text-foreground-subtle">
                              {g.label}
                            </div>
                            <div className="flex flex-wrap gap-1">
                              {g.extensions.map((ext) => {
                                const selected = fileTypes.customExtensions.includes(ext);
                                return (
                                  <button
                                    key={ext}
                                    type="button"
                                    onClick={() => toggleExtension(ext)}
                                    aria-pressed={selected}
                                    className={`rounded border px-2 py-0.5 font-mono text-metadata transition-colors ${
                                      selected
                                        ? "border-accent/60 bg-accent-subtle text-accent font-semibold"
                                        : "border-border-subtle bg-surface-secondary/50 text-foreground-muted hover:bg-surface-secondary hover:text-foreground"
                                    }`}
                                  >
                                    .{ext}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ));
                      })()}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </Section>

          {/* ── Recent Scan History Summary (Summary First, Details on Demand) ── */}
          {latestScan && (
            <div className="rounded-xl border border-border-subtle bg-surface/50 p-4 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex size-9 items-center justify-center rounded-lg bg-surface-secondary text-foreground-muted">
                    <History size={18} />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-caption font-semibold text-foreground">Last Scan</span>
                      <StatusBadge
                        status={latestScan.status === "completed" ? "success" : latestScan.status === "cancelled" ? "neutral" : "warning"}
                        label={latestScan.status.toUpperCase()}
                      />
                    </div>
                    <div className="font-mono text-metadata text-foreground-muted">
                      {new Date(latestScan.startedAt).toLocaleString()} · {latestScan.counters?.totalFiles ?? 0} files scanned · {latestScan.counters?.groups ?? 0} groups found
                    </div>
                  </div>
                </div>
                {onOpenScanHistory && (
                  <Button variant="secondary" size="sm" onClick={onOpenScanHistory}>
                    View Scan History {scanHistoryCount > 0 && `(${scanHistoryCount})`}
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
