import * as React from "react";
import {
  FolderOpen, Settings, Disc,
  Layers, Shield, Sparkles, ChevronDown, AlertCircle
} from "lucide-react";
import { Button, OptionCard, Field, Input } from "../ui/design";
import DestinationStorageMeter from "../DestinationStorageMeter";
import type {
  ArchiveProfile,
  OrganizeBy,
  DateSource,
  CustomSizeUnit,
  DestinationConfig,
} from "../../projectSchema";
import { formatBytes } from "../../../engine";
import type { BuildPlanResult } from "../../../types/electron";
import { cn } from "../ui/utils";

const PROFILES: Record<
  ArchiveProfile,
  { label: string; size: number; category: "dvd" | "bluray" | "mdisc" | "custom" }
> = {
  "dvd-4.7":   { label: "DVD 4.7 GB",    size: 4.7,  category: "dvd"    },
  "dvd-8.5":   { label: "DVD DL 8.5 GB", size: 8.5,  category: "dvd"    },
  "bluray-25": { label: "Blu-ray 25 GB", size: 25,   category: "bluray" },
  "bluray-50": { label: "Blu-ray 50 GB", size: 50,   category: "bluray" },
  "mdisc-25":  { label: "M-Disc 25 GB",  size: 25,   category: "mdisc"  },
  "mdisc-50":  { label: "M-Disc 50 GB",  size: 50,   category: "mdisc"  },
  "mdisc-100": { label: "M-Disc 100 GB", size: 100,  category: "mdisc"  },
  "custom":    { label: "Custom",         size: 0,    category: "custom" },
};

function ProfileIcon({ category }: { category: string }) {
  const color =
    category === "bluray" ? "text-blue-400"
    : category === "mdisc" ? "text-amber-400"
    : category === "custom" ? "text-zinc-400"
    : "text-zinc-300";
  return <Disc size={15} className={color} />;
}

function FolderInput({
  value,
  onChange,
  onBlurCommit,
  placeholder,
  onBrowse,
  onRemove,
}: {
  value: string;
  onChange: (v: string) => void;
  onBlurCommit?: () => void;
  placeholder: string;
  onBrowse: () => void;
  onRemove?: () => void;
}) {
  return (
    <div className="flex gap-2">
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlurCommit}
        placeholder={placeholder}
        className="h-9 flex-1 rounded-md border border-border-subtle bg-surface-secondary px-3 text-caption font-mono text-foreground placeholder:text-foreground-subtle focus:border-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-focus-ring"
      />
      <Button variant="outline" size="sm" onClick={onBrowse} title="Browse folder" className="px-2.5">
        <FolderOpen size={14} />
      </Button>
      {onRemove && (
        <Button variant="ghost" size="sm" onClick={onRemove} title="Remove" className="px-2 text-foreground-muted hover:text-error">
          ✕
        </Button>
      )}
    </div>
  );
}

export interface WorkspaceSetupViewProps {
  projectName: string;
  setProjectName: (name: string) => void;
  sourceFolders: string[];
  setSourceFolders: React.Dispatch<React.SetStateAction<string[]>>;
  pickDirectoryForSource: (idx: number) => Promise<void>;
  destinations: DestinationConfig[];
  setDestinations: React.Dispatch<React.SetStateAction<DestinationConfig[]>>;
  addDestinationFolder: () => void;
  pickDestinationFor: (idx: number) => Promise<void>;
  removeDestination: (id: string) => void;
  moveDestination: (id: string, dir: -1 | 1) => void;
  revalidateDestination?: (id: string) => Promise<void> | void;
  handleDestPathCommit: (idx: number) => void;
  capacityInfo: {
    totalBytes: number;
    freeBytes: number;
    reservedBytes: number;
    safeUsableBytes: number;
    safetyMarginPercent: number;
  } | null;
  archivePlan: BuildPlanResult | null;
  archiveProfile: ArchiveProfile;
  setArchiveProfile: (p: ArchiveProfile) => void;
  customSize: number;
  setCustomSize: (s: number) => void;
  customSizeUnit: CustomSizeUnit;
  setCustomSizeUnit: (u: CustomSizeUnit) => void;
  safetyMargin: number;
  setSafetyMargin: (m: number) => void;
  profileSize: number;
  effectiveCap: number;
  organizeBy: OrganizeBy;
  setOrganizeBy: (o: OrganizeBy) => void;
  useCustomExtensions: boolean;
  setUseCustomExtensions: (u: boolean) => void;
  customExtensions: string[];
  setCustomExtModalOpen: (open: boolean) => void;
  dateSource?: DateSource;
  setDateSource?: (d: DateSource) => void;
  dateSources: DateSource[];
  setDateSources: React.Dispatch<React.SetStateAction<DateSource[]>>;
  rules: {
    neverSplitDay: boolean;
    detectDuplicates: boolean;
    includeExifInCatalog: boolean;
    generateCatalog: boolean;
    generateLabels: boolean;
    verifyAfterCopy: boolean;
  };
  toggleRule: (k: keyof WorkspaceSetupViewProps["rules"]) => void;
  generateThumbnails: boolean;
  setGenerateThumbnails: (v: boolean) => void;
  thumbnailQuality: number;
  setThumbnailQuality: (v: number) => void;
  analysisMode?: "fast" | "deep";
  setAnalysisMode?: (m: "fast" | "deep") => void;
  onStartScan: () => void;
}

export function WorkspaceSetupView({
  projectName,
  setProjectName,
  sourceFolders,
  setSourceFolders,
  pickDirectoryForSource,
  destinations,
  setDestinations,
  addDestinationFolder,
  pickDestinationFor,
  removeDestination,
  moveDestination,
  revalidateDestination,
  handleDestPathCommit,
  capacityInfo,
  archivePlan,
  archiveProfile,
  setArchiveProfile,
  customSize,
  setCustomSize,
  customSizeUnit,
  setCustomSizeUnit,
  safetyMargin,
  setSafetyMargin,
  profileSize,
  effectiveCap,
  organizeBy,
  setOrganizeBy,
  useCustomExtensions,
  setUseCustomExtensions,
  customExtensions,
  setCustomExtModalOpen,
  setDateSource,
  dateSources,
  setDateSources,
  rules,
  toggleRule,
  generateThumbnails,
  setGenerateThumbnails,
  thumbnailQuality,
  setThumbnailQuality,
  analysisMode,
  setAnalysisMode,
  onStartScan,
}: WorkspaceSetupViewProps) {
  const [advancedOpen, setAdvancedOpen] = React.useState(true);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* ─── MAIN COLUMN (~70%) ─── */}
      <div className="lg:col-span-8 space-y-5">
        {/* Card 1: Project & Directories */}
        <div className="rounded-lg border border-border-subtle bg-surface p-5 shadow-sm space-y-5">
          <div className="flex items-center gap-2 border-b border-border-subtle pb-3">
            <Layers size={16} className="text-accent" />
            <h2 className="text-body font-semibold text-foreground">Project & Directories</h2>
          </div>

          <div className="space-y-4">
            <Field label="Project Name" hint="Unique label for the archive catalog and disk manifests.">
              <Input
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder="My Archive - 2026"
                className="font-medium"
              />
            </Field>

            <Field label="Configured Sources" hint="Original folders to scan and archive.">
              <div className="space-y-2">
                {sourceFolders.map((folder, idx) => (
                  <FolderInput
                    key={`${folder}-${idx}`}
                    value={folder}
                    onChange={(value) => {
                      const next = [...sourceFolders];
                      next[idx] = value;
                      setSourceFolders(next);
                    }}
                    placeholder="Browse or type a source folder path"
                    onBrowse={() => { void pickDirectoryForSource(idx); }}
                    onRemove={
                      sourceFolders.length > 1
                        ? () => {
                            const next = [...sourceFolders];
                            next.splice(idx, 1);
                            setSourceFolders(next);
                          }
                        : undefined
                    }
                  />
                ))}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setSourceFolders((prev) => [...prev, ""])}
                  className="text-caption font-medium"
                >
                  + Add Source Folder
                </Button>
              </div>
            </Field>

            <Field label="Configured Destinations" hint="Target drives / folders in order of write sequence.">
              <div className="space-y-2">
                {destinations.map((d, i) => (
                  <div key={d.id} className="rounded-md border border-border bg-surface-secondary/60 p-2.5 text-caption space-y-1.5">
                    <FolderInput
                      value={d.path}
                      onChange={(v) => {
                        const next = destinations.map((dd, idx) => (idx === i ? { ...dd, path: v } : dd));
                        setDestinations(next);
                      }}
                      onBlurCommit={() => handleDestPathCommit(i)}
                      placeholder="Browse or type a destination path (e.g. W:\, X:\)"
                      onBrowse={() => { void pickDestinationFor(i); }}
                      onRemove={destinations.length > 1 ? () => removeDestination(d.id) : undefined}
                    />
                    <div className="flex flex-wrap items-center justify-between text-foreground-muted text-[11px] pt-0.5">
                      <div className="flex items-center gap-3">
                        <span>Seq: <strong className="font-mono text-foreground">{i + 1}</strong></span>
                        <span>Capacity: <strong className="font-mono text-foreground">{formatBytes(d.usableBytes ?? 0)}</strong></span>
                        <span className={cn("font-medium", d.status === "validated" ? "text-success" : "text-foreground-subtle")}>
                          {d.status || "configured"}
                        </span>
                      </div>
                      <div className="flex items-center gap-1">
                        {revalidateDestination && (
                          <Button variant="ghost" size="sm" onClick={() => { void revalidateDestination(d.id); }} className="h-6 px-1.5 text-[10px] text-accent">
                            Verify
                          </Button>
                        )}
                        <Button variant="outline" size="sm" disabled={i === 0} onClick={() => moveDestination(d.id, -1)} className="h-6 px-1.5 text-[10px]">
                          Up
                        </Button>
                        <Button variant="outline" size="sm" disabled={i === destinations.length - 1} onClick={() => moveDestination(d.id, 1)} className="h-6 px-1.5 text-[10px]">
                          Down
                        </Button>
                      </div>
                    </div>
                  </div>
                ))}
                <Button variant="outline" size="sm" onClick={addDestinationFolder} className="text-caption font-medium">
                  + Add Destination Folder
                </Button>
              </div>
            </Field>

            {/* Storage Meter */}
            <DestinationStorageMeter
              destinationPath={
                destinations.filter((d) => d.path && d.path.trim().length > 0).length > 1
                  ? `${destinations.filter((d) => d.path && d.path.trim().length > 0).length} Destinations (${destinations.filter((d) => d.path && d.path.trim().length > 0).map((d) => d.path.trim()).join(", ")})`
                  : destinations[0]?.path ?? ""
              }
              availableBytes={capacityInfo?.freeBytes ?? destinations.reduce((sum, d) => sum + (d.usableBytes || 0), 0)}
              projectedArchiveBytes={archivePlan?.projectedTotalBytes ?? archivePlan?.totalBytes}
              safeUsableBytes={capacityInfo?.safeUsableBytes}
            />
          </div>
        </div>

        {/* Card 2: File Organization */}
        <div className="rounded-lg border border-border-subtle bg-surface p-5 shadow-sm space-y-5">
          <div className="flex items-center gap-2 border-b border-border-subtle pb-3">
            <Settings size={16} className="text-accent" />
            <h2 className="text-body font-semibold text-foreground">File Organization</h2>
          </div>

          <div className="space-y-4">
            <Field label="Folder Hierarchy" hint="How files will be partitioned and structured on destination discs.">
              <div className="grid grid-cols-2 gap-2">
                {([
                  ["original",       "Original Structure",   "Preserve existing folders"],
                  ["year",           "Year",                  "2024/"],
                  ["year-month",     "Year / Month",          "2024/01/"],
                  ["year-month-day", "Year / Month / Day",    "2024/01/01/"],
                  ["extension",      "Extension",             "jpg/, mp4/, pdf/"],
                  ["category",       "Category",              "Photos/, Videos/, Docs/"],
                  ["category-year",  "Category + Year",       "Photos/2024/"],
                ] as [OrganizeBy, string, string][]).map(([v, label, hint]) => (
                  <OptionCard
                    key={v}
                    selected={organizeBy === v && !useCustomExtensions}
                    indicator="radio"
                    tone="accent"
                    title={label}
                    hint={hint}
                    onClick={() => { setOrganizeBy(v); setUseCustomExtensions(false); }}
                  />
                ))}
              </div>
            </Field>

            <Field label="File Types Filter">
              <div className="grid grid-cols-2 gap-2">
                <OptionCard
                  selected={!useCustomExtensions}
                  indicator="radio"
                  tone="accent"
                  title="All Files"
                  hint="Process all detected file types"
                  onClick={() => setUseCustomExtensions(false)}
                />
                <OptionCard
                  selected={useCustomExtensions}
                  indicator="radio"
                  tone="accent"
                  title="Custom Extensions"
                  hint="Process specific file extensions"
                  onClick={() => setUseCustomExtensions(true)}
                />
              </div>

              {useCustomExtensions && (
                <div className="mt-3 flex items-center justify-between gap-3 rounded-md border border-border-subtle bg-surface-secondary/60 p-3">
                  <div className="text-caption text-foreground-muted font-mono">
                    {customExtensions.length > 0
                      ? `${customExtensions.length} extension${customExtensions.length === 1 ? "" : "s"} selected: ${customExtensions.slice(0, 5).join(", ")}${customExtensions.length > 5 ? "..." : ""}`
                      : "No extensions selected — all files will be excluded."}
                  </div>
                  <Button variant="outline" size="sm" onClick={() => setCustomExtModalOpen(true)}>
                    <Settings size={13} className="mr-1" />
                    Configure
                  </Button>
                </div>
              )}
            </Field>

            <Field label="Date Source Priority" hint="Which timestamp to prioritize for chronological organization.">
              <div className="grid grid-cols-3 gap-2">
                {([
                  ["exif",     "EXIF Date",     "Camera metadata"],
                  ["creation", "Creation Date", "When file was created"],
                  ["modified", "Modified Date", "When last modified"],
                ] as [DateSource, string, string][]).map(([v, label, hint]) => (
                  <OptionCard
                    key={v}
                    selected={dateSources[0] === v}
                    indicator="radio"
                    tone="accent"
                    title={label}
                    hint={hint}
                    onClick={() => {
                      if (setDateSource) setDateSource(v);
                      setDateSources((prev) => [v, ...prev.filter((s) => s !== v)]);
                    }}
                  />
                ))}
              </div>

              <div className="mt-3 flex items-center justify-between rounded-md border border-border-subtle bg-surface-secondary/40 px-3 py-2 text-caption">
                <span className="text-foreground-muted">Priority Chain:</span>
                <div className="flex items-center gap-1 font-mono text-[11px]">
                  {dateSources.map((ds, idx) => (
                    <React.Fragment key={ds}>
                      <span className="rounded bg-accent/15 px-1.5 py-0.5 text-accent font-medium border border-accent/30">
                        {({ exif: "EXIF", creation: "Creation", modified: "Modified" } as Record<DateSource, string>)[ds]}
                      </span>
                      {idx < dateSources.length - 1 && <span className="text-foreground-subtle">→</span>}
                    </React.Fragment>
                  ))}
                </div>
              </div>
            </Field>
          </div>
        </div>
      </div>

      {/* ─── CONTEXT RAIL (~30%) ─── */}
      <div className="lg:col-span-4 space-y-5">
        {/* Card A: Media Profile & Usable Capacity (Single Source of Truth) */}
        <div className="rounded-lg border border-border-subtle bg-surface p-5 shadow-sm space-y-4">
          <div className="flex items-center gap-2 border-b border-border-subtle pb-3">
            <Disc size={16} className="text-accent" />
            <h2 className="text-body font-semibold text-foreground">Media Profile & Capacity</h2>
          </div>

          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-1.5">
              {(Object.keys(PROFILES) as ArchiveProfile[]).map((p) => (
                <OptionCard
                  key={p}
                  selected={archiveProfile === p}
                  indicator="none"
                  icon={<ProfileIcon category={PROFILES[p].category} />}
                  title={PROFILES[p].label}
                  onClick={() => setArchiveProfile(p)}
                  className="p-2.5 text-caption"
                />
              ))}
            </div>

            {archiveProfile === "custom" && (
              <div className="flex items-center gap-2 rounded-md border border-border-subtle bg-surface-secondary p-2.5">
                <span className="text-caption text-foreground-muted">Custom Size:</span>
                <Input
                  type="number"
                  value={customSize}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (!isNaN(v)) setCustomSize(Math.max(1, v));
                  }}
                  className="w-20 font-mono text-center h-8 text-caption"
                />
                <select
                  value={customSizeUnit}
                  onChange={(e) => setCustomSizeUnit(e.target.value as CustomSizeUnit)}
                  className="h-8 rounded border border-border-subtle bg-surface px-2 text-caption text-foreground"
                >
                  <option value="GB">GB</option>
                  <option value="MB">MB</option>
                  <option value="TB">TB</option>
                </select>
              </div>
            )}

            {/* Authoritative Single Source of Truth for Usable Capacity */}
            <div className="rounded-md border border-accent/25 bg-accent/10 p-3 space-y-2">
              <div className="flex items-center justify-between text-caption">
                <span className="text-foreground-muted">Media Capacity:</span>
                <span className="font-mono font-medium text-foreground">{profileSize} GB</span>
              </div>
              <div className="flex items-center justify-between text-caption">
                <span className="text-foreground-muted">Safety Margin:</span>
                <div className="flex items-center gap-1.5">
                  <Input
                    type="number"
                    value={safetyMargin}
                    min={0}
                    max={30}
                    onChange={(e) => setSafetyMargin(Math.min(30, Math.max(0, Number(e.target.value))))}
                    className="w-14 font-mono text-center h-6 text-[11px] p-0"
                  />
                  <span className="font-mono text-foreground-muted">%</span>
                </div>
              </div>
              <div className="border-t border-accent/20 pt-2 flex items-center justify-between">
                <span className="text-caption font-semibold text-foreground">Safe Usable / Disc:</span>
                <span className="font-mono text-body font-bold text-accent">{effectiveCap} GB</span>
              </div>
            </div>
          </div>
        </div>

        {/* Card B: Essential Rules */}
        <div className="rounded-lg border border-border-subtle bg-surface p-5 shadow-sm space-y-4">
          <div className="flex items-center gap-2 border-b border-border-subtle pb-3">
            <Shield size={16} className="text-accent" />
            <h2 className="text-body font-semibold text-foreground">Essential Rules</h2>
          </div>

          <div className="space-y-2">
            {([
              ["detectDuplicates", "Detect Duplicates", "SHA-256 cryptographic match"],
              ["verifyAfterCopy",  "Verify After Copy",  "Bit-level integrity check"],
              ["neverSplitDay",    "Never Split a Day",  "Keep same-day photos together"],
            ] as [keyof typeof rules, string, string][]).map(([key, label, hint]) => (
              <React.Fragment key={key}>
                <OptionCard
                  selected={rules[key]}
                  indicator="checkbox"
                  tone="accent"
                  title={label}
                  hint={hint}
                  onClick={() => toggleRule(key)}
                  className="p-2.5"
                />
                {key === "detectDuplicates" && rules.detectDuplicates && (
                  <div className="text-[11px] text-warning/90 bg-warning/10 border border-warning/20 rounded p-2 flex items-start gap-1.5">
                    <AlertCircle size={12} className="mt-0.5 shrink-0 text-warning" />
                    <span>Detecting duplicates can increase scan time, especially for large projects.</span>
                  </div>
                )}
              </React.Fragment>
            ))}
          </div>

          {/* Analysis Mode Selector */}
          <div className="space-y-1.5 pt-1 border-t border-border-subtle/50">
            <div className="text-caption font-semibold text-foreground">Analysis Mode</div>
            <div className="grid grid-cols-2 gap-2">
              <OptionCard
                selected={analysisMode !== "deep"}
                indicator="radio"
                title="Fast Discovery"
                hint="Recommended"
                onClick={() => setAnalysisMode?.("fast")}
                className="p-2 text-caption"
              />
              <OptionCard
                selected={analysisMode === "deep"}
                indicator="radio"
                title="Deep Analysis"
                hint="Full metadata"
                onClick={() => setAnalysisMode?.("deep")}
                className="p-2 text-caption"
              />
            </div>
          </div>

          {/* Card C: Progressive Disclosure — Advanced Options */}
          <div className="border-t border-border-subtle pt-3">
            <button
              type="button"
              onClick={() => setAdvancedOpen(!advancedOpen)}
              className="flex w-full items-center justify-between text-caption font-medium text-foreground-muted hover:text-foreground transition-colors py-1"
            >
              <div className="flex items-center gap-1.5">
                <Sparkles size={13} className="text-accent" />
                <span>Advanced Options</span>
              </div>
              <ChevronDown
                size={14}
                className={cn("transition-transform duration-200", advancedOpen && "rotate-180")}
              />
            </button>

            {advancedOpen && (
              <div className="mt-3 space-y-3 pt-2 border-t border-border-subtle/50">
                {/* Thumbnails */}
                <div data-thumbnails-section className="rounded-md border border-border-subtle bg-surface-secondary/40 p-2.5 space-y-2">
                  <label className="flex items-center gap-2 text-caption text-foreground font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={generateThumbnails}
                      onChange={(e) => setGenerateThumbnails(e.target.checked)}
                      className="size-3.5 rounded border-border-subtle text-accent focus:ring-accent/20"
                    />
                    <span>Generate thumbnails</span>
                  </label>
                  {generateThumbnails && (
                    <label className="ml-5 flex items-center gap-2 text-[11px] text-foreground-muted cursor-pointer">
                      <span>Quality:</span>
                      <Input
                        type="number"
                        min={1}
                        max={100}
                        value={thumbnailQuality}
                        onChange={(e) => {
                          const n = Number(e.target.value);
                          if (Number.isInteger(n)) setThumbnailQuality(Math.min(100, Math.max(1, n)));
                        }}
                        className="w-14 font-mono text-center h-6 text-[11px] p-0"
                      />
                      <span>%</span>
                    </label>
                  )}
                </div>

                {/* Additional Catalog and Labels Rules */}
                <div className="space-y-1.5">
                  {([
                    ["generateCatalog",      "Generate HTML Catalog",   "Browseable index on disk"],
                    ["includeExifInCatalog", "Include Camera EXIF",     "Embed camera info in catalog"],
                    ["generateLabels",       "Generate Printable Labels", "PDF label sheets"],
                  ] as [keyof typeof rules, string, string][]).map(([key, label, hint]) => (
                    <OptionCard
                      key={key}
                      selected={rules[key]}
                      indicator="checkbox"
                      tone="accent"
                      title={label}
                      hint={hint}
                      onClick={() => toggleRule(key)}
                      className="p-2 text-[12px]"
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Primary CTA: SCAN SOURCE */}
        <div className="pt-1">
          <button
            type="button"
            aria-label="Scan Source"
            onClick={onStartScan}
            className="h-12 w-full rounded-md bg-accent text-white hover:bg-accent-hover text-body font-semibold shadow-md flex items-center justify-center gap-2 tracking-wide transition-colors"
          >
            Scan Source
          </button>
        </div>
      </div>
    </div>
  );
}
