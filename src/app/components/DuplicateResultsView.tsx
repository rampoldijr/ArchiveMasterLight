import React, { useMemo, useEffect } from "react";
import {
  Check,
  X,
  Search,
  GitCompareArrows,
  Trash2,
  SlidersHorizontal,
  ChevronLeft,
  ChevronRight,
  Info,
  AlertTriangle,
  Sparkles,
  RotateCw,
} from "lucide-react";
import {
  Button,
  StatusBadge,
  MetricTile,
  Section,
} from "./ui/design";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "./ui/table";
import LazyThumb from "./LazyThumb";
import { formatSizeDisplay } from "./comparisonMath";
import { fileTypeIcon } from "./comparisonShared";
import {
  getClassificationBadgeInfo,
  fileTypeToIconType,
  groupRows,
  type ViewMode,
  type SortKey,
  type GroupBy,
  type ResultFilters,
  type ResultRow,
  type QuickFilter,
  type SummaryMetrics,
  DEFAULT_RESULT_FILTERS,
} from "./resultsPresentation";
import {
  FILE_ACTION_DEFS,
  type FileActionId,
  type FileActionState,
} from "./fileActionCommands";

export interface EngineFile {
  path: string;
  name: string;
  size: number;
  mtime?: number;
  birthtime?: number;
  extension?: string;
  root?: string;
  relativePath?: string;
  rootId?: number;
  sha256?: string;
  phash?: string;
  minPhashDist?: number;
  dhashDist?: number;
  bestOrientation?: number;
  aspectRatioMatch?: boolean;
}

export interface EngineGroup {
  id: string;
  type: string;
  classification?: string;
  similarity?: number;
  confidence?: "high" | "medium" | "low" | number;
  matchReason?: string;
  sensitivity?: number;
  threshold?: number;
  signals?: {
    dctSimilarity?: number;
    dHashSimilarity?: number;
    combinedSimilarity?: number;
    qualityScore?: number;
    qualityPenalty?: number;
    signalAgreement?: "strong" | "moderate" | "weak" | "conflict";
    signalConflict?: boolean;
    geometryConsistency?: number;
    confidenceScore?: number;
    confidence?: "high" | "medium" | "low";
    aspectRatioMatch?: boolean | number;
    aspectRatioScore?: number;
    bestOrientation?: number | string;
    bestOrientationLabel?: string;
    minPhashDist?: number;
    dhashDist?: number;
    sensitivity?: number;
    threshold?: number;
    sha256Match?: boolean;
  };
  files: EngineFile[];
  mediaType?: string;
  totalSize?: number;
  potentialSavings?: number;
  recommendedIdx?: number;
}

export interface EngineResult {
  ok: boolean;
  status?: string;
  cancelled?: boolean;
  hasErrors?: boolean;
  groups: EngineGroup[];
  totalFiles?: number;
  errors?: { path?: string; error?: string }[];
  cacheHits?: number;
  cacheMisses?: number;
  cacheHitRatePercent?: number;
  rootPairSummary?: Array<{
    pair: string;
    rootA: string;
    rootB: string;
    count: number;
    fileCount?: number;
    crossRoot: boolean;
  }>;
  metrics?: {
    cacheHits?: number;
    cacheMisses?: number;
    cacheHitRatePercent?: number;
    discoveryMs?: number;
    signatureMs?: number;
    comparisonMs?: number;
    totalMs?: number;
    rootPairSummary?: Array<{
      pair: string;
      rootA: string;
      rootB: string;
      count: number;
      fileCount?: number;
      crossRoot: boolean;
    }>;
  };
}

export interface DuplicateResultsViewProps {
  result: EngineResult;
  isCancelled: boolean;
  isPartial: boolean;
  errorCount: number;
  folders: string[];
  exportRow?: React.ReactNode;
  summaryMetrics: SummaryMetrics;
  presentRows: ResultRow[];
  visibleRows: ResultRow[];
  resultFilters: ResultFilters;
  setResultFilters: React.Dispatch<React.SetStateAction<ResultFilters>>;
  viewMode: ViewMode;
  setViewMode: (mode: ViewMode) => void;
  sortKey: SortKey;
  setSortKey: (key: SortKey) => void;
  groupBy: GroupBy;
  setGroupBy: (gb: GroupBy) => void;
  filtersOpen: boolean;
  setFiltersOpen: React.Dispatch<React.SetStateAction<boolean>>;
  activeFilterCount: number;
  groupPage: number;
  setGroupPage: React.Dispatch<React.SetStateAction<number>>;
  GROUP_PAGE_SIZE?: number;
  selectedPaths: Set<string>;
  togglePath: (path: string) => void;
  selectAll: () => void;
  handleSelectPossible: () => void;
  clearSelection: () => void;
  possibleCount: number;
  cleanableCount: number;
  hasSelection: boolean;
  selectedCount: number;
  selectedSize: number;
  deleteMarkedFiles: () => void;
  fileActionsOpen: boolean;
  setFileActionsOpen: (open: boolean) => void;
  fileActionsPos: { x: number; y: number };
  setFileActionsPos: (pos: { x: number; y: number }) => void;
  fileActionsRef: React.RefObject<HTMLDivElement>;
  actionStates: Record<FileActionId, FileActionState>;
  actionBusy: boolean;
  fileActionHandlers: Record<FileActionId, () => void>;
  compareTarget: { gi: number; g?: EngineGroup } | null;
  openCompare: (g: EngineGroup, gi: number) => void;
  keeperByGroup: Map<string, string>;
  setKeeper: (groupId: string, path: string) => void;
  expandedSignals: Set<string>;
  toggleSignals: (groupId: string) => void;
  selectGroup: (group: EngineGroup) => void;
  thumbCache: Record<string, string>;
  getThumb: (filePath: string, size?: string) => Promise<{ ok: boolean; dataUrl?: string }>;
  addThumb: (path: string, dataUrl: string) => void;
  onRowContextMenu?: (e: React.MouseEvent, path: string) => void;
  openSingleFile?: (path: string) => void;
  handleRowClick?: (path: string, e: React.MouseEvent) => void;
}

function formatDateTime(ms: number): string {
  try {
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString();
  } catch {
    return "—";
  }
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// Explorer-style file row table (Phase D Level 2 presentation).
export function ResultFileRows({
  rows,
  view,
  selected,
  onToggle,
  isKeeper,
  onContextMenu,
  onOpen,
  onSelectRow,
}: {
  rows: ResultRow[];
  view: ViewMode;
  selected: Set<string>;
  onToggle: (p: string) => void;
  isKeeper: (p: string) => boolean;
  onContextMenu?: (e: React.MouseEvent, path: string) => void;
  onOpen?: (path: string) => void;
  onSelectRow?: (path: string, e: React.MouseEvent) => void;
}) {
  const dense = view === "compact";
  const details = view === "details";

  return (
    <Table>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className="w-8" />
          <TableHead>{dense ? "File" : "File Name"}</TableHead>
          {details && <TableHead>Folder</TableHead>}
          {details && <TableHead>Drive</TableHead>}
          {details && <TableHead>Group</TableHead>}
          <TableHead>Size</TableHead>
          {details && <TableHead>File Created</TableHead>}
          {!dense && <TableHead>File Modified</TableHead>}
          {!dense && <TableHead>File Type</TableHead>}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow
            key={r.path}
            className={selected.has(r.path) ? "bg-selected-overlay" : undefined}
            onContextMenu={onContextMenu ? (e) => onContextMenu(e, r.path) : undefined}
            onDoubleClick={onOpen ? () => onOpen(r.path) : undefined}
            onClick={onSelectRow ? (e) => onSelectRow(r.path, e) : undefined}
            data-path={r.path}
          >
            <TableCell>
              <input
                type="checkbox"
                checked={selected.has(r.path)}
                onChange={() => onToggle(r.path)}
                aria-label={`Select ${r.name}`}
                className="size-3.5 rounded border-border-subtle text-accent"
              />
            </TableCell>
            <TableCell>
              <div className="flex items-center gap-2">
                {fileTypeIcon(fileTypeToIconType(r.fileType), 14)}
                <span className="truncate font-mono text-caption" title={r.path}>
                  {r.name}
                </span>
                {r.root && (
                  <span
                    className="shrink-0 rounded bg-surface-secondary border border-border-subtle px-1 py-0.5 font-mono text-[10px] text-foreground-muted"
                    title={`Root: ${r.root}\nRelative: ${r.relativePath || r.name}`}
                  >
                    {r.root.split(/[\\/]/).filter(Boolean).pop() || "Root"}
                  </span>
                )}
                {isKeeper(r.path) && (
                  <span className="shrink-0 rounded bg-success-subtle px-1.5 py-0.5 font-mono text-metadata text-success font-semibold">
                    KEEP
                  </span>
                )}
              </div>
            </TableCell>
            {details && (
              <TableCell className="truncate font-mono text-caption text-foreground-muted" title={r.folder}>
                {r.folder}
              </TableCell>
            )}
            {details && <TableCell className="font-mono text-caption text-foreground-muted">{r.drive}</TableCell>}
            {details && <TableCell className="font-mono text-caption text-foreground-muted">{r.groupId}</TableCell>}
            <TableCell className="font-mono text-caption text-foreground-muted">{formatSizeDisplay(r.size)}</TableCell>
            {details && (
              <TableCell className="font-mono text-caption text-foreground-muted">
                {r.created !== null ? formatDateTime(r.created) : "—"}
              </TableCell>
            )}
            {!dense && (
              <TableCell className="font-mono text-caption text-foreground-muted">
                {r.modified !== null ? formatDateTime(r.modified) : "—"}
              </TableCell>
            )}
            {!dense && <TableCell className="text-caption text-foreground-muted capitalize">{r.fileType}</TableCell>}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

// Thumbnail grid (Phase D Level 2 presentation).
export function ThumbGrid({
  rows,
  selected,
  onToggle,
  isKeeper,
  cache,
  onContextMenu,
  onOpen,
  getThumbnail,
  onThumbLoad,
  onSelectRow,
}: {
  rows: ResultRow[];
  selected: Set<string>;
  onToggle: (p: string) => void;
  isKeeper: (p: string) => boolean;
  cache: Record<string, string>;
  onContextMenu?: (e: React.MouseEvent, path: string) => void;
  onOpen?: (path: string) => void;
  getThumbnail: (filePath: string, size?: string) => Promise<{ ok: boolean; dataUrl?: string }>;
  onThumbLoad: (path: string, dataUrl: string) => void;
  onSelectRow?: (path: string, e: React.MouseEvent) => void;
}) {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-2">
      {rows.map((r) => (
        <div
          key={r.path}
          className="relative rounded-md border border-border-subtle bg-surface-secondary p-1.5"
          onContextMenu={onContextMenu ? (e) => onContextMenu(e, r.path) : undefined}
          onDoubleClick={onOpen ? () => onOpen(r.path) : undefined}
          onClick={onSelectRow ? (e) => onSelectRow(r.path, e) : undefined}
          data-path={r.path}
        >
          <input
            type="checkbox"
            checked={selected.has(r.path)}
            onChange={() => onToggle(r.path)}
            aria-label={`Select ${r.name}`}
            className="absolute left-2 top-2 z-10 size-3.5 rounded border-border-subtle text-accent"
          />
          <LazyThumb
            path={r.path}
            name={r.name}
            fileType={r.fileType}
            cached={cache[r.path]}
            getThumbnail={getThumbnail}
            onLoaded={onThumbLoad}
          />
          <div className="mt-1 flex items-center gap-1 justify-between">
            <span
              className="truncate font-mono text-metadata text-foreground-muted"
              title={`${r.path}${r.root ? " (Root: " + r.root + ")" : ""}`}
            >
              {r.name}
            </span>
            {r.root && (
              <span className="shrink-0 rounded bg-surface px-1 font-mono text-[9px] text-foreground-muted border border-border-subtle">
                {r.root.split(/[\\/]/).filter(Boolean).pop()}
              </span>
            )}
            {isKeeper(r.path) && (
              <span className="shrink-0 rounded bg-success-subtle px-1 font-mono text-metadata text-success font-semibold">
                KEEP
              </span>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * DuplicateResultsView — Phase D Results & Triage Workspace
 * Provides structured 3-level information hierarchy:
 * Level 1: Decision + essential context (Summary metrics, tier counts, duplicate groups, comparison entry)
 * Level 2: Practical info (Explorer-style tables, thumbnail grid, keeper selection, file details)
 * Level 3: Technical evidence (Signals drawer, DCT/dHash, orientation, quality penalties, confidence)
 */
export function DuplicateResultsView({
  result,
  isCancelled,
  isPartial,
  errorCount,
  folders,
  exportRow,
  summaryMetrics,
  presentRows,
  visibleRows,
  resultFilters,
  setResultFilters,
  viewMode,
  setViewMode,
  sortKey,
  setSortKey,
  groupBy,
  setGroupBy,
  filtersOpen,
  setFiltersOpen,
  activeFilterCount,
  groupPage,
  setGroupPage,
  GROUP_PAGE_SIZE = 50,
  selectedPaths,
  togglePath,
  selectAll,
  handleSelectPossible,
  clearSelection,
  possibleCount,
  cleanableCount,
  hasSelection,
  selectedCount,
  selectedSize,
  deleteMarkedFiles,
  fileActionsOpen,
  setFileActionsOpen,
  fileActionsPos,
  setFileActionsPos,
  fileActionsRef,
  actionStates,
  actionBusy,
  fileActionHandlers,
  compareTarget,
  openCompare,
  keeperByGroup,
  setKeeper,
  expandedSignals,
  toggleSignals,
  selectGroup,
  thumbCache,
  getThumb,
  addThumb,
  onRowContextMenu,
  openSingleFile,
  handleRowClick,
}: DuplicateResultsViewProps) {
  const totalSavings = summaryMetrics.totalSavings;

  // Track which groups actually have rows present in the visible filtered set
  const visibleGroupIds = useMemo(() => new Set(visibleRows.map((r) => r.groupId)), [visibleRows]);
  const visibleGroups = useMemo(
    () => (result?.groups || []).filter((g, gi) => visibleGroupIds.has(g.id || `group-${gi + 1}`)),
    [result, visibleGroupIds]
  );

  const totalGroups = result?.groups?.length ?? 0;
  const filteredGroupsCount = visibleGroups.length;
  const totalPages = Math.ceil(filteredGroupsCount / GROUP_PAGE_SIZE) || 1;
  const safePage = Math.max(1, Math.min(groupPage, totalPages));

  // If groupPage got out of bounds after a filter change, synchronize it safely
  useEffect(() => {
    if (groupPage !== safePage) {
      setGroupPage(safePage);
    }
  }, [groupPage, safePage, setGroupPage]);

  const startIndex = (safePage - 1) * GROUP_PAGE_SIZE;
  const endIndex = Math.min(startIndex + GROUP_PAGE_SIZE, filteredGroupsCount);
  const pageGroups = visibleGroups.slice(startIndex, endIndex);

  // Status 1: Cancelled Analysis State
  if (isCancelled) {
    return (
      <Section title="Duplicate Analysis Results" tooltip="The analysis was cancelled before completion.">
        {exportRow}
        <div className="flex flex-col items-center gap-2 py-8 text-center" data-testid="results-cancelled-state">
          <X size={28} className="text-foreground-muted/40" />
          <p className="text-body font-semibold text-foreground">Analysis cancelled</p>
          <p className="text-caption text-foreground-muted">
            {result.totalFiles ? `${result.totalFiles} files scanned before cancellation.` : "No partial results to show."}
            {result.groups.length > 0 ? ` ${result.groups.length} group${result.groups.length === 1 ? "" : "s"} found so far.` : ""}
          </p>
        </div>
      </Section>
    );
  }

  return (
    <Section
      title="Duplicate Analysis Results"
      tooltip="Files analysed and confirmed duplicate groups."
      data-testid="duplicate-results-view"
    >
      {exportRow}

      {/* Warning Banner: Partial results / read errors */}
      {isPartial && (
        <div
          className="mb-4 flex items-center gap-2 rounded-md border border-warning/30 bg-warning-subtle px-3 py-2 font-mono text-caption text-warning"
          data-testid="results-partial-warning"
        >
          <AlertTriangle size={15} className="shrink-0" />
          Analysis completed with errors ({errorCount} file{errorCount === 1 ? "" : "s"} could not be read). Results below are still valid.
        </div>
      )}

      {/* ── Level 1: Primary Summary & Metrics ── */}
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="results-metrics-grid">
        <MetricTile label="Files analysed" value={(result.totalFiles ?? 0).toLocaleString()} />
        <MetricTile label="Duplicate groups" value={totalGroups.toLocaleString()} tone="accent" />
        <MetricTile label="Potential savings" value={totalSavings > 0 ? formatSizeDisplay(totalSavings) : "—"} />
        <MetricTile label="Errors" value={errorCount} />
      </div>

      {/* Classification Tiers Breakdown Bar */}
      {totalGroups > 0 && (
        <div
          className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-border-subtle bg-surface-secondary/20 p-2.5 text-caption"
          data-testid="results-tier-breakdown"
        >
          <span className="font-semibold text-foreground-subtle text-caption uppercase tracking-wide mr-1">
            Classification Tiers:
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-md border border-success/30 bg-success-subtle/30 px-2 py-1 font-mono text-success">
            Exact: <strong>{summaryMetrics.tierCounts.exact}</strong>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-md border border-cyan-500/30 bg-cyan-500/10 px-2 py-1 font-mono text-cyan-400">
            Exact Visual: <strong>{summaryMetrics.tierCounts.exact_visual}</strong>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-md border border-blue-500/30 bg-blue-500/10 px-2 py-1 font-mono text-blue-400">
            Near Match: <strong>{summaryMetrics.tierCounts.near}</strong>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-md border border-warning/30 bg-warning-subtle/30 px-2 py-1 font-mono text-warning">
            Possible: <strong>{summaryMetrics.tierCounts.possible}</strong>
          </span>
          <span className="ml-auto font-mono text-metadata text-foreground-muted">
            {summaryMetrics.uniqueRoots.length || folders.length} Root Folder
            {(summaryMetrics.uniqueRoots.length || folders.length) === 1 ? "" : "s"} Scanned
          </span>
        </div>
      )}

      {/* Telemetry Bar: Visual Cache & Multi-Folder Matrix */}
      {(((result.cacheHits ?? 0) + (result.cacheMisses ?? 0)) > 0 ||
        (result.rootPairSummary && result.rootPairSummary.length > 0)) && (
        <div
          className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-border-subtle bg-surface-secondary/30 p-2.5 text-caption"
          data-testid="results-telemetry-bar"
        >
          {((result.cacheHits ?? 0) + (result.cacheMisses ?? 0)) > 0 && (
            <span className="inline-flex items-center gap-1.5 rounded-md border border-accent/30 bg-accent-subtle/30 px-2 py-1 font-mono text-accent">
              <Sparkles size={13} className="shrink-0" />
              Visual Signature Cache: {result.cacheHits ?? 0} hits / {result.cacheMisses ?? 0} misses (
              {result.cacheHitRatePercent ??
                Math.round(((result.cacheHits ?? 0) / ((result.cacheHits ?? 0) + (result.cacheMisses ?? 0))) * 100)}
              % hit rate)
            </span>
          )}
          {result.rootPairSummary && result.rootPairSummary.filter((p) => p.crossRoot).length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-foreground-muted font-medium">Cross-Folder Matches:</span>
              {result.rootPairSummary
                .filter((p) => p.crossRoot)
                .map((p) => (
                  <span
                    key={p.pair}
                    className="rounded border border-border-subtle bg-surface px-2 py-0.5 font-mono text-metadata text-foreground"
                  >
                    {p.pair}: <strong className="text-accent">{p.count}</strong> group{p.count === 1 ? "" : "s"}
                  </span>
                ))}
            </div>
          )}
        </div>
      )}

      {/* Status 2: Zero Duplicate Files Found */}
      {totalGroups === 0 && (
        <div className="flex flex-col items-center gap-2 py-10 text-center" data-testid="results-zero-duplicates">
          <Check size={28} className="text-success/50" />
          <p className="text-body font-semibold text-foreground">No duplicate files found</p>
          <p className="text-caption text-foreground-muted">
            ArchiveMaster analysed {result.totalFiles?.toLocaleString() ?? 0} files and found no confirmed duplicate groups.
          </p>
        </div>
      )}

      {/* ── Level 2: Search, Filter, Sort, View Controls ── */}
      {totalGroups > 0 && (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-border-subtle bg-surface px-3 py-2">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-foreground-muted" />
              <input
                type="search"
                value={resultFilters.searchQuery ?? ""}
                onChange={(e) => setResultFilters((f) => ({ ...f, searchQuery: e.target.value }))}
                placeholder="Search name, relative path, or root..."
                aria-label="Search results"
                className="w-full rounded-md border border-border-subtle bg-surface-secondary pl-8 pr-7 py-1 text-caption text-foreground placeholder:text-foreground-muted/60 focus:border-accent focus:outline-none"
              />
              {resultFilters.searchQuery && (
                <button
                  type="button"
                  onClick={() => setResultFilters((f) => ({ ...f, searchQuery: "" }))}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-foreground-muted hover:text-foreground"
                  title="Clear search"
                  aria-label="Clear search"
                >
                  <X size={12} />
                </button>
              )}
            </div>

            <label className="flex items-center gap-1 text-caption text-foreground-muted">
              View
              <select
                value={viewMode}
                onChange={(e) => setViewMode(e.target.value as ViewMode)}
                aria-label="Result view"
                className="rounded-md border border-border-subtle bg-surface-secondary px-2 py-1 font-mono text-foreground focus:border-accent focus:outline-none"
              >
                {(["details", "list", "thumbnails", "compact"] as ViewMode[]).map((m) => (
                  <option key={m} value={m}>
                    {cap(m)}
                  </option>
                ))}
              </select>
            </label>

            <Button
              variant={filtersOpen || activeFilterCount > 0 ? "secondary" : "ghost"}
              size="sm"
              onClick={() => setFiltersOpen((o) => !o)}
              aria-expanded={filtersOpen}
              className="relative"
            >
              <SlidersHorizontal size={14} /> Filters
              {activeFilterCount > 0 && (
                <span className="ml-1 inline-flex items-center justify-center rounded-full bg-accent px-1.5 py-0.2 font-mono text-[10px] font-bold text-white">
                  {activeFilterCount}
                </span>
              )}
            </Button>

            <label className="flex items-center gap-1 text-caption text-foreground-muted">
              Sort
              <select
                value={sortKey}
                onChange={(e) => setSortKey(e.target.value as SortKey)}
                aria-label="Result sort"
                className="rounded-md border border-border-subtle bg-surface-secondary px-2 py-1 font-mono text-foreground focus:border-accent focus:outline-none"
              >
                <option value="group">Default (Group)</option>
                <option value="quality_desc">Quality (High → Low)</option>
                <option value="quality_asc">Quality (Low → High)</option>
                <option value="size_desc">Size (Large → Small)</option>
                <option value="size_asc">Size (Small → Large)</option>
                <option value="classification">Classification</option>
                <option value="name">File Name</option>
                <option value="path">File Path</option>
                <option value="date">Date Modified</option>
                <option value="type">File Type</option>
              </select>
            </label>

            <label className="flex items-center gap-1 text-caption text-foreground-muted">
              Group
              <select
                value={groupBy}
                onChange={(e) => setGroupBy(e.target.value as GroupBy)}
                aria-label="Result group"
                className="rounded-md border border-border-subtle bg-surface-secondary px-2 py-1 font-mono text-foreground focus:border-accent focus:outline-none"
              >
                <option value="group">Duplicate group</option>
                {(["folder", "type", "date"] as GroupBy[]).map((k) => (
                  <option key={k} value={k}>
                    {cap(k)}
                  </option>
                ))}
              </select>
            </label>

            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                if (compareTarget) {
                  const targetGroup = compareTarget.g || result?.groups[compareTarget.gi];
                  if (targetGroup) openCompare(targetGroup, compareTarget.gi);
                }
              }}
              disabled={!compareTarget}
              title="Select exactly two files in the same group to compare."
            >
              <GitCompareArrows size={14} /> Compare
            </Button>

            <span className="ml-auto font-mono text-caption text-foreground-muted">
              {visibleRows.length} of {presentRows.length} shown
            </span>
          </div>

          {/* Expanded Filter Panel */}
          {filtersOpen && (
            <div
              className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-border-subtle bg-surface px-3 py-2 text-caption"
              data-testid="results-filter-panel"
            >
              <span className="font-medium text-foreground-muted">Filters:</span>
              <label className="flex items-center gap-1 text-foreground-muted">
                Classification
                <select
                  value={resultFilters.classification ?? ""}
                  onChange={(e) => setResultFilters((f) => ({ ...f, classification: e.target.value || null }))}
                  aria-label="Result classification filter"
                  className="rounded-md border border-border-subtle bg-surface-secondary px-2 py-1 font-mono text-foreground focus:border-accent focus:outline-none"
                >
                  <option value="">All Tiers</option>
                  <option value="exact">Exact</option>
                  <option value="exact_visual">Exact Visual</option>
                  <option value="near">Near Match</option>
                  <option value="possible">Possible</option>
                </select>
              </label>

              <label className="flex items-center gap-1 text-foreground-muted">
                Confidence
                <select
                  value={resultFilters.confidence ?? ""}
                  onChange={(e) =>
                    setResultFilters((f) => ({
                      ...f,
                      confidence: (e.target.value as "high" | "medium" | "low") || null,
                    }))
                  }
                  aria-label="Result confidence filter"
                  className="rounded-md border border-border-subtle bg-surface-secondary px-2 py-1 font-mono text-foreground focus:border-accent focus:outline-none"
                >
                  <option value="">All Confidence</option>
                  <option value="high">High Confidence</option>
                  <option value="medium">Medium Confidence</option>
                  <option value="low">Low Confidence</option>
                </select>
              </label>

              {summaryMetrics.uniqueRoots.length > 1 && (
                <label className="flex items-center gap-1 text-foreground-muted">
                  Root
                  <select
                    value={resultFilters.root ?? ""}
                    onChange={(e) => setResultFilters((f) => ({ ...f, root: e.target.value || null }))}
                    aria-label="Result root folder filter"
                    className="rounded-md border border-border-subtle bg-surface-secondary px-2 py-1 font-mono text-foreground focus:border-accent focus:outline-none max-w-[160px] truncate"
                  >
                    <option value="">All Roots</option>
                    {summaryMetrics.uniqueRoots.map((r) => (
                      <option key={r} value={r}>
                        {r.split(/[\\/]/).filter(Boolean).pop() || r}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label className="flex items-center gap-1 text-foreground-muted">
                Type
                <select
                  value={resultFilters.fileType ?? ""}
                  onChange={(e) => setResultFilters((f) => ({ ...f, fileType: e.target.value || null }))}
                  aria-label="Result file type filter"
                  className="rounded-md border border-border-subtle bg-surface-secondary px-2 py-1 font-mono text-foreground focus:border-accent focus:outline-none"
                >
                  <option value="">All types</option>
                  <option value="image">Images</option>
                  <option value="video">Videos</option>
                  <option value="audio">Audio</option>
                  <option value="doc">Documents</option>
                  <option value="archive">Archives</option>
                  <option value="file">Other files</option>
                </select>
              </label>

              <label className="flex items-center gap-1 text-foreground-muted">
                Min (B)
                <input
                  type="number"
                  min={0}
                  value={resultFilters.minSize ?? ""}
                  onChange={(e) =>
                    setResultFilters((f) => ({ ...f, minSize: e.target.value ? Number(e.target.value) : null }))
                  }
                  aria-label="Result minimum size"
                  className="w-20 rounded-md border border-border-subtle bg-surface-secondary px-2 py-1 font-mono text-foreground focus:border-accent focus:outline-none"
                />
              </label>

              <label className="flex items-center gap-1 text-foreground-muted">
                Max (B)
                <input
                  type="number"
                  min={0}
                  value={resultFilters.maxSize ?? ""}
                  onChange={(e) =>
                    setResultFilters((f) => ({ ...f, maxSize: e.target.value ? Number(e.target.value) : null }))
                  }
                  aria-label="Result maximum size"
                  className="w-20 rounded-md border border-border-subtle bg-surface-secondary px-2 py-1 font-mono text-foreground focus:border-accent focus:outline-none"
                />
              </label>

              <label className="flex items-center gap-1 text-foreground-muted">
                From
                <input
                  type="date"
                  value={resultFilters.startDate ?? ""}
                  onChange={(e) => setResultFilters((f) => ({ ...f, startDate: e.target.value || null }))}
                  aria-label="Result start date"
                  className="rounded-md border border-border-subtle bg-surface-secondary px-2 py-1 font-mono text-foreground focus:border-accent focus:outline-none"
                />
              </label>

              <label className="flex items-center gap-1 text-foreground-muted">
                To
                <input
                  type="date"
                  value={resultFilters.endDate ?? ""}
                  onChange={(e) => setResultFilters((f) => ({ ...f, endDate: e.target.value || null }))}
                  aria-label="Result end date"
                  className="rounded-md border border-border-subtle bg-surface-secondary px-2 py-1 font-mono text-foreground focus:border-accent focus:outline-none"
                />
              </label>

              <Button variant="ghost" size="sm" onClick={() => setResultFilters(DEFAULT_RESULT_FILTERS)}>
                Reset Filters
              </Button>
            </div>
          )}
        </>
      )}

      {/* Status 3: Filtered Zero State */}
      {totalGroups > 0 && visibleRows.length === 0 && (
        <div
          className="flex flex-col items-center gap-3 py-12 text-center rounded-lg border border-border-subtle bg-surface mb-4"
          data-testid="results-filtered-zero"
        >
          <Search size={32} className="text-foreground-muted/40" />
          <p className="text-body font-semibold text-foreground">No duplicates match current filters</p>
          <p className="text-caption text-foreground-muted max-w-md">
            None of the {presentRows.length} duplicate files in {totalGroups} groups matched your search query or active
            filter settings.
          </p>
          <Button variant="secondary" size="sm" onClick={() => setResultFilters(DEFAULT_RESULT_FILTERS)}>
            Clear Filters & Search
          </Button>
        </div>
      )}

      {/* Triage Toolbar */}
      {totalGroups > 0 && (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-2" data-testid="results-triage-toolbar">
            <Button variant="secondary" size="sm" onClick={selectAll} disabled={totalGroups === 0}>
              <Check size={14} /> Select all groups
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={handleSelectPossible}
              disabled={possibleCount === 0}
              title="Select candidate files only — keepers are never selected."
            >
              <Check size={14} /> Select possible duplicates
            </Button>
            <Button variant="ghost" size="sm" onClick={clearSelection} disabled={!hasSelection}>
              Clear selection
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={deleteMarkedFiles}
              disabled={cleanableCount === 0}
              title="Move marked duplicate candidates to the Windows Recycle Bin through the existing cleanup pipeline."
            >
              <Trash2 size={14} /> Delete Marked Files
            </Button>
            <div className="relative">
              <Button
                variant="ghost"
                size="sm"
                onClick={(e) => {
                  if (fileActionsOpen) {
                    setFileActionsOpen(false);
                    return;
                  }
                  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  setFileActionsPos({ x: r.left, y: r.bottom + 4 });
                  setFileActionsOpen(true);
                }}
                disabled={!hasSelection || actionBusy}
                aria-expanded={fileActionsOpen}
                aria-haspopup="menu"
                title="File actions for the current selection."
              >
                File Actions
              </Button>
              {fileActionsOpen && (
                <div
                  ref={fileActionsRef}
                  role="menu"
                  aria-label="File Actions"
                  className="fixed z-50 max-h-[70vh] w-[min(300px,calc(100vw-24px))] overflow-y-auto rounded-lg border border-border-subtle bg-surface p-1 shadow-xl"
                  style={{
                    left: Math.min(fileActionsPos.x, window.innerWidth - 320),
                    top: Math.min(fileActionsPos.y, window.innerHeight - 32),
                  }}
                >
                  {FILE_ACTION_DEFS.map((def) => (
                    <button
                      key={def.id}
                      role="menuitem"
                      type="button"
                      disabled={!actionStates[def.id].enabled || actionBusy}
                      onClick={() => {
                        setFileActionsOpen(false);
                        fileActionHandlers[def.id]();
                      }}
                      className={`flex w-full items-center justify-between gap-3 rounded-md px-2 py-1.5 text-left text-caption transition-colors ${
                        def.destructive ? "text-error" : "text-foreground"
                      } ${
                        actionStates[def.id].enabled && !actionBusy
                          ? "hover:bg-surface-hover"
                          : "cursor-not-allowed text-foreground-disabled"
                      }`}
                    >
                      <span>{def.label}</span>
                      {def.shortcut && (
                        <span className="shrink-0 font-mono text-metadata text-foreground-subtle">{def.shortcut}</span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <span className="ml-auto font-mono text-caption text-foreground-muted">
              {selectedCount} file{selectedCount === 1 ? "" : "s"} selected
              {selectedSize > 0 ? ` · ${formatSizeDisplay(selectedSize)}` : ""}
            </span>
          </div>
          <p className="mb-3 text-caption text-foreground-muted">
            <span className="font-semibold text-foreground-subtle">Selection is intent, never permission.</span>{" "}
            "Select possible duplicates" and "Delete Marked Files" only act on EXACT duplicate candidates in groups that
            have an explicit <span className="font-mono">Keeper</span> — choose a Keeper for each group first. "Delete
            Marked Files" is disabled when nothing is cleanable (for example a keeper-only selection or Near/Possible
            groups, which are never deleted automatically).
          </p>
        </>
      )}

      {/* ── Main Workspace Layout: Quick Filters Sidebar + Group List ── */}
      <div className="flex gap-4" data-testid="results-main-workspace">
        <aside
          className="w-44 shrink-0 self-start space-y-0.5 rounded-lg border border-border-subtle bg-surface p-2"
          aria-label="Quick filters"
        >
          <div className="mb-1 text-caption font-medium uppercase tracking-wide text-foreground-subtle">
            Quick Filters
          </div>
          {(
            [
              ["all", "All files"],
              ["images", "Images"],
              ["videos", "Videos"],
              ["audio", "Audio"],
              ["documents", "Documents"],
              ["custom", "Custom filter…"],
            ] as [QuickFilter, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setResultFilters((f) => ({ ...f, quick: key }))}
              aria-pressed={resultFilters.quick === key}
              className={`block w-full rounded-md px-2 py-1 text-left text-caption transition-colors ${
                resultFilters.quick === key
                  ? "bg-accent-subtle text-accent font-medium"
                  : "text-foreground-muted hover:bg-surface-hover hover:text-foreground"
              }`}
            >
              {label}
            </button>
          ))}
          <div className="my-1.5 border-t border-border-subtle" />
          <button
            type="button"
            onClick={() => setResultFilters((f) => ({ ...f, quick: "ignored" }))}
            aria-pressed={resultFilters.quick === "ignored"}
            className={`block w-full rounded-md px-2 py-1 text-left text-caption transition-colors ${
              resultFilters.quick === "ignored"
                ? "bg-accent-subtle text-accent font-medium"
                : "text-foreground-muted hover:bg-surface-hover hover:text-foreground"
            }`}
          >
            Ignored items
          </button>
          <button
            type="button"
            disabled
            title="Hard-link detection is a documented capability gap."
            className="block w-full cursor-not-allowed rounded-md px-2 py-1 text-left text-caption text-foreground-disabled"
          >
            Hard-links
          </button>
        </aside>

        {/* Group Presentation Area */}
        <div className="min-w-0 flex-1 space-y-3" data-testid="results-group-area">
          {groupBy === "group" ? (
            <>
              {/* Pagination Bar (Top) */}
              {filteredGroupsCount > GROUP_PAGE_SIZE && (
                <div
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface px-3 py-2 text-caption mb-3"
                  data-testid="results-pagination-top"
                >
                  <span className="text-foreground-muted font-mono">
                    Showing groups {startIndex + 1}–{endIndex} of {filteredGroupsCount} visible ({totalGroups} total)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setGroupPage((p) => Math.max(1, p - 1))}
                      disabled={safePage <= 1}
                      aria-label="Previous Page"
                    >
                      <ChevronLeft size={14} /> Previous Page
                    </Button>
                    <span className="font-mono px-2 text-foreground">
                      Page {safePage} of {totalPages}
                    </span>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setGroupPage((p) => Math.min(totalPages, p + 1))}
                      disabled={safePage >= totalPages}
                      aria-label="Next Page"
                    >
                      Next Page <ChevronRight size={14} />
                    </Button>
                  </div>
                </div>
              )}

              {/* Group Cards */}
              {pageGroups.map((group) => {
                const gi = (result?.groups || []).indexOf(group);
                const gkey = group.id || `group-${gi + 1}`;
                const gRows = visibleRows.filter((r) => r.groupId === gkey);
                if (gRows.length === 0) return null;

                const groupSize = group.totalSize || 0;
                const savings = group.potentialSavings || 0;
                const exact = group.type === "exact" || group.classification === "exact";
                const classification =
                  group.classification ||
                  (exact
                    ? "exact"
                    : (group.similarity || 0) >= 98
                    ? "exact_visual"
                    : (group.similarity || 0) >= 88
                    ? "near"
                    : "possible");
                const badgeInfo = getClassificationBadgeInfo(classification);
                const keeperPath = keeperByGroup.get(group.id || "");
                const isSignalsOpen = expandedSignals.has(gkey);
                const sig = group.signals;

                return (
                  <div
                    key={group.id || gi}
                    className="rounded-lg border border-border-subtle bg-surface mb-3 shadow-xs"
                    data-testid={`duplicate-group-card-${gkey}`}
                  >
                    {/* Level 1: Group Header */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle px-3 py-2 bg-surface-secondary/20">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-body font-semibold text-foreground">
                          Group {(gi + 1).toString().padStart(2, "0")}
                        </span>
                        <StatusBadge status={badgeInfo.tone} label={badgeInfo.label} />
                        {typeof group.similarity === "number" && !exact && (
                          <span className="font-mono text-caption text-accent font-medium">
                            {group.similarity}% similar
                          </span>
                        )}
                        <span className="font-mono text-caption text-foreground-muted">
                          {group.files.length} files · {formatSizeDisplay(groupSize)} · saves{" "}
                          {formatSizeDisplay(savings)}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        {sig && !exact && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => toggleSignals(gkey)}
                            aria-expanded={isSignalsOpen}
                          >
                            <Info size={14} className="mr-1" />
                            {isSignalsOpen ? "Hide signals" : "Why was this matched?"}
                          </Button>
                        )}
                        <Button variant="ghost" size="sm" onClick={() => selectGroup(group)}>
                          <Check size={14} /> Select group
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => openCompare(group, gi)}
                          disabled={group.files.length < 2}
                        >
                          <GitCompareArrows size={14} /> Compare
                        </Button>
                      </div>
                    </div>

                    {/* Match Reason & Best Orientation */}
                    {group.matchReason && (
                      <div className="flex items-center justify-between gap-2 border-b border-border-subtle/60 bg-surface-secondary/20 px-3 py-1.5 text-caption text-foreground-muted">
                        <span>{group.matchReason}</span>
                        {sig?.bestOrientation && sig.bestOrientation !== 0 && (
                          <span className="shrink-0 font-mono text-metadata text-accent flex items-center gap-1">
                            <RotateCw size={12} />
                            {sig.bestOrientationLabel || `${sig.bestOrientation}° rotation`}
                          </span>
                        )}
                      </div>
                    )}

                    {/* Level 3: Perceptual Signals Breakdown Drawer */}
                    {isSignalsOpen && sig && (
                      <div
                        className="border-b border-border-subtle bg-surface-secondary/40 p-3"
                        data-testid={`group-signals-drawer-${gkey}`}
                      >
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-caption font-medium uppercase tracking-wide text-foreground-subtle">
                            Perceptual Signals Breakdown & Quality Telemetry
                          </span>
                          {sig.signalConflict && (
                            <span className="rounded bg-rose-500/10 border border-rose-500/30 px-1.5 py-0.5 text-metadata font-semibold text-rose-400 flex items-center gap-1">
                              <AlertTriangle size={12} /> Signal Divergence / Conflict Detected
                            </span>
                          )}
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-caption font-mono">
                          <div className="rounded border border-border-subtle bg-surface p-2">
                            <span className="text-metadata text-foreground-muted block">Classification</span>
                            <span className="font-semibold text-foreground">{badgeInfo.label}</span>
                          </div>
                          <div className="rounded border border-border-subtle bg-surface p-2">
                            <span className="text-metadata text-foreground-muted block">Match Quality</span>
                            <span className="font-semibold text-foreground">
                              {sig.qualityScore ?? group.similarity ?? "—"}%
                              {sig.qualityPenalty ? (
                                <span className="text-metadata text-amber-400 ml-1">(-{sig.qualityPenalty})</span>
                              ) : null}
                            </span>
                          </div>
                          <div className="rounded border border-border-subtle bg-surface p-2">
                            <span className="text-metadata text-foreground-muted block">DCT / pHash</span>
                            <span className="font-semibold text-foreground">{sig.dctSimilarity ?? "—"}%</span>
                          </div>
                          <div className="rounded border border-border-subtle bg-surface p-2">
                            <span className="text-metadata text-foreground-muted block">Gradient / dHash</span>
                            <span className="font-semibold text-foreground">{sig.dHashSimilarity ?? "—"}%</span>
                          </div>
                          <div className="rounded border border-border-subtle bg-surface p-2">
                            <span className="text-metadata text-foreground-muted block">Agreement</span>
                            <span className="font-semibold text-foreground uppercase">
                              {sig.signalAgreement || "—"}
                            </span>
                          </div>
                          <div className="rounded border border-border-subtle bg-surface p-2">
                            <span className="text-metadata text-foreground-muted block">Orientation</span>
                            <span className="font-semibold text-foreground">
                              {sig.bestOrientationLabel ||
                                (sig.bestOrientation ? `${sig.bestOrientation}°` : "0° (Original)")}
                            </span>
                          </div>
                        </div>
                        <div className="mt-2 flex items-center justify-between text-metadata text-foreground-muted">
                          <span>
                            Sensitivity: {group.sensitivity ?? 85}% (Calibrated threshold: ≥ {group.threshold ?? 84}%) ·
                            Geometry: {sig.geometryConsistency ?? sig.aspectRatioScore ?? "—"}%
                          </span>
                          <span>
                            Confidence: {String(sig.confidence || group.confidence || "standard").toUpperCase()} (
                            {sig.confidenceScore ?? sig.qualityScore ?? "—"}%)
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Level 2: Keeper Selection Row */}
                    <div className="flex items-center gap-2 border-b border-border-subtle px-3 py-2">
                      <span className="shrink-0 text-caption text-foreground-muted font-medium">Keeper:</span>
                      <select
                        value={keeperPath ?? ""}
                        onChange={(e) => setKeeper(group.id || "", e.target.value)}
                        className="min-w-0 flex-1 rounded-md border border-border-subtle bg-surface-secondary px-2 py-1 font-mono text-caption text-foreground focus:border-accent focus:outline-none"
                        aria-label={`Keeper for group ${gi + 1}`}
                      >
                        <option value="">— choose keeper —</option>
                        {group.files.map((f) => (
                          <option key={f.path} value={f.path}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                      <span className="shrink-0 text-caption text-foreground-muted font-mono">
                        candidates: {group.files.length - (keeperPath ? 1 : 0)}
                      </span>
                    </div>

                    {/* File Rows or Thumbnails Grid */}
                    {viewMode === "thumbnails" ? (
                      <div className="p-2">
                        <ThumbGrid
                          rows={gRows}
                          selected={selectedPaths}
                          onToggle={togglePath}
                          isKeeper={(p) => keeperPath === p}
                          cache={thumbCache}
                          onContextMenu={onRowContextMenu}
                          onOpen={openSingleFile}
                          getThumbnail={getThumb}
                          onThumbLoad={addThumb}
                          onSelectRow={handleRowClick}
                        />
                      </div>
                    ) : (
                      <div className="overflow-x-auto p-2">
                        <ResultFileRows
                          rows={gRows}
                          view={viewMode}
                          selected={selectedPaths}
                          onToggle={togglePath}
                          isKeeper={(p) => keeperPath === p}
                          onContextMenu={onRowContextMenu}
                          onOpen={openSingleFile}
                          onSelectRow={handleRowClick}
                        />
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Pagination Bar (Bottom) */}
              {filteredGroupsCount > GROUP_PAGE_SIZE && (
                <div
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface px-3 py-2 text-caption"
                  data-testid="results-pagination-bottom"
                >
                  <span className="text-foreground-muted font-mono">
                    Showing groups {startIndex + 1}–{endIndex} of {filteredGroupsCount} visible ({totalGroups} total)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setGroupPage((p) => Math.max(1, p - 1))}
                      disabled={safePage <= 1}
                      aria-label="Previous Page"
                    >
                      <ChevronLeft size={14} /> Previous Page
                    </Button>
                    <span className="font-mono px-2 text-foreground">
                      Page {safePage} of {totalPages}
                    </span>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setGroupPage((p) => Math.min(totalPages, p + 1))}
                      disabled={safePage >= totalPages}
                      aria-label="Next Page"
                    >
                      Next Page <ChevronRight size={14} />
                    </Button>
                  </div>
                </div>
              )}
            </>
          ) : (
            /* Alternate GroupBy Render (Folder, Type, Date) */
            groupRows(visibleRows, groupBy).map((bucket) => (
              <div
                key={`${bucket.kind}-${bucket.key}`}
                className="rounded-lg border border-border-subtle bg-surface mb-3 shadow-xs"
              >
                <div className="flex items-center justify-between gap-2 border-b border-border-subtle px-3 py-2 bg-surface-secondary/20">
                  <span className="text-body font-semibold text-foreground">{bucket.label}</span>
                  <span className="font-mono text-caption text-foreground-muted">
                    {bucket.rows.length} file{bucket.rows.length === 1 ? "" : "s"}
                  </span>
                </div>
                {viewMode === "thumbnails" ? (
                  <div className="p-2">
                    <ThumbGrid
                      rows={bucket.rows}
                      selected={selectedPaths}
                      onToggle={togglePath}
                      isKeeper={(p) =>
                        keeperByGroup.get(p ? Object.keys(keeperByGroup)[0] || "" : "") === p
                      }
                      cache={thumbCache}
                      onContextMenu={onRowContextMenu}
                      onOpen={openSingleFile}
                      getThumbnail={getThumb}
                      onThumbLoad={addThumb}
                      onSelectRow={handleRowClick}
                    />
                  </div>
                ) : (
                  <div className="overflow-x-auto p-2">
                    <ResultFileRows
                      rows={bucket.rows}
                      view={viewMode}
                      selected={selectedPaths}
                      onToggle={togglePath}
                      isKeeper={() => false}
                      onContextMenu={onRowContextMenu}
                      onOpen={openSingleFile}
                      onSelectRow={handleRowClick}
                    />
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </Section>
  );
}
