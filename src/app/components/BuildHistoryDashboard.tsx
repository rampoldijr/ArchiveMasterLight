// 14.10 — Build History Dashboard (observational read-model UI & Lifecycle tracking)
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  History as HistoryIcon, Search, ChevronRight, FolderOpen, FileText,
  Check, AlertTriangle, Trash2, CheckCircle2, XCircle, Clock, Database,
} from "lucide-react";
import type { BuildHistoryEntryRecord } from "../../types/electron";
import { t, type LanguageCode } from "../i18n";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "./ui/dialog";

type SortKey = "date" | "project" | "status" | "files";
type Filter = "All" | "Completed" | "In Progress" | "Interrupted" | "Failed" | "Resumed" | "Verified" | "Issues" | "Unavailable";

const FILTERS: Filter[] = ["All", "Completed", "In Progress", "Interrupted", "Failed", "Resumed", "Verified", "Issues", "Unavailable"];

const STATUS_STYLE: Record<string, string> = {
  Completed: "text-success",
  Verified: "text-success",
  Interrupted: "text-warning",
  "In Progress": "text-info",
  Failed: "text-error",
  Issues: "text-error",
  "Invalid report": "text-foreground-muted",
  Unavailable: "text-foreground-muted/60",
};

const fmt = (n: number | null | undefined) => (typeof n === "number" ? n.toLocaleString() : "—");
const dash = (v: string | null | undefined) => (v && v.length > 0 ? v : "—");

interface Props {
  roots: string[];
  language?: LanguageCode;
  onAddRoot: (dir: string) => void;
  onRemoveRoot: (dir: string) => void;
  onOpenProject: (archivePath: string) => void;
  onOpenPath: (p: string) => void;
  liveBuild?: { projectName?: string; percent?: number; filesCopied?: number; totalFiles?: number; currentDisc?: string } | null;
}

export default function BuildHistoryDashboard({
  roots,
  language = "en",
  onAddRoot,
  onRemoveRoot,
  onOpenProject,
  onOpenPath,
  liveBuild,
}: Props) {
  const [entries, setEntries] = useState<BuildHistoryEntryRecord[] | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("All");
  const [sortKey, setSortKey] = useState<SortKey>("date");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [recordToDelete, setRecordToDelete] = useState<BuildHistoryEntryRecord | null>(null);

  const load = async () => {
    if (!window.archiveMaster?.listBuildHistory) { setEntries([]); return; }
    const res = await window.archiveMaster.listBuildHistory(roots);
    setEntries(res.entries ?? []);
  };

  useEffect(() => { void load(); /* eslint-disable-line react-hooks/exhaustive-deps */ }, [roots]);

  const stats = useMemo(() => {
    if (!entries) return { total: 0, completed: 0, issues: 0, verified: 0, inProgress: 0, filesArchived: 0 };
    let completed = 0;
    let issues = 0;
    let verified = 0;
    let inProgress = 0;
    let filesArchived = 0;

    for (const e of entries) {
      if (e.status === "Completed") completed++;
      if (e.status === "In Progress") inProgress++;
      if (e.status === "Failed" || e.status === "Issues" || e.verified === "ISSUES" || e.errorCount > 0) issues++;
      if (e.verified === "HEALTHY") verified++;
      if (typeof e.filesCopied === "number") filesArchived += e.filesCopied;
    }
    return {
      total: entries.length,
      completed,
      issues,
      verified,
      inProgress,
      filesArchived,
    };
  }, [entries]);

  const visible = useMemo(() => {
    if (!entries) return [];
    let list = entries;
    const q = query.trim().toLowerCase();
    if (q) {
      list = list.filter((e) => [
        e.projectName, e.folderName, e.destination, e.buildId, e.projectId,
        ...(e.sourceFolders ?? []),
      ].filter(Boolean).join("\n").toLowerCase().includes(q));
    }
    if (filter !== "All") {
      list = list.filter((e) => {
        switch (filter) {
          case "Resumed": return e.resumed;
          case "Verified": return e.verified === "HEALTHY";
          case "Issues": return e.verified === "ISSUES" || e.errorCount > 0 || e.status === "Failed";
          case "Unavailable": return !e.destinationExists || e.status === "Unavailable";
          default: return e.status === filter;
        }
      });
    }
    const mul = sortDir === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      const val = (e: BuildHistoryEntryRecord): string | number => {
        switch (sortKey) {
          case "project": return (e.projectName || e.folderName || "").toLowerCase();
          case "status": return e.status.toLowerCase();
          case "files": return e.filesCopied ?? e.totalFiles ?? -1;
          default: return new Date(e.generatedAt || 0).getTime() || 0;
        }
      };
      const va = val(a); const vb = val(b);
      if (typeof va === "number" && typeof vb === "number") return (va - vb) * mul;
      return String(va).localeCompare(String(vb)) * mul;
    });
  }, [entries, query, filter, sortKey, sortDir]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSortKey(key); setSortDir(key === "date" ? "desc" : "asc"); }
  };

  const addFolder = async () => {
    if (!window.archiveMaster?.openDirectoryDialog) return;
    const r = await window.archiveMaster.openDirectoryDialog();
    if (!r.canceled && r.path) onAddRoot(r.path);
  };

  const confirmRemoveRecord = async () => {
    if (!recordToDelete) return;
    const targetId = recordToDelete.historyId || recordToDelete.buildId || recordToDelete.folder;
    if (window.archiveMaster?.removeBuildHistoryRecord && targetId) {
      await window.archiveMaster.removeBuildHistoryRecord(targetId);
    }
    setRecordToDelete(null);
    await load();
  };

  const getFilterLabel = (f: Filter): string => {
    switch (f) {
      case "All": return t(language, "statusAll");
      case "Completed": return t(language, "statusCompleted");
      case "In Progress": return t(language, "statusInProgress");
      case "Interrupted": return t(language, "statusInterrupted");
      case "Failed": return t(language, "statusFailed");
      case "Resumed": return t(language, "resumed");
      case "Verified": return t(language, "statusVerified");
      case "Issues": return t(language, "statusIssues");
      case "Unavailable": return t(language, "statusUnavailable");
    }
  };

  return (
    <div className="max-w-[1100px] mx-auto py-8 px-6 space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <h1 className="text-page-title font-semibold flex items-center gap-2">
          <HistoryIcon size={18} className="text-accent" /> {t(language, "buildHistory")}
        </h1>
        <button
          onClick={() => { void load(); }}
          className="px-3.5 py-1.5 text-caption rounded-lg border border-border-subtle text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors font-medium"
        >
          {t(language, "refresh")}
        </button>
      </div>

      {/* Metric Cards Banner */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <div className="bg-surface border border-border-subtle rounded-xl p-3.5 flex flex-col justify-between shadow-xs">
          <div className="flex items-center justify-between text-caption font-mono uppercase tracking-wider text-foreground-muted">
            <span>{t(language, "totalArchives")}</span>
            <Database size={14} className="text-accent" />
          </div>
          <div className="text-2xl font-semibold mt-2 text-foreground">{stats.total}</div>
        </div>
        <div className="bg-surface border border-border-subtle rounded-xl p-3.5 flex flex-col justify-between shadow-xs">
          <div className="flex items-center justify-between text-caption font-mono uppercase tracking-wider text-foreground-muted">
            <span>{t(language, "statusCompleted")}</span>
            <CheckCircle2 size={14} className="text-success" />
          </div>
          <div className="text-2xl font-semibold mt-2 text-success">{stats.completed}</div>
        </div>
        <div className="bg-surface border border-border-subtle rounded-xl p-3.5 flex flex-col justify-between shadow-xs">
          <div className="flex items-center justify-between text-caption font-mono uppercase tracking-wider text-foreground-muted">
            <span>{t(language, "statusVerified")}</span>
            <Check size={14} className="text-accent" />
          </div>
          <div className="text-2xl font-semibold mt-2 text-accent">{stats.verified}</div>
        </div>
        <div className="bg-surface border border-border-subtle rounded-xl p-3.5 flex flex-col justify-between shadow-xs">
          <div className="flex items-center justify-between text-caption font-mono uppercase tracking-wider text-foreground-muted">
            <span>{t(language, "statusIssues")}</span>
            <XCircle size={14} className={stats.issues > 0 ? "text-error" : "text-foreground-muted"} />
          </div>
          <div className={`text-2xl font-semibold mt-2 ${stats.issues > 0 ? "text-error" : "text-foreground-muted"}`}>
            {stats.issues}
          </div>
        </div>
        <div className="bg-surface border border-border-subtle rounded-xl p-3.5 flex flex-col justify-between shadow-xs">
          <div className="flex items-center justify-between text-caption font-mono uppercase tracking-wider text-foreground-muted">
            <span>{t(language, "filesArchived")}</span>
            <Clock size={14} className="text-foreground-muted" />
          </div>
          <div className="text-2xl font-semibold mt-2 text-foreground">{fmt(stats.filesArchived)}</div>
        </div>
      </div>

      {liveBuild && (
        <div className="bg-info-subtle border border-info/20 rounded-xl px-4 py-3 flex items-center gap-3 text-body">
          <span className="text-info font-medium flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-info animate-pulse" />
            {t(language, "statusInProgress")}
          </span>
          <span className="text-foreground-muted font-mono text-caption truncate">
            {liveBuild.projectName ?? "Build"} · {liveBuild.percent ?? 0}% · {liveBuild.filesCopied ?? 0}/{liveBuild.totalFiles ?? "?"} files{liveBuild.currentDisc ? ` · ${liveBuild.currentDisc}` : ""}
          </span>
        </div>
      )}

      {/* Watched folders management */}
      <div className="bg-surface border border-border-subtle rounded-xl p-4 space-y-3 shadow-xs">
        <div className="flex items-center justify-between">
          <div className="text-caption font-mono uppercase tracking-wider text-foreground-muted">{t(language, "watchedFolders")}</div>
          <button
            onClick={() => { void addFolder(); }}
            className="px-2.5 py-1 text-caption rounded-lg border border-border-subtle text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors inline-flex items-center gap-1"
          >
            + {t(language, "addFolder")}
          </button>
        </div>
        {roots.length === 0 && (
          <div className="text-caption text-foreground-muted">
            {t(language, "noBuildHistoryDescription")}
          </div>
        )}
        <div className="space-y-1.5">
          {roots.map((r) => (
            <div key={r} className="flex items-center gap-2 text-caption font-mono text-foreground-muted bg-surface-secondary rounded-lg px-3 py-2">
              <FolderOpen size={14} className="text-accent shrink-0" />
              <span className="truncate flex-1 text-foreground">{r}</span>
              <button
                onClick={() => onRemoveRoot(r)}
                className="hover:text-error transition-colors p-1 rounded hover:bg-surface"
                title="Stop watching (does not delete data)"
                aria-label={`Remove watched folder ${r}`}
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Search + Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-64">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-foreground-muted" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t(language, "searchHistoryPlaceholder")}
            className="w-full bg-surface border border-border-subtle rounded-xl pl-9 pr-3 py-2 text-body focus:outline-none focus:border-accent"
          />
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          {FILTERS.map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`px-3 py-1.5 text-caption rounded-full border transition-colors ${filter === f ? "border-accent/40 bg-accent-subtle text-accent font-medium" : "border-border-subtle text-foreground-muted hover:text-foreground hover:bg-surface-hover"}`}
            >
              {getFilterLabel(f)}
            </button>
          ))}
        </div>
      </div>

      {/* Empty States */}
      {entries !== null && entries.length === 0 && (
        <div className="text-center py-16 space-y-3 bg-surface border border-border-subtle rounded-xl">
          <HistoryIcon size={36} className="mx-auto text-foreground-muted/30" />
          <div className="text-body font-medium text-foreground">{t(language, "noBuildHistoryYet")}</div>
          <div className="text-caption text-foreground-muted max-w-md mx-auto">{t(language, "noBuildHistoryDescription")}</div>
        </div>
      )}
      {entries !== null && entries.length > 0 && visible.length === 0 && (
        <div className="text-center py-14 bg-surface border border-border-subtle rounded-xl text-body-secondary text-foreground-muted">
          {t(language, "noHistoryMatches")}
        </div>
      )}

      {/* Table list */}
      {visible.length > 0 && (
        <div className="bg-surface border border-border-subtle rounded-xl overflow-hidden shadow-xs">
          <table className="w-full text-body text-left border-collapse">
            <thead>
              <tr className="border-b border-border-subtle text-caption font-mono uppercase tracking-wider text-foreground-muted bg-surface-secondary/40">
                {([
                  ["Date", "date"], ["Project", "project"], ["Status", "status"], ["Files", "files"],
                  ["Discs", null], ["Verified", null], ["", null],
                ] as [string, SortKey | null][]).map(([label, key]) => (
                  <th
                    key={label}
                    className={`px-4 py-3 ${key ? "cursor-pointer select-none hover:text-foreground" : ""}`}
                    onClick={() => { if (key) toggleSort(key); }}
                  >
                    {label}{sortKey === key ? (sortDir === "asc" ? " ↑" : " ↓") : ""}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {visible.map((e) => {
                const statusStyle = STATUS_STYLE[e.status] ?? "text-foreground-muted";
                const rowKey = e.historyId || e.buildId || e.folder;
                const isOpen = expanded === rowKey;
                return (
                  <Fragment key={rowKey}>
                    <tr
                      data-history-row
                      onClick={() => setExpanded(isOpen ? null : rowKey)}
                      className={`cursor-pointer transition-colors ${isOpen ? "bg-surface-secondary/40" : "hover:bg-surface-hover"}`}
                    >
                      <td className="px-4 py-3 font-mono text-caption whitespace-nowrap">
                        <div>{e.generatedAt ? new Date(e.generatedAt).toLocaleString() : "—"}</div>
                        {e.live && <span className="text-info text-xs font-semibold flex items-center gap-1 mt-0.5"><span className="w-1.5 h-1.5 rounded-full bg-info animate-pulse" /> {t(language, "live")}</span>}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium truncate max-w-64 text-foreground">{dash(e.projectName)}</div>
                        <div className="text-caption font-mono text-foreground-muted truncate max-w-64">{e.folderName || e.outputPath}</div>
                      </td>
                      <td className={`px-4 py-3 font-medium ${statusStyle}`}>
                        <div className="flex items-center gap-1.5">
                          {!e.destinationExists && (
                            <span className="inline-block px-1.5 py-0.5 rounded text-xs bg-error/10 text-error font-mono">
                              {t(language, "destinationUnavailable")}
                            </span>
                          )}
                          {e.destinationExists && <span>{e.status}</span>}
                          {e.resumed && e.status !== "In Progress" && (
                            <span className="text-caption font-mono text-warning/80">({t(language, "resumed")})</span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-caption">{fmt(e.filesCopied)}{e.totalFiles != null ? ` / ${fmt(e.totalFiles)}` : ""}</td>
                      <td className="px-4 py-3 font-mono text-caption">{e.discCount ?? "—"}</td>
                      <td className="px-4 py-3">
                        {e.verified === "HEALTHY" && <span className="inline-flex items-center gap-1 text-success text-caption font-medium"><Check size={13} /> {t(language, "healthy")}</span>}
                        {e.verified === "ISSUES" && <span className="inline-flex items-center gap-1 text-error text-caption font-medium"><AlertTriangle size={13} /> {t(language, "statusIssues")}</span>}
                        {e.verified === null && <span className="text-foreground-muted text-caption">{t(language, "notVerified")}</span>}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <ChevronRight size={15} className={`inline text-foreground-muted transition-transform ${isOpen ? "rotate-90" : ""}`} />
                      </td>
                    </tr>
                    {isOpen && (
                      <tr key={rowKey + "-details"} className="bg-surface-secondary/20 border-t border-border-subtle">
                        <td colSpan={7} className="px-6 py-5">
                          <DetailsGrid
                            e={e}
                            language={language}
                            onOpenProject={onOpenProject}
                            onOpenPath={onOpenPath}
                            onDeleteRecord={(rec) => setRecordToDelete(rec)}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Non-Destructive Delete Confirmation Modal */}
      <Dialog open={!!recordToDelete} onOpenChange={(open) => { if (!open) setRecordToDelete(null); }}>
        <DialogContent className="sm:max-w-md bg-surface text-foreground border-border-subtle">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-foreground">
              <Trash2 size={18} className="text-error" />
              {t(language, "removeHistoryConfirmTitle")}
            </DialogTitle>
            <DialogDescription className="text-foreground-muted pt-2 text-body">
              {t(language, "removeHistoryConfirmDesc")}
            </DialogDescription>
          </DialogHeader>
          <div className="bg-surface-secondary rounded-lg p-3 text-caption font-mono space-y-1 text-foreground-muted my-2">
            <div><strong className="text-foreground">Project:</strong> {recordToDelete?.projectName || "—"}</div>
            <div><strong className="text-foreground">Build ID:</strong> {recordToDelete?.buildId || "—"}</div>
            <div><strong className="text-foreground">Destination:</strong> {recordToDelete?.outputPath || "—"}</div>
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <button
              onClick={() => setRecordToDelete(null)}
              className="px-4 py-2 rounded-lg border border-border-subtle text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors text-caption font-medium"
            >
              {t(language, "cancel")}
            </button>
            <button
              onClick={() => { void confirmRemoveRecord(); }}
              className="px-4 py-2 rounded-lg bg-error hover:bg-error/90 text-white font-medium text-caption transition-colors ml-2"
            >
              {t(language, "removeHistoryRecord")}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function DetailsGrid({
  e,
  language,
  onOpenProject,
  onOpenPath,
  onDeleteRecord,
}: {
  e: BuildHistoryEntryRecord;
  language: LanguageCode;
  onOpenProject: (p: string) => void;
  onOpenPath: (p: string) => void;
  onDeleteRecord: (e: BuildHistoryEntryRecord) => void;
}) {
  const Row = ({ label, value }: { label: string; value: ReactNode }) => (
    <div>
      <div className="text-caption font-mono uppercase tracking-wider text-foreground-muted">{label}</div>
      <div className="text-caption mt-0.5 break-all text-foreground">{value}</div>
    </div>
  );
  const ver = e.verificationSummary;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-x-6 gap-y-3">
        <Row label="Project Name" value={dash(e.projectName)} />
        <Row label="Project ID" value={<span className="font-mono">{dash(e.projectId)}</span>} />
        <Row label="Build ID" value={<span className="font-mono">{dash(e.buildId)}</span>} />
        <Row label="Status" value={<span className={STATUS_STYLE[e.status]}>{e.status}{e.resumed ? ` · ${t(language, "resumed")}` : ""}</span>} />
        <Row label="Start" value={dash(e.startedAt)} />
        <Row label="End / Generated" value={dash(e.generatedAt)} />
        <Row label="Files Copied" value={`${fmt(e.filesCopied)}${e.stateFilesCopied != null && e.interrupted ? ` (${e.stateFilesCopied} copied before interruption)` : ""}`} />
        <Row label="Total Files" value={fmt(e.totalFiles)} />
        <Row label="Source" value={(e.sourceFolders && e.sourceFolders.length > 0)
          ? <span className="font-mono">{e.sourceFolders.join("; ")}</span>
          : <span className="text-foreground-muted/60">—</span>} />
        <Row label="Destination" value={<span className="font-mono">{e.outputPath}</span>} />
        <Row label="DISCs" value={`${e.discCount ?? "—"}${e.discLabels.length ? ` (${e.discLabels.join(", ")})` : ""}`} />
        <Row label="Thumbnails" value={e.thumbnailsEnabled === null ? "—" : `${e.thumbnailsEnabled ? "Enabled" : "Disabled"}${e.thumbnailQuality != null ? ` · Q${e.thumbnailQuality}` : ""}${e.thumbnailCount != null ? ` · ${fmt(e.thumbnailCount)}` : ""}`} />
        <Row label="Duplicate Detection" value={e.duplicatesEnabled === null ? "—" : (e.duplicatesEnabled ? "Enabled" : "Disabled")} />
        <Row label="Errors" value={e.errorCount > 0 ? <span className="text-error">{e.errorCount}</span> : "0"} />
        <Row label="Report" value={<span className="font-mono">{dash(e.reportFile)}</span>} />
      </div>

      {ver && (
        <div className="border-t border-border-subtle pt-3">
          <div className="text-caption font-mono uppercase tracking-wider text-foreground-muted mb-2">
            Last verification{ver.mode ? ` (${ver.mode})` : ""}{ver.timestamp ? ` · ${new Date(ver.timestamp).toLocaleString()}` : ""}
          </div>
          <div className="grid grid-cols-5 gap-3 text-center">
            {([["Status", e.verificationStatus ?? "—"], ["Missing", ver.missingFiles], ["Unexpected", ver.unexpectedFiles], ["Temporary", ver.temporaryFiles], ["Hash Mismatch", ver.hashMismatches]] as [string, string | number | null][]).map(([l, v]) => (
              <div key={l} className="bg-surface-secondary border border-border-subtle rounded-lg py-1.5">
                <div className="text-caption font-mono uppercase tracking-wider text-foreground-muted">{l}</div>
                <div className={`text-caption font-mono ${String(v) === "ISSUES" ? "text-error" : String(v) === "HEALTHY" ? "text-success" : ""}`}>{String(v)}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {e.errors.length > 0 && (
        <details className="border border-border-subtle rounded-lg px-3 py-2 bg-surface-secondary/30">
          <summary className="cursor-pointer text-caption text-foreground-muted select-none font-medium">Errors ({e.errors.length})</summary>
          <div className="mt-2 space-y-0.5 max-h-40 overflow-y-auto">
            {e.errors.map((err: { file: string; error: string }, i: number) => (
              <div key={i} className="text-caption font-mono text-error/80 truncate" title={`${err.file}: ${err.error}`}>{err.file} — {err.error}</div>
            ))}
          </div>
        </details>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border-subtle">
        <div className="flex flex-wrap gap-2">
          {e.reportFile && e.destinationExists && (
            <button
              onClick={() => onOpenPath(e.outputPath + '\\' + e.reportFile)}
              className="px-3 py-1.5 text-caption rounded-lg border border-border-subtle text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors inline-flex items-center gap-1.5"
            >
              <FileText size={13} /> {t(language, "openReport")}
            </button>
          )}
          {e.projectPathExists && e.projectPath && (
            <button
              onClick={() => onOpenProject(e.projectPath!)}
              className="px-3 py-1.5 text-caption rounded-lg bg-accent/10 border border-accent/30 text-accent hover:bg-accent/20 transition-colors inline-flex items-center gap-1.5 font-medium"
            >
              {t(language, "openProject")}
            </button>
          )}
          {e.destinationExists ? (
            <button
              onClick={() => onOpenPath(e.outputPath)}
              className="px-3 py-1.5 text-caption rounded-lg border border-border-subtle text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors inline-flex items-center gap-1.5"
            >
              <FolderOpen size={13} /> {t(language, "openArchiveFolder")}
            </button>
          ) : (
            <span className="px-3 py-1.5 text-caption rounded-lg border border-border-subtle text-foreground-muted/60 inline-flex items-center gap-1.5 cursor-not-allowed">
              {t(language, "destinationUnavailable")}
            </span>
          )}
        </div>

        <button
          onClick={() => onDeleteRecord(e)}
          className="px-3 py-1.5 text-caption rounded-lg border border-error/30 text-error hover:bg-error/10 transition-colors inline-flex items-center gap-1.5 font-medium"
          title="Remove metadata record from history (does not delete archive files)"
        >
          <Trash2 size={13} /> {t(language, "removeHistoryRecord")}
        </button>
      </div>
    </div>
  );
}

