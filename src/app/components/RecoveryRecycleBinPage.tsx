// Recovery & Recycle Bin — Dedicated primary inventory screen for ArchiveMaster Recycle Bin.
// Displays files currently stored in %LOCALAPPDATA%\ArchiveMaster\Recycle Bin.
// Supports multi-file selection, inspection, restoration to original location,
// movement to the native Windows Recycle Bin, and visual previews.
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  RotateCcw,
  Trash2,
  Check,
  X,
  Search,
  Eye,
  FileText,
  AlertTriangle,
  History,
  CheckCircle2,
  RefreshCw,
  ExternalLink,
} from "lucide-react";
import { PageHeader, Section, Button, StatusBadge, MetricTile, Spinner } from "./ui/design";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "./ui/dialog";
import { formatSizeDisplay } from "./comparisonMath";
import { isPreviewableImage } from "./comparisonPreviewResolver";

export interface RecoveryRecycleBinPageProps {
  onNavigateToHistory?: () => void;
}

interface RecycleBinItem {
  id: string;
  fileName: string;
  originalPath: string;
  storagePath: string;
  size: number;
  sha256?: string | null;
  mtimeMs?: number;
  deletedAt: string;
  status: "IN_BIN" | "RESTORED" | "SENT_TO_WINDOWS_BIN" | "CONFLICT";
  restoredAt?: string | null;
  restoredPath?: string | null;
  sentToWindowsBinAt?: string | null;
  returnedFromWindowsBinAt?: string | null;
  reconciliationState?: "RESTORED" | "ALREADY_RESTORED" | "CONFLICT" | "BLOCKED" | "FAILED" | null;
  reconciliationReason?: string | null;
  reconciliationSource?: string | null;
  operationId?: string | null;
  groupId?: string | null;
  keeperPath?: string | null;
  classification?: string;
}

const api = (globalThis as unknown as { archiveMaster?: Record<string, unknown> }).archiveMaster as unknown as {
  listArchiveRecycleBin?: () => Promise<{ ok: boolean; items: RecycleBinItem[]; error?: string }>;
  restoreArchiveRecycleBinItems?: (ids: string[]) => Promise<{ ok: boolean; status?: string; restoredCount: number; failedCount: number; results: any[]; error?: string }>;
  deleteArchiveRecycleBinItemsToWindows?: (ids: string[]) => Promise<{ ok: boolean; status?: string; deletedCount: number; failedCount: number; results: any[]; error?: string }>;
  inspectArchiveRecycleBinItem?: (id: string) => Promise<{ ok: boolean; state: string; reason?: string }>;
  reconcileArchiveRecycleBin?: () => Promise<{ ok: boolean; checkedCount?: number; reconciledCount: number; conflictCount: number }>;
  onArchiveBinReconciled?: (callback: (data: { ok: boolean; reconciledCount: number; conflictCount: number }) => void) => () => void;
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

export default function RecoveryRecycleBinPage({ onNavigateToHistory }: RecoveryRecycleBinPageProps) {
  const [items, setItems] = useState<RecycleBinItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [inspections, setInspections] = useState<Record<string, { state: string; reason?: string }>>({});
  const [busyAction, setBusyAction] = useState<"restoring" | "deleting" | null>(null);
  const [confirmRestoreOpen, setConfirmRestoreOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [actionResultMsg, setActionResultMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Preview state
  const [previewItem, setPreviewItem] = useState<RecycleBinItem | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!api?.listArchiveRecycleBin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await api.listArchiveRecycleBin();
      if (res?.ok && Array.isArray(res.items)) {
        setItems(res.items);
        // Pre-fetch inspection status for items
        const map: Record<string, { state: string; reason?: string }> = {};
        for (const item of res.items) {
          if (api.inspectArchiveRecycleBinItem) {
            try {
              const insp = await api.inspectArchiveRecycleBinItem(item.id);
              map[item.id] = { state: insp.state, reason: insp.reason };
            } catch {
              map[item.id] = { state: "UNKNOWN", reason: "Could not inspect destination." };
            }
          }
        }
        setInspections(map);
      }
    } catch {
      // storage auxiliary
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    if (api?.onArchiveBinReconciled) {
      const dispose = api.onArchiveBinReconciled(() => {
        void refresh();
      });
      return () => {
        if (dispose) dispose();
      };
    }
  }, [refresh]);

  const filteredItems = useMemo(() => {
    if (!searchQuery.trim()) return items;
    const q = searchQuery.toLowerCase();
    return items.filter(
      (item) => item.fileName.toLowerCase().includes(q) || item.originalPath.toLowerCase().includes(q)
    );
  }, [items, searchQuery]);

  const totalSize = useMemo(() => {
    return items.reduce((sum, item) => sum + (item.size || 0), 0);
  }, [items]);

  const selectedSize = useMemo(() => {
    let sum = 0;
    for (const id of selection) {
      const found = items.find((x) => x.id === id);
      if (found) sum += found.size || 0;
    }
    return sum;
  }, [selection, items]);

  const toggleSelect = (id: string) => {
    setSelection((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAll = () => {
    setSelection(new Set(filteredItems.map((item) => item.id)));
  };

  const clearSelection = () => {
    setSelection(new Set());
  };

  const openPreview = useCallback(async (item: RecycleBinItem) => {
    setPreviewItem(item);
    setPreviewUrl(null);
    setPreviewError(null);
    setPreviewLoading(true);

    try {
      const canPreview = isPreviewableImage({ name: item.fileName });
      if (!canPreview) {
        setPreviewLoading(false);
        return;
      }

      let dataUrl: string | null = null;
      // Prefer storagePath because the file is physically stored in the ArchiveMaster Recycle Bin
      const pathCandidate = item.storagePath || item.originalPath;

      if (api?.getWicPreview) {
        try {
          const res = await api.getWicPreview(pathCandidate, { width: 900, height: 700, quality: 90 });
          if (res?.ok && res.dataUrl) dataUrl = res.dataUrl;
        } catch { /* fallback */ }
      }

      if (!dataUrl && api?.getThumbnail) {
        try {
          const res = await api.getThumbnail(pathCandidate, "large");
          if (res?.ok && res.dataUrl) dataUrl = res.dataUrl;
        } catch { /* fallback */ }
      }

      if (!dataUrl && api?.getFileDataUrl) {
        try {
          const res = await api.getFileDataUrl(pathCandidate);
          if (res?.ok && res.dataUrl) dataUrl = res.dataUrl;
        } catch { /* fallback */ }
      }

      if (dataUrl) {
        setPreviewUrl(dataUrl);
      } else {
        setPreviewError("Visual preview not available for this file type.");
      }
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : "Failed to load preview.");
    } finally {
      setPreviewLoading(false);
    }
  }, []);

  const handleRestoreSelected = useCallback(async () => {
    if (selection.size === 0 || !api?.restoreArchiveRecycleBinItems) return;
    setBusyAction("restoring");
    setActionResultMsg(null);
    try {
      const ids = Array.from(selection);
      const res = await api.restoreArchiveRecycleBinItems(ids);
      if (res?.ok) {
        setActionResultMsg({
          ok: res.failedCount === 0,
          text: `Restoration complete: ${res.restoredCount} restored to original location${
            res.failedCount > 0 ? `, ${res.failedCount} failed or blocked` : ""
          }.`,
        });
        // Deselect restored items
        const restoredIds = new Set(
          (res.results || []).filter((r) => r.ok && r.status === "RESTORED").map((r) => r.id)
        );
        setSelection((prev) => new Set([...prev].filter((id) => !restoredIds.has(id))));
        await refresh();
      } else {
        setActionResultMsg({
          ok: false,
          text: res?.error || "Restore operation failed.",
        });
      }
    } catch (err) {
      setActionResultMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Restoration failed.",
      });
    } finally {
      setBusyAction(null);
      setConfirmRestoreOpen(false);
    }
  }, [selection, refresh]);

  const handleDeleteSelected = useCallback(async () => {
    if (selection.size === 0 || !api?.deleteArchiveRecycleBinItemsToWindows) return;
    setBusyAction("deleting");
    setActionResultMsg(null);
    try {
      const ids = Array.from(selection);
      const res = await api.deleteArchiveRecycleBinItemsToWindows(ids);
      if (res?.ok) {
        setActionResultMsg({
          ok: res.failedCount === 0,
          text: `Moved to Windows Recycle Bin: ${res.deletedCount} file(s)${
            res.failedCount > 0 ? `, ${res.failedCount} failed` : ""
          }.`,
        });
        const deletedIds = new Set((res.results || []).filter((r) => r.ok).map((r) => r.id));
        setSelection((prev) => new Set([...prev].filter((id) => !deletedIds.has(id))));
        await refresh();
      } else {
        setActionResultMsg({
          ok: false,
          text: res?.error || "Movement to Windows Recycle Bin failed.",
        });
      }
    } catch (err) {
      setActionResultMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Deletion failed.",
      });
    } finally {
      setBusyAction(null);
      setConfirmDeleteOpen(false);
    }
  }, [selection, refresh]);

  return (
    <div className="mx-auto max-w-[1020px] px-6 py-6 pb-20 space-y-5">
      <PageHeader
        className="px-0 pt-0 pb-1"
        title="Recovery & Recycle Bin"
        tooltip="Manage files currently stored in the ArchiveMaster Recycle Bin. Restore them safely to their original locations or move them to the native Windows Recycle Bin."
        actions={
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => void refresh()} disabled={loading}>
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} /> Refresh
            </Button>
            {onNavigateToHistory && (
              <Button variant="secondary" size="sm" onClick={onNavigateToHistory}>
                <History size={14} /> View Recovery History →
              </Button>
            )}
          </div>
        }
      />

      {actionResultMsg && (
        <div
          className={`flex items-center justify-between rounded-lg border px-3.5 py-2.5 text-caption ${
            actionResultMsg.ok
              ? "border-success/30 bg-success-subtle text-success"
              : "border-warning/30 bg-warning-subtle text-warning"
          }`}
        >
          <div className="flex items-center gap-2">
            {actionResultMsg.ok ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
            <span>{actionResultMsg.text}</span>
          </div>
          <button
            onClick={() => setActionResultMsg(null)}
            className="text-foreground-muted hover:text-foreground"
            aria-label="Dismiss message"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* ─── Metric Tiles ─── */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <MetricTile label="Recoverable files" value={items.length} />
        <MetricTile label="Storage size" value={totalSize > 0 ? formatSizeDisplay(totalSize) : "0 B"} />
        <MetricTile label="Selected count" value={selection.size} tone={selection.size > 0 ? "accent" : undefined} />
        <MetricTile label="Selected size" value={selectedSize > 0 ? formatSizeDisplay(selectedSize) : "0 B"} />
      </div>

      {/* ─── Main Inventory Section ─── */}
      <Section
        title="Recoverable Inventory"
        tooltip="Authoritative inventory of files currently in the ArchiveMaster Recycle Bin (%LOCALAPPDATA%\ArchiveMaster\Recycle Bin)."
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="relative flex-1 min-w-[240px] max-w-md">
            <Search size={14} className="absolute left-2.5 top-2.5 text-foreground-muted" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter by name or original path…"
              className="w-full rounded-md border border-border-subtle bg-surface pl-8 pr-3 py-1.5 text-caption text-foreground placeholder:text-foreground-muted focus:border-accent focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={selectAll} disabled={filteredItems.length === 0}>
              <Check size={14} /> Select All
            </Button>
            <Button variant="ghost" size="sm" onClick={clearSelection} disabled={selection.size === 0}>
              <X size={14} /> Clear Selection
            </Button>
          </div>
        </div>

        {/* Action Controls for Selection */}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-secondary/60 p-2.5">
          <span className="font-mono text-caption text-foreground-muted">
            {selection.size} of {items.length} file(s) selected · {formatSizeDisplay(selectedSize)}
          </span>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={selection.size === 0 || busyAction !== null}
              onClick={() => setConfirmDeleteOpen(true)}
              className="text-error border-error/30 hover:bg-error-subtle hover:text-error"
            >
              <Trash2 size={14} /> Delete selected files (Windows Recycle Bin)
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={selection.size === 0 || busyAction !== null}
              onClick={() => setConfirmRestoreOpen(true)}
            >
              <RotateCcw size={14} /> {busyAction === "restoring" ? "Restoring…" : "Restore selected files"}
            </Button>
          </div>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-caption text-foreground-muted">
            <Spinner /> Loading recoverable inventory…
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 py-14 text-center">
            <div className="rounded-full bg-surface-secondary p-3 text-foreground-muted/50">
              <RotateCcw size={32} />
            </div>
            <p className="text-body font-semibold text-foreground">No recoverable files in Recycle Bin</p>
            <p className="max-w-md text-caption text-foreground-muted">
              {items.length === 0
                ? "When duplicates are deleted in Find Duplicates or Comparison Workspace, they are moved here first for safe recovery."
                : "No files match your current search query."}
            </p>
          </div>
        ) : (
          <div className="space-y-1.5" role="list" aria-label="Recoverable files">
            {filteredItems.map((item) => {
              const insp = inspections[item.id];
              const isConflict = insp?.state === "CONFLICT" || (item as any).reconciliationState === "CONFLICT" || item.status === "CONFLICT";
              const isSelected = selection.has(item.id);

              return (
                <div
                  key={item.id}
                  className={`flex flex-col gap-1.5 rounded-lg border p-3 transition-colors ${
                    isSelected
                      ? "border-accent/40 bg-accent-subtle/20"
                      : "border-border-subtle bg-surface hover:bg-surface-secondary/40"
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleSelect(item.id)}
                      className="size-4 rounded border-border-subtle text-accent focus:ring-accent"
                      aria-label={`Select ${item.fileName}`}
                    />

                    <div className="flex min-w-0 flex-1 items-baseline gap-2">
                      <span className="truncate font-semibold text-foreground text-caption" title={item.fileName}>
                        {item.fileName}
                      </span>
                      <span className="shrink-0 font-mono text-metadata text-foreground-muted">
                        {formatSizeDisplay(item.size)}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <StatusBadge
                        status={isConflict ? "warning" : "info"}
                        label={isConflict ? "Conflict at Destination" : "In ArchiveMaster Recycle Bin"}
                      />

                      <button
                        type="button"
                        onClick={() => void openPreview(item)}
                        className="flex items-center gap-1 rounded border border-border-subtle px-2 py-0.5 text-metadata text-foreground-muted hover:bg-surface-secondary hover:text-foreground transition-colors"
                        title="Preview file"
                        aria-label={`Preview ${item.fileName}`}
                      >
                        <Eye size={12} />
                        <span>Preview</span>
                      </button>
                    </div>
                  </div>

                  {/* Complete original path — fully accessible with wrapping / expansion */}
                  <div className="pl-6.5 text-metadata font-mono text-foreground-muted break-all select-all">
                    <span className="text-foreground-subtle">Original location: </span>
                    <span title={item.originalPath}>{item.originalPath}</span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pl-6.5 text-metadata text-foreground-subtle">
                    <span>Deleted: {formatDate(item.deletedAt)}</span>
                    {insp?.reason && (
                      <span className={isConflict ? "text-warning" : "text-foreground-subtle"}>
                        {insp.reason}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Section>

      {/* ─── Restore Confirmation Dialog ─── */}
      <Dialog open={confirmRestoreOpen} onOpenChange={setConfirmRestoreOpen}>
        <DialogContent className="sm:max-w-lg bg-surface text-foreground border-border-subtle">
          <DialogHeader>
            <DialogTitle>Restore {selection.size} selected file(s)?</DialogTitle>
            <DialogDescription className="text-foreground-muted">
              Files will be moved back to their original locations. Missing parent folders will be created automatically.
              If a different file already exists at the destination, restoration for that file will be blocked to prevent overwrite.
            </DialogDescription>
          </DialogHeader>
          <div
            className="max-h-48 overflow-y-auto space-y-1 font-mono text-caption text-foreground-muted pr-1"
            style={{ scrollbarWidth: "thin" }}
          >
            {Array.from(selection).map((id) => {
              const item = items.find((x) => x.id === id);
              return (
                <div key={id} className="truncate">
                  {item ? item.originalPath : id}
                </div>
              );
            })}
          </div>
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={() => setConfirmRestoreOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={busyAction !== null}
              onClick={() => void handleRestoreSelected()}
            >
              {busyAction === "restoring" ? "Restoring…" : "Confirm Restoration"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ─── Delete to Windows Recycle Bin Confirmation Dialog ─── */}
      <Dialog open={confirmDeleteOpen} onOpenChange={setConfirmDeleteOpen}>
        <DialogContent className="sm:max-w-lg bg-surface text-foreground border-border-subtle">
          <DialogHeader>
            <DialogTitle>Move {selection.size} file(s) to Windows Recycle Bin?</DialogTitle>
            <DialogDescription className="text-foreground-muted">
              Selected files will be moved from ArchiveMaster Recycle Bin into the native Windows Recycle Bin.
              They will no longer be managed directly by ArchiveMaster's internal inventory.
            </DialogDescription>
          </DialogHeader>
          <div
            className="max-h-48 overflow-y-auto space-y-1 font-mono text-caption text-foreground-muted pr-1"
            style={{ scrollbarWidth: "thin" }}
          >
            {Array.from(selection).map((id) => {
              const item = items.find((x) => x.id === id);
              return (
                <div key={id} className="truncate">
                  {item ? item.fileName : id}
                </div>
              );
            })}
          </div>
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={() => setConfirmDeleteOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="text-error border-error/40 bg-error-subtle hover:bg-error/20"
              disabled={busyAction !== null}
              onClick={() => void handleDeleteSelected()}
            >
              {busyAction === "deleting" ? "Moving…" : "Move to Windows Recycle Bin"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ─── File Preview Dialog ─── */}
      <Dialog open={previewItem !== null} onOpenChange={(open) => { if (!open) setPreviewItem(null); }}>
        <DialogContent className="sm:max-w-2xl bg-surface text-foreground border-border-subtle">
          <DialogHeader>
            <DialogTitle className="truncate font-mono">{previewItem?.fileName}</DialogTitle>
            <DialogDescription className="font-mono text-metadata text-foreground-muted break-all">
              {previewItem?.originalPath}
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
                alt={previewItem?.fileName || "Preview"}
                className="max-h-[50vh] max-w-full rounded object-contain"
              />
            ) : (
              <div className="flex flex-col items-center gap-2 text-center text-foreground-muted">
                <FileText size={42} className="opacity-40" />
                <p className="text-caption font-semibold">{previewError || "No visual preview available"}</p>
                <p className="text-metadata text-foreground-subtle">
                  Size: {previewItem ? formatSizeDisplay(previewItem.size) : "—"}
                </p>
              </div>
            )}
          </div>

          <div className="rounded-md border border-border-subtle bg-surface-secondary/40 p-2.5 space-y-1 text-metadata">
            <div className="flex justify-between">
              <span className="text-foreground-muted">File Size</span>
              <span className="font-mono text-foreground">{previewItem ? formatSizeDisplay(previewItem.size) : "—"}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-foreground-muted">Deleted At</span>
              <span className="font-mono text-foreground">{previewItem ? formatDate(previewItem.deletedAt) : "—"}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-foreground-muted">Current Storage</span>
              <span className="font-mono text-foreground truncate max-w-xs" title={previewItem?.storagePath}>
                {previewItem?.storagePath}
              </span>
            </div>
          </div>

          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={() => setPreviewItem(null)}>
              Close
            </Button>
            {api?.openPath && previewItem && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  void api.openPath?.(previewItem.storagePath || previewItem.originalPath);
                }}
              >
                <ExternalLink size={14} /> Open in System Viewer
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
