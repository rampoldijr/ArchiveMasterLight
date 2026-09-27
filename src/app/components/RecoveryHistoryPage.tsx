// Recovery History — dedicated top-level page (MEGA BATCH 37).
// Read-only presentation layer over the SINGLE authoritative cleanup-history store
// (cleanup-history.json). Supports: operation aggregation, filters, operation
// details, live per-candidate recovery status, and a SAFE multi-select Restore
// workflow that always goes through the trusted main-process recovery layer.
// The renderer sends only candidate identities; all safety data comes from
// persisted history and is revalidated by main.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Search, Check, X } from "lucide-react";
import { PageHeader, Section, Button, StatusBadge, MetricTile, Spinner } from "./ui/design";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "./ui/dialog";
import { formatSizeDisplay } from "./comparisonMath";

type Filter = "all" | "recoverable" | "restored" | "partial" | "blocked";

const api = (globalThis as unknown as { archiveMaster?: Record<string, unknown> }).archiveMaster as unknown as {
  listCleanupHistory?: () => Promise<{ ok: boolean; entries: CleanupHistoryEntrySummary[]; error?: string }>;
  getCleanupHistoryEntry?: (id: string) => Promise<{ ok: boolean; entry: CleanupHistoryEntry | null; error?: string }>;
  getRecoveryStatus?: (entryId: string, candidatePath: string) => Promise<{ ok: boolean; state?: string; reason?: string | null; error?: string }>;
  restoreManyCleanupItems?: (entryId: string, candidatePaths: string[]) => Promise<{ ok: boolean; status?: string; results?: CleanupRecoveryEvent[]; error?: string }>;
  clearCleanupHistory?: () => Promise<{ ok: boolean; error?: string }>;
} | undefined;

const formatDate = (ts: string): string => {
  try { const d = new Date(ts); return Number.isNaN(d.getTime()) ? ts : d.toLocaleString(); } catch { return ts; }
};

const recoveryTone = (state: string | undefined): "success" | "warning" | "error" | "info" | "neutral" => {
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
const recoveryLabel = (state: string | undefined): string => {
  switch (state) {
    case "AVAILABLE": return "Restorable";
    case "RESTORED": return "Restored";
    case "ALREADY_RESTORED": return "Already restored";
    default: return state || "UNKNOWN";
  }
};

// Derived operation-level state for filtering/cards (from persisted history).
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

export default function RecoveryHistoryPage() {
  const [entries, setEntries] = useState<CleanupHistoryEntrySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<Filter>("all");
  const [entry, setEntry] = useState<CleanupHistoryEntry | null>(null);
  const [recoveryStatus, setRecoveryStatus] = useState<Record<string, { state?: string; reason?: string | null }>>({});
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [restoreMsg, setRestoreMsg] = useState<{ status?: string; results: CleanupRecoveryEvent[] } | null>(null);
  const [pageMsg, setPageMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [clearConfirm, setClearConfirm] = useState(false);

  const refresh = useCallback(async () => {
    if (!api?.listCleanupHistory) return;
    setLoading(true);
    try {
      const res = await api.listCleanupHistory();
      if (res?.ok) setEntries(res.entries || []);
    } catch { /* history is auxiliary */ } finally { setLoading(false); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const totals = useMemo(() => {
    const operations = entries.length;
    let moved = 0, restored = 0, remaining = 0, blockedFailed = 0, attempts = 0;
    for (const e of entries) {
      const r = e.recovery;
      if (!r) continue;
      moved += r.movedCount; restored += r.restoredCount; remaining += r.remainingCount;
      blockedFailed += r.blockedFailedCount; attempts += r.attempts;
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
          } catch { statuses[tp] = { state: undefined, reason: "Recovery status unavailable." }; }
        }
      }
      setRecoveryStatus(statuses);
    }
  }, []);

  const closeEntry = useCallback(() => { setEntry(null); setSelection(new Set()); setRestoreMsg(null); }, []);

  const candidateMeta = useMemo(() => {
    const map = new Map<string, { name: string; path: string; size: number; sha256?: string; result: string; keeper: boolean }>();
    if (entry) {
      for (const g of entry.groups || []) {
        for (const c of g.candidates || []) map.set(c.path, { name: c.name, path: c.path, size: c.size, sha256: c.sha256, result: c.result, keeper: false });
        if (g.keeper) map.set(g.keeper.path, { name: g.keeper.name, path: g.keeper.path, size: g.keeper.size, sha256: g.keeper.sha256, result: "KEEPER", keeper: true });
      }
    }
    return map;
  }, [entry]);

  const eligiblePaths = useMemo(() => {
    // UI eligibility hint ONLY — final validation is always re-done by main.
    if (!entry) return [] as string[];
    const out: string[] = [];
    for (const g of entry.groups || []) {
      for (const c of g.candidates || []) {
        const live = recoveryStatus[c.path];
        if (c.result === "MOVED" && live?.state === "AVAILABLE") out.push(c.path);
      }
    }
    return out;
  }, [entry, recoveryStatus]);

  const selectionSize = useMemo(() => {
    let sum = 0;
    for (const p of selection) { const m = candidateMeta.get(p); if (m) sum += m.size || 0; }
    return sum;
  }, [selection, candidateMeta]);

  const selectEligible = () => setSelection(new Set(eligiblePaths));
  const clearSelection = () => setSelection(new Set());
  const toggle = (p: string) => setSelection((prev) => {
    const next = new Set(prev);
    if (next.has(p)) next.delete(p); else next.add(p);
    return next;
  });

  const runMultiRestore = useCallback(async () => {
    if (!entry || !api?.restoreManyCleanupItems || selection.size === 0) return;
    setRestoring(true);
    try {
      const paths = [...selection];
      const res = await api.restoreManyCleanupItems(entry.id, paths);
      if (res?.ok) {
        const results = res.results || [];
        setRestoreMsg({ status: res.status, results });
        // Refresh entry (events appended) + live statuses.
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
        // Keep blocked/failed/conflict items selected; drop restored ones.
        const restoredPaths = new Set(results.filter((r) => r.status === "RESTORED" || r.status === "ALREADY_RESTORED").map((r) => r.candidatePath));
        setSelection((prev) => new Set([...prev].filter((p) => !restoredPaths.has(p))));
        await refresh();
      } else {
        setRestoreMsg({ status: "failed", results: [{ status: "FAILED", candidatePath: paths[0], timestamp: new Date().toISOString(), reason: res?.error || "Restore failed.", restoredPath: null, sha256verified: null, cleanupId: entry.id }] });
      }
    } catch (e) {
      setRestoreMsg({ status: "failed", results: [{ status: "FAILED", candidatePath: [...selection][0] || "", timestamp: new Date().toISOString(), reason: e instanceof Error ? e.message : "Restore failed.", restoredPath: null, sha256verified: null, cleanupId: entry.id }] });
    } finally {
      setRestoring(false);
      setConfirmOpen(false);
    }
  }, [entry, selection, api, refresh]);

  const clearHistory = useCallback(async () => {
    if (!api?.clearCleanupHistory) return;
    const res = await api.clearCleanupHistory();
    setPageMsg(res?.ok
      ? { ok: true, text: "Cleanup history cleared. Files in the Recycle Bin are not affected." }
      : { ok: false, text: res?.error || "Failed to clear history." });
    setClearConfirm(false);
    setEntry(null);
    await refresh();
  }, [api, refresh]);

  const lastEventFor = (path: string): CleanupRecoveryEvent | undefined => {
    if (!entry) return undefined;
    const events = entry.recoveryEvents || [];
    for (let i = events.length - 1; i >= 0; i -= 1) if (events[i].candidatePath === path) return events[i];
    return undefined;
  };

  return (
    <div className="mx-auto max-w-[980px] px-6 py-6 pb-16 space-y-5">
      <PageHeader
        className="px-0 pt-0 pb-1"
        title="Recovery History"
        tooltip="Review duplicate cleanup operations and restore files safely from the Windows Recycle Bin. Read-only until you explicitly restore."
        actions={entries.length > 0 ? (
          <Button variant="danger" size="sm" onClick={() => setClearConfirm(true)}>Clear History</Button>
        ) : undefined}
      />

      {pageMsg && (
        <div className={`rounded-md border px-3 py-2 text-caption ${pageMsg.ok ? "border-success/30 bg-success-subtle text-success" : "border-error/30 bg-error-subtle text-error"}`}>
          {pageMsg.text}
        </div>
      )}

      {entry ? (
        /* ─── Operation details ─── */
        <Section title="Recovery History — Operation Details" tooltip="Per-candidate recovery status and safe restore. Selecting files is not authorization — main revalidates everything.">
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" onClick={closeEntry}>← Back to history</Button>
            <span className="font-mono text-caption text-foreground-muted">{entry.id}</span>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <MetricTile label="Cleanup time" value={formatDate(entry.timestamp)} />
            <MetricTile label="Classification" value={(entry.classificationPolicy || "exact").toUpperCase()} />
            <MetricTile label="Moved" value={entry.movedCount ?? entry.groups.reduce((s, g) => s + g.candidates.length, 0)} tone="accent" />
            <MetricTile label="Recoverable size" value={entry.recoverableBytes > 0 ? formatSizeDisplay(entry.recoverableBytes) : "—"} />
          </div>
          {Array.isArray(entry.roots) && entry.roots.length > 0 && (
            <p className="mt-2 text-caption text-foreground-muted">
              Roots: {entry.roots.join(" · ")}
            </p>
          )}

          {restoreMsg && (
            <div className={`mt-3 rounded-md border px-3 py-2 text-caption ${restoreMsg.status === "completed" ? "border-success/30 bg-success-subtle text-success" : "border-warning/30 bg-warning-subtle text-warning"}`}>
              <div className="mb-1 font-medium">
                {restoreMsg.status === "completed"
                  ? "Restore finished — all selected files restored."
                  : `Restore finished with ${restoreMsg.status === "failed" ? "errors" : "partial results"}.`}
              </div>
              {restoreMsg.results.map((r, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={recoveryTone(r.status)} label={recoveryLabel(r.status)} />
                  <span className="min-w-0 flex-1 truncate font-mono text-foreground-muted">{r.candidatePath}</span>
                  {r.reason && <span className="max-w-[260px] truncate font-mono text-metadata text-foreground-subtle" title={r.reason}>{r.reason}</span>}
                </div>
              ))}
            </div>
          )}

          <div className="mt-3 space-y-3">
            {entry.groups.map((g, gi) => (
              <div key={`${g.groupId || gi}`} className="rounded-lg border border-border-subtle bg-surface p-3">
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <span className="text-body font-semibold text-foreground">Group {gi + 1}</span>
                  <StatusBadge status={g.classification === "exact" ? "success" : g.classification === "near" ? "info" : "warning"} label={(g.classification || "exact").toUpperCase()} />
                </div>
                {g.keeper && (
                  <div className="mb-1 flex items-center gap-2 rounded bg-success-subtle px-2 py-1 text-caption">
                    <span className="shrink-0 font-semibold text-success">KEEP</span>
                    <span className="min-w-0 flex-1 truncate font-mono text-foreground" title={g.keeper.path}>{g.keeper.path}</span>
                    <span className="shrink-0 font-mono text-metadata text-foreground-subtle">{formatSizeDisplay(g.keeper.size)}</span>
                  </div>
                )}
                <div className="space-y-1">
                  {g.candidates.map((c) => {
                    const live = recoveryStatus[c.path];
                    const lastEv = lastEventFor(c.path);
                    const displayState = lastEv && (lastEv.status === "RESTORED" || lastEv.status === "ALREADY_RESTORED") ? lastEv.status : live?.state;
                    const selectable = c.result === "MOVED" && live?.state === "AVAILABLE" && displayState !== "RESTORED";
                    const reason = live?.reason || lastEv?.reason || null;
                    return (
                      <div key={c.path} className="flex items-center gap-2 rounded px-2 py-1 text-caption">
                        <input
                          type="checkbox"
                          checked={selection.has(c.path)}
                          disabled={!selectable || restoring}
                          onChange={() => toggle(c.path)}
                          className="size-3.5 rounded border-border-subtle text-accent disabled:opacity-30"
                          aria-label={`Select ${c.name}`}
                        />
                        <StatusBadge status={c.result === "MOVED" ? "success" : "error"} label={c.result} />
                        {displayState && <StatusBadge status={recoveryTone(displayState)} label={recoveryLabel(displayState)} />}
                        <span className="min-w-0 flex-1 truncate font-mono text-foreground-muted" title={c.path}>{c.path}</span>
                        <span className="shrink-0 font-mono text-metadata text-foreground-subtle">{formatSizeDisplay(c.size)}</span>
                        {c.sha256 && <span className="shrink-0 font-mono text-metadata text-foreground-subtle" title={c.sha256}>sha256 {c.sha256.slice(0, 10)}…</span>}
                        {reason && <span className="max-w-[220px] truncate font-mono text-metadata text-warning" title={reason}>{reason}</span>}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          {/* ─── Multi-select controls ─── */}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" onClick={selectEligible} disabled={eligiblePaths.length === 0}>
              <Check size={14} /> Select eligible
            </Button>
            <Button variant="ghost" size="sm" onClick={clearSelection} disabled={selection.size === 0}>
              <X size={14} /> Clear selection
            </Button>
            <span className="ml-auto font-mono text-caption text-foreground-muted">
              {selection.size} selected · {formatSizeDisplay(selectionSize)}
            </span>
            <Button variant="primary" size="sm" onClick={() => setConfirmOpen(true)} disabled={selection.size === 0 || restoring}>
              {restoring ? "Restoring…" : "Restore selected files"}
            </Button>
          </div>

          {/* ─── Recovery events (append-only) ─── */}
          <div className="mt-4 rounded-lg border border-border-subtle bg-surface p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-body font-semibold text-foreground">Recovery Events</span>
              <span className="font-mono text-caption text-foreground-muted">{(entry.recoveryEvents || []).length} attempt{(entry.recoveryEvents || []).length === 1 ? "" : "s"}</span>
            </div>
            {(entry.recoveryEvents || []).length === 0 ? (
              <p className="text-caption text-foreground-muted">No recovery attempts recorded for this operation yet.</p>
            ) : (
              <div className="space-y-2">
                {(entry.recoveryEvents || []).map((ev, i) => (
                  <div key={i} className="flex flex-wrap items-center gap-2 rounded-md border border-border-subtle bg-surface-secondary px-2 py-1.5 text-caption">
                    <StatusBadge status={recoveryTone(ev.status)} label={recoveryLabel(ev.status)} />
                    <span className="font-mono text-metadata text-foreground-muted">{formatDate(ev.timestamp)}</span>
                    <span className="min-w-0 flex-1 truncate font-mono text-foreground-muted" title={ev.candidatePath}>{ev.candidatePath}</span>
                    {ev.sha256verified === true && <span className="shrink-0 font-mono text-metadata text-success">sha256 verified</span>}
                    {ev.reason && <span className="max-w-[240px] truncate font-mono text-metadata text-foreground-subtle" title={ev.reason}>{ev.reason}</span>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </Section>
      ) : (
        <>
          {/* ─── Summary metrics ─── */}
          <Section title="Summary" tooltip="Derived from persisted cleanup and recovery history.">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              <MetricTile label="Cleanup operations" value={totals.operations} />
              <MetricTile label="Moved files" value={totals.moved} />
              <MetricTile label="Restored" value={totals.restored} tone="accent" />
              <MetricTile label="Remaining" value={totals.remaining} />
              <MetricTile label="Blocked / Failed" value={totals.blockedFailed} />
            </div>
          </Section>

          {/* ─── Filters ─── */}
          <Section title="Operations" tooltip="Filter cleanup operations by their derived recovery state.">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              {([["all", "All"], ["recoverable", "Recoverable"], ["restored", "Restored"], ["partial", "Partial"], ["blocked", "Blocked / Failed"]] as [Filter, string][]).map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => setFilter(key)}
                  className={`rounded-full border px-3 py-1 text-caption transition-colors ${filter === key ? "border-accent/50 bg-accent-subtle text-accent" : "border-border-subtle text-foreground-muted hover:text-foreground"}`}
                >
                  {label}
                </button>
              ))}
            </div>

            {loading ? (
              <div className="flex items-center gap-2 py-6 text-caption text-foreground-muted"><Spinner /> Loading recovery history…</div>
            ) : filtered.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-10 text-center">
                <Search size={28} className="text-foreground-muted/40" />
                <p className="text-body font-semibold text-foreground">No cleanup operations recorded</p>
                <p className="text-caption text-foreground-muted">Run a duplicate cleanup to leave a persistent, recoverable record here.</p>
              </div>
            ) : (
              <div className="space-y-3">
                {filtered.map((h) => {
                  const st = opState(h);
                  const r = h.recovery;
                  return (
                    <div key={h.id} className="rounded-lg border border-border-subtle bg-surface p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <StatusBadge status={opStateTone(st)} label={opStateLabel(st)} />
                          <span className="font-mono text-caption text-foreground-muted">{formatDate(h.timestamp)}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-metadata text-foreground-subtle">{h.id.slice(0, 18)}…</span>
                          <Button variant="ghost" size="sm" onClick={() => void openEntry(h.id)}>View</Button>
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

      {/* ─── Multi-restore confirmation (explicit) ─── */}
      <Dialog open={confirmOpen} onOpenChange={(o) => { if (!o) setConfirmOpen(false); }}>
        <DialogContent className="sm:max-w-lg bg-surface text-foreground border-border-subtle">
          <DialogHeader>
            <DialogTitle>Restore selected files?</DialogTitle>
            <DialogDescription className="text-foreground-muted">
              ArchiveMaster will restore these files to their original locations. Existing files will never be overwritten. Files that cannot be verified safely will remain untouched.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[50vh] overflow-y-auto space-y-1 pr-1 text-caption" style={{ scrollbarWidth: "thin" }}>
            <div className="flex gap-2"><span className="shrink-0 w-32 font-semibold text-foreground-muted">Files</span><span className="font-mono text-foreground">{selection.size}</span></div>
            <div className="flex gap-2"><span className="shrink-0 w-32 font-semibold text-foreground-muted">Total size</span><span className="font-mono text-foreground">{formatSizeDisplay(selectionSize)}</span></div>
            <div className="flex gap-2"><span className="shrink-0 w-32 font-semibold text-foreground-muted">Operation</span><span className="font-mono text-foreground-muted">{entry?.id}</span></div>
            <div className="flex gap-2"><span className="shrink-0 w-32 font-semibold text-foreground-muted">Recovery source</span><span className="font-mono text-foreground-muted">Windows Recycle Bin</span></div>
            <div className="mt-2 rounded-md border border-border-subtle bg-surface-secondary p-2">
              <div className="mb-1 font-medium text-foreground-muted">Original destinations:</div>
              {[...selection].map((p) => (
                <div key={p} className="truncate font-mono text-foreground-muted" title={p}>{p}</div>
              ))}
            </div>
            <p className="pt-1 text-caption text-foreground-muted">
              SHA-256 verification required · No overwrite · Keeper protected · Conflicts are never replaced.
            </p>
          </div>
          <DialogFooter>
            <span className="mr-auto text-caption text-foreground-muted">Cancelling changes nothing.</span>
            <button
              onClick={() => setConfirmOpen(false)}
              disabled={restoring}
              className="px-3 py-1.5 rounded-md border border-border-subtle bg-surface-secondary text-foreground-muted hover:text-foreground transition-colors text-caption"
            >
              Cancel
            </button>
            <button
              onClick={() => void runMultiRestore()}
              disabled={restoring || selection.size === 0}
              className="px-3 py-1.5 rounded-md border border-success/40 bg-success-subtle text-success hover:bg-success/20 disabled:opacity-30 transition-colors text-caption"
            >
              {restoring ? "Restoring…" : "Restore Selected Files"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ─── Clear history confirmation (audit records only) ─── */}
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
            <button onClick={() => setClearConfirm(false)} className="px-3 py-1.5 rounded-md border border-border-subtle bg-surface-secondary text-foreground-muted hover:text-foreground transition-colors text-caption">Cancel</button>
            <button onClick={() => void clearHistory()} className="px-3 py-1.5 rounded-md border border-error/40 bg-error-subtle text-error hover:bg-error/20 transition-colors text-caption">Clear History</button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}