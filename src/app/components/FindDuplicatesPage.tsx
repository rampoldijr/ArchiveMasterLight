// Find Duplicates — independent ArchiveMaster tool built on the hardened Duplicate Engine.
// Reuses: engine IPC (files:duplicates / files:duplicates:cancel / onDuplicateProgress),
// ComparisonWorkspace, and the design system. Analysis-only: no destructive actions.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FolderPlus, FolderX, Play, Square, Search, GitCompareArrows, Check, X, Download, HardDrive, Trash2, SlidersHorizontal } from "lucide-react";
import { PageHeader, Section, Button, StatusBadge, MetricTile, ProgressBar, Spinner } from "./ui/design";
import ComparisonWorkspace from "./ComparisonWorkspace";
import LazyThumb from "./LazyThumb";
import { formatSizeDisplay } from "./comparisonMath";
import { isPreviewableImage } from "./comparisonPreviewResolver";
import { buildReportJson, buildReportCsv } from "./duplicateReport";
import { buildCleanupPreview, type CleanupInputGroup, type CleanupPreviewFile } from "./cleanupPreview";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "./ui/dialog";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "./ui/table";
import { fileTypeIcon } from "./comparisonShared";
import { allExtensions } from "../../engine/extensions";
import { addCustomExtension, removeCustomExtension, toBytes, categorizeExtensions, filterExtensionGroups, SIZE_UNITS, type SizeUnit } from "./customExtensions";
import { selectPossibleDuplicates, cleanableCandidates, type SelGroup } from "./selectionModel";
import {
  buildRows, filterRows, sortRows, groupRows, DEFAULT_RESULT_FILTERS, fileTypeToIconType,
  getClassificationBadgeInfo, computeSummaryMetrics,
  type ViewMode, type SortKey, type GroupBy, type ResultFilters, type ResultRow, type PresentationGroup, type QuickFilter,
} from "./resultsPresentation";
import {
  FILE_ACTION_DEFS, computeFileActionState, shortcutIdFor, isEditingTarget,
  type FileActionId, type FileActionContext, type FileActionState,
} from "./fileActionCommands";

interface EngineFile { path: string; name: string; size: number; mtime?: number; birthtime?: number; extension?: string; root?: string; relativePath?: string; rootId?: number; sha256?: string; phash?: string; minPhashDist?: number; dhashDist?: number; bestOrientation?: number; aspectRatioMatch?: boolean; }
interface EngineGroup {
  id: string; type: string; classification?: string; similarity?: number; confidence?: 'high' | 'medium' | 'low' | number;
  matchReason?: string; sensitivity?: number; threshold?: number;
  signals?: {
    dctSimilarity?: number;
    dHashSimilarity?: number;
    combinedSimilarity?: number;
    qualityScore?: number;
    qualityPenalty?: number;
    signalAgreement?: 'strong' | 'moderate' | 'weak' | 'conflict';
    signalConflict?: boolean;
    geometryConsistency?: number;
    confidenceScore?: number;
    confidence?: 'high' | 'medium' | 'low';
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
  files: EngineFile[]; mediaType?: string; totalSize?: number; potentialSavings?: number; recommendedIdx?: number;
}
interface EngineResult {
  ok: boolean; status?: string; cancelled?: boolean; hasErrors?: boolean;
  groups: EngineGroup[]; totalFiles?: number; errors?: { path?: string; error?: string }[];
  cacheHits?: number; cacheMisses?: number; cacheHitRatePercent?: number;
  rootPairSummary?: Array<{ pair: string; rootA: string; rootB: string; count: number; fileCount?: number; crossRoot: boolean }>;
  metrics?: {
    cacheHits?: number; cacheMisses?: number; cacheHitRatePercent?: number;
    discoveryMs?: number; signatureMs?: number; comparisonMs?: number; totalMs?: number;
    rootPairSummary?: Array<{ pair: string; rootA: string; rootB: string; count: number; fileCount?: number; crossRoot: boolean }>;
  };
}

// Payload group for the existing cleanup pipeline (kept thin — the engine
// revalidates everything; MB31). Keepers are never candidates.
interface CleanupGroup {
  groupId: string;
  classification: string;
  keeper: CleanupPreviewFile;
  candidates: CleanupPreviewFile[];
}

type Page = "setup" | "running" | "done";

function formatDateTime(ms: number): string {
  try { const d = new Date(ms); return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString(); } catch { return "—"; }
}
function cap(s: string): string { return s.charAt(0).toUpperCase() + s.slice(1); }

// Explorer-style file row table (MB42, presentation-only).
function ResultFileRows({ rows, view, selected, onToggle, isKeeper, onContextMenu, onOpen, onSelectRow }: {
  rows: ResultRow[]; view: ViewMode; selected: Set<string>; onToggle: (p: string) => void; isKeeper: (p: string) => boolean;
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
          <TableRow key={r.path} className={selected.has(r.path) ? "bg-selected-overlay" : undefined} onContextMenu={onContextMenu ? (e) => onContextMenu(e, r.path) : undefined} onDoubleClick={onOpen ? () => onOpen(r.path) : undefined} onClick={onSelectRow ? (e) => onSelectRow(r.path, e) : undefined} data-path={r.path}>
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
                <span className="truncate font-mono text-caption" title={r.path}>{r.name}</span>
                {r.root && (
                  <span className="shrink-0 rounded bg-surface-secondary border border-border-subtle px-1 py-0.5 font-mono text-[10px] text-foreground-muted" title={`Root: ${r.root}\nRelative: ${r.relativePath || r.name}`}>
                    {r.root.split(/[\\/]/).filter(Boolean).pop() || 'Root'}
                  </span>
                )}
                {isKeeper(r.path) && <span className="shrink-0 rounded bg-success-subtle px-1.5 py-0.5 font-mono text-metadata text-success">KEEP</span>}
              </div>
            </TableCell>
            {details && <TableCell className="truncate font-mono text-caption text-foreground-muted" title={r.folder}>{r.folder}</TableCell>}
            {details && <TableCell className="font-mono text-caption text-foreground-muted">{r.drive}</TableCell>}
            {details && <TableCell className="font-mono text-caption text-foreground-muted">{r.groupId}</TableCell>}
            <TableCell className="font-mono text-caption text-foreground-muted">{formatSizeDisplay(r.size)}</TableCell>
            {details && <TableCell className="font-mono text-caption text-foreground-muted">{r.created !== null ? formatDateTime(r.created) : "—"}</TableCell>}
            {!dense && <TableCell className="font-mono text-caption text-foreground-muted">{r.modified !== null ? formatDateTime(r.modified) : "—"}</TableCell>}
            {!dense && <TableCell className="text-caption text-foreground-muted capitalize">{r.fileType}</TableCell>}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

// Thumbnail grid (MB42, presentation-only; images via the existing thumbnail IPC).
function ThumbGrid({ rows, selected, onToggle, isKeeper, cache, onContextMenu, onOpen, getThumbnail, onThumbLoad, onSelectRow }: {
  rows: ResultRow[]; selected: Set<string>; onToggle: (p: string) => void; isKeeper: (p: string) => boolean; cache: Record<string, string>;
  onContextMenu?: (e: React.MouseEvent, path: string) => void;
  onOpen?: (path: string) => void;
  getThumbnail: (filePath: string, size?: string) => Promise<{ ok: boolean; dataUrl?: string }>;
  onThumbLoad: (path: string, dataUrl: string) => void;
  onSelectRow?: (path: string, e: React.MouseEvent) => void;
}) {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-2">
      {rows.map((r) => (
        <div key={r.path} className="relative rounded-md border border-border-subtle bg-surface-secondary p-1.5" onContextMenu={onContextMenu ? (e) => onContextMenu(e, r.path) : undefined} onDoubleClick={onOpen ? () => onOpen(r.path) : undefined} onClick={onSelectRow ? (e) => onSelectRow(r.path, e) : undefined} data-path={r.path}>
          <input
            type="checkbox"
            checked={selected.has(r.path)}
            onChange={() => onToggle(r.path)}
            aria-label={`Select ${r.name}`}
            className="absolute left-2 top-2 z-10 size-3.5 rounded border-border-subtle text-accent"
          />
          <LazyThumb path={r.path} name={r.name} fileType={r.fileType} cached={cache[r.path]} getThumbnail={getThumbnail} onLoaded={onThumbLoad} />
          <div className="mt-1 flex items-center gap-1 justify-between">
            <span className="truncate font-mono text-metadata text-foreground-muted" title={`${r.path}${r.root ? ' (Root: ' + r.root + ')' : ''}`}>{r.name}</span>
            {r.root && <span className="shrink-0 rounded bg-surface px-1 font-mono text-[9px] text-foreground-muted border border-border-subtle">{r.root.split(/[\\/]/).filter(Boolean).pop()}</span>}
            {isKeeper(r.path) && <span className="shrink-0 rounded bg-success-subtle px-1 font-mono text-metadata text-success">KEEP</span>}
          </div>
        </div>
      ))}
    </div>
  );
}

function fileToEntry(f: EngineFile): FileSystemEntry {
  const ext = (f.extension || (f.name.includes(".") ? "." + (f.name.split(".").pop() || "").toLowerCase() : "")).toLowerCase();
  return {
    name: f.name, path: f.path, kind: "file", size: f.size,
    sizeFormatted: formatSizeDisplay(f.size),
    modifiedAt: f.mtime ? new Date(f.mtime).toISOString() : "", createdAt: null,
    extension: ext,
    fileType: isPreviewableImage({ extension: ext, name: f.name }) ? "image" : "file",
  } as unknown as FileSystemEntry;
}

const progressLabel = (phase: string | undefined): string => {
  switch (phase) {
    case "scanning": return "Scanning";
    case "scanned": return "Indexing";
    case "grouped": return "Grouping";
    case "hashing": return "Hashing";
    case "complete": return "Complete";
    default: return phase || "Preparing";
  }
};

// Windows path comparison for analysis-root selection (normalize + case-insensitive).
const sameRoot = (a: string, b: string): boolean => {
  try { return pathNormalize(a).toLowerCase() === pathNormalize(b).toLowerCase(); } catch { return a === b; }
};
const pathNormalize = (p: string): string => p.replace(/[\\/]+/g, "\\").replace(/([^\\])$/, "$1\\");

const historyStatusTone = (status: string): "success" | "warning" | "error" | "neutral" =>
  status === "completed" ? "success" : status === "partial" ? "warning" : status === "cancelled" ? "neutral" : "error";

const formatHistoryDate = (ts: string): string => {
  try {
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return ts;
    return d.toLocaleString();
  } catch {
    return ts;
  }
};

const recoveryStatusTone = (state: string | undefined): "success" | "warning" | "error" | "info" | "neutral" => {
  switch (state) {
    case "AVAILABLE": return "info";
    case "RESTORED":
    case "ALREADY_RESTORED": return "success";
    case "CONFLICT": return "warning";
    case "BLOCKED":
    case "NOT_AVAILABLE":
    case "VERIFY_FAILED":
    case "FAILED": return "error";
    default: return "neutral";
  }
};

const recoveryStatusLabel = (state: string | undefined): string => {
  switch (state) {
    case "AVAILABLE": return "Restorable";
    case "RESTORED": return "Restored";
    case "ALREADY_RESTORED": return "Already restored";
    default: return state || "UNKNOWN";
  }
};

export default function FindDuplicatesPage() {
  const api = (globalThis as unknown as { archiveMaster?: Record<string, unknown> }).archiveMaster as unknown as {
    analyzeDuplicates?: (paths: string[], type: string, options: Record<string, unknown>) => Promise<EngineResult>;
    cancelDuplicateAnalysis?: () => Promise<{ ok: boolean }>;
    onDuplicateProgress?: (cb: (d: { phase?: string; current?: number; total?: number; scanned?: number; groups?: number; candidates?: number; skipped?: number }) => void) => () => void;
    openDirectoriesDialog?: () => Promise<{ canceled: boolean; paths?: string[] }>;
    deleteItems?: (paths: string[]) => Promise<{ deleted?: string[]; errors?: { path: string; error: string }[] }>;
    saveReportDialog?: (payload: { kind: "json" | "csv"; defaultFileName?: string }) => Promise<{ canceled: boolean; filePath: string | null }>;
    writeReportFile?: (filePath: string, text: string) => Promise<{ ok: boolean; error?: string }>;
    validateCleanup?: (payload: unknown) => Promise<{ ok: boolean; results?: { path: string; status: string; reason?: string | null }[]; error?: string }>;
    executeCleanup?: (payload: unknown) => Promise<{
      status: string; groupsProcessed: number; groupsBlocked: number;
      filesMoved: number; filesFailed: number; filesBlocked: number; bytesRecovered: number;
      results: { path: string; status: string; reason?: string }[];
      audit?: { result: string; candidate: string }[];
      error?: string;
    }>;
    listCleanupHistory?: () => Promise<{ ok: boolean; entries: CleanupHistoryEntrySummary[]; error?: string }>;
    getCleanupHistoryEntry?: (id: string) => Promise<{ ok: boolean; entry: CleanupHistoryEntry | null; error?: string }>;
    clearCleanupHistory?: () => Promise<{ ok: boolean; error?: string }>;
    getRecoveryStatus?: (entryId: string, candidatePath: string) => Promise<{ ok: boolean; state?: string; reason?: string | null; error?: string }>;
    validateRecovery?: (entryId: string, candidatePath: string) => Promise<{ ok: boolean; state?: string; reason?: string | null; error?: string }>;
    restoreCleanupItem?: (entryId: string, candidatePath: string) => Promise<{ ok: boolean; status?: string; restoredPath?: string | null; sha256verified?: boolean | null; reason?: string | null; error?: string }>;
    restoreManyCleanupItems?: (entryId: string, candidatePaths: string[]) => Promise<{ ok: boolean; status?: string; results?: { status: string; candidatePath: string; reason?: string | null }[]; error?: string }>;
    getLocations?: () => Promise<{ ok: boolean; locations?: { id: string; name: string; path: string }[]; volumes?: { id: string; name: string; path: string; type: string }[]; error?: string }>;
    readSettingsFile?: () => Promise<Record<string, unknown> | null>;
    writeSettingsFile?: (settings: Record<string, unknown>) => Promise<{ ok: boolean; error?: string }>;
    getThumbnail?: (filePath: string, size?: string) => Promise<{ ok: boolean; dataUrl?: string; error?: string }>;
    openDirectoryDialog?: () => Promise<{ canceled: boolean; path: string | null }>;
    openPath?: (targetPath: string) => Promise<{ ok: boolean; error?: string }>;
    renameItem?: (itemPath: string, newName: string) => Promise<{ ok: boolean; newPath?: string; error?: string }>;
    listIgnoreList?: () => Promise<{ ok: boolean; list?: string[]; error?: string }>;
    addToIgnoreList?: (paths: string[]) => Promise<{ ok: boolean; added?: string[]; skipped?: { path: string; reason: string }[]; list?: string[]; changed?: boolean; error?: string }>;
    moveMarkedTo?: (sources: string[], destDir: string) => Promise<{ ok: boolean; results?: { path: string; dest?: string; status: string; reason?: string; error?: string }[]; summary?: { succeeded: number; conflicts: number; failed: number }; error?: string }>;
    copyMarkedTo?: (sources: string[], destDir: string) => Promise<{ ok: boolean; results?: { path: string; dest?: string; status: string; reason?: string; error?: string }[]; summary?: { succeeded: number; conflicts: number; failed: number }; error?: string }>;
    listJobs?: () => Promise<{ ok: boolean; jobs?: { id: string; type: string; status: string; phase: string | null; counters: Record<string, number | undefined>; hasResult: boolean }[]; error?: string }>;
    getJob?: (id: string) => Promise<{ ok: boolean; job?: { id: string; status: string; result?: EngineResult | null } | null; error?: string }>;
    listScanHistory?: () => Promise<{ ok: boolean; entries?: { id: string; type: string; status: string; startedAt: number; finishedAt?: number; counters?: Record<string, number | undefined>; error?: string }[]; error?: string }>;
    clearScanHistory?: () => Promise<{ ok: boolean; error?: string }>;
  } | undefined;

  const [folders, setFolders] = useState<string[]>([]);
  // This PC / Devices and drives (MEGA BATCH 39): volumes come from the existing
  // main-authoritative getLocations() IPC; drive selection reuses the same roots
  // array as folders so analysis/cleanup/recovery semantics are unchanged.
  const [volumes, setVolumes] = useState<{ id: string; name: string; path: string }[]>([]);
  // MB40 analysis options (canonical request options stay in `options`; the extra
  // UI-only pieces are folded into the request in startAnalysis).
  const [sizeMin, setSizeMin] = useState<{ value: string; unit: SizeUnit }>({ value: "1", unit: "KB" });
  const [sizeMax, setSizeMax] = useState<{ value: string; unit: SizeUnit }>({ value: "", unit: "MB" });
  const [dateFilter, setDateFilter] = useState<{ anyDate: boolean; startDate: string; endDate: string }>({ anyDate: true, startDate: "", endDate: "" });
  const [ignoreAttrs, setIgnoreAttrs] = useState<{ zeroByte: boolean; readOnly: boolean; system: boolean; hidden: boolean }>({ zeroByte: true, readOnly: true, system: true, hidden: true });
  const [fileTypes, setFileTypes] = useState<{ mode: "all" | "custom"; customExtensions: string[] }>({ mode: "all", customExtensions: [] });
  const [customExtInput, setCustomExtInput] = useState("");
  const [customExtMsg, setCustomExtMsg] = useState<string | null>(null);
  const [extSearch, setExtSearch] = useState("");
  const [fileTypesLoaded, setFileTypesLoaded] = useState(false);
  // MB42 presentation-only state: never re-runs analysis or touches files.
  const [viewMode, setViewMode] = useState<ViewMode>("details");
  const [resultFilters, setResultFilters] = useState<ResultFilters>(DEFAULT_RESULT_FILTERS);
  const [sortKey, setSortKey] = useState<SortKey>("group");
  const [groupBy, setGroupBy] = useState<GroupBy>("group");
  const [thumbCache, setThumbCache] = useState<Record<string, string>>({});
const THUMB_CACHE_CAP = 400;
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [groupPage, setGroupPage] = useState<number>(1);
  const GROUP_PAGE_SIZE = 50;
  const [options, setOptions] = useState({ recursive: true, minSize: 1024, maxSize: 0 });
  const [sensitivity, setSensitivity] = useState<{ enabled: boolean; value: number }>({ enabled: false, value: 50 });
  const [page, setPage] = useState<Page>("setup");
  const [progress, setProgress] = useState<{ phase?: string; current?: number; total?: number; scanned?: number; groups?: number; candidates?: number } | null>(null);
  const [result, setResult] = useState<EngineResult | null>(null);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [comparison, setComparison] = useState<{ files: FileSystemEntry[]; group?: EngineGroup; index: number } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [exportMsg, setExportMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [keeperByGroup, setKeeperByGroup] = useState<Map<string, string>>(new Map());
  const [cleanupConfirm, setCleanupConfirm] = useState(false);
  const [pendingCleanup, setPendingCleanup] = useState<{ groups: CleanupGroup[] } | null>(null);
  const [executing, setExecuting] = useState(false);
  const [cleanupResult, setCleanupResult] = useState<{ status: string; filesMoved: number; filesFailed: number; filesBlocked: number; bytesRecovered: number } | null>(null);
  const [history, setHistory] = useState<CleanupHistoryEntrySummary[]>([]);
  const [historyEntry, setHistoryEntry] = useState<CleanupHistoryEntry | null>(null);
  const [historyMsg, setHistoryMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [clearConfirm, setClearConfirm] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  // Recovery (MEGA BATCH 36): live per-candidate status, restore confirmation + result.
  const [recoveryStatus, setRecoveryStatus] = useState<Record<string, { state?: string; reason?: string | null }>>({});
  const [restoreConfirm, setRestoreConfirm] = useState<{ entryId: string; candidatePath: string } | null>(null);
  const [restoreMsg, setRestoreMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [restoring, setRestoring] = useState(false);
  // MB43 File Actions + Ignore List.
  const [hiddenPaths, setHiddenPaths] = useState<Set<string>>(new Set());       // Remove from Results (session-only)
  const [ignorePaths, setIgnorePaths] = useState<Set<string>>(new Set());       // lowercased keys from main
  const [fileActionsOpen, setFileActionsOpen] = useState(false);
  const [fileActionsPos, setFileActionsPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; target: string } | null>(null);
  const [renameTarget, setRenameTarget] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [actionMsg, setActionMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const fileActionsRef = useRef<HTMLDivElement | null>(null);
  const ctxMenuRef = useRef<HTMLDivElement | null>(null);
  // MB46 P5/P14: persistent scan history + application-owned job reconnection.
  const [scanHistory, setScanHistory] = useState<{ id: string; type: string; status: string; startedAt: number; finishedAt?: number; counters?: Record<string, number | undefined>; error?: string }[]>([]);
  // FD2.02: Expanded diagnostic signals drawer per group
  const [expandedSignals, setExpandedSignals] = useState<Set<string>>(new Set());
  const toggleSignals = useCallback((groupId: string) => {
    setExpandedSignals((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  }, []);

  // Explicit keeper choice per group (at most one; never silent).
  const setKeeper = useCallback((groupId: string, path: string) => {
    setKeeperByGroup((prev) => {
      const next = new Map(prev);
      if (!path) next.delete(groupId);
      else next.set(groupId, path);
      return next;
    });
  }, []);

  // Non-destructive cleanup preview from the existing result + keeper choices.
  const cleanupPreview = useMemo(() => {
    if (!result) return null;
    return buildCleanupPreview(result.groups as unknown as CleanupInputGroup[], keeperByGroup);
  }, [result, keeperByGroup]);
  const hasKeeperChoice = cleanupPreview ? cleanupPreview.groups.some((g) => g.keeper != null) : false;

  // Only EXACT groups with a keeper and at least one candidate are executable
  // under the default safety policy (Near/Possible stay preview-only).
  const executableGroups = useMemo(
    () => (cleanupPreview?.groups || []).filter((g) => g.classification === "exact" && g.keeper != null && g.candidates.length > 0),
    [cleanupPreview],
  );

  const runCleanup = useCallback(async () => {
    const groups = pendingCleanup?.groups;
    if (!api?.executeCleanup || !groups || groups.length === 0) return;
    setExecuting(true);
    try {
      const payload = {
        roots: folders,
        groups: groups.map((g) => ({
          groupId: g.groupId,
          classification: g.classification,
          keeper: g.keeper,
          candidates: g.candidates,
        })),
      };
      const res = await api.executeCleanup(payload);
      setCleanupResult({
        status: res.status, filesMoved: res.filesMoved, filesFailed: res.filesFailed,
        filesBlocked: res.filesBlocked || 0, bytesRecovered: res.bytesRecovered,
      });
      const moved = new Set((res.results || []).filter((r) => r.status === "MOVED").map((r) => r.path));
      if (moved.size > 0) {
        setResult((prev) => prev ? {
          ...prev,
          groups: (prev.groups || [])
            .map((gr) => ({ ...gr, files: gr.files.filter((f) => !moved.has(f.path)) }))
            .filter((gr) => gr.files.length >= 2),
        } : prev);
        setKeeperByGroup(new Map());
        setSelectedPaths(new Set());
      }
    } catch (e) {
      setCleanupResult({ status: "failed", filesMoved: 0, filesFailed: 0, filesBlocked: 0, bytesRecovered: 0 });
    } finally {
      setExecuting(false);
      setCleanupConfirm(false);
      setPendingCleanup(null);
      void refreshHistory();
    }
  }, [api, pendingCleanup, folders]);

  // MB41: selection is intent, not authority. Cleanup always runs through the
  // existing pipeline (executeCleanup → Recycle Bin → Cleanup History → Recovery).
  // MB42 presentation: derived rows (columns), result filters, sort, grouping.
  // MB43 "Remove Selection from Results": hiddenPaths are excluded from the
  // PRESENTED rows only — files stay on disk, nothing is persisted, the stored
  // result keeps them (session-only).
  const presentRows = useMemo(
    () => (result ? buildRows(result.groups as unknown as PresentationGroup[]) : []).filter((r) => !hiddenPaths.has(r.path)),
    [result, hiddenPaths],
  );
  const summaryMetrics = useMemo(
    () => (result ? computeSummaryMetrics(result.groups as unknown as PresentationGroup[]) : {
      totalFiles: 0,
      totalGroups: 0,
      totalSavings: 0,
      tierCounts: { exact: 0, exact_visual: 0, near: 0, possible: 0 },
      crossRootGroupsCount: 0,
      uniqueRoots: [],
    }),
    [result],
  );
  const visibleRows = useMemo(
    () => sortRows(filterRows(presentRows, { ...resultFilters, ignoredPaths: ignorePaths }), sortKey),
    [presentRows, resultFilters, sortKey, ignorePaths],
  );
  const visiblePaths = useMemo(() => new Set(visibleRows.map((r) => r.path)), [visibleRows]);

  const possibleCount = useMemo(
    () => (result ? selectPossibleDuplicates(result.groups as unknown as SelGroup[], keeperByGroup).length : 0),
    [result, keeperByGroup],
  );
  const cleanableCount = useMemo(
    () => (result ? cleanableCandidates(result.groups as unknown as SelGroup[], keeperByGroup, selectedPaths).length : 0),
    [result, keeperByGroup, selectedPaths],
  );
  const selectedSize = useMemo(() => {
    let sum = 0;
    const allFiles = result?.groups?.flatMap((g) => g.files) ?? [];
    for (const f of allFiles) if (selectedPaths.has(f.path)) sum += f.size || 0;
    return sum;
  }, [result, selectedPaths]);

  const handleSelectPossible = useCallback(() => {
    if (!result) return;
    const candidates = selectPossibleDuplicates(result.groups as unknown as SelGroup[], keeperByGroup);
    setSelectedPaths(new Set(candidates.filter((p) => visiblePaths.has(p))));
  }, [result, keeperByGroup, visiblePaths]);

  // Open the existing confirmation dialog for a given set of cleanup groups.
  const requestCleanup = useCallback((groups: CleanupGroup[]) => {
    if (groups.length === 0) return;
    setPendingCleanup({ groups });
    setCleanupConfirm(true);
  }, []);

  // Delete Marked Files → thin integration: selected candidates (keepers excluded)
  // flow into the SAME confirmation + executeCleanup pipeline.
  const deleteMarkedFiles = useCallback(() => {
    if (!result) return;
    const cleanable = new Set(cleanableCandidates(result.groups as unknown as SelGroup[], keeperByGroup, selectedPaths));
    if (cleanable.size === 0) {
      setErrorMsg("No selected files are cleanable — choose a keeper for each group first.");
      return;
    }
    const groups: CleanupGroup[] = [];
    for (const g of result.groups || []) {
      const keeperPath = g.id ? keeperByGroup.get(g.id) : undefined;
      if (!keeperPath) continue;
      const keeperFile = g.files.find((f) => f.path === keeperPath);
      if (!keeperFile) continue;
      const candidates = g.files.filter((f) => f.path !== keeperPath && cleanable.has(f.path));
      if (candidates.length === 0) continue;
      groups.push({
        groupId: g.id || "",
        classification: g.classification || (g.type === "exact" ? "exact" : g.type),
        keeper: keeperFile as CleanupPreviewFile,
        candidates: candidates as CleanupPreviewFile[],
      });
    }
    requestCleanup(groups);
  }, [result, keeperByGroup, selectedPaths, requestCleanup]);

  // ── MB43 File Actions (shared command model) ──
  // Handlers live HERE once; the File Actions menu, context menu and keyboard
  // shortcuts all invoke the same functions. The command model is NOT a
  // filesystem authority — every mutation still flows through the existing
  // main-validated services (cleanup pipeline, files:rename,
  // fileActions:moveTo/copyTo, validated shell:openPath).

  // Drop a set of paths from the loaded result (after a successful move/trash).
  const dropPathsFromResult = useCallback((dropped: Set<string>) => {
    if (dropped.size === 0) return;
    setResult((prev) => prev ? {
      ...prev,
      groups: (prev.groups || [])
        .map((g) => ({ ...g, files: (g.files || []).filter((f) => !dropped.has(f.path)) }))
        .filter((g) => (g.files || []).length >= 2),
    } : prev);
    setKeeperByGroup(new Map());
    setSelectedPaths((prev) => { const next = new Set(prev); for (const p of dropped) next.delete(p); return next; });
  }, []);

  // Rename a single path inside the loaded result (path identity everywhere).
  const renamePathInResult = useCallback((oldPath: string, newPath: string) => {
    setResult((prev) => prev ? {
      ...prev,
      groups: (prev.groups || []).map((g) => ({
        ...g,
        files: (g.files || []).map((f) => f.path === oldPath ? { ...f, path: newPath, name: newPath.split(/[\\/]/).pop() || f.name } : f),
      })),
    } : prev);
    setSelectedPaths((prev) => { const next = new Set(prev); if (next.delete(oldPath)) next.add(newPath); return next; });
    setKeeperByGroup((prev) => {
      const next = new Map<string, string>();
      for (const [gid, p] of prev) next.set(gid, p === oldPath ? newPath : p);
      return next;
    });
    setHiddenPaths((prev) => { const next = new Set(prev); if (next.delete(oldPath)) next.add(newPath); return next; });
  }, []);

  const selectedPathsArray = useMemo(() => [...selectedPaths].sort(), [selectedPaths]);

  // Move Marked to… / Copy Marked to… → trusted native folder picker, then the
  // new main-validated no-overwrite IPC. Honest per-item summary.
  const runMoveOrCopy = useCallback(async (kind: "move" | "copy") => {
    if (!api?.openDirectoryDialog) { setActionMsg({ ok: false, text: "Folder picker unavailable." }); return; }
    const picked = await api.openDirectoryDialog();
    if (picked.canceled || !picked.path) return;
    if (selectedPathsArray.length === 0) return;
    setActionBusy(true);
    setActionMsg(null);
    try {
      const res = kind === "move"
        ? await api.moveMarkedTo!(selectedPathsArray, picked.path)
        : await api.copyMarkedTo!(selectedPathsArray, picked.path);
      const summary = res?.summary || { succeeded: 0, conflicts: 0, failed: 0 };
      const parts: string[] = [`${summary.succeeded} succeeded`, `${summary.conflicts} conflict(s)`];
      if (summary.failed > 0) parts.push(`${summary.failed} failed`);
      setActionMsg({ ok: summary.succeeded > 0, text: `${kind === "move" ? "Move" : "Copy"} complete — ${parts.join(", ")}.` });
      if (kind === "move" && res?.ok) {
        const moved = new Set((res.results || []).filter((r) => r.status === "SUCCESS").map((r) => r.path));
        dropPathsFromResult(moved);
      }
    } catch (e) {
      setActionMsg({ ok: false, text: e instanceof Error ? e.message : `${kind === "move" ? "Move" : "Copy"} failed.` });
    } finally {
      setActionBusy(false);
    }
  }, [api, selectedPathsArray, dropPathsFromResult]);

  const removeSelectionFromResults = useCallback(() => {
    if (selectedPaths.size === 0) return;
    setHiddenPaths((prev) => { const next = new Set(prev); for (const p of selectedPaths) next.add(p); return next; });
    setSelectedPaths(new Set());
    setActionMsg({ ok: true, text: `Removed ${selectedPaths.size} file(s) from the current results (files stay on disk).` });
  }, [selectedPaths]);

  const addSelectionToIgnore = useCallback(async () => {
    if (!api?.addToIgnoreList || selectedPathsArray.length === 0) return;
    setActionBusy(true);
    setActionMsg(null);
    try {
      const res = await api.addToIgnoreList(selectedPathsArray);
      if (res?.ok) {
        if (res.changed && Array.isArray(res.list)) setIgnorePaths(new Set(res.list.map((p) => p.toLowerCase())));
        const added = res.added?.length ?? 0;
        const skipped = res.skipped?.length ?? 0;
        setActionMsg({ ok: true, text: `Added ${added} file(s) to the Ignore List${skipped > 0 ? `; ${skipped} already ignored` : ""}.` });
      } else {
        setActionMsg({ ok: false, text: res?.error || "Failed to update the Ignore List." });
      }
    } catch (e) {
      setActionMsg({ ok: false, text: e instanceof Error ? e.message : "Failed to update the Ignore List." });
    } finally {
      setActionBusy(false);
    }
  }, [api, selectedPathsArray]);

  // Open with default app / containing folder via the main-validated
  // shell:openPath. Multiple selections open only the first (sorted) target —
  // opening hundreds of app/Explorer windows without explicit intent is unsafe.
  const openWithDefaultApp = useCallback(() => {
    if (selectedPathsArray.length === 0 || !api?.openPath) return;
    void api.openPath(selectedPathsArray[0]).then((res) => {
      if (!res?.ok) setActionMsg({ ok: false, text: res?.error || "Could not open the file." });
    });
  }, [selectedPathsArray, api]);

  // MB46 P12: double-click a result opens it via the validated shell:openPath
  // authority (absolute + exists checked in main). Never selection/delete/rename.
  const openSingleFile = useCallback((path: string) => {
    if (!api?.openPath) return;
    void api.openPath(path).then((res) => {
      if (!res?.ok) setActionMsg({ ok: false, text: res?.error || "Could not open the file." });
    });
  }, [api]);

  const openContainingFolder = useCallback(() => {
    if (selectedPathsArray.length === 0 || !api?.openPath) return;
    const first = selectedPathsArray[0];
    const folder = first.replace(/[\\/][^\\/]*$/, "");
    if (!folder) return;
    void api.openPath(folder).then((res) => {
      if (!res?.ok) setActionMsg({ ok: false, text: res?.error || "Could not open the containing folder." });
    });
  }, [selectedPathsArray, api]);

  // Rename — SINGLE FILE ONLY (safe multi-file rename is deferred). F2 opens an
  // inline dialog; the extension is preserved (Explorer-like); main validates
  // the new name, blocks traversal, overwrite and missing sources.
  const startRename = useCallback(() => {
    if (selectedPathsArray.length !== 1) return;
    const target = selectedPathsArray[0];
    const name = target.split(/[\\/]/).pop() || "";
    const dot = name.lastIndexOf(".");
    setRenameTarget(target);
    setRenameValue(dot > 0 ? name.slice(0, dot) : name);
  }, [selectedPathsArray]);

  const commitRename = useCallback(async () => {
    if (!renameTarget || !api?.renameItem) return;
    const ext = (() => { const name = renameTarget.split(/[\\/]/).pop() || ""; const dot = name.lastIndexOf("."); return dot > 0 ? name.slice(dot) : ""; })();
    const newName = renameValue.trim() + ext;
    setActionBusy(true);
    setActionMsg(null);
    try {
      const res = await api.renameItem(renameTarget, newName);
      if (res?.ok && res.newPath) {
        renamePathInResult(renameTarget, res.newPath);
        setActionMsg({ ok: true, text: `Renamed to ${res.newPath.split(/[\\/]/).pop()}.` });
      } else {
        setActionMsg({ ok: false, text: res?.error || "Rename failed." });
      }
    } catch (e) {
      setActionMsg({ ok: false, text: e instanceof Error ? e.message : "Rename failed." });
    } finally {
      setActionBusy(false);
      setRenameTarget(null);
    }
  }, [renameTarget, renameValue, api, renamePathInResult]);

  const fileActionHandlers: Record<FileActionId, () => void> = useMemo(() => ({
    moveToTrash: () => deleteMarkedFiles(),
    moveTo: () => { void runMoveOrCopy("move"); },
    copyTo: () => { void runMoveOrCopy("copy"); },
    removeFromResults: removeSelectionFromResults,
    addToIgnore: () => { void addSelectionToIgnore(); },
    openDefault: openWithDefaultApp,
    openContainingFolder: openContainingFolder,
    rename: startRename,
  }), [deleteMarkedFiles, runMoveOrCopy, removeSelectionFromResults, addSelectionToIgnore, openWithDefaultApp, openContainingFolder, startRename]);

  const actionStates = useMemo<Record<FileActionId, FileActionState>>(
    () => computeFileActionState({ hasResult: !!result, selectedCount: selectedPaths.size, cleanableCount } as FileActionContext),
    [result, selectedPaths, cleanableCount],
  );

// Keyboard shortcuts — scoped to the Duplicate Analysis Results context.
// A capture-phase listener runs BEFORE App.tsx's global Ctrl+O (Open Project)
// and stops propagation for the combos we own, so navigation is untouched
// while the results page is mounted. Scoping rule (MB43, documented):
//   - Ctrl+O / Ctrl+Shift+O are owned ONLY while the results are displayed
//     (page "done" + a result). With a selection they open the file/folder;
//     without one they are swallowed (Open Project never fires mid-results).
//     Outside the results view Ctrl+O keeps its global Open Project meaning.
//   - Typing in inputs/selects never triggers File Actions.
// Handlers are the SAME commands as menu + context menu.
  const actionRef = useRef(fileActionHandlers);
  actionRef.current = fileActionHandlers;
  const statesRef = useRef(actionStates);
  statesRef.current = actionStates;
  const scopeRef = useRef({ page, result: !!result });
  scopeRef.current = { page, result: !!result };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isEditingTarget(e.target)) return;
      const id = shortcutIdFor(e);
      if (!id) return;
      if (id === "openDefault" || id === "openContainingFolder") {
        // Results-context ownership of Ctrl+O / Ctrl+Shift+O.
        if (scopeRef.current.page !== "done" || !scopeRef.current.result) return; // global Open Project keeps working
        e.preventDefault();
        e.stopImmediatePropagation();
        if (statesRef.current[id]?.enabled) actionRef.current[id]?.();
        return;
      }
      if (!statesRef.current[id]?.enabled) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      actionRef.current[id]?.();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // MB46 P7: bring the live progress area into view when analysis starts, and
  // never force-scroll it while the user has scrolled elsewhere. The status
  // updates in place (no log), so there is no uncontrolled auto-scrolling.
  useEffect(() => {
    if (page !== "running") return;
    const el = document.getElementById("analysis-progress-section");
    if (el && el.scrollIntoView) el.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [page]);

  // Context menu over results rows (right-click). Applies to the CURRENT
  // selection; if the clicked row is not selected it becomes the selection.
  const onRowContextMenu = useCallback((e: React.MouseEvent, path: string) => {
    e.preventDefault();
    setSelectedPaths((prev) => (prev.has(path) ? prev : new Set([path])));
    setFileActionsOpen(false);
    setCtxMenu({ x: e.clientX, y: e.clientY, target: path });
  }, []);

  useEffect(() => {
    if (!ctxMenu) return;
    const onGlobal = (e: MouseEvent) => {
      const t = e.target as Node | null;
      if (t && ctxMenuRef.current && ctxMenuRef.current.contains(t)) return; // clicks on the menu itself are allowed
      setCtxMenu(null);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setCtxMenu(null); };
    window.addEventListener("mousedown", onGlobal);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("mousedown", onGlobal); window.removeEventListener("keydown", onKey); };
  }, [ctxMenu]);

  // File Actions menu: closes on outside click or Escape (never swallows clicks
  // on its own items).
  useEffect(() => {
    const onGlobal = (e: MouseEvent) => {
      const t = e.target as Node | null;
      if (t && fileActionsRef.current && fileActionsRef.current.contains(t)) return;
      setFileActionsOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setFileActionsOpen(false); };
    window.addEventListener("mousedown", onGlobal);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("mousedown", onGlobal); window.removeEventListener("keydown", onKey); };
  }, []);

  const openCompareForPath = useCallback((path: string) => {
    const gi = presentRows.find((r) => r.path === path)?.groupIndex ?? -1;
    const group = gi >= 0 ? result?.groups?.[gi] : undefined;
    if (group && (group.files || []).length >= 2) openCompare(group, gi);
  }, [presentRows, result]);

  // Cleanup History (MEGA BATCH 32): persistent audit records owned by main.
  const refreshHistory = useCallback(async () => {
    if (!api?.listCleanupHistory) return;
    setHistoryLoading(true);
    try {
      const res = await api.listCleanupHistory();
      if (res?.ok) setHistory(res.entries || []);
    } catch {
      // history is auxiliary; never break the page
    } finally {
      setHistoryLoading(false);
    }
  }, [api]);

  const openHistoryEntry = useCallback(async (id: string) => {
    if (!api?.getCleanupHistoryEntry) return;
    const res = await api.getCleanupHistoryEntry(id);
    if (res?.ok && res.entry) {
      setHistoryEntry(res.entry);
      setRecoveryStatus({});
      // Live recoverability for every MOVED candidate (read-only; never executes).
      const targets = (res.entry.groups || []).flatMap((g) =>
        (g.candidates || []).filter((c) => c.result === "MOVED").map((c) => c.path),
      );
      const statuses: Record<string, { state?: string; reason?: string | null }> = {};
      for (const tp of targets) {
        if (api.getRecoveryStatus) {
          try {
            const s = await api.getRecoveryStatus(id, tp);
            statuses[tp] = { state: s?.state, reason: s?.reason || s?.error || null };
          } catch {
            statuses[tp] = { state: undefined, reason: "Recovery status unavailable." };
          }
        }
      }
      setRecoveryStatus(statuses);
    }
  }, [api]);

  const closeHistoryEntry = useCallback(() => { setHistoryEntry(null); setRecoveryStatus({}); setRestoreMsg(null); }, []);

  // Explicit user confirmation is mandatory before any restore (MB36).
  const requestRestore = useCallback((candidatePath: string) => {
    if (historyEntry) setRestoreConfirm({ entryId: historyEntry.id, candidatePath });
  }, [historyEntry]);

  const runRestore = useCallback(async () => {
    if (!restoreConfirm || !api?.restoreCleanupItem) return;
    setRestoring(true);
    setRestoreMsg(null);
    try {
      const res = await api.restoreCleanupItem(restoreConfirm.entryId, restoreConfirm.candidatePath);
      if (res?.ok) {
        const ok = res.status === "RESTORED";
        setRestoreMsg({ ok, text: res.reason || (ok ? "File restored from the Recycle Bin." : "Recovery did not complete.") });
        // Refresh the entry so the persisted recovery event is visible.
        const fresh = await api.getCleanupHistoryEntry?.(restoreConfirm.entryId);
        if (fresh?.ok && fresh.entry) setHistoryEntry(fresh.entry);
        const s = await api.getRecoveryStatus?.(restoreConfirm.entryId, restoreConfirm.candidatePath).catch(() => null);
        if (s) setRecoveryStatus((prev) => ({ ...prev, [restoreConfirm.candidatePath]: { state: s.state, reason: s.reason || s.error || null } }));
      } else {
        setRestoreMsg({ ok: false, text: res?.error || "Restore failed." });
      }
    } catch (e) {
      setRestoreMsg({ ok: false, text: e instanceof Error ? e.message : "Restore failed." });
    } finally {
      setRestoring(false);
      setRestoreConfirm(null);
    }
  }, [restoreConfirm, api]);

  const clearHistory = useCallback(async () => {
    if (!api?.clearCleanupHistory) return;
    const res = await api.clearCleanupHistory();
    setHistoryMsg(res?.ok
      ? { ok: true, text: "Cleanup history cleared. Files in the Recycle Bin are not affected." }
      : { ok: false, text: res?.error || "Failed to clear history." });
    setClearConfirm(false);
    setHistoryEntry(null);
    await refreshHistory();
  }, [api, refreshHistory]);
  const disposeRef = useRef<(() => void) | null | undefined>(null);

  useEffect(() => () => { if (disposeRef.current) disposeRef.current(); }, []);
  useEffect(() => { void refreshHistory(); }, [refreshHistory]);

  // MB46 P5/P14: scan history load + reconnection to an application-owned job.
  // On mount the page queries the main registry (NOT an old event subscription):
  // a running duplicate-analysis job reconnects the live progress view; a
  // completed recent job restores its result. Scan history lists persisted
  // operations (survives navigation + restart).
  const refreshScanHistory = useCallback(async () => {
    if (!api?.listScanHistory) return;
    const res = await api.listScanHistory().catch(() => null);
    if (res?.ok && Array.isArray(res.entries)) setScanHistory(res.entries);
  }, [api]);

  useEffect(() => {
    let alive = true;
    void refreshScanHistory();
    if (!api?.listJobs) return;
    api.listJobs().then((res) => {
      if (!alive || !res?.ok) return;
      const dup = (res.jobs || []).filter((j) => j.type === "duplicate-analysis");
      if (dup.length === 0) return;
      const running = dup.find((j) => j.status === "running" || j.status === "cancelling");
      if (running) {
        setPage("running");
        setProgress({ phase: "scanning" });
        const dispose = api.onDuplicateProgress?.((d) => {
          setProgress(d);
          if (d.phase === "complete" && api.getJob) {
            api.getJob(running.id).then((jr) => {
              if (alive && jr?.ok && jr.job?.result) {
                setResult(jr.job.result as EngineResult);
                setPage("done");
                void refreshScanHistory();
              }
            }).catch(() => {});
          }
        });
        disposeRef.current = dispose;
      } else {
        const latest = dup.sort((a, b) => (b.counters?.total ?? 0) - (a.counters?.total ?? 0))[0];
        if (latest && latest.status === "completed" && api.getJob) {
          api.getJob(latest.id).then((jr) => {
            if (alive && jr?.ok && jr.job?.result) {
              setResult(jr.job.result as EngineResult);
              setPage("done");
            }
          }).catch(() => {});
        }
      }
    }).catch(() => {});
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);
  // MB43: load the persisted Ignore List once (main-authoritative). Only used
  // for the "Ignored items" quick filter over already-loaded results.
  useEffect(() => {
    let alive = true;
    api?.listIgnoreList?.()
      .then((res) => {
        if (alive && res?.ok && Array.isArray(res.list)) setIgnorePaths(new Set(res.list.map((p) => p.toLowerCase())));
      })
      .catch(() => { /* ignore list is auxiliary */ });
    return () => { alive = false; };
  }, [api]);

  const addFolders = useCallback(async () => {
    if (!api?.openDirectoriesDialog) return;
    const res = await api.openDirectoriesDialog();
    const paths = Array.isArray(res?.paths) ? res.paths.filter(Boolean) : [];
    if (!res.canceled && paths.length > 0) {
      setFolders((prev) => [...new Set([...prev, ...paths])]);
    }
  }, [api]);

  // Load This PC / Devices and drives (existing getLocations IPC; read-only).
  useEffect(() => {
    if (!api?.getLocations) return;
    api.getLocations().then((res) => {
      if (res?.ok && Array.isArray(res.volumes)) setVolumes(res.volumes.map((v) => ({ id: v.id, name: v.name, path: v.path })));
    }).catch(() => { /* volumes are optional */ });
  }, [api]);

  // A drive is selected when its root is in the same analysis-roots array.
  const isDriveSelected = useCallback((root: string) => folders.some((f) => sameRoot(f, root)), [folders]);
  const toggleDrive = useCallback((root: string) => {
    setFolders((prev) => (prev.some((f) => sameRoot(f, root))
      ? prev.filter((f) => !sameRoot(f, root))
      : [...prev, root]));
  }, []);

  // MB40: persisted File Types (custom extensions + mode) in settings.json.
  useEffect(() => {
    if (!api?.readSettingsFile) { setFileTypesLoaded(true); return; }
    api.readSettingsFile().then((s) => {
      const analysis = s && typeof s === "object" ? (s as Record<string, unknown>).analysis : undefined;
      if (analysis && typeof analysis === "object") {
        const a = analysis as Record<string, unknown>;
        setFileTypes({
          mode: a.fileTypesMode === "custom" ? "custom" : "all",
          customExtensions: Array.isArray(a.customExtensions) ? a.customExtensions.filter((e) => typeof e === "string") as string[] : [],
        });
      }
    }).catch(() => { /* settings are optional */ }).finally(() => setFileTypesLoaded(true));
  }, [api]);

  useEffect(() => {
    if (!fileTypesLoaded || !api?.writeSettingsFile) return;
    api.writeSettingsFile({ analysis: { fileTypesMode: fileTypes.mode, customExtensions: fileTypes.customExtensions } }).catch(() => {});
  }, [fileTypes, fileTypesLoaded, api]);

  const onMinSizeChange = (value: string, unit: SizeUnit) => {
    setSizeMin({ value, unit });
    setOptions((o) => ({ ...o, minSize: toBytes(value, unit) }));
  };
  const onMaxSizeChange = (value: string, unit: SizeUnit) => {
    setSizeMax({ value, unit });
    setOptions((o) => ({ ...o, maxSize: toBytes(value, unit) }));
  };
  const toggleExtension = (ext: string) => {
    setFileTypes((prev) => ({
      ...prev,
      customExtensions: prev.customExtensions.includes(ext)
        ? removeCustomExtension(prev.customExtensions, ext)
        : [...prev.customExtensions, ext],
    }));
  };
  const onAddCustomExtension = () => {
    const res = addCustomExtension(fileTypes.customExtensions, customExtInput);
    if (res.error) { setCustomExtMsg(res.error); return; }
    setFileTypes((prev) => ({ ...prev, customExtensions: res.list }));
    setCustomExtInput("");
    setCustomExtMsg(null);
  };

  const removeFolder = (idx: number) => {
    setFolders((prev) => prev.filter((_, i) => i !== idx));
    setResult(null); setPage("setup"); setSelectedPaths(new Set());
  };

  const startAnalysis = useCallback(async () => {
    if (!api?.analyzeDuplicates || folders.length === 0) return;
    if (options.minSize > 0 && options.maxSize > 0 && options.minSize > options.maxSize) {
      setErrorMsg("Minimum size cannot be greater than maximum size.");
      return;
    }
    if (!dateFilter.anyDate && dateFilter.startDate && dateFilter.endDate && dateFilter.startDate > dateFilter.endDate) {
      setErrorMsg("Start date cannot be after end date.");
      return;
    }
    setErrorMsg(null); setResult(null); setSelectedPaths(new Set()); setProgress({ phase: "scanning" });
    // MB49-C: a new run (including Re-run) must always be cancellable — the
    // previous run's "cancelling" flag must not persist into the next analysis.
    setCancelling(false);
    setCancelConfirm(false);
    setKeeperByGroup(new Map());
    setHiddenPaths(new Set());
    setFileActionsOpen(false);
    setCtxMenu(null);
    setActionMsg(null);
    setPage("running");
    disposeRef.current?.();
    const dispose = api.onDuplicateProgress?.((d) => setProgress(d));
    disposeRef.current = dispose;
    try {
      const requestOptions: Record<string, unknown> = {
        recursive: options.recursive,
        minSize: options.minSize,
        maxSize: options.maxSize,
        ignoreZeroByte: ignoreAttrs.zeroByte,
        ignoreReadOnly: ignoreAttrs.readOnly,
        ignoreSystem: ignoreAttrs.system,
        ignoreHidden: ignoreAttrs.hidden,
        fileTypes: fileTypes.mode === "custom" ? { mode: "custom", extensions: fileTypes.customExtensions } : { mode: "all" },
      };
      if (sensitivity.enabled) requestOptions.sensitivity = sensitivity.value;
      if (!dateFilter.anyDate) {
        if (dateFilter.startDate) requestOptions.startDate = dateFilter.startDate;
        if (dateFilter.endDate) requestOptions.endDate = dateFilter.endDate;
      }
      const res = await api.analyzeDuplicates(folders, "all", requestOptions);
      setResult(res);
      setPage("done");
      setCancelling(false);
      void refreshScanHistory();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : "Analysis failed.");
      setPage("done");
      setCancelling(false);
      void refreshScanHistory();
    } finally {
      disposeRef.current?.();
      disposeRef.current = null;
      setProgress(null);
    }
  }, [api, folders, options, dateFilter, ignoreAttrs, fileTypes]);

  // MB49: explicit cancellation requires a confirmation dialog. Confirming issues
  // the existing cancellation command; the UI immediately shows "Cancelling…".
  // Aborting the dialog leaves the analysis running unchanged. Navigation never
  // cancels (unmount does not call this).
  const [cancelConfirm, setCancelConfirm] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const cancelAnalysis = useCallback(() => {
    setCancelling(true);
    setCancelConfirm(false);
    void api?.cancelDuplicateAnalysis?.();
  }, [api]);


  // MB46 P8: thumbnails are loaded lazily per visible slot (LazyThumb uses an
  // IntersectionObserver + a bounded concurrent queue). The page only keeps a
  // BOUNDED in-memory data-URL cache (LRU cap) — the main provider's disk cache
  // (64/128/256) is untouched.
  const getThumb = useCallback(
    (p: string, size?: string) => api?.getThumbnail?.(p, size) ?? Promise.resolve({ ok: false }),
    [api],
  );
  const addThumb = useCallback((p: string, dataUrl: string) => {
    setThumbCache((prev) => {
      if (prev[p] === dataUrl) return prev;
      const next = { ...prev, [p]: dataUrl };
      const keys = Object.keys(next);
      while (keys.length > THUMB_CACHE_CAP) {
        const oldest = keys.shift();
        if (oldest) delete next[oldest];
      }
      return next;
    });
  }, []);

  const togglePath = (p: string) => setSelectedPaths((prev) => {
    const next = new Set(prev);
    if (next.has(p)) next.delete(p); else next.add(p);
    return next;
  });
  // MB49 selection model: click = select one, Ctrl/Cmd-click = toggle,
  // Shift-click = range from the anchor. Selection is intent, never authority.
  const selectAnchorRef = useRef<string | null>(null);
  const handleRowClick = useCallback((path: string, e: React.MouseEvent) => {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === "INPUT" || tag === "SELECT" || tag === "BUTTON" || tag === "A") return; // let controls act
    if (e.ctrlKey || e.metaKey) {
      togglePath(path);
      selectAnchorRef.current = path;
      return;
    }
    if (e.shiftKey && selectAnchorRef.current && selectAnchorRef.current !== path) {
      const anchor = selectAnchorRef.current;
      const order = visibleRows.map((r) => r.path);
      const ai = order.indexOf(anchor);
      const bi = order.indexOf(path);
      if (ai >= 0 && bi >= 0) {
        const [lo, hi] = ai < bi ? [ai, bi] : [bi, ai];
        const next = new Set<string>();
        for (let i = lo; i <= hi; i += 1) next.add(order[i]);
        setSelectedPaths(next);
        selectAnchorRef.current = path;
        return;
      }
    }
    setSelectedPaths(new Set([path]));
    selectAnchorRef.current = path;
  }, [visibleRows]);
  // Select all groups = all currently VISIBLE files (selection ≠ visibility:
  // hidden-by-filter rows are simply not part of this action).
  const selectAll = () => setSelectedPaths(new Set(visiblePaths));
  const clearSelection = () => setSelectedPaths(new Set());
  const selectGroup = (group: EngineGroup) => setSelectedPaths((prev) => {
    const next = new Set(prev);
    for (const f of group.files) next.add(f.path);
    return next;
  });

  // Toolbar Compare: exactly two selected files in the same duplicate group.
  const compareTarget = useMemo(() => {
    if (selectedPaths.size !== 2) return null;
    const groups = result?.groups ?? [];
    for (let gi = 0; gi < groups.length; gi += 1) {
      const hits = (groups[gi].files || []).filter((f) => selectedPaths.has(f.path));
      if (hits.length === 2) return { gi };
    }
    return null;
  }, [selectedPaths, result]);


  const openCompare = (group: EngineGroup, index: number) => {
    const entries = (group.files || []).map(fileToEntry);
    if (entries.length < 2) return;
    setComparison({ files: entries, group, index });
  };
  const closeCompare = () => setComparison(null);
  const adjacent = (delta: -1 | 1) => {
    if (!comparison) return;
    const groups = result?.groups ?? [];
    const next = comparison.index + delta;
    if (next < 0 || next >= groups.length) return;
    openCompare(groups[next], next);
  };
  const handleDeleted = (deleted: string[]) => {
    const s = new Set(deleted);
    setResult((prev) => prev ? {
      ...prev,
      groups: (prev.groups || []).map((g) => ({ ...g, files: g.files.filter((f) => !s.has(f.path)) })).filter((g) => g.files.length >= 2),
    } : prev);
    setSelectedPaths((prev) => { const n = new Set(prev); for (const d of deleted) n.delete(d); return n; });
  };

  // Export the CURRENT displayed result — no re-analysis, no source mutation.
  const exportReport = useCallback(async (kind: "json" | "csv") => {
    if (!result || !api?.saveReportDialog || !api?.writeReportFile) return;
    setExportMsg(null);
    const content = kind === "csv"
      ? buildReportCsv(result)
      : JSON.stringify(buildReportJson(result, folders, options), null, 2);
    const res = await api.saveReportDialog({ kind, defaultFileName: `duplicate-analysis-report.${kind}` });
    if (res.canceled || !res.filePath) return; // user cancelled — no error
    const w = await api.writeReportFile(res.filePath, content);
    setExportMsg(w.ok
      ? { ok: true, text: `Report exported to ${res.filePath}` }
      : { ok: false, text: w.error || "Export failed." });
  }, [result, api, folders, options]);

  const exportRow = (result?.groups?.length ?? 0) >= 0 && (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <span className="text-caption font-medium text-foreground-muted">Export Report</span>
      <Button variant="secondary" size="sm" onClick={() => void exportReport("json")}>
        <Download size={14} /> JSON
      </Button>
      <Button variant="secondary" size="sm" onClick={() => void exportReport("csv")}>
        <Download size={14} /> CSV
      </Button>
      {exportMsg && (
        <span className={`font-mono text-caption ${exportMsg.ok ? "text-success" : "text-error"}`}>{exportMsg.text}</span>
      )}
    </div>
  );

  const totalSavings = useMemo(() => (result?.groups ?? []).reduce((s, g) => s + (g.potentialSavings || 0), 0), [result]);
  const errorCount = result?.errors?.length ?? 0;
  const isCancelled = result?.status === "cancelled" || result?.cancelled === true;
  const isPartial = result?.status === "partial" || (result?.hasErrors === true && !isCancelled);

  const hasSelection = selectedPaths.size > 0;
  const selectedCount = selectedPaths.size;

  return (
    <div className="mx-auto max-w-[980px] px-6 py-6 pb-16 space-y-5">
      <PageHeader
        className="px-0 pt-0 pb-1"
        title="Find Duplicates"
        tooltip="Discover duplicate and similar files across selected folders using content hashes. Analysis only — no files are changed."
        actions={result && page === "done" && !isCancelled ? (
          <StatusBadge status={isPartial ? "warning" : "success"} label={isPartial ? "Completed with errors" : "Completed"} />
        ) : isCancelled ? <StatusBadge status="neutral" label="Cancelled" /> : undefined}
      />

      {/* ─── Folder selection ─── */}
      <Section title="Folders to analyse" tooltip="Choose one or more folders (or whole drives) to scan for duplicates. The analysis is independent of any archive project.">
        <div className="space-y-3">
          {/* This PC / Devices and drives (MEGA BATCH 39) — drives come from the
              existing main-authoritative getLocations() IPC; selecting a drive adds
              its root to the same analysis-roots model as folders. */}
          {volumes.length > 0 && (
            <div className="rounded-lg border border-border-subtle bg-surface-secondary/40 p-3">
              <div className="mb-1 text-caption font-medium uppercase tracking-wide text-foreground-subtle">This PC</div>
              <div className="mb-2 text-caption text-foreground-muted">Devices and drives</div>
              <div className="space-y-1">
                {volumes.map((v) => {
                  const selected = isDriveSelected(v.path);
                  return (
                    <label key={v.id} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-caption transition-colors hover:bg-surface-hover">
                      <input
                        type="checkbox"
                        checked={selected}
                        onChange={() => toggleDrive(v.path)}
                        className="size-4 rounded border-border-subtle text-accent"
                        aria-label={`Select drive ${v.name}`}
                      />
                      <HardDrive size={14} className="shrink-0 text-accent" aria-hidden />
                      <span className="font-medium text-foreground">{v.name}</span>
                      <span className="ml-auto font-mono text-metadata text-foreground-muted">{v.path}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div className="mb-1 text-caption font-medium uppercase tracking-wide text-foreground-subtle">Selected locations</div>
          {folders.length === 0 && (
            <div className="flex items-center justify-center rounded-lg border border-dashed border-border bg-surface-secondary/40 px-4 py-8 text-caption text-foreground-muted">
              <Search size={16} className="mr-2 text-foreground-subtle" />
              No locations selected — add a folder or select a drive to start.
            </div>
          )}
          {folders.map((folder, idx) => (
            <div key={folder} className="flex items-center gap-2 rounded-lg border border-border-subtle bg-surface-secondary px-3 py-2">
              <HardDrive size={14} className="shrink-0 text-accent" aria-hidden />
              <span className="min-w-0 flex-1 truncate font-mono text-caption text-foreground" title={folder}>{folder}</span>
              <button
                onClick={() => removeFolder(idx)}
                className="shrink-0 rounded-md p-1 text-foreground-muted transition-colors hover:bg-surface-hover hover:text-error"
                title="Remove folder"
                aria-label={`Remove ${folder}`}
              >
                <FolderX size={14} />
              </button>
            </div>
          ))}
          <Button variant="secondary" size="sm" onClick={() => void addFolders()}>
            <FolderPlus size={14} /> Add folder
          </Button>
        </div>
      </Section>

      {/* ─── Options ─── */}
      <Section title="Analysis options" tooltip="Limit the scope before analysis to reduce work. Exact duplicates are confirmed by SHA-256 content hash.">
        <div className="space-y-4">
          <label className="flex items-center gap-2 text-body text-foreground">
            <input type="checkbox" checked={options.recursive} onChange={(e) => setOptions((o) => ({ ...o, recursive: e.target.checked }))} className="size-4 rounded border-border-subtle text-accent" />
            Include subfolders
          </label>

          {/* MB46 P4 — Duplicate Sensitivity (additive; discovery/presentation only,
              never weakens cleanup which stays exact-only and keeper-protected). */}
          <label className="flex flex-wrap items-center gap-2 text-body text-foreground">
            <input
              type="checkbox"
              checked={sensitivity.enabled}
              onChange={(e) => setSensitivity((s) => ({ ...s, enabled: e.target.checked }))}
              className="size-4 rounded border-border-subtle text-accent"
            />
            Duplicate Sensitivity
            {sensitivity.enabled && (
              <select
                value={sensitivity.value}
                onChange={(e) => setSensitivity((s) => ({ ...s, value: Number(e.target.value) }))}
                aria-label="Duplicate sensitivity"
                className="rounded-lg border border-border-subtle bg-surface-secondary px-2 py-1 font-mono text-caption text-foreground focus:border-accent focus:outline-none"
              >
                {[10, 20, 30, 40, 50, 60, 70, 80, 90, 100].map((v) => <option key={v} value={v}>{v}%</option>)}
              </select>
            )}
            <span className="text-caption text-foreground-muted">
              {sensitivity.enabled
                ? sensitivity.value >= 100
                  ? "100% (Strict) — Confirmed exact & near-identical duplicates only · re-run analysis to apply"
                  : sensitivity.value >= 80
                  ? `${sensitivity.value}% (Standard) — Visual matches with similarity ≥ ${sensitivity.value}% · re-run analysis to apply`
                  : `${sensitivity.value}% (Broad) — Permissive perceptual matches with similarity ≥ ${sensitivity.value}% · re-run analysis to apply`
                : "Off — the standard duplicate rules apply unchanged."}
            </span>
            {sensitivity.enabled && (
              <div className="w-full pl-6 pt-1 text-caption text-foreground-muted">
                {sensitivity.value <= 50
                  ? "💡 Lower sensitivity (10–50%): Stricter threshold — minimizes false positives, matches very close visual twins."
                  : sensitivity.value <= 80
                  ? "💡 Standard sensitivity (60–80%): Balanced threshold — detects compressed, resized, and rotated variations."
                  : "💡 Higher sensitivity (85–100%): Broader threshold — detects transformed, cropped, or recolored images (human review recommended)."}
              </div>
            )}
          </label>

          {/* File size range */}
          <div>
            <div className="mb-2 text-caption font-medium uppercase tracking-wide text-foreground-subtle">File size range</div>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-caption text-foreground-muted">
                Minimum size
                <div className="flex gap-2">
                  <input
                    type="number" min={0} value={sizeMin.value}
                    onChange={(e) => onMinSizeChange(e.target.value, sizeMin.unit)}
                    className="w-full min-w-0 flex-1 rounded-lg border border-border-subtle bg-surface-secondary px-3 py-2 font-mono text-caption text-foreground focus:border-accent focus:outline-none"
                    aria-label="Minimum size value"
                  />
                  <select
                    value={sizeMin.unit}
                    onChange={(e) => onMinSizeChange(sizeMin.value, e.target.value as SizeUnit)}
                    className="shrink-0 rounded-lg border border-border-subtle bg-surface-secondary px-2 py-2 font-mono text-caption text-foreground focus:border-accent focus:outline-none"
                    aria-label="Minimum size unit"
                  >
                    {(Object.keys(SIZE_UNITS) as SizeUnit[]).map((u) => <option key={u} value={u}>{u}</option>)}
                  </select>
                </div>
              </label>
              <label className="flex flex-col gap-1 text-caption text-foreground-muted">
                Maximum size (0 = unlimited)
                <div className="flex gap-2">
                  <input
                    type="number" min={0} value={sizeMax.value}
                    onChange={(e) => onMaxSizeChange(e.target.value, sizeMax.unit)}
                    className="w-full min-w-0 flex-1 rounded-lg border border-border-subtle bg-surface-secondary px-3 py-2 font-mono text-caption text-foreground focus:border-accent focus:outline-none"
                    aria-label="Maximum size value"
                  />
                  <select
                    value={sizeMax.unit}
                    onChange={(e) => onMaxSizeChange(sizeMax.value, e.target.value as SizeUnit)}
                    className="shrink-0 rounded-lg border border-border-subtle bg-surface-secondary px-2 py-2 font-mono text-caption text-foreground focus:border-accent focus:outline-none"
                    aria-label="Maximum size unit"
                  >
                    {(Object.keys(SIZE_UNITS) as SizeUnit[]).map((u) => <option key={u} value={u}>{u}</option>)}
                  </select>
                </div>
              </label>
            </div>
          </div>

          {/* Date filter */}
          <div>
            <div className="mb-2 flex items-center gap-2">
              <span className="text-caption font-medium uppercase tracking-wide text-foreground-subtle">Date filter</span>
              <label className="flex items-center gap-1.5 text-caption text-foreground-muted">
                <input type="checkbox" checked={dateFilter.anyDate} onChange={(e) => setDateFilter((d) => ({ ...d, anyDate: e.target.checked }))} className="size-4 rounded border-border-subtle text-accent" />
                Any date
              </label>
            </div>
            {!dateFilter.anyDate && (
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-caption text-foreground-muted">
                  Start date
                  <input
                    type="date" value={dateFilter.startDate}
                    onChange={(e) => setDateFilter((d) => ({ ...d, startDate: e.target.value }))}
                    className="rounded-lg border border-border-subtle bg-surface-secondary px-3 py-2 font-mono text-caption text-foreground focus:border-accent focus:outline-none"
                    aria-label="Start date"
                  />
                </label>
                <label className="flex flex-col gap-1 text-caption text-foreground-muted">
                  End date
                  <input
                    type="date" value={dateFilter.endDate}
                    onChange={(e) => setDateFilter((d) => ({ ...d, endDate: e.target.value }))}
                    className="rounded-lg border border-border-subtle bg-surface-secondary px-3 py-2 font-mono text-caption text-foreground focus:border-accent focus:outline-none"
                    aria-label="End date"
                  />
                </label>
              </div>
            )}
          </div>

          {/* Ignore attributes */}
          <div>
            <div className="mb-2 text-caption font-medium uppercase tracking-wide text-foreground-subtle">Ignore</div>
            <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
              <label className="flex items-center gap-2 text-body text-foreground">
                <input type="checkbox" checked={ignoreAttrs.zeroByte} onChange={(e) => setIgnoreAttrs((a) => ({ ...a, zeroByte: e.target.checked }))} className="size-4 rounded border-border-subtle text-accent" />
                Zero-byte
              </label>
              <label className="flex items-center gap-2 text-body text-foreground">
                <input type="checkbox" checked={ignoreAttrs.readOnly} onChange={(e) => setIgnoreAttrs((a) => ({ ...a, readOnly: e.target.checked }))} className="size-4 rounded border-border-subtle text-accent" />
                Read-only
              </label>
              <label className="flex items-center gap-2 text-body text-foreground">
                <input type="checkbox" checked={ignoreAttrs.system} onChange={(e) => setIgnoreAttrs((a) => ({ ...a, system: e.target.checked }))} className="size-4 rounded border-border-subtle text-accent" />
                System
              </label>
              <label className="flex items-center gap-2 text-body text-foreground">
                <input type="checkbox" checked={ignoreAttrs.hidden} onChange={(e) => setIgnoreAttrs((a) => ({ ...a, hidden: e.target.checked }))} className="size-4 rounded border-border-subtle text-accent" />
                Hidden
              </label>
            </div>
          </div>

          {/* File Types */}
          <div>
            <div className="mb-2 text-caption font-medium uppercase tracking-wide text-foreground-subtle">File Types</div>
            <div className="space-y-1">
              <label className="flex items-center gap-2 text-body text-foreground">
                <input type="radio" name="file-types" checked={fileTypes.mode === "all"} onChange={() => setFileTypes((f) => ({ ...f, mode: "all" }))} className="size-4 border-border-subtle text-accent" />
                All Files
                <span className="text-caption text-foreground-muted">Process all file types</span>
              </label>
              <label className="flex items-center gap-2 text-body text-foreground">
                <input type="radio" name="file-types" checked={fileTypes.mode === "custom"} onChange={() => setFileTypes((f) => ({ ...f, mode: "custom" }))} className="size-4 border-border-subtle text-accent" />
                Custom Extensions
                <span className="text-caption text-foreground-muted">Only process selected extensions</span>
              </label>
            </div>
            {fileTypes.mode === "custom" && (
              <div className="mt-2 space-y-2">
                <input
                  type="search"
                  value={extSearch}
                  onChange={(e) => setExtSearch(e.target.value)}
                  placeholder="Search extensions (e.g. jpg, doc)…"
                  aria-label="Search extensions"
                  className="w-full max-w-sm rounded-lg border border-border-subtle bg-surface-secondary px-3 py-2 font-mono text-caption text-foreground focus:border-accent focus:outline-none"
                />
                {(() => {
                  const known = allExtensions();
                  const all = Array.from(new Set([...fileTypes.customExtensions, ...known]));
                  const groups = filterExtensionGroups(categorizeExtensions(all), extSearch);
                  if (groups.length === 0) {
                    return <p className="text-caption text-foreground-muted">No extensions match "{extSearch}".</p>;
                  }
                  return groups.map((g) => (
                    <div key={g.key}>
                      <div className="mb-1 text-caption font-medium uppercase tracking-wide text-foreground-subtle">{g.label}</div>
                      <div className="flex flex-wrap gap-1.5 rounded-lg border border-border-subtle bg-surface-secondary/40 p-2">
                        {g.extensions.map((ext) => {
                          const selected = fileTypes.customExtensions.includes(ext);
                          return (
                            <button
                              key={ext}
                              type="button"
                              onClick={() => toggleExtension(ext)}
                              aria-pressed={selected}
                              className={`rounded-md border px-2 py-1 font-mono text-caption transition-colors ${selected ? "border-accent/50 bg-accent-subtle text-accent" : "border-border-subtle bg-surface text-foreground-muted hover:text-foreground"}`}
                            >
                              .{ext}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ));
                })()}
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={customExtInput}
                    onChange={(e) => setCustomExtInput(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onAddCustomExtension(); } }}
                    placeholder="Add custom extension (e.g. jpg)"
                    aria-label="Custom extension input"
                    className="w-56 rounded-lg border border-border-subtle bg-surface-secondary px-3 py-2 font-mono text-caption text-foreground focus:border-accent focus:outline-none"
                  />
                  <Button variant="secondary" size="sm" onClick={onAddCustomExtension} disabled={!customExtInput.trim()}>Add extension</Button>
                </div>
                {customExtMsg && <p className="text-caption text-warning">{customExtMsg}</p>}
              </div>
            )}
          </div>
        </div>
        <p className="mt-3 text-caption text-foreground-muted">
          Method: file size groups candidates, then <span className="font-mono">SHA-256</span> confirms exact duplicates. Image perceptual hashes are reported separately as <em>possible / near</em> duplicates. Date filter uses the file modified time (inclusive).
        </p>
      </Section>

      {/* ─── Analysis / progress ─── */}
      <Section id="analysis-progress-section" title="Analysis" tooltip="Run the duplicate analysis and watch live progress.">
        {page === "running" ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-body text-foreground">
                <Spinner />
                <span>{cancelling ? "Cancelling…" : progressLabel(progress?.phase)}</span>
                <span className="font-mono text-caption text-foreground-muted">
                  {progress?.phase === "scanning"
                    ? `${typeof progress?.scanned === "number" ? progress.scanned : 0} files discovered`
                    : progress?.phase === "hashing" && typeof progress?.total === "number"
                      ? `${progress.current ?? 0} / ${progress.total} hashed`
                      : progress?.phase === "grouped"
                        ? `${progress.groups ?? progress.candidates ?? 0} candidate group(s)`
                        : progress?.phase === "complete"
                          ? `${progress.groups ?? 0} groups · ${progress.total ?? 0} files`
                          : ""}
                </span>
              </div>
              <Button variant="danger" size="sm" onClick={() => setCancelConfirm(true)} disabled={cancelling}>
                <Square size={14} /> Cancel analysis
              </Button>
            </div>
            <ProgressBar
              value={progress?.phase === "hashing" && typeof progress.total === "number" && progress.total > 0
                ? Math.round(((progress.current ?? 0) / progress.total) * 100)
                : undefined}
              status={progress?.phase === "hashing" ? "in-progress" : "info"}
            />
          </div>
        ) : (
          <div className="flex items-center gap-3">
            <Button variant="primary" onClick={() => void startAnalysis()} disabled={folders.length === 0}>
              <Play size={16} /> Start analysis
            </Button>
            {page === "done" && (
              <Button variant="secondary" onClick={() => void startAnalysis()}>Re-run</Button>
            )}
          </div>
        )}
        {errorMsg && (
          <div className="mt-3 rounded-md border border-error/30 bg-error-subtle px-3 py-2 text-caption text-error">{errorMsg}</div>
        )}
      </Section>

      {/* ─── Results ─── */}
      {page === "done" && result && (
        isCancelled ? (
          <Section title="Duplicate Analysis Results" tooltip="The analysis was cancelled before completion.">
            {exportRow}
            <div className="flex flex-col items-center gap-2 py-8 text-center">
              <X size={28} className="text-foreground-muted/40" />
              <p className="text-body font-semibold text-foreground">Analysis cancelled</p>
              <p className="text-caption text-foreground-muted">
                {result.totalFiles ? `${result.totalFiles} files scanned before cancellation.` : "No partial results to show."}
                {result.groups.length > 0 ? ` ${result.groups.length} group${result.groups.length === 1 ? "" : "s"} found so far.` : ""}
              </p>
            </div>
          </Section>
        ) : (
          <Section title="Duplicate Analysis Results" tooltip="Files analysed and confirmed duplicate groups.">
            {exportRow}
            {isPartial && (
              <div className="mb-4 flex items-center gap-2 rounded-md border border-warning/30 bg-warning-subtle px-3 py-2 font-mono text-caption text-warning">
                Analysis completed with errors ({errorCount} file{errorCount === 1 ? "" : "s"} could not be read). Results below are still valid.
              </div>
            )}
            <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <MetricTile label="Files analysed" value={(result.totalFiles ?? 0).toLocaleString()} />
              <MetricTile label="Duplicate groups" value={result.groups.length.toLocaleString()} tone="accent" />
              <MetricTile label="Potential savings" value={totalSavings > 0 ? formatSizeDisplay(totalSavings) : "—"} />
              <MetricTile label="Errors" value={errorCount} />
            </div>

            {/* FD2.07 4-Tier Breakdown & Root Scope Bar */}
            {result.groups.length > 0 && (
              <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-border-subtle bg-surface-secondary/20 p-2.5 text-caption">
                <span className="font-semibold text-foreground-subtle text-caption uppercase tracking-wide mr-1">Classification Tiers:</span>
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
                  {summaryMetrics.uniqueRoots.length || folders.length} Root Folder{(summaryMetrics.uniqueRoots.length || folders.length) === 1 ? '' : 's'} Scanned
                </span>
              </div>
            )}

            {/* FD2.06/FD2.07 Telemetry Bar: Visual Cache & Multi-Folder Matrix */}
            {(((result.cacheHits ?? 0) + (result.cacheMisses ?? 0)) > 0 || (result.rootPairSummary && result.rootPairSummary.length > 0)) && (
              <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-border-subtle bg-surface-secondary/30 p-2.5 text-caption">
                {(((result.cacheHits ?? 0) + (result.cacheMisses ?? 0)) > 0) && (
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-accent/30 bg-accent-subtle/30 px-2 py-1 font-mono text-accent">
                    ⚡ Visual Signature Cache: {result.cacheHits ?? 0} hits / {result.cacheMisses ?? 0} misses ({result.cacheHitRatePercent ?? Math.round(((result.cacheHits ?? 0) / ((result.cacheHits ?? 0) + (result.cacheMisses ?? 0))) * 100)}% hit rate)
                  </span>
                )}
                {result.rootPairSummary && result.rootPairSummary.filter(p => p.crossRoot).length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-foreground-muted font-medium">Cross-Folder Matches:</span>
                    {result.rootPairSummary.filter(p => p.crossRoot).map((p) => (
                      <span key={p.pair} className="rounded border border-border-subtle bg-surface px-2 py-0.5 font-mono text-metadata text-foreground">
                        {p.pair}: <strong className="text-accent">{p.count}</strong> group{p.count === 1 ? "" : "s"}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {result.groups.length === 0 && (
              <div className="flex flex-col items-center gap-2 py-10 text-center">
                <Check size={28} className="text-success/50" />
                <p className="text-body font-semibold text-foreground">No duplicate files found</p>
                <p className="text-caption text-foreground-muted">
                  ArchiveMaster analysed {result.totalFiles?.toLocaleString() ?? 0} files and found no confirmed duplicate groups.
                </p>
              </div>
            )}

            {result.groups.length > 0 && (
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
                      >
                        <X size={12} />
                      </button>
                    )}
                  </div>
                  <label className="flex items-center gap-1 text-caption text-foreground-muted">View
                    <select
                      value={viewMode}
                      onChange={(e) => setViewMode(e.target.value as ViewMode)}
                      aria-label="Result view"
                      className="rounded-md border border-border-subtle bg-surface-secondary px-2 py-1 font-mono text-foreground focus:border-accent focus:outline-none"
                    >
                      {(["details", "list", "thumbnails", "compact"] as ViewMode[]).map((m) => <option key={m} value={m}>{cap(m)}</option>)}
                    </select>
                  </label>
                  <Button variant="ghost" size="sm" onClick={() => setFiltersOpen((o) => !o)} aria-expanded={filtersOpen}><SlidersHorizontal size={14} /> Filters</Button>
                  <label className="flex items-center gap-1 text-caption text-foreground-muted">Sort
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
                  <label className="flex items-center gap-1 text-caption text-foreground-muted">Group
                    <select
                      value={groupBy}
                      onChange={(e) => setGroupBy(e.target.value as GroupBy)}
                      aria-label="Result group"
                      className="rounded-md border border-border-subtle bg-surface-secondary px-2 py-1 font-mono text-foreground focus:border-accent focus:outline-none"
                    >
                      <option value="group">Duplicate group</option>
                      {(["folder", "type", "date"] as GroupBy[]).map((k) => <option key={k} value={k}>{cap(k)}</option>)}
                    </select>
                  </label>
                  <Button variant="secondary" size="sm" onClick={() => { if (compareTarget) openCompare(result.groups[compareTarget.gi], compareTarget.gi); }} disabled={!compareTarget} title="Select exactly two files in the same group to compare.">
                    <GitCompareArrows size={14} /> Compare
                  </Button>
                  <span className="ml-auto font-mono text-caption text-foreground-muted">{visibleRows.length} of {presentRows.length} shown</span>
                </div>
                {filtersOpen && (
                  <div className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-border-subtle bg-surface px-3 py-2 text-caption">
                    <span className="font-medium text-foreground-muted">Filters:</span>
                    <label className="flex items-center gap-1 text-foreground-muted">Classification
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
                    <label className="flex items-center gap-1 text-foreground-muted">Confidence
                      <select
                        value={resultFilters.confidence ?? ""}
                        onChange={(e) => setResultFilters((f) => ({ ...f, confidence: (e.target.value as 'high' | 'medium' | 'low') || null }))}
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
                      <label className="flex items-center gap-1 text-foreground-muted">Root
                        <select
                          value={resultFilters.root ?? ""}
                          onChange={(e) => setResultFilters((f) => ({ ...f, root: e.target.value || null }))}
                          aria-label="Result root folder filter"
                          className="rounded-md border border-border-subtle bg-surface-secondary px-2 py-1 font-mono text-foreground focus:border-accent focus:outline-none max-w-[160px] truncate"
                        >
                          <option value="">All Roots</option>
                          {summaryMetrics.uniqueRoots.map((r) => (
                            <option key={r} value={r}>{r.split(/[\\/]/).filter(Boolean).pop() || r}</option>
                          ))}
                        </select>
                      </label>
                    )}
                    <label className="flex items-center gap-1 text-foreground-muted">Type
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
                    <label className="flex items-center gap-1 text-foreground-muted">Min (B)
                      <input type="number" min={0} value={resultFilters.minSize ?? ""} onChange={(e) => setResultFilters((f) => ({ ...f, minSize: e.target.value ? Number(e.target.value) : null }))} aria-label="Result minimum size" className="w-20 rounded-md border border-border-subtle bg-surface-secondary px-2 py-1 font-mono text-foreground focus:border-accent focus:outline-none" />
                    </label>
                    <label className="flex items-center gap-1 text-foreground-muted">Max (B)
                      <input type="number" min={0} value={resultFilters.maxSize ?? ""} onChange={(e) => setResultFilters((f) => ({ ...f, maxSize: e.target.value ? Number(e.target.value) : null }))} aria-label="Result maximum size" className="w-20 rounded-md border border-border-subtle bg-surface-secondary px-2 py-1 font-mono text-foreground focus:border-accent focus:outline-none" />
                    </label>
                    <label className="flex items-center gap-1 text-foreground-muted">From
                      <input type="date" value={resultFilters.startDate ?? ""} onChange={(e) => setResultFilters((f) => ({ ...f, startDate: e.target.value || null }))} aria-label="Result start date" className="rounded-md border border-border-subtle bg-surface-secondary px-2 py-1 font-mono text-foreground focus:border-accent focus:outline-none" />
                    </label>
                    <label className="flex items-center gap-1 text-foreground-muted">To
                      <input type="date" value={resultFilters.endDate ?? ""} onChange={(e) => setResultFilters((f) => ({ ...f, endDate: e.target.value || null }))} aria-label="Result end date" className="rounded-md border border-border-subtle bg-surface-secondary px-2 py-1 font-mono text-foreground focus:border-accent focus:outline-none" />
                    </label>
                    <Button variant="ghost" size="sm" onClick={() => setResultFilters(DEFAULT_RESULT_FILTERS)}>Reset Filters</Button>
                  </div>
                )}
              </>
            )}

            {/* Filtered Empty State */}
            {result.groups.length > 0 && visibleRows.length === 0 && (
              <div className="flex flex-col items-center gap-3 py-12 text-center rounded-lg border border-border-subtle bg-surface mb-4">
                <Search size={32} className="text-foreground-muted/40" />
                <p className="text-body font-semibold text-foreground">No duplicates match current filters</p>
                <p className="text-caption text-foreground-muted max-w-md">
                  None of the {presentRows.length} duplicate files in {result.groups.length} groups matched your search query or active filter settings.
                </p>
                <Button variant="secondary" size="sm" onClick={() => setResultFilters(DEFAULT_RESULT_FILTERS)}>
                  Clear Filters & Search
                </Button>
              </div>
            )}
            {result.groups.length > 0 && (
              <>
              <div className="mb-4 flex flex-wrap items-center gap-2">
                <Button variant="secondary" size="sm" onClick={selectAll} disabled={result.groups.length === 0}>
                  <Check size={14} /> Select all groups
                </Button>
                <Button variant="secondary" size="sm" onClick={handleSelectPossible} disabled={possibleCount === 0} title="Select candidate files only — keepers are never selected.">
                  <Check size={14} /> Select possible duplicates
                </Button>
                <Button variant="ghost" size="sm" onClick={clearSelection} disabled={!hasSelection}>
                  Clear selection
                </Button>
                <Button variant="danger" size="sm" onClick={deleteMarkedFiles} disabled={cleanableCount === 0} title="Move marked duplicate candidates to the Windows Recycle Bin through the existing cleanup pipeline.">
                  <Trash2 size={14} /> Delete Marked Files
                </Button>
                <div className="relative">
                  <Button variant="ghost" size="sm" onClick={(e) => { setCtxMenu(null); if (fileActionsOpen) { setFileActionsOpen(false); return; } const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setFileActionsPos({ x: r.left, y: r.bottom + 4 }); setFileActionsOpen(true); }} disabled={!hasSelection || actionBusy} aria-expanded={fileActionsOpen} aria-haspopup="menu" title="File actions for the current selection.">
                    File Actions
                  </Button>
                  {fileActionsOpen && (
                    <div ref={fileActionsRef} role="menu" aria-label="File Actions" className="fixed z-50 max-h-[70vh] w-[min(300px,calc(100vw-24px))] overflow-y-auto rounded-lg border border-border-subtle bg-surface p-1 shadow-xl" style={{ left: Math.min(fileActionsPos.x, window.innerWidth - 320), top: Math.min(fileActionsPos.y, window.innerHeight - 32) }}
                    >
                      {FILE_ACTION_DEFS.map((def) => (
                        <button
                          key={def.id}
                          role="menuitem"
                          type="button"
                          disabled={!actionStates[def.id].enabled || actionBusy}
                          onClick={() => { setFileActionsOpen(false); fileActionHandlers[def.id](); }}
                          className={`flex w-full items-center justify-between gap-3 rounded-md px-2 py-1.5 text-left text-caption transition-colors ${def.destructive ? "text-error" : "text-foreground"} ${actionStates[def.id].enabled && !actionBusy ? "hover:bg-surface-hover" : "cursor-not-allowed text-foreground-disabled"}`}
                        >
                          <span>{def.label}</span>
                          {def.shortcut && <span className="shrink-0 font-mono text-metadata text-foreground-subtle">{def.shortcut}</span>}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <span className="ml-auto font-mono text-caption text-foreground-muted">{selectedCount} file{selectedCount === 1 ? "" : "s"} selected{selectedSize > 0 ? ` · ${formatSizeDisplay(selectedSize)}` : ""}</span>
              </div>
              <p className="mb-3 text-caption text-foreground-muted">
                <span className="font-semibold text-foreground-subtle">Selection is intent, never permission.</span>{" "}
                "Select possible duplicates" and "Delete Marked Files" only act on EXACT duplicate candidates in groups
                that have an explicit <span className="font-mono">Keeper</span> — choose a Keeper for each group first.
                "Delete Marked Files" is disabled when nothing is cleanable (for example a keeper-only selection or
                Near/Possible groups, which are never deleted automatically).
              </p>
              </>
            )}

            {/* ── MB42 presentation: quick filters sidebar + Explorer-style tables ── */}
            <div className="flex gap-4">
              <aside className="w-44 shrink-0 self-start space-y-0.5 rounded-lg border border-border-subtle bg-surface p-2">
                <div className="mb-1 text-caption font-medium uppercase tracking-wide text-foreground-subtle">Quick Filters</div>
                {([["all", "All files"], ["images", "Images"], ["videos", "Videos"], ["audio", "Audio"], ["documents", "Documents"], ["custom", "Custom filter…"]] as [QuickFilter, string][]).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setResultFilters((f) => ({ ...f, quick: key }))}
                    aria-pressed={resultFilters.quick === key}
                    className={`block w-full rounded-md px-2 py-1 text-left text-caption transition-colors ${resultFilters.quick === key ? "bg-accent-subtle text-accent" : "text-foreground-muted hover:bg-surface-hover hover:text-foreground"}`}
                  >
                    {label}
                  </button>
                ))}
                <div className="my-1.5 border-t border-border-subtle" />
                <button
                  type="button"
                  onClick={() => setResultFilters((f) => ({ ...f, quick: "ignored" }))}
                  aria-pressed={resultFilters.quick === "ignored"}
                  className={`block w-full rounded-md px-2 py-1 text-left text-caption transition-colors ${resultFilters.quick === "ignored" ? "bg-accent-subtle text-accent" : "text-foreground-muted hover:bg-surface-hover hover:text-foreground"}`}
                >Ignored items</button>
                <button type="button" disabled title="Hard-link detection is a documented capability gap." className="block w-full cursor-not-allowed rounded-md px-2 py-1 text-left text-caption text-foreground-disabled">Hard-links</button>
              </aside>
              <div className="min-w-0 flex-1 space-y-3">
                {groupBy === "group"
                  ? (() => {
                    const totalGroups = result.groups.length;
                    const totalPages = Math.ceil(totalGroups / GROUP_PAGE_SIZE);
                    const safePage = Math.max(1, Math.min(groupPage, totalPages || 1));
                    const startIndex = (safePage - 1) * GROUP_PAGE_SIZE;
                    const endIndex = Math.min(startIndex + GROUP_PAGE_SIZE, totalGroups);
                    const pageGroups = totalGroups > GROUP_PAGE_SIZE ? result.groups.slice(startIndex, endIndex) : result.groups;

                    return (
                      <>
                        {totalGroups > GROUP_PAGE_SIZE && (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface px-3 py-2 text-caption mb-3">
                            <span className="text-foreground-muted font-mono">
                              Showing groups {startIndex + 1}–{endIndex} of {totalGroups}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => setGroupPage((p) => Math.max(1, p - 1))}
                                disabled={safePage <= 1}
                              >
                                Previous Page
                              </Button>
                              <span className="font-mono px-2 text-foreground">
                                Page {safePage} of {totalPages}
                              </span>
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => setGroupPage((p) => Math.min(totalPages, p + 1))}
                                disabled={safePage >= totalPages}
                              >
                                Next Page
                              </Button>
                            </div>
                          </div>
                        )}
                        {pageGroups.map((group, pageIdx) => {
                          const gi = startIndex + pageIdx;
                          const gkey = group.id || `group-${gi + 1}`;
                          const gRows = visibleRows.filter((r) => r.groupId === gkey);
                          if (gRows.length === 0) return null;
                          const groupSize = (group.totalSize || 0);
                          const savings = (group.potentialSavings || 0);
                          const exact = group.type === "exact" || group.classification === "exact";
                          const classification = group.classification || (exact ? "exact" : (group.similarity || 0) >= 98 ? "exact_visual" : (group.similarity || 0) >= 88 ? "near" : "possible");
                          const badgeInfo = getClassificationBadgeInfo(classification);
                          const keeperPath = keeperByGroup.get(group.id || "");
                          const isSignalsOpen = expandedSignals.has(gkey);
                          const sig = group.signals;

                          return (
                            <div key={group.id || gi} className="rounded-lg border border-border-subtle bg-surface mb-3">
                              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle px-3 py-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-body font-semibold text-foreground">Group {(gi + 1).toString().padStart(2, "0")}</span>
                                  <StatusBadge status={badgeInfo.tone} label={badgeInfo.label} />
                                  {typeof group.similarity === "number" && !exact && (
                                    <span className="font-mono text-caption text-accent">{group.similarity}% similar</span>
                                  )}
                                  <span className="font-mono text-caption text-foreground-muted">{group.files.length} files · {formatSizeDisplay(groupSize)} · saves {formatSizeDisplay(savings)}</span>
                                </div>
                                <div className="flex items-center gap-2">
                                  {sig && !exact && (
                                    <Button variant="ghost" size="sm" onClick={() => toggleSignals(gkey)}>
                                      {isSignalsOpen ? "Hide signals" : "Why was this matched?"}
                                    </Button>
                                  )}
                                  <Button variant="ghost" size="sm" onClick={() => selectGroup(group)}><Check size={14} /> Select group</Button>
                                  <Button variant="secondary" size="sm" onClick={() => openCompare(group, gi)} disabled={group.files.length < 2}><GitCompareArrows size={14} /> Compare</Button>
                                </div>
                              </div>

                              {/* Match Reason & Orientation Bar */}
                              {group.matchReason && (
                                <div className="flex items-center justify-between gap-2 border-b border-border-subtle/60 bg-surface-secondary/20 px-3 py-1.5 text-caption text-foreground-muted">
                                  <span>{group.matchReason}</span>
                                  {sig?.bestOrientation && sig.bestOrientation !== 0 && (
                                    <span className="shrink-0 font-mono text-metadata text-accent">{sig.bestOrientationLabel || `${sig.bestOrientation}° rotation`}</span>
                                  )}
                                </div>
                              )}

                              {/* Perceptual Signals Breakdown Drawer */}
                              {isSignalsOpen && sig && (
                                <div className="border-b border-border-subtle bg-surface-secondary/40 p-3">
                                  <div className="flex items-center justify-between mb-2">
                                    <span className="text-caption font-medium uppercase tracking-wide text-foreground-subtle">Perceptual Signals Breakdown & Quality Telemetry</span>
                                    {sig.signalConflict && (
                                      <span className="rounded bg-rose-500/10 border border-rose-500/30 px-1.5 py-0.5 text-metadata font-semibold text-rose-400">
                                        Signal Divergence / Conflict Detected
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
                                        {sig.qualityPenalty ? <span className="text-metadata text-amber-400 ml-1">(-{sig.qualityPenalty})</span> : null}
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
                                      <span className="font-semibold text-foreground uppercase">{sig.signalAgreement || "—"}</span>
                                    </div>
                                    <div className="rounded border border-border-subtle bg-surface p-2">
                                      <span className="text-metadata text-foreground-muted block">Orientation</span>
                                      <span className="font-semibold text-foreground">{sig.bestOrientationLabel || (sig.bestOrientation ? `${sig.bestOrientation}°` : "0° (Original)")}</span>
                                    </div>
                                  </div>
                                  <div className="mt-2 flex items-center justify-between text-metadata text-foreground-muted">
                                    <span>Sensitivity: {group.sensitivity ?? 85}% (Calibrated threshold: ≥ {group.threshold ?? 84}%) · Geometry: {sig.geometryConsistency ?? sig.aspectRatioScore ?? "—"}%</span>
                                    <span>Confidence: {String(sig.confidence || group.confidence || "standard").toUpperCase()} ({sig.confidenceScore ?? sig.qualityScore ?? "—"}%)</span>
                                  </div>
                                </div>
                              )}

                              <div className="flex items-center gap-2 border-b border-border-subtle px-3 py-2">
                                <span className="shrink-0 text-caption text-foreground-muted">Keeper:</span>
                                <select
                                  value={keeperPath ?? ""}
                                  onChange={(e) => setKeeper(group.id || "", e.target.value)}
                                  className="min-w-0 flex-1 rounded-md border border-border-subtle bg-surface-secondary px-2 py-1 font-mono text-caption text-foreground focus:border-accent focus:outline-none"
                                  aria-label={`Keeper for group ${gi + 1}`}
                                >
                                  <option value="">— choose keeper —</option>
                                  {group.files.map((f) => (
                                    <option key={f.path} value={f.path}>{f.name}</option>
                                  ))}
                                </select>
                                <span className="shrink-0 text-caption text-foreground-muted">candidates: {group.files.length - (keeperPath ? 1 : 0)}</span>
                              </div>
                              {viewMode === "thumbnails" ? (
                                <div className="p-2"><ThumbGrid rows={gRows} selected={selectedPaths} onToggle={togglePath} isKeeper={(p) => keeperPath === p} cache={thumbCache} onContextMenu={onRowContextMenu} onOpen={openSingleFile} getThumbnail={getThumb} onThumbLoad={addThumb} onSelectRow={handleRowClick} /></div>
                              ) : (
                                <div className="overflow-x-auto p-2"><ResultFileRows rows={gRows} view={viewMode} selected={selectedPaths} onToggle={togglePath} isKeeper={(p) => keeperPath === p} onContextMenu={onRowContextMenu} onOpen={openSingleFile} onSelectRow={handleRowClick} /></div>
                              )}
                            </div>
                          );
                        })}
                        {totalGroups > GROUP_PAGE_SIZE && (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface px-3 py-2 text-caption">
                            <span className="text-foreground-muted font-mono">
                              Showing groups {startIndex + 1}–{endIndex} of {totalGroups}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => setGroupPage((p) => Math.max(1, p - 1))}
                                disabled={safePage <= 1}
                              >
                                Previous Page
                              </Button>
                              <span className="font-mono px-2 text-foreground">
                                Page {safePage} of {totalPages}
                              </span>
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => setGroupPage((p) => Math.min(totalPages, p + 1))}
                                disabled={safePage >= totalPages}
                              >
                                Next Page
                              </Button>
                            </div>
                          </div>
                        )}
                      </>
                    );
                  })()
                  : groupRows(visibleRows, groupBy).map((bucket) => (
                    <div key={`${bucket.kind}-${bucket.key}`} className="rounded-lg border border-border-subtle bg-surface">
                      <div className="flex items-center justify-between gap-2 border-b border-border-subtle px-3 py-2">
                        <span className="text-body font-semibold text-foreground">{bucket.label}</span>
                        <span className="font-mono text-caption text-foreground-muted">{bucket.rows.length} file{bucket.rows.length === 1 ? "" : "s"}</span>
                      </div>
                      {viewMode === "thumbnails" ? (
                        <div className="p-2"><ThumbGrid rows={bucket.rows} selected={selectedPaths} onToggle={togglePath} isKeeper={(p) => keeperByGroup.get(p ? Object.keys(keeperByGroup)[0] || "" : "") === p} cache={thumbCache} onContextMenu={onRowContextMenu} onOpen={openSingleFile} getThumbnail={getThumb} onThumbLoad={addThumb} onSelectRow={handleRowClick} /></div>
                      ) : (
                        <div className="overflow-x-auto p-2"><ResultFileRows rows={bucket.rows} view={viewMode} selected={selectedPaths} onToggle={togglePath} isKeeper={() => false} onContextMenu={onRowContextMenu} onOpen={openSingleFile} onSelectRow={handleRowClick} /></div>
                      )}
                    </div>
                  ))}
              </div>
            </div>
          </Section>
        )
      )}

      {/* ─── Cleanup Preview (non-destructive plan only) ─── */}
      {page === "done" && result && !isCancelled && cleanupPreview && (
        <Section title="Cleanup Preview" tooltip="Prepare a future cleanup decision. Nothing is changed on disk.">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <StatusBadge
              status={cleanupPreview.status === "blocked" ? "error" : cleanupPreview.status === "warning" ? "warning" : "success"}
              label={cleanupPreview.status === "blocked" ? "BLOCKED" : cleanupPreview.status === "warning" ? "WARNING" : "READY"}
            />
            <span className="font-mono text-caption text-foreground-muted">Preview only — no files will be changed.</span>
          </div>
          {!hasKeeperChoice && (
            <div className="rounded-lg border border-dashed border-border bg-surface-secondary/40 px-4 py-6 text-center text-caption text-foreground-muted">
              Choose a <span className="font-semibold text-foreground">Keeper</span> for at least one group (in the results above, or inside the comparison) to prepare a cleanup preview. This is a plan only — nothing is executed.
            </div>
          )}
          {cleanupResult && (
            <div className={`mb-4 rounded-md border px-3 py-2 text-caption ${
              cleanupResult.status === "completed"
                ? "border-success/30 bg-success-subtle text-success"
                : cleanupResult.status === "partial"
                  ? "border-warning/30 bg-warning-subtle text-warning"
                  : "border-error/30 bg-error-subtle text-error"
            }`}>
              {cleanupResult.status === "completed"
                ? `Cleanup completed — ${cleanupResult.filesMoved} file(s) moved to the Recycle Bin, ${formatSizeDisplay(cleanupResult.bytesRecovered)} recovered.`
                : cleanupResult.status === "partial"
                  ? `Cleanup partially completed — ${cleanupResult.filesMoved} moved, ${cleanupResult.filesBlocked} blocked, ${cleanupResult.filesFailed} failed.`
                  : cleanupResult.status === "cancelled"
                    ? "Cleanup cancelled."
                    : cleanupResult.status === "blocked"
                      ? `Cleanup blocked — ${cleanupResult.filesBlocked} candidate(s) blocked; nothing was moved.`
                      : `Cleanup failed — ${cleanupResult.filesMoved} moved, ${cleanupResult.filesBlocked} blocked, ${cleanupResult.filesFailed} failed.`}
              {" "}Moved files can be restored using the Windows Recycle Bin.
            </div>
          )}
          {hasKeeperChoice && (
            <>
              <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <MetricTile label="Selected groups" value={cleanupPreview.groups.filter((g) => g.keeper).length} />
                <MetricTile label="Files reviewed" value={cleanupPreview.groups.filter((g) => g.keeper).reduce((s, g) => s + g.files.length, 0)} />
                <MetricTile label="Cleanup candidates" value={cleanupPreview.groups.filter((g) => g.keeper).reduce((s, g) => s + g.candidates.length, 0)} tone="accent" />
                <MetricTile label="Potential space to recover" value={cleanupPreview.totalRecoverable > 0 ? formatSizeDisplay(cleanupPreview.totalRecoverable) : "—"} />
              </div>
              {cleanupPreview.status !== "ready" && (
                <div className={`mb-4 rounded-md border px-3 py-2 text-caption ${cleanupPreview.status === "blocked" ? "border-error/30 bg-error-subtle text-error" : "border-warning/30 bg-warning-subtle text-warning"}`}>
                  {cleanupPreview.status === "blocked"
                    ? "This plan is blocked — review the flagged groups below before any future execution."
                    : "This plan needs your attention — some groups are not confirmed identical."}
                </div>
              )}
              <div className="space-y-3">
                {cleanupPreview.groups.map((g) => (
                  <div key={g.groupId} className={`rounded-lg border bg-surface p-3 ${g.status === "blocked" ? "border-error/30" : "border-border-subtle"}`}>
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-body font-semibold text-foreground">Group {g.groupNumber}</span>
                        <StatusBadge status={g.classification === "exact" ? "success" : g.classification === "near" ? "info" : "warning"} label={g.classification === "exact" ? "Exact" : g.classification === "near" ? "Near" : "Possible"} />
                        <StatusBadge status={g.status === "blocked" ? "error" : g.status === "warning" ? "warning" : "success"} label={g.status.toUpperCase()} />
                        <span className="font-mono text-caption text-foreground-muted">{g.candidates.length} candidate{g.candidates.length === 1 ? "" : "s"}</span>
                      </div>
                    </div>
                    {g.keeper ? (
                      <>
                        <div className="mb-1 flex items-center gap-2 rounded bg-success-subtle px-2 py-1 text-caption">
                          <span className="shrink-0 font-semibold text-success">KEEP</span>
                          <span className="min-w-0 flex-1 truncate font-mono text-foreground" title={g.keeper.path}>{g.keeper.path}</span>
                          <span className="shrink-0 font-mono text-metadata text-foreground-subtle">{formatSizeDisplay(g.keeper.size)}</span>
                        </div>
                        {g.candidates.map((c) => (
                          <div key={c.path} className="flex items-center gap-2 rounded px-2 py-1 text-caption">
                            <span className="shrink-0 font-semibold text-foreground-subtle">CANDIDATE</span>
                            <span className="min-w-0 flex-1 truncate font-mono text-foreground-muted" title={c.path}>{c.path}</span>
                            <span className="shrink-0 font-mono text-metadata text-foreground-subtle">{formatSizeDisplay(c.size)}</span>
                          </div>
                        ))}
                      </>
                    ) : (
                      <div className="mb-1 flex items-center gap-2 rounded bg-error-subtle px-2 py-1 text-caption text-error">
                        <span className="shrink-0 font-semibold">BLOCKED</span>
                        <span className="min-w-0 flex-1 truncate">No keeper selected for this group.</span>
                      </div>
                    )}
                    {g.warnings.map((w) => <div key={w} className="mt-1 text-caption text-warning">⚠ {w}</div>)}
                    {g.blockers.map((b) => <div key={b} className="mt-1 text-caption text-error">⛔ {b}</div>)}
                  </div>
                ))}
              </div>
              {executableGroups.length > 0 && (
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <Button
                    variant="danger"
                    onClick={() => requestCleanup(executableGroups.map((g) => ({
                      groupId: g.groupId, classification: g.classification, keeper: g.keeper as CleanupPreviewFile, candidates: g.candidates,
                    })))}
                    disabled={executing}
                  >
                    {executing ? "Moving to Recycle Bin…" : "Move to Recycle Bin"}
                  </Button>
                  <span className="font-mono text-caption text-foreground-muted">
                    {executableGroups.reduce((s, g) => s + g.candidates.length, 0)} candidate(s) · {formatSizeDisplay(executableGroups.reduce((s, g) => s + g.recoverableSize, 0))} potential
                  </span>
                </div>
              )}
            </>
          )}
        </Section>
      )}

      {/* ─── Cleanup History (persistent audit records — read-only) ─── */}
      <Section
        title="Cleanup History"
        tooltip="Persistent audit records of past cleanup operations. Read-only — opening a record never re-runs an operation or modifies anything."
        actions={!historyEntry && history.length > 0 ? (
          <Button variant="danger" size="sm" onClick={() => setClearConfirm(true)}>Clear History</Button>
        ) : undefined}
      >
        {historyMsg && (
          <div className={`mb-4 rounded-md border px-3 py-2 text-caption ${historyMsg.ok ? "border-success/30 bg-success-subtle text-success" : "border-error/30 bg-error-subtle text-error"}`}>
            {historyMsg.text}
          </div>
        )}
        {historyEntry ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" size="sm" onClick={closeHistoryEntry}>← Back to history</Button>
              <span className="font-mono text-caption text-foreground-muted">{historyEntry.id}</span>
            </div>
            <div className="rounded-md border border-success/30 bg-success-subtle px-3 py-2 text-caption text-success">
              Moved to Windows Recycle Bin. Recovery is available through the Windows Recycle Bin.
            </div>
            {restoreMsg && (
              <div className={`rounded-md border px-3 py-2 text-caption ${restoreMsg.ok ? "border-success/30 bg-success-subtle text-success" : "border-error/30 bg-error-subtle text-error"}`}>
                {restoreMsg.text}
              </div>
            )}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <MetricTile label="Status" value={<StatusBadge status={historyStatusTone(historyEntry.status)} label={historyEntry.status.toUpperCase()} />} />
              <MetricTile label="Operation time" value={formatHistoryDate(historyEntry.timestamp)} />
              <MetricTile label="Classification" value={(historyEntry.classificationPolicy || "exact").toUpperCase()} />
              <MetricTile label="Candidates" value={historyEntry.totalCandidates ?? historyEntry.groups.reduce((s, g) => s + g.candidates.length, 0)} />
              <MetricTile label="Moved" value={historyEntry.movedCount} tone="accent" />
              <MetricTile label="Blocked" value={historyEntry.blockedCount} />
              <MetricTile label="Failed" value={historyEntry.failedCount} />
              <MetricTile label="Recovered" value={historyEntry.recoverableBytes > 0 ? formatSizeDisplay(historyEntry.recoverableBytes) : "—"} />
            </div>
            <div className="space-y-3">
              {historyEntry.groups.map((g, gi) => (
                <div key={`${g.groupId || gi}`} className="rounded-lg border border-border-subtle bg-surface p-3">
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <span className="text-body font-semibold text-foreground">Group {gi + 1}</span>
                    <StatusBadge status={g.classification === "exact" ? "success" : g.classification === "near" ? "info" : "warning"} label={(g.classification || "exact").toUpperCase()} />
                    <span className="font-mono text-caption text-foreground-muted">{g.candidates.length} candidate{g.candidates.length === 1 ? "" : "s"}</span>
                  </div>
                  {g.keeper ? (
                    <div className="mb-1 flex items-center gap-2 rounded bg-success-subtle px-2 py-1 text-caption">
                      <span className="shrink-0 font-semibold text-success">KEEP</span>
                      <span className="min-w-0 flex-1 truncate font-mono text-foreground" title={g.keeper.path}>{g.keeper.path}</span>
                      <span className="shrink-0 font-mono text-metadata text-foreground-subtle">{formatSizeDisplay(g.keeper.size)}</span>
                      {g.keeper.sha256 && <span className="shrink-0 font-mono text-metadata text-foreground-subtle" title={g.keeper.sha256}>sha256 {g.keeper.sha256.slice(0, 12)}…</span>}
                    </div>
                  ) : (
                    <div className="mb-1 flex items-center gap-2 rounded bg-error-subtle px-2 py-1 text-caption text-error">
                      <span className="shrink-0 font-semibold">NO KEEPER</span>
                      <span className="min-w-0 flex-1 truncate">This group had no keeper at execution time.</span>
                    </div>
                  )}
                  <div className="space-y-1">
                    {g.candidates.map((c) => {
                      const live = recoveryStatus[c.path];
                      const events = historyEntry.recoveryEvents || [];
                      const lastEvent = [...events].reverse().find((ev) => ev.candidatePath === c.path);
                      const displayState = lastEvent && (lastEvent.status === "RESTORED" || lastEvent.status === "ALREADY_RESTORED")
                        ? lastEvent.status
                        : live?.state;
                      const showRestore = c.result === "MOVED" && live?.state === "AVAILABLE" && displayState !== "RESTORED";
                      const rowReason = live?.reason || (lastEvent && lastEvent.reason) || null;
                      return (
                        <div key={c.path} className="flex items-center gap-2 rounded px-2 py-0.5 text-caption">
                          <StatusBadge
                            status={c.result === "MOVED" ? "success" : c.result === "BLOCKED" ? "error" : "warning"}
                            label={c.result}
                          />
                          <span className="min-w-0 flex-1 truncate font-mono text-foreground-muted" title={c.path}>{c.path}</span>
                          <span className="shrink-0 font-mono text-metadata text-foreground-subtle">{formatSizeDisplay(c.size)}</span>
                          {c.sha256 && <span className="shrink-0 font-mono text-metadata text-foreground-subtle" title={c.sha256}>sha256 {c.sha256.slice(0, 12)}…</span>}
                          {c.result === "MOVED" && displayState && (
                            <StatusBadge status={recoveryStatusTone(displayState)} label={recoveryStatusLabel(displayState)} />
                          )}
                          {showRestore && (
                            <button
                              onClick={() => requestRestore(c.path)}
                              disabled={restoring}
                              className="shrink-0 rounded-md border border-accent/40 bg-accent-subtle px-2 py-0.5 font-mono text-metadata font-medium text-accent transition-colors hover:bg-accent/20 disabled:opacity-40"
                            >
                              Restore
                            </button>
                          )}
                          {rowReason && <span className="shrink-0 max-w-[220px] truncate font-mono text-metadata text-warning" title={rowReason}>{rowReason}</span>}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            {/* ─── Recovery History (append-only record of restore attempts) ─── */}
            <div className="rounded-lg border border-border-subtle bg-surface p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-body font-semibold text-foreground">Recovery History</span>
                <span className="font-mono text-caption text-foreground-muted">
                  {(historyEntry.recoveryEvents || []).length} attempt{(historyEntry.recoveryEvents || []).length === 1 ? "" : "s"}
                </span>
              </div>
              {(historyEntry.recoveryEvents || []).length === 0 ? (
                <p className="text-caption text-foreground-muted">No recovery attempts recorded for this operation yet.</p>
              ) : (
                <>
                  <div className="mb-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <MetricTile label="Attempts" value={historyEntry.recoveryEvents!.length} />
                    <MetricTile label="Restored" value={historyEntry.recoveryEvents!.filter((e) => e.status === "RESTORED" || e.status === "ALREADY_RESTORED").length} tone="accent" />
                    <MetricTile label="Blocked/Failed" value={historyEntry.recoveryEvents!.filter((e) => e.status === "BLOCKED" || e.status === "FAILED" || e.status === "VERIFY_FAILED" || e.status === "CONFLICT" || e.status === "NOT_AVAILABLE").length} />
                    <MetricTile label="SHA-256 verified" value={historyEntry.recoveryEvents!.filter((e) => e.sha256verified === true).length} />
                  </div>
                  <div className="space-y-2">
                    {historyEntry.recoveryEvents!.map((ev, i) => (
                      <div key={i} className="flex flex-wrap items-center gap-2 rounded-md border border-border-subtle bg-surface-secondary px-2 py-1.5 text-caption">
                        <StatusBadge status={recoveryStatusTone(ev.status)} label={recoveryStatusLabel(ev.status)} />
                        <span className="font-mono text-metadata text-foreground-muted">{formatHistoryDate(ev.timestamp)}</span>
                        <span className="min-w-0 flex-1 truncate font-mono text-foreground-muted" title={ev.candidatePath}>{ev.candidatePath}</span>
                        {ev.sha256verified === true && <span className="shrink-0 font-mono text-metadata text-success">sha256 verified</span>}
                        {ev.reason && <span className="shrink-0 max-w-[240px] truncate font-mono text-metadata text-foreground-subtle" title={ev.reason}>{ev.reason}</span>}
                        {ev.persistenceError && <span className="shrink-0 font-mono text-metadata text-error" title={ev.persistenceError}>persistence error</span>}
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
            <p className="text-caption text-foreground-muted">
              Cleanup History is an audit record of ArchiveMaster operations. It does not itself restore, delete, or modify files.
            </p>
          </div>
        ) : (
          <>
            {historyLoading ? (
              <div className="flex items-center gap-2 py-6 text-caption text-foreground-muted"><Spinner /> Loading history…</div>
            ) : history.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-8 text-center">
                <Search size={28} className="text-foreground-muted/40" />
                <p className="text-body font-semibold text-foreground">No cleanup operations recorded</p>
                <p className="text-caption text-foreground-muted">
                  Run a duplicate cleanup to leave a persistent audit record here. History is read-only.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {history.map((h) => (
                  <div key={h.id} className="rounded-lg border border-border-subtle bg-surface p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <StatusBadge status={historyStatusTone(h.status)} label={h.status.toUpperCase()} />
                        <span className="font-mono text-caption text-foreground-muted">{formatHistoryDate(h.timestamp)}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-metadata text-foreground-subtle">{h.id.slice(0, 18)}…</span>
                        <Button variant="ghost" size="sm" onClick={() => void openHistoryEntry(h.id)}>View</Button>
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-caption text-foreground-muted">
                      <span className="font-mono">{(h.classificationPolicy || "exact").toUpperCase()}</span>
                      <span>Moved: {h.movedCount}</span>
                      <span>Blocked: {h.blockedCount}</span>
                      <span>Failed: {h.failedCount}</span>
                      <span>Recovered: {h.recoverableBytes > 0 ? formatSizeDisplay(h.recoverableBytes) : "—"}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </Section>

      {/* ─── Comparison Workspace overlay (reuses the existing integration) ─── */}
      {comparison && (
        <ComparisonWorkspace
          key={comparison.index}
          files={comparison.files}
          duplicateGroup={comparison.group as unknown as DuplicateGroup}
          onClose={closeCompare}
          onDeleted={handleDeleted}
          canPreviousGroup={comparison.index > 0}
          canNextGroup={comparison.index < (result?.groups?.length ?? 0) - 1}
          onPreviousGroup={() => adjacent(-1)}
          onNextGroup={() => adjacent(1)}
          groupCurrent={comparison.index + 1}
          groupTotal={result?.groups?.length ?? 0}
          keeperPath={comparison.group?.id ? keeperByGroup.get(comparison.group.id) : undefined}
          onChooseKeeper={comparison.group?.id ? (p) => setKeeper(comparison.group!.id as string, p) : undefined}
        />
      )}
    {/* ─── MB49: Cancel Analysis confirmation (explicit cancellation only) ─── */}
      <Dialog open={cancelConfirm} onOpenChange={(o) => { if (!o) setCancelConfirm(false); }}>
        <DialogContent className="sm:max-w-md bg-surface text-foreground border-border-subtle">
          <DialogHeader>
            <DialogTitle>Cancel Analysis?</DialogTitle>
            <DialogDescription className="text-foreground-muted">
              The duplicate analysis will stop and no results will be shown for this run. Files are never modified by
              analysis. Choose "Continue" to keep the analysis running.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <button
              onClick={() => setCancelConfirm(false)}
              className="px-3 py-1.5 rounded-md border border-border-subtle bg-surface-secondary text-foreground-muted hover:text-foreground transition-colors text-caption"
            >
              Continue
            </button>
            <button
              onClick={cancelAnalysis}
              className="px-3 py-1.5 rounded-md border border-error/40 bg-error-subtle text-error hover:bg-error/20 transition-colors text-caption"
            >
              Cancel Analysis
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ─── Cleanup confirmation (explicit, before any execution) ─── */}
      <Dialog open={cleanupConfirm} onOpenChange={(o) => { if (!o) { setCleanupConfirm(false); setPendingCleanup(null); } }}>
        <DialogContent className="sm:max-w-lg bg-surface text-foreground border-border-subtle">
          <DialogHeader>
            <DialogTitle>Confirm Duplicate Cleanup</DialogTitle>
            <DialogDescription className="text-foreground-muted">
              {(pendingCleanup?.groups ?? []).reduce((s, g) => s + g.candidates.length, 0)} file(s) will be moved to the Windows Recycle Bin. ArchiveMaster will not permanently delete them.
              Keeper files are never touched.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[50vh] overflow-y-auto space-y-2 pr-1 text-caption" style={{ scrollbarWidth: "thin" }}>
            {(pendingCleanup?.groups ?? []).map((g, gi) => (
              <div key={g.groupId || gi} className="rounded-md border border-border-subtle bg-surface-secondary p-2">
                <div className="mb-1 font-semibold text-foreground">Group {gi + 1} · {g.classification.toUpperCase()}</div>
                {g.keeper && <div className="flex gap-2"><span className="shrink-0 text-success font-semibold">KEEP</span><span className="min-w-0 flex-1 truncate font-mono text-foreground" title={g.keeper.path}>{g.keeper.path}</span></div>}
                {g.candidates.map((c) => (
                  <div key={c.path} className="flex gap-2"><span className="shrink-0 text-foreground-muted font-semibold">CAND</span><span className="min-w-0 flex-1 truncate font-mono text-foreground-muted" title={c.path}>{c.path}</span></div>
                ))}
              </div>
            ))}
          </div>
          <div className="flex items-center justify-between text-caption text-foreground-muted">
            <span>Operation: Move candidates to Recycle Bin</span>
            <span>Space recoverable: {formatSizeDisplay((pendingCleanup?.groups ?? []).reduce((s, g) => s + g.candidates.reduce((x, c) => x + (c.size || 0), 0), 0))}</span>
          </div>
          <DialogFooter>
            <span className="mr-auto text-caption text-warning">⚠ The selected files will be removed from their current locations.</span>
            <button
              onClick={() => { setCleanupConfirm(false); setPendingCleanup(null); }}
              disabled={executing}
              className="px-3 py-1.5 rounded-md border border-border-subtle bg-surface-secondary text-foreground-muted hover:text-foreground transition-colors text-caption"
            >
              Cancel
            </button>
            <button
              onClick={() => void runCleanup()}
              disabled={executing}
              className="px-3 py-1.5 rounded-md border border-error/40 bg-error-subtle text-error hover:bg-error/20 disabled:opacity-30 transition-colors text-caption"
            >
              {executing ? "Moving…" : "Move to Recycle Bin"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ─── Clear history confirmation (audit records only — never files) ─── */}
      <Dialog open={clearConfirm} onOpenChange={setClearConfirm}>
        <DialogContent className="sm:max-w-md bg-surface text-foreground border-border-subtle">
          <DialogHeader>
            <DialogTitle>Clear cleanup history?</DialogTitle>
            <DialogDescription className="text-foreground-muted">
              This removes ArchiveMaster's audit records only. Files already moved to the Windows Recycle Bin are not affected.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <span className="mr-auto text-caption text-foreground-muted">No files will be deleted or restored.</span>
            <button
              onClick={() => setClearConfirm(false)}
              className="px-3 py-1.5 rounded-md border border-border-subtle bg-surface-secondary text-foreground-muted hover:text-foreground transition-colors text-caption"
            >
              Cancel
            </button>
            <button
              onClick={() => void clearHistory()}
              className="px-3 py-1.5 rounded-md border border-error/40 bg-error-subtle text-error hover:bg-error/20 transition-colors text-caption"
            >
              Clear History
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ─── Restore confirmation (explicit; opening history is always read-only) ─── */}
      {(() => {
        const rc = restoreConfirm && historyEntry
          ? (historyEntry.groups || []).flatMap((g) => g.candidates || []).find((c) => c.path === restoreConfirm.candidatePath) || null
          : null;
        const rcStatus = rc ? recoveryStatus[rc.path] : undefined;
        return (
          <Dialog open={!!restoreConfirm} onOpenChange={(o) => { if (!o) setRestoreConfirm(null); }}>
            <DialogContent className="sm:max-w-lg bg-surface text-foreground border-border-subtle">
              <DialogHeader>
                <DialogTitle>Restore from Recycle Bin</DialogTitle>
                <DialogDescription className="text-foreground-muted">
                  The file will be restored to its original location from the Windows Recycle Bin.
                </DialogDescription>
              </DialogHeader>
              {rc ? (
                <div className="space-y-1 text-caption">
                  <div className="flex gap-2"><span className="shrink-0 w-28 font-semibold text-foreground-muted">File</span><span className="min-w-0 flex-1 truncate font-mono text-foreground" title={rc.path}>{rc.name || rc.path}</span></div>
                  <div className="flex gap-2"><span className="shrink-0 w-28 font-semibold text-foreground-muted">Original location</span><span className="min-w-0 flex-1 truncate font-mono text-foreground-muted" title={rc.path}>{rc.path}</span></div>
                  <div className="flex gap-2"><span className="shrink-0 w-28 font-semibold text-foreground-muted">Size</span><span className="font-mono text-foreground-muted">{formatSizeDisplay(rc.size)}</span></div>
                  {rc.sha256 && <div className="flex gap-2"><span className="shrink-0 w-28 font-semibold text-foreground-muted">SHA-256</span><span className="min-w-0 flex-1 truncate font-mono text-foreground-muted" title={rc.sha256}>{rc.sha256}</span></div>}
                  <div className="flex gap-2"><span className="shrink-0 w-28 font-semibold text-foreground-muted">Recovery source</span><span className="font-mono text-foreground-muted">Windows Recycle Bin</span></div>
                  <div className="flex gap-2"><span className="shrink-0 w-28 font-semibold text-foreground-muted">Operation</span><span className="font-mono text-foreground-muted">Restore</span></div>
                  {rcStatus && rcStatus.state && rcStatus.state !== "AVAILABLE" && (
                    <div className="mt-1 rounded-md border border-warning/30 bg-warning-subtle px-2 py-1 text-warning">
                      {recoveryStatusLabel(rcStatus.state)}{rcStatus.reason ? ` — ${rcStatus.reason}` : ""}
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-caption text-foreground-muted">Candidate information unavailable.</p>
              )}
              <DialogFooter>
                <span className="mr-auto text-caption text-foreground-muted">No files will be deleted. Restoration is verified with SHA-256.</span>
                <button
                  onClick={() => setRestoreConfirm(null)}
                  disabled={restoring}
                  className="px-3 py-1.5 rounded-md border border-border-subtle bg-surface-secondary text-foreground-muted hover:text-foreground transition-colors text-caption"
                >
                  Cancel
                </button>
                <button
                  onClick={() => void runRestore()}
                  disabled={restoring || !rc || rcStatus?.state !== "AVAILABLE"}
                  className="px-3 py-1.5 rounded-md border border-success/40 bg-success-subtle text-success hover:bg-success/20 disabled:opacity-30 transition-colors text-caption"
                >
                  {restoring ? "Restoring…" : "Restore"}
                </button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        );
      })()}

      {/* ─── MB46 P5: Scan History (persistent duplicate-analysis record) ─── */}
      <Section title="Scan History" tooltip="Persistent record of duplicate-analysis operations. Survives navigation and application restart; read-only audit.">
        {scanHistory.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border bg-surface-secondary/40 px-4 py-6 text-center text-caption text-foreground-muted">
            No duplicate analyses recorded yet. Completed analyses are persisted here.
          </div>
        ) : (
          <>
            <div className="space-y-2">
              {scanHistory.map((h) => (
                <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-secondary px-3 py-2 text-caption">
                  <div className="flex items-center gap-2">
                    <StatusBadge
                      status={h.status === "completed" ? "success" : h.status === "cancelled" ? "neutral" : h.status === "interrupted" ? "warning" : "error"}
                      label={h.status.toUpperCase()}
                    />
                    <span className="font-mono text-foreground-muted">{new Date(h.startedAt).toLocaleString()}</span>
                  </div>
                  <div className="flex items-center gap-3 font-mono text-foreground-muted">
                    <span>{h.type.replace("-", " ")}</span>
                    {typeof h.counters?.totalFiles === "number" && <span>{h.counters.totalFiles} files</span>}
                    {typeof h.counters?.groups === "number" && <span>{h.counters.groups} groups</span>}
                    {typeof h.counters?.errors === "number" && h.counters.errors > 0 && <span className="text-warning">{h.counters.errors} errors</span>}
                    {h.error && <span className="max-w-[240px] truncate text-error" title={h.error}>{h.error}</span>}
                  </div>
                </div>
              ))}
            </div>
            {api?.clearScanHistory && (
              <div className="mt-3">
                <Button variant="ghost" size="sm" onClick={() => { void api.clearScanHistory?.().then(() => refreshScanHistory()); }}>Clear history</Button>
              </div>
            )}
          </>
        )}
      </Section>

      {/* ─── MB43 File Action result message (honest, per-operation) ─── */}
      {actionMsg && (
        <div className={`fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-lg border px-4 py-2 text-caption shadow-lg ${actionMsg.ok ? "border-success/30 bg-success-subtle text-success" : "border-error/30 bg-error-subtle text-error"}`} role="status">
          {actionMsg.text}
        </div>
      )}

      {/* ─── MB43 Context menu (results rows) — same command model ─── */}
      {ctxMenu && (() => {
        const gi = presentRows.find((r) => r.path === ctxMenu.target)?.groupIndex ?? -1;
        const group = gi >= 0 ? result?.groups?.[gi] : undefined;
        const canCompare = !!group && (group.files || []).length >= 2;
        return (
          <div
            ref={ctxMenuRef}
            role="menu"
            aria-label="File context menu"
            className="fixed z-50 min-w-[260px] rounded-lg border border-border-subtle bg-surface p-1 shadow-xl"
            style={{ left: Math.min(ctxMenu.x, window.innerWidth - 280), top: Math.min(ctxMenu.y, window.innerHeight - 420) }}
          >
            {FILE_ACTION_DEFS.map((def) => (
              <button
                key={def.id}
                role="menuitem"
                type="button"
                disabled={!actionStates[def.id].enabled || actionBusy}
                onClick={() => { setCtxMenu(null); fileActionHandlers[def.id](); }}
                className={`flex w-full items-center justify-between gap-3 rounded-md px-2 py-1.5 text-left text-caption transition-colors ${def.destructive ? "text-error" : "text-foreground"} ${actionStates[def.id].enabled && !actionBusy ? "hover:bg-surface-hover" : "cursor-not-allowed text-foreground-disabled"}`}
              >
                <span>{def.label}</span>
                {def.shortcut && <span className="shrink-0 font-mono text-metadata text-foreground-subtle">{def.shortcut}</span>}
              </button>
            ))}
            {canCompare && (
              <>
                <div className="my-1 border-t border-border-subtle" />
                <button
                  role="menuitem"
                  type="button"
                  onClick={() => { setCtxMenu(null); openCompareForPath(ctxMenu.target); }}
                  className="flex w-full items-center justify-between gap-3 rounded-md px-2 py-1.5 text-left text-caption text-foreground transition-colors hover:bg-surface-hover"
                >
                  <span>Compare</span>
                </button>
              </>
            )}
          </div>
        );
      })()}

      {/* ─── MB43 Rename dialog (single file; extension preserved) ─── */}
      <Dialog open={!!renameTarget} onOpenChange={(o) => { if (!o) setRenameTarget(null); }}>
        <DialogContent className="sm:max-w-md bg-surface text-foreground border-border-subtle">
          <DialogHeader>
            <DialogTitle>Rename file</DialogTitle>
            <DialogDescription className="text-foreground-muted">
              The file extension is preserved. ArchiveMaster never overwrites an existing file.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <label className="text-caption text-foreground-muted" htmlFor="rename-input">New name</label>
            <input
              id="rename-input"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void commitRename(); } if (e.key === "Escape") setRenameTarget(null); }}
              autoFocus
              className="w-full rounded-md border border-border-subtle bg-surface-secondary px-2 py-1 font-mono text-foreground focus:border-accent focus:outline-none"
            />
            {renameTarget && (
              <span className="truncate font-mono text-metadata text-foreground-subtle" title={renameTarget}>{renameTarget}</span>
            )}
          </div>
          <DialogFooter>
            <button
              onClick={() => setRenameTarget(null)}
              disabled={actionBusy}
              className="px-3 py-1.5 rounded-md border border-border-subtle bg-surface-secondary text-foreground-muted hover:text-foreground transition-colors text-caption"
            >
              Cancel
            </button>
            <button
              onClick={() => void commitRename()}
              disabled={actionBusy || renameValue.trim().length === 0}
              className="px-3 py-1.5 rounded-md border border-accent/40 bg-accent-subtle text-accent hover:bg-accent/20 disabled:opacity-30 transition-colors text-caption"
            >
              {actionBusy ? "Renaming…" : "Rename"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}