// Recovery History — Dedicated operation-history page (MEGA BATCH 37).
// Read-only presentation layer over the SINGLE authoritative cleanup-history store
// (cleanup-history.json). Supports: operation aggregation, filters, Operation Details
// with restrained one-row-per-file layout, multi-selection restore, and delete to Windows Recycle Bin.
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Search,
  Check,
  X,
  Eye,
  ExternalLink,
  FileText,
  RotateCcw,
  Trash2,
  ArrowLeft,
} from "lucide-react";
import { PageHeader, Section, Button, StatusBadge, MetricTile, Spinner } from "./ui/design";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "./ui/dialog";
import { formatSizeDisplay } from "./comparisonMath";
import { isPreviewableImage } from "./comparisonPreviewResolver";

export interface RecoveryHistoryPageProps {
  onNavigateToRecycleBin?: () => void;
}

type Filter = "all" | "recoverable" | "restored" | "partial" | "blocked";

interface PreviewItem {
  name: string;
  path: string;
  size: number;
  sha256?: string;
  isKeeper?: boolean;
  keeperPath?: string;
  classification?: string;
  statusText?: string;
}

const api = (globalThis as unknown as { archiveMaster?: Record<string, unknown> }).archiveMaster as unknown as {
  listCleanupHistory?: () => Promise<{ ok: boolean; entries: CleanupHistoryEntrySummary[]; error?: string }>;
  getCleanupHistoryEntry?: (id: string) => Promise<{ ok: boolean; entry: CleanupHistoryEntry | null; error?: string }>;
  getRecoveryStatus?: (entryId: string, candidatePath: string) => Promise<{ ok: boolean; state?: string; reason?: string | null; error?: string }>;
  restoreManyCleanupItems?: (entryId: string, candidatePaths: string[]) => Promise<{ ok: boolean; status?: string; results?: CleanupRecoveryEvent[]; error?: string }>;
  deleteManyCleanupItemsToWindows?: (entryId: string, candidatePaths: string[]) => Promise<{ ok: boolean; status?: string; deletedCount?: number; failedCount?: number; results?: any[]; error?: string }>;
  clearCleanupHistory?: () => Promise<{ ok: boolean; error?: string }>;
  getThumbnail?: (filePath: string, size?: string) => Promise<{ ok: boolean; dataUrl: string }>;
  getFileDataUrl?: (filePath: string) => Promise<{ ok: boolean; dataUrl?: string; error?: string }>;
  getWicPreview?: (filePath: string, opts?: { width?: number; height?: number; quality?: number }) => Promise<{ ok: boolean; dataUrl?: string; error?: string }>;
  openPath?: (targetPath: string) => Promise<{ ok: boolean; error?: string }>;
} | undefined;

const formatDate = (ts: string): string => {
  try {
    const d = new Date(ts);
    return Number.isNaN(d.getTime()) ? ts : d.toLocaleString();
  } catch {
    return ts;
  }
};

const recoveryTone = (state: string | undefined): "success" | "warning" | "error" | "info" | "neutral" => {
  switch (state) {
    case "AVAILABLE":
    case "IN_BIN":
      return "info";
    case "RESTORED":
    case "ALREADY_RESTORED":
      return "success";
    case "SENT_TO_WINDOWS_BIN":
      return "neutral";
    case "CONFLICT":
      return "warning";
    case "BLOCKED":
    case "NOT_AVAILABLE":
    case "VERIFY_FAILED":
    case "FAILED":
      return "error";
    default:
      return "neutral";
  }
};

const recoveryLabel = (state: string | undefined): string => {
  switch (state) {
    case "AVAILABLE":
    case "IN_BIN":
      return "In ArchiveMaster Recycle Bin";
    case "RESTORED":
      return "Restored";
    case "ALREADY_RESTORED":
      return "Already restored";
    case "SENT_TO_WINDOWS_BIN":
      return "Sent to Windows Recycle Bin";
    case "CONFLICT":
      return "Conflict at destination";
    case "BLOCKED":
      return "Blocked";
    case "FAILED":
      return "Failed";
    default:
      return state || "Unknown";
  }
};

function opState(s: CleanupHistoryEntrySummary): "recoverable" | "restored" | "partial" | "blocked" {
  const r = s.recovery;
  if (!r || r.movedCount === 0) return "blocked";
  if (r.restoredCount === r.movedCount) return "restored";
  if (r.restoredCount > 0) return "partial";
  if (r.remainingCount === 0) return "blocked";
  return "recoverable";
}

const opStateTone = (st: string): "success" | "warning" | "info" | "error" =>
  st === "restored" ? "success" : st === "partial" ? "warning" : st === "recoverable" ? "info" : "error";

const opStateLabel = (st: string): string =>
  st === "restored" ? "Restored" : st === "partial" ? "Partially restored" : st === "recoverable" ? "Recoverable" : "Blocked / Failed";

export default function RecoveryHistoryPage({ onNavigateToRecycleBin }: RecoveryHistoryPageProps = {}) {
  const [entries, setEntries] = useState<CleanupHistoryEntrySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<Filter>("all");
  const [entry, setEntry] = useState<CleanupHistoryEntry | null>(null);
  const [recoveryStatus, setRecoveryStatus] = useState<Record<string, { state?: string; reason?: string | null }>>({});
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [confirmRestoreOpen, setConfirmRestoreOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [restoreMsg, setRestoreMsg] = useState<{ status?: string; results: CleanupRecoveryEvent[] } | null>(null);
  const [pageMsg, setPageMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [clearConfirm, setClearConfirm] = useState(false);

  // Preview state
  const [previewTarget, setPreviewTarget] = useState<PreviewItem | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewSourceNote, setPreviewSourceNote] = useState<string | null>(null);

  const openFilePreview = useCallback(async (item: PreviewItem) => {
    setPreviewTarget(item);
    setPreviewUrl(null);
    setPreviewError(null);
    setPreviewSourceNote(null);
    setPreviewLoading(true);

    try {
      const canPreview = isPreviewableImage({ name: item.name });
      if (!canPreview) {
        setPreviewLoading(false);
        return;
      }

      let loadPath = item.path;
      let usingKeeper = false;
      if (!item.isKeeper && item.keeperPath) {
        loadPath = item.keeperPath;
        usingKeeper = true;
      }

      if (usingKeeper) {
        setPreviewSourceNote("Showing identical image from duplicate keeper");
      }

      let dataUrl: string | null = null;
      if (api?.getWicPreview) {
        try {
          const res = await api.getWicPreview(loadPath, { width: 800, height: 600, quality: 90 });
          if (res?.ok && res.dataUrl) dataUrl = res.dataUrl;
        } catch { /* fallback */ }
      }

      if (!dataUrl && api?.getThumbnail) {
        try {
          const res = await api.getThumbnail(loadPath, "large");
          if (res?.ok && res.dataUrl) dataUrl = res.dataUrl;
        } catch { /* fallback */ }
      }

      if (!dataUrl && api?.getFileDataUrl) {
        try {
          const res = await api.getFileDataUrl(loadPath);
          if (res?.ok && res.dataUrl) dataUrl = res.dataUrl;
        } catch { /* fallback */ }
      }

      if (dataUrl) {
        setPreviewUrl(dataUrl);
      } else {
        setPreviewError("Visual preview could not be generated for this file.");
      }
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : "Failed to load preview.");
    } finally {
      setPreviewLoading(false);
    }
  }, []);

  const openInSystemViewer = useCallback(async () => {
    if (!previewTarget || !api?.openPath) return;
    const pathToOpen = previewTarget.isKeeper ? previewTarget.path : (previewTarget.keeperPath || previewTarget.path);
    try {
      await api.openPath(pathToOpen);
    } catch { /* ignore */ }
  }, [previewTarget]);

  const refresh = useCallback(async () => {
    if (!api?.listCleanupHistory) return;
    setLoading(true);
    try {
      const res = await api.listCleanupHistory();
      if (res?.ok) setEntries(res.entries || []);
    } catch { /* history is auxiliary */ } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const totals = useMemo(() => {
    const operations = entries.length;
    let moved = 0, restored = 0, remaining = 0, blockedFailed = 0, attempts = 0;
    for (const e of entries) {
      const r = e.recovery;
      if (!r) continue;
      moved += r.movedCount;
      restored += r.restoredCount;
      remaining += r.remainingCount;
      blockedFailed += r.blockedFailedCount;
      attempts += r.attempts;
    }
    return { operations, moved, restored, remaining, blockedFailed, attempts };
  }, [entries]);

  const filtered = useMemo(() => {
    if (filter === "all") return entries;
    return entries.filter((e) => opState(e) === filter);
  }, [entries, filter]);

  const openEntry = useCallback(async (id: string) => {
    if (!api?.getCleanupHistoryEntry) return;
    const res = await api.getCleanupHistoryEntry(id);
    if (res?.ok && res.entry) {
      setEntry(res.entry);
      setSelection(new Set());
      setRestoreMsg(null);
      setRecoveryStatus({});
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
  }, []);

  const closeEntry = useCallback(() => {
    setEntry(null);
    setSelection(new Set());
    setRestoreMsg(null);
  }, []);

  const lastEventFor = useCallback((candidatePath: string): CleanupRecoveryEvent | undefined => {
    if (!entry) return undefined;
    const events = entry.recoveryEvents || [];
    for (let i = events.length - 1; i >= 0; i -= 1) {
      if (events[i].candidatePath === candidatePath) return events[i];
    }
    return undefined;
  }, [entry]);

  // Derived candidate states for Operation Details
  const candidateDetailsMap = useMemo(() => {
    const map = new Map<
      string,
      {
        name: string;
        path: string;
        size: number;
        sha256?: string;
        result: string;
        keeper: boolean;
        displayState: string;
        selectable: boolean;
        reason: string | null;
      }
    >();

    if (!entry) return map;

    for (const g of entry.groups || []) {
      if (g.keeper) {
        map.set(g.keeper.path, {
          name: g.keeper.name,
          path: g.keeper.path,
          size: g.keeper.size,
          sha256: g.keeper.sha256,
          result: "KEPT",
          keeper: true,
          displayState: "KEPT",
          selectable: false,
          reason: null,
        });
      }

      for (const c of g.candidates || []) {
        const live = recoveryStatus[c.path];
        const lastEv = lastEventFor(c.path);

        let displayState = "IN_BIN";
        if (lastEv?.status === "RESTORED" || lastEv?.status === "ALREADY_RESTORED") {
          displayState = lastEv.status;
        } else if (lastEv?.status === "SENT_TO_WINDOWS_BIN") {
          displayState = "SENT_TO_WINDOWS_BIN";
        } else if (live?.state) {
          displayState = live.state;
        } else if (c.result !== "MOVED") {
          displayState = "FAILED";
        }

        const isCurrentlyInBin =
          c.result === "MOVED" &&
          (displayState === "IN_BIN" || displayState === "AVAILABLE" || displayState === "CONFLICT");
        const selectable = isCurrentlyInBin;
        const reason = live?.reason || lastEv?.reason || c.reason || null;

        map.set(c.path, {
          name: c.name,
          path: c.path,
          size: c.size,
          sha256: c.sha256,
          result: c.result,
          keeper: false,
          displayState,
          selectable,
          reason,
        });
      }
    }

    return map;
  }, [entry, recoveryStatus, lastEventFor]);

  const eligiblePaths = useMemo(() => {
    if (!entry) return [] as string[];
    const out: string[] = [];
    for (const [path, details] of candidateDetailsMap.entries()) {
      if (!details.keeper && details.selectable) {
        out.push(path);
      }
    }
    return out;
  }, [entry, candidateDetailsMap]);

  const selectionSize = useMemo(() => {
    let sum = 0;
    for (const p of selection) {
      const details = candidateDetailsMap.get(p);
      if (details) sum += details.size || 0;
    }
    return sum;
  }, [selection, candidateDetailsMap]);

  // Operation level breakdown counts
  const operationMetrics = useMemo(() => {
    if (!entry) {
      return { moved: 0, restored: 0, inArchiveBin: 0, sentToWindowsBin: 0, blockedFailed: 0 };
    }
    let moved = 0, restored = 0, inArchiveBin = 0, sentToWindowsBin = 0, blockedFailed = 0;
    for (const [, details] of candidateDetailsMap.entries()) {
      if (details.keeper) continue;
      if (details.result === "MOVED") {
        moved += 1;
        if (details.displayState === "RESTORED" || details.displayState === "ALREADY_RESTORED") {
          restored += 1;
        } else if (details.displayState === "SENT_TO_WINDOWS_BIN") {
          sentToWindowsBin += 1;
        } else if (details.displayState === "IN_BIN" || details.displayState === "AVAILABLE" || details.displayState === "CONFLICT") {
          inArchiveBin += 1;
        } else {
          blockedFailed += 1;
        }
      } else {
        blockedFailed += 1;
      }
    }
    return { moved, restored, inArchiveBin, sentToWindowsBin, blockedFailed };
  }, [entry, candidateDetailsMap]);

  const selectEligible = () => setSelection(new Set(eligiblePaths));
  const clearSelection = () => setSelection(new Set());
  const toggle = (p: string) => {
    setSelection((prev) => {
      const next = new Set(prev);
      if (next.has(p)) next.delete(p);
      else next.add(p);
      return next;
    });
  };

  const runMultiRestore = useCallback(async () => {
    if (!entry || !api?.restoreManyCleanupItems || selection.size === 0) return;
    setRestoring(true);
    try {
      const paths = [...selection];
      const res = await api.restoreManyCleanupItems(entry.id, paths);
      if (res?.ok) {
        const results = res.results || [];
        setRestoreMsg({ status: res.status, results });
        const fresh = await api.getCleanupHistoryEntry?.(entry.id);
        if (fresh?.ok && fresh.entry) {
          setEntry(fresh.entry);
          const statuses: Record<string, { state?: string; reason?: string | null }> = {};
          for (const g of fresh.entry.groups || []) {
            for (const c of g.candidates || []) {
              if (c.result !== "MOVED") continue;
              const s = await api.getRecoveryStatus?.(entry.id, c.path).catch(() => null);
              statuses[c.path] = { state: s?.state, reason: s?.reason || s?.error || null };
            }
          }
          setRecoveryStatus(statuses);
        }
        const restoredPaths = new Set(
          results.filter((r) => r.status === "RESTORED" || r.status === "ALREADY_RESTORED").map((r) => r.candidatePath)
        );
        setSelection((prev) => new Set([...prev].filter((p) => !restoredPaths.has(p))));
        await refresh();
      } else {
        setRestoreMsg({
          status: "failed",
          results: [
            {
              status: "FAILED",
              candidatePath: paths[0],
              timestamp: new Date().toISOString(),
              reason: res?.error || "Restore failed.",
              restoredPath: null,
              sha256verified: null,
              cleanupId: entry.id,
            },
          ],
        });
      }
    } catch (e) {
      setRestoreMsg({
        status: "failed",
        results: [
          {
            status: "FAILED",
            candidatePath: [...selection][0] || "",
            timestamp: new Date().toISOString(),
            reason: e instanceof Error ? e.message : "Restore failed.",
            restoredPath: null,
            sha256verified: null,
            cleanupId: entry.id,
          },
        ],
      });
    } finally {
      setRestoring(false);
      setConfirmRestoreOpen(false);
    }
  }, [entry, selection, refresh]);

  const runMultiDeleteToWindows = useCallback(async () => {
    if (!entry || !api?.deleteManyCleanupItemsToWindows || selection.size === 0) return;
    setDeleting(true);
    try {
      const paths = [...selection];
      const res = await api.deleteManyCleanupItemsToWindows(entry.id, paths);
      if (res?.ok) {
        const fresh = await api.getCleanupHistoryEntry?.(entry.id);
        if (fresh?.ok && fresh.entry) {
          setEntry(fresh.entry);
          const statuses: Record<string, { state?: string; reason?: string | null }> = {};
          for (const g of fresh.entry.groups || []) {
            for (const c of g.candidates || []) {
              if (c.result !== "MOVED") continue;
              const s = await api.getRecoveryStatus?.(entry.id, c.path).catch(() => null);
              statuses[c.path] = { state: s?.state, reason: s?.reason || s?.error || null };
            }
          }
          setRecoveryStatus(statuses);
        }
        setSelection(new Set());
        await refresh();
      }
    } catch {
      /* ignore */
    } finally {
      setDeleting(false);
      setConfirmDeleteOpen(false);
    }
  }, [entry, selection, refresh]);

  const clearHistory = useCallback(async () => {
    if (!api?.clearCleanupHistory) return;
    const res = await api.clearCleanupHistory();
    setPageMsg(
      res?.ok
        ? { ok: true, text: "Cleanup history cleared. Files in the ArchiveMaster Recycle Bin are not affected." }
        : { ok: false, text: res?.error || "Failed to clear history." }
    );
    setClearConfirm(false);
    setEntry(null);
    await refresh();
  }, [refresh]);

  return (
    <div className="mx-auto max-w-[1020px] px-6 py-6 pb-20 space-y-5">
      <PageHeader
        className="px-0 pt-0 pb-1"
        title="Recovery History"
        tooltip="Review past duplicate cleanup operations and audit records. Select an operation to inspect individual files and restore them safely."
        actions={
          <div className="flex items-center gap-2">
            {onNavigateToRecycleBin && (
              <Button variant="outline" size="sm" onClick={onNavigateToRecycleBin}>
                <RotateCcw size={14} /> Open Recycle Bin
              </Button>
            )}
            {entries.length > 0 && !entry && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setClearConfirm(true)}
                className="text-foreground-muted hover:text-error"
              >
                Clear History
              </Button>
            )}
          </div>
        }
      />

      {pageMsg && (
        <div
          className={`flex items-center justify-between rounded-md border px-3 py-2 text-caption ${
            pageMsg.ok ? "border-success/30 bg-success-subtle text-success" : "border-error/30 bg-error-subtle text-error"
          }`}
        >
          <span>{pageMsg.text}</span>
          <button onClick={() => setPageMsg(null)} className="text-foreground-muted hover:text-foreground">
            <X size={14} />
          </button>
        </div>
      )}

      {entry ? (
        /* ─── OPERATION DETAILS (REDESIGNED) ─── */
        <Section
          title="Recovery History — Operation Details"
          tooltip="One row per file. Restrained status indicators, accessible full paths, and multi-file restoration/deletion."
          actions={
            <Button variant="ghost" size="sm" onClick={closeEntry}>
              <ArrowLeft size={14} /> Back to Operations
            </Button>
          }
        >
          {/* Operation Summary */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 md:grid-cols-6">
            <MetricTile label="Operation date" value={formatDate(entry.timestamp)} />
            <MetricTile label="Classification" value={(entry.classificationPolicy || "exact").toUpperCase()} />
            <MetricTile label="Files moved" value={operationMetrics.moved} />
            <MetricTile label="Restored" value={operationMetrics.restored} tone="accent" />
            <MetricTile label="In ArchiveMaster Bin" value={operationMetrics.inArchiveBin} />
            <MetricTile label="Sent to Windows Bin" value={operationMetrics.sentToWindowsBin} />
          </div>

          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-metadata text-foreground-muted">
            <span>
              Blocked / Failed: {operationMetrics.blockedFailed} · Potential space recovered:{" "}
              {entry.recoverableBytes > 0 ? formatSizeDisplay(entry.recoverableBytes) : "—"}
            </span>
            <span className="font-mono text-foreground-subtle">ID: {entry.id}</span>
          </div>

          {restoreMsg && (
            <div
              className={`mt-3 rounded-md border px-3 py-2 text-caption ${
                restoreMsg.status === "completed"
                  ? "border-success/30 bg-success-subtle text-success"
                  : "border-warning/30 bg-warning-subtle text-warning"
              }`}
            >
              <div className="mb-1 font-medium">
                {restoreMsg.status === "completed"
                  ? "Restoration complete — all selected files restored."
                  : `Restoration finished with ${restoreMsg.status === "failed" ? "errors" : "partial results"}.`}
              </div>
              {restoreMsg.results.map((r, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={recoveryTone(r.status)} label={recoveryLabel(r.status)} />
                  <span className="min-w-0 flex-1 truncate font-mono text-foreground-muted">{r.candidatePath}</span>
                  {r.reason && (
                    <span className="max-w-[260px] truncate font-mono text-metadata text-foreground-subtle" title={r.reason}>
                      {r.reason}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Multi-select action controls */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-secondary/50 p-2.5">
            <div className="flex items-center gap-2">
              <Button variant="secondary" size="sm" onClick={selectEligible} disabled={eligiblePaths.length === 0}>
                <Check size={14} /> Select eligible ({eligiblePaths.length})
              </Button>
              <Button variant="ghost" size="sm" onClick={clearSelection} disabled={selection.size === 0}>
                <X size={14} /> Clear selection
              </Button>
              <span className="font-mono text-caption text-foreground-muted ml-2">
                {selection.size} selected · {formatSizeDisplay(selectionSize)}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setConfirmDeleteOpen(true)}
                disabled={selection.size === 0 || deleting || restoring}
                className="text-error border-error/30 hover:bg-error-subtle hover:text-error"
              >
                <Trash2 size={14} /> {deleting ? "Moving…" : "Delete selected files"}
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => setConfirmRestoreOpen(true)}
                disabled={selection.size === 0 || restoring || deleting}
              >
                <RotateCcw size={14} /> {restoring ? "Restoring…" : "Restore selected files"}
              </Button>
            </div>
          </div>

          {/* Group & File Rows (One row per file, restrained badges, no oversized green highlight) */}
          <div className="mt-3 space-y-4">
            {entry.groups.map((g, gi) => (
              <div key={`${g.groupId || gi}`} className="rounded-lg border border-border-subtle bg-surface p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2 border-b border-border-subtle pb-2">
                  <span className="text-body font-semibold text-foreground">Group {gi + 1}</span>
                  <StatusBadge
                    status={g.classification === "exact" ? "info" : "warning"}
                    label={(g.classification || "exact").toUpperCase()}
                  />
                </div>

                {/* Keeper Row — Restrained neutral styling, identifiable as Kept reference, no green glare */}
                {g.keeper && (
                  <div className="flex items-center gap-2.5 rounded-md border border-border-subtle/80 bg-surface-secondary/40 px-2.5 py-2 text-caption">
                    <div className="size-4 shrink-0 flex items-center justify-center">
                      <span className="text-foreground-muted font-mono text-[10px]">•</span>
                    </div>

                    <StatusBadge status="neutral" label="Kept" />

                    <div className="flex min-w-0 flex-1 flex-col">
                      <div className="flex items-baseline gap-2">
                        <span className="truncate font-semibold text-foreground" title={g.keeper.name}>
                          {g.keeper.name}
                        </span>
                        <span className="shrink-0 font-mono text-metadata text-foreground-muted">
                          {formatSizeDisplay(g.keeper.size)}
                        </span>
                        <span className="text-metadata text-foreground-subtle italic">(Preserved reference)</span>
                      </div>
                      <div className="break-all font-mono text-metadata text-foreground-muted select-all">
                        {g.keeper.path}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        void openFilePreview({
                          name: g.keeper!.name,
                          path: g.keeper!.path,
                          size: g.keeper!.size,
                          sha256: g.keeper!.sha256,
                          isKeeper: true,
                          classification: g.classification,
                          statusText: "Keeper (Preserved)",
                        })
                      }
                      className="shrink-0 flex items-center gap-1 px-2 py-0.5 rounded border border-border-subtle text-caption text-foreground-muted hover:text-foreground hover:bg-surface transition-colors"
                      title="Preview keeper file"
                      aria-label={`Preview ${g.keeper.name}`}
                    >
                      <Eye size={13} />
                      <span>Preview</span>
                    </button>
                  </div>
                )}

                {/* Candidate Rows — One row per file, restrained badges, accessible path */}
                <div className="space-y-1.5 pt-0.5">
                  {g.candidates.map((c) => {
                    const details = candidateDetailsMap.get(c.path);
                    const isSelectable = details?.selectable ?? false;
                    const displayState = details?.displayState ?? "IN_BIN";
                    const isChecked = selection.has(c.path);

                    let statusTone: "info" | "success" | "neutral" | "error" = "info";
                    let statusText = "In ArchiveMaster Recycle Bin";

                    if (displayState === "RESTORED" || displayState === "ALREADY_RESTORED") {
                      statusTone = "success";
                      statusText = "Restored";
                    } else if (displayState === "SENT_TO_WINDOWS_BIN") {
                      statusTone = "neutral";
                      statusText = "Sent to Windows Recycle Bin";
                    } else if (displayState === "FAILED" || c.result !== "MOVED") {
                      statusTone = "error";
                      statusText = "Failed";
                    } else if (displayState === "CONFLICT") {
                      statusTone = "neutral";
                      statusText = "In ArchiveMaster Recycle Bin (Conflict)";
                    }

                    return (
                      <div
                        key={c.path}
                        className={`flex items-center gap-2.5 rounded-md border px-2.5 py-2 text-caption transition-colors ${
                          isChecked
                            ? "border-accent/40 bg-accent-subtle/20"
                            : "border-border-subtle bg-surface hover:bg-surface-secondary/40"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          disabled={!isSelectable || restoring || deleting}
                          onChange={() => toggle(c.path)}
                          className="size-4 shrink-0 rounded border-border-subtle text-accent focus:ring-accent disabled:opacity-30"
                          aria-label={`Select ${c.name}`}
                        />

                        <StatusBadge status={statusTone} label={statusText} />

                        <div className="flex min-w-0 flex-1 flex-col">
                          <div className="flex items-baseline gap-2">
                            <span className="truncate font-semibold text-foreground" title={c.name}>
                              {c.name}
                            </span>
                            <span className="shrink-0 font-mono text-metadata text-foreground-muted">
                              {formatSizeDisplay(c.size)}
                            </span>
                          </div>
                          {/* Full path accessible: break-all and select-all */}
                          <div className="break-all font-mono text-metadata text-foreground-muted select-all">
                            {c.path}
                          </div>
                          {details?.reason && (
                            <div className="text-metadata text-warning font-mono">{details.reason}</div>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            void openFilePreview({
                              name: c.name,
                              path: c.path,
                              size: c.size,
                              sha256: c.sha256,
                              isKeeper: false,
                              keeperPath: g.keeper ? g.keeper.path : undefined,
                              classification: g.classification,
                              statusText: statusText,
                            })
                          }
                          className="shrink-0 flex items-center gap-1 px-2 py-0.5 rounded border border-border-subtle text-caption text-foreground-muted hover:text-foreground hover:bg-surface-secondary transition-colors"
                          title="Preview candidate file"
                          aria-label={`Preview ${c.name}`}
                        >
                          <Eye size={13} />
                          <span>Preview</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          {/* Recovery Events Log */}
          <div className="mt-5 rounded-lg border border-border-subtle bg-surface p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-body font-semibold text-foreground">Recovery Events History</span>
              <span className="font-mono text-caption text-foreground-muted">
                {(entry.recoveryEvents || []).length} attempt{(entry.recoveryEvents || []).length === 1 ? "" : "s"}
              </span>
            </div>
            {(entry.recoveryEvents || []).length === 0 ? (
              <p className="text-caption text-foreground-muted">No recovery events recorded for this operation yet.</p>
            ) : (
              <div className="space-y-1.5 max-h-48 overflow-y-auto" style={{ scrollbarWidth: "thin" }}>
                {(entry.recoveryEvents || []).map((ev, i) => (
                  <div
                    key={i}
                    className="flex flex-wrap items-center gap-2 rounded border border-border-subtle bg-surface-secondary px-2 py-1 text-metadata"
                  >
                    <StatusBadge status={recoveryTone(ev.status)} label={recoveryLabel(ev.status)} />
                    <span className="font-mono text-foreground-muted">{formatDate(ev.timestamp)}</span>
                    <span className="min-w-0 flex-1 truncate font-mono text-foreground-muted" title={ev.candidatePath}>
                      {ev.candidatePath}
                    </span>
                    {ev.reason && (
                      <span className="max-w-[260px] truncate text-foreground-subtle" title={ev.reason}>
                        {ev.reason}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </Section>
      ) : (
        /* ─── OPERATIONS LIST ─── */
        <>
          <Section title="Summary" tooltip="Derived from persisted duplicate cleanup and recovery history.">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              <MetricTile label="Cleanup operations" value={totals.operations} />
              <MetricTile label="Moved files" value={totals.moved} />
              <MetricTile label="Restored" value={totals.restored} tone="accent" />
              <MetricTile label="Remaining" value={totals.remaining} />
              <MetricTile label="Blocked / Failed" value={totals.blockedFailed} />
            </div>
          </Section>

          <Section title="Operations" tooltip="Filter cleanup operations by their recovery state.">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              {(
                [
                  ["all", "All"],
                  ["recoverable", "Recoverable"],
                  ["restored", "Restored"],
                  ["partial", "Partial"],
                  ["blocked", "Blocked / Failed"],
                ] as [Filter, string][]
              ).map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => setFilter(key)}
                  className={`rounded-full border px-3 py-1 text-caption transition-colors ${
                    filter === key
                      ? "border-accent/50 bg-accent-subtle text-accent"
                      : "border-border-subtle text-foreground-muted hover:text-foreground"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {loading ? (
              <div className="flex items-center gap-2 py-6 text-caption text-foreground-muted">
                <Spinner /> Loading recovery history…
              </div>
            ) : filtered.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-10 text-center">
                <Search size={28} className="text-foreground-muted/40" />
                <p className="text-body font-semibold text-foreground">No cleanup operations recorded</p>
                <p className="text-caption text-foreground-muted">
                  Run a duplicate cleanup to leave a persistent, recoverable record here.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {filtered.map((h) => {
                  const st = opState(h);
                  const r = h.recovery;
                  return (
                    <div key={h.id} className="rounded-lg border border-border-subtle bg-surface p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <StatusBadge status={opStateTone(st)} label={opStateLabel(st)} />
                          <span className="font-mono text-caption text-foreground-muted">
                            {formatDate(h.timestamp)}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-metadata text-foreground-subtle">{h.id.slice(0, 18)}…</span>
                          <Button variant="ghost" size="sm" onClick={() => void openEntry(h.id)}>
                            View
                          </Button>
                        </div>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-caption text-foreground-muted">
                        <span className="font-mono">{(h.classificationPolicy || "exact").toUpperCase()}</span>
                        <span>Moved: {r?.movedCount ?? h.movedCount}</span>
                        <span>Restored: {r?.restoredCount ?? 0}</span>
                        <span>Remaining: {r?.remainingCount ?? 0}</span>
                        <span>Blocked/Failed: {r?.blockedFailedCount ?? 0}</span>
                        <span>Recoverable: {h.recoverableBytes > 0 ? formatSizeDisplay(h.recoverableBytes) : "—"}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Section>
        </>
      )}

      {/* ─── Restore Confirmation Dialog ─── */}
      <Dialog open={confirmRestoreOpen} onOpenChange={setConfirmRestoreOpen}>
        <DialogContent className="sm:max-w-md bg-surface text-foreground border-border-subtle">
          <DialogHeader>
            <DialogTitle>Restore {selection.size} selected file(s)?</DialogTitle>
            <DialogDescription className="text-foreground-muted">
              Files will be restored to their original locations. Missing destination directories will be created automatically.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-40 overflow-y-auto font-mono text-caption text-foreground-muted space-y-0.5">
            {Array.from(selection).map((p) => (
              <div key={p} className="truncate">
                {p}
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={() => setConfirmRestoreOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" disabled={restoring} onClick={() => void runMultiRestore()}>
              {restoring ? "Restoring…" : "Confirm Restoration"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ─── Delete Confirmation Dialog (to Windows Recycle Bin) ─── */}
      <Dialog open={confirmDeleteOpen} onOpenChange={setConfirmDeleteOpen}>
        <DialogContent className="sm:max-w-md bg-surface text-foreground border-border-subtle">
          <DialogHeader>
            <DialogTitle>Move {selection.size} file(s) to Windows Recycle Bin?</DialogTitle>
            <DialogDescription className="text-foreground-muted">
              Selected files will be moved from ArchiveMaster Recycle Bin into the native Windows Recycle Bin.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-40 overflow-y-auto font-mono text-caption text-foreground-muted space-y-0.5">
            {Array.from(selection).map((p) => (
              <div key={p} className="truncate">
                {p}
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={() => setConfirmDeleteOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={deleting}
              onClick={() => void runMultiDeleteToWindows()}
              className="text-error border-error/30 hover:bg-error-subtle hover:text-error"
            >
              {deleting ? "Moving…" : "Move to Windows Recycle Bin"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ─── Clear History Confirmation Dialog ─── */}
      <Dialog open={clearConfirm} onOpenChange={setClearConfirm}>
        <DialogContent className="sm:max-w-md bg-surface text-foreground border-border-subtle">
          <DialogHeader>
            <DialogTitle>Clear cleanup history?</DialogTitle>
            <DialogDescription className="text-foreground-muted">
              This will remove all audit records of past duplicate cleanup operations. Files currently stored in the ArchiveMaster Recycle Bin will remain untouched.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={() => setClearConfirm(false)}>
              Cancel
            </Button>
            <Button variant="danger" size="sm" onClick={() => void clearHistory()}>
              Clear History
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ─── File Preview Dialog ─── */}
      <Dialog open={previewTarget !== null} onOpenChange={(open) => { if (!open) setPreviewTarget(null); }}>
        <DialogContent className="sm:max-w-2xl bg-surface text-foreground border-border-subtle">
          <DialogHeader>
            <DialogTitle className="truncate font-mono">{previewTarget?.name}</DialogTitle>
            <DialogDescription className="font-mono text-metadata text-foreground-muted break-all">
              {previewTarget?.path}
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col items-center justify-center min-h-[260px] max-h-[60vh] overflow-hidden rounded-md bg-surface-secondary/80 p-2">
            {previewLoading ? (
              <div className="flex items-center gap-2 text-caption text-foreground-muted">
                <Spinner /> Generating visual preview…
              </div>
            ) : previewUrl ? (
              <img
                src={previewUrl}
                alt={previewTarget?.name || "Preview"}
                className="max-h-[50vh] max-w-full rounded object-contain"
              />
            ) : (
              <div className="flex flex-col items-center gap-2 text-center text-foreground-muted">
                <FileText size={42} className="opacity-40" />
                <p className="text-caption font-semibold">{previewError || "No visual preview available"}</p>
                <p className="text-metadata text-foreground-subtle">
                  Size: {previewTarget ? formatSizeDisplay(previewTarget.size) : "—"}
                </p>
              </div>
            )}
          </div>

          {previewSourceNote && (
            <p className="text-center font-mono text-metadata text-foreground-subtle italic">
              {previewSourceNote}
            </p>
          )}

          <div className="rounded-md border border-border-subtle bg-surface-secondary/40 p-2.5 space-y-1 text-metadata">
            <div className="flex justify-between">
              <span className="text-foreground-muted">Role</span>
              <span className="font-mono text-foreground font-semibold">
                {previewTarget?.isKeeper ? "Keeper (Preserved)" : "Duplicate Candidate"}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-foreground-muted">File Size</span>
              <span className="font-mono text-foreground">
                {previewTarget ? formatSizeDisplay(previewTarget.size) : "—"}
              </span>
            </div>
            {previewTarget?.statusText && (
              <div className="flex justify-between">
                <span className="text-foreground-muted">Recovery Status</span>
                <span className="font-mono text-foreground">{previewTarget.statusText}</span>
              </div>
            )}
            {previewTarget?.sha256 && (
              <div className="flex justify-between gap-2 border-t border-border-subtle pt-1 mt-1">
                <span className="text-foreground-muted shrink-0">SHA-256</span>
                <span className="font-mono text-foreground-subtle break-all select-all text-[11px]">
                  {previewTarget.sha256}
                </span>
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={() => setPreviewTarget(null)}>
              Close
            </Button>
            {api?.openPath && previewTarget && (
              <Button variant="secondary" size="sm" onClick={() => void openInSystemViewer()}>
                <ExternalLink size={14} /> Open in System Viewer
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}