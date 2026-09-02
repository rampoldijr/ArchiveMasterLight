// 14.10 — Build History Dashboard (observational read-model UI)
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  History as HistoryIcon, Search, ChevronRight, FolderOpen, FileText,
  Check, AlertTriangle,
} from "lucide-react";
import type { BuildHistoryEntryRecord } from "../../types/electron";

type SortKey = "date" | "project" | "status" | "files";
type Filter = "All" | "Completed" | "Interrupted" | "Failed" | "Resumed" | "Verified" | "Issues";

const FILTERS: Filter[] = ["All", "Completed", "Interrupted", "Failed", "Resumed", "Verified", "Issues"];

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
  onAddRoot: (dir: string) => void;
  onRemoveRoot: (dir: string) => void;
  onOpenProject: (archivePath: string) => void;
  onOpenPath: (p: string) => void;
  liveBuild?: { projectName?: string; percent?: number; filesCopied?: number; totalFiles?: number; currentDisc?: string } | null;
}

export default function BuildHistoryDashboard({ roots, onAddRoot, onRemoveRoot, onOpenProject, onOpenPath, liveBuild }: Props) {
  const [entries, setEntries] = useState<BuildHistoryEntryRecord[] | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("All");
  const [sortKey, setSortKey] = useState<SortKey>("date");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [expanded, setExpanded] = useState<string | null>(null);

  const load = async () => {
    if (!window.archiveMaster?.listBuildHistory) { setEntries([]); return; }
    const res = await window.archiveMaster.listBuildHistory(roots);
    setEntries(res.entries ?? []);
  };

  useEffect(() => { void load(); /* eslint-disable-line react-hooks/exhaustive-deps */ }, [roots]);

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

  return (
    <div className="max-w-[1100px] mx-auto py-8 px-6 space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-page-title font-semibold flex items-center gap-2"><HistoryIcon size={17} className="text-accent" /> Build History</h1>
        <button onClick={() => { void load(); }} className="px-3 py-1.5 text-caption rounded-lg border border-border-subtle text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors">Refresh</button>
      </div>

      {liveBuild && (
        <div className="bg-info-subtle border border-info/20 rounded-lg px-4 py-3 flex items-center gap-3 text-body">
          <span className="text-info font-medium">In Progress</span>
          <span className="text-foreground-muted font-mono text-caption truncate">
            {liveBuild.projectName ?? "Build"} · {liveBuild.percent ?? 0}% · {liveBuild.filesCopied ?? 0}/{liveBuild.totalFiles ?? "?"} files{liveBuild.currentDisc ? ` · ${liveBuild.currentDisc}` : ""}
          </span>
        </div>
      )}

      {/* history roots management */}
      <div className="bg-surface border border-border-subtle rounded-lg p-4 space-y-2">
        <div className="text-caption font-mono uppercase tracking-wider text-foreground-muted mb-1">Watched folders</div>
        {roots.length === 0 && <div className="text-caption text-foreground-muted">Add a folder that contains your archive build outputs.</div>}
        <div className="space-y-1">
          {roots.map((r) => (
            <div key={r} className="flex items-center gap-2 text-caption font-mono text-foreground-muted bg-surface-secondary rounded-md px-2.5 py-1.5">
              <span className="truncate flex-1">{r}</span>
              <button onClick={() => onRemoveRoot(r)} className="hover:text-error transition-colors p-0.5 rounded" title="Stop watching (does not delete data)">✕</button>
            </div>
          ))}
        </div>
        <button onClick={() => { void addFolder(); }} className="px-3 py-1.5 text-caption rounded-lg border border-border-subtle text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors">+ Add folder</button>
      </div>

      {/* search + filters */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-64">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-foreground-muted" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by project, destination, source or build id…"
            className="w-full bg-surface border border-border-subtle rounded-lg pl-9 pr-3 py-2 text-body"
          />
        </div>
        <div className="flex items-center gap-1 flex-wrap">
          {FILTERS.map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`px-2.5 py-1 text-caption rounded-full border transition-colors ${filter === f ? "border-accent/40 bg-accent-subtle text-accent" : "border-border-subtle text-foreground-muted hover:text-foreground"}`}
            >{f}</button>
          ))}
        </div>
      </div>

      {/* empty states */}
      {entries !== null && entries.length === 0 && (
        <div className="text-center py-16 space-y-3">
          <HistoryIcon size={32} className="mx-auto text-foreground-muted/30" />
          <div className="text-body text-foreground">No build history yet.</div>
          <div className="text-caption text-foreground-muted max-w-md mx-auto">History appears here after ArchiveMaster builds an archive in one of the watched folders.</div>
        </div>
      )}
      {entries !== null && entries.length > 0 && visible.length === 0 && (
        <div className="text-center py-14 text-body-secondary text-foreground-muted">No entries match the current search/filters.</div>
      )}

      {/* list */}
      {visible.length > 0 && (
        <div className="bg-surface border border-border-subtle rounded-lg overflow-hidden">
          <table className="w-full text-body">
            <thead>
              <tr className="border-b border-border-subtle text-caption font-mono uppercase tracking-wider text-foreground-muted">
                {([
                  ["Date", "date"], ["Project", "project"], ["Status", "status"], ["Files", "files"],
                  ["Discs", null], ["Resumed", null], ["Verified", null], ["Duration", null], ["", null],
                ] as [string, SortKey | null][]).map(([label, key]) => (
                  <th key={label} className={`px-3 py-2.5 text-left ${key ? "cursor-pointer select-none hover:text-foreground" : ""}`}
                    onClick={() => { if (key) toggleSort(key); }}>
                    {label}{sortKey === key ? (sortDir === "asc" ? " ↑" : " ↓") : ""}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((e) => {
                const dur = e.generatedAt ? "—" : "—";
                const statusStyle = STATUS_STYLE[e.status] ?? "text-foreground-muted";
                const rowKey = e.folder;
                const isOpen = expanded === rowKey;
                return (
                  <Fragment key={rowKey}>
                    <tr key={rowKey} data-history-row
                      onClick={() => setExpanded(isOpen ? null : rowKey)}
                      className={`border-t border-border-subtle cursor-pointer transition-colors ${isOpen ? "bg-surface-secondary/30" : "hover:bg-surface-hover"}`}>
                      <td className="px-3 py-2.5 font-mono text-caption whitespace-nowrap">
                        {e.generatedAt ? new Date(e.generatedAt).toLocaleString() : "—"}
                        {e.live && <span className="ml-2 text-info">● live</span>}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-medium truncate max-w-56">{dash(e.projectName)}</div>
                        <div className="text-caption font-mono text-foreground-muted truncate max-w-56">{e.folderName}</div>
                      </td>
                      <td className={`px-3 py-2.5 font-medium ${statusStyle}`}>
                        {e.status}
                        {e.resumed && e.status !== "In Progress" && <span className="ml-1.5 text-caption font-mono text-warning/80">(resumed)</span>}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-caption">{fmt(e.filesCopied)}{e.totalFiles != null ? ` / ${fmt(e.totalFiles)}` : ""}</td>
                      <td className="px-3 py-2.5 font-mono text-caption">{e.discCount ?? "—"}</td>
                      <td className="px-3 py-2.5 font-mono text-caption">{e.resumed ? "Yes" : "No"}</td>
                      <td className="px-3 py-2.5">
                        {e.verified === "HEALTHY" && <span className="inline-flex items-center gap-1 text-success text-caption"><Check size={12} /> Healthy</span>}
                        {e.verified === "ISSUES" && <span className="inline-flex items-center gap-1 text-error text-caption"><AlertTriangle size={12} /> Issues</span>}
                        {e.verified === null && <span className="text-foreground-muted text-caption">Not verified</span>}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-caption text-foreground-muted">{dur}</td>
                      <td className="px-3 py-2.5 text-right"><ChevronRight size={13} className={`inline text-foreground-muted transition-transform ${isOpen ? "rotate-90" : ""}`} /></td>
                    </tr>
                    {isOpen && (
                      <tr key={rowKey + "-details"} className="border-t border-border-subtle bg-surface-secondary/10">
                        <td colSpan={9} className="px-6 py-4">
                          <DetailsGrid e={e} onOpenProject={onOpenProject} onOpenPath={onOpenPath} />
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
    </div>
  );
}

function DetailsGrid({ e, onOpenProject, onOpenPath }: { e: BuildHistoryEntryRecord; onOpenProject: (p: string) => void; onOpenPath: (p: string) => void }) {
  const Row = ({ label, value }: { label: string; value: ReactNode }) => (
    <div>
      <div className="text-caption font-mono uppercase tracking-wider text-foreground-muted">{label}</div>
      <div className="text-caption mt-0.5 break-all">{value}</div>
    </div>
  );
  const ver = e.verificationSummary;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-x-6 gap-y-3">
        <Row label="Project Name" value={dash(e.projectName)} />
        <Row label="Project ID" value={<span className="font-mono">{dash(e.projectId)}</span>} />
        <Row label="Build ID" value={<span className="font-mono">{dash(e.buildId)}</span>} />
        <Row label="Status" value={<span className={STATUS_STYLE[e.status]}>{e.status}{e.resumed ? " · resumed" : ""}</span>} />
        <Row label="Start" value={dash(e.startedAt)} />
        <Row label="End / Generated" value={dash(e.generatedAt)} />
        <Row label="Files Copied" value={`${fmt(e.filesCopied)}${e.stateFilesCopied != null && e.interrupted ? ` (${e.stateFilesCopied} copied before interruption)` : ""}`} />
        <Row label="Total Files" value={fmt(e.totalFiles)} />
        <Row label="Source" value={(e.sourceFolders && e.sourceFolders.length > 0)
          ? <span className="font-mono">{e.sourceFolders.join("; ")}</span>
          : <span className="text-foreground-muted/60">— (not recorded in this report)</span>} />
        <Row label="Destination" value={<span className="font-mono">{e.outputPath}</span>} />
        <Row label="DISCs" value={`${e.discCount ?? "—"}${e.discLabels.length ? ` (${e.discLabels.join(", ")})` : ""}`} />
        <Row label="Archive Size" value="—" />
        <Row label="Thumbnails" value={e.thumbnailsEnabled === null ? "—" : `${e.thumbnailsEnabled ? "Enabled" : "Disabled"}${e.thumbnailQuality != null ? ` · Q${e.thumbnailQuality}` : ""}${e.thumbnailCount != null ? ` · ${fmt(e.thumbnailCount)} generated` : ""}`} />
        <Row label="Duplicate Detection" value={e.duplicatesEnabled === null ? "—" : (e.duplicatesEnabled ? "Enabled" : "Disabled")} />
        <Row label="Errors" value={e.errorCount > 0 ? <span className="text-error">{e.errorCount}</span> : "0"} />
        <Row label="Report" value={<span className="font-mono">{dash(e.reportFile)}</span>} />
      </div>

      {ver && (
        <div className="border-t border-border-subtle pt-3">
          <div className="text-caption font-mono uppercase tracking-wider text-foreground-muted mb-2">Last verification{ver.mode ? ` (${ver.mode})` : ""}{ver.timestamp ? ` · ${new Date(ver.timestamp).toLocaleString()}` : ""}</div>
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
          <summary className="cursor-pointer text-caption text-foreground-muted select-none">Errors ({e.errors.length})</summary>
          <div className="mt-2 space-y-0.5 max-h-40 overflow-y-auto">
            {e.errors.map((err: { file: string; error: string }, i: number) => (
              <div key={i} className="text-caption font-mono text-error/80 truncate" title={`${err.file}: ${err.error}`}>{err.file} — {err.error}</div>
            ))}
          </div>
        </details>
      )}

      <div className="flex flex-wrap gap-2 pt-1">
        {e.reportFile && (
          <button onClick={() => onOpenPath(e.outputPath + '\\' + e.reportFile)}
            className="px-3 py-1.5 text-caption rounded-lg border border-border-subtle text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors inline-flex items-center gap-1.5">
            <FileText size={12} /> Open Report
          </button>
        )}
        {e.projectPathExists && e.projectPath && (
          <button onClick={() => onOpenProject(e.projectPath!)}
            className="px-3 py-1.5 text-caption rounded-lg bg-accent/10 border border-accent/30 text-accent hover:bg-accent/20 transition-colors inline-flex items-center gap-1.5">
            Open Project
          </button>
        )}
        {e.destinationExists ? (
          <button onClick={() => onOpenPath(e.outputPath)}
            className="px-3 py-1.5 text-caption rounded-lg border border-border-subtle text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors inline-flex items-center gap-1.5">
            <FolderOpen size={12} /> Open Archive Folder
          </button>
        ) : (
          <span className="px-3 py-1.5 text-caption rounded-lg border border-border-subtle text-foreground-muted/60 inline-flex items-center gap-1.5 cursor-not-allowed">
            Destination unavailable
          </span>
        )}
      </div>
    </div>
  );
}
