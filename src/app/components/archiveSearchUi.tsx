// MB52/53 — shared archive search UI primitives (Catalog Viewer + Global Search).
// READ-ONLY: these components never mutate files; opening goes through the
// validated main-process `index:open` path.
import { useMemo, useState } from "react";
import { Search, X, SlidersHorizontal, FolderOpen, Disc3, HardDrive, FileType2, FilterX } from "lucide-react";
import { Button } from "./ui/design";
import type { ArchiveSearchFilters, ArchiveSearchResult } from "../../types/electron";

export const TYPE_OPTIONS = [
  { value: "all", label: "All Files" },
  { value: "images", label: "Images" },
  { value: "videos", label: "Videos" },
  { value: "audio", label: "Audio" },
  { value: "documents", label: "Documents" },
  { value: "raw", label: "RAW" },
  { value: "archives", label: "Archives" },
  { value: "executables", label: "Executables / System" },
  { value: "other", label: "Other" },
];

export const STATUS_OPTIONS = [
  { value: "", label: "All" },
  { value: "connected", label: "Connected" },
  { value: "offline", label: "Offline" },
];

function labelCss() {
  return "block text-caption font-medium uppercase tracking-wide text-foreground-subtle mb-1";
}
function inputCss() {
  return "w-full bg-surface-secondary border border-border-subtle rounded-md px-2.5 py-1.5 text-body text-foreground font-mono placeholder:text-foreground-muted/50 focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent/20";
}

export function StatusCell({ status }: { status: string }) {
  if (status === "CONNECTED") {
    return <span className="inline-flex items-center gap-1.5 font-mono text-caption text-success"><span className="size-1.5 rounded-full bg-success" />CONNECTED</span>;
  }
  if (status === "OFFLINE" || status === "NOT CONNECTED") {
    return <span className="inline-flex items-center gap-1.5 font-mono text-caption text-warning"><span className="size-1.5 rounded-full bg-warning" />OFFLINE</span>;
  }
  return <span className="font-mono text-caption text-foreground-muted">{status || "—"}</span>;
}

export function typeLabel(t: string | null): string {
  switch (t) {
    case "image": return "Image";
    case "video": return "Video";
    case "audio": return "Audio";
    case "pdf": case "doc": case "sheet": return "Document";
    case "archive": return "Archive";
    case "executable": return "Executable";
    default: return t ? (t[0].toUpperCase() + t.slice(1)) : "—";
  }
}

interface SearchFilterPanelProps {
  filters: ArchiveSearchFilters;
  onChange: (f: ArchiveSearchFilters) => void;
  discs?: string[];
  media?: { mediaId: string; label: string }[];
  projects?: { name: string; value: string }[];
  showProject?: boolean;
}

export function SearchFilterPanel({ filters, onChange, discs = [], media = [], projects = [], showProject = false }: SearchFilterPanelProps) {
  const [open, setOpen] = useState(false);
  const set = (patch: Partial<ArchiveSearchFilters>) => onChange({ ...filters, ...patch });
  const activeCount =
    (filters.query ? 1 : 0) + (filters.folder ? 1 : 0) + (filters.extension ? 1 : 0) + (filters.type ? 1 : 0)
    + (filters.discLabel ? 1 : 0) + (filters.mediaId ? 1 : 0) + (filters.status ? 1 : 0)
    + (filters.createdFrom || filters.createdTo ? 1 : 0) + (filters.modifiedFrom || filters.modifiedTo ? 1 : 0)
    + (showProject && filters.projectName ? 1 : 0);

  return (
    <div className="rounded-lg border border-border-subtle bg-surface-secondary/30 p-3 space-y-3">
      <div className="flex items-center gap-2">
        <Search size={15} className="text-foreground-muted" />
        <input
          value={filters.query || ""}
          onChange={(e) => set({ query: e.target.value })}
          placeholder="Search by filename, folder or path…"
          className={inputCss()}
        />
        {filters.query && (
          <button onClick={() => set({ query: "" })} className="text-foreground-muted hover:text-foreground" aria-label="Clear search">
            <X size={14} />
          </button>
        )}
        <Button variant="outline" size="sm" onClick={() => setOpen(!open)}>
          <SlidersHorizontal size={13} />
          Filters{activeCount > 0 ? ` (${activeCount})` : ""}
        </Button>
        <Button variant="outline" size="sm" onClick={() => onChange({})}>
          <FilterX size={13} />
          Clear Filters
        </Button>
      </div>

      {open && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-1">
          {showProject && (
            <div>
              <label className={labelCss()}>Project</label>
              <select className={inputCss()} value={filters.projectName || ""} onChange={(e) => set({ projectName: e.target.value || undefined })}>
                <option value="">All Projects</option>
                {projects.map((p) => <option key={p.value} value={p.value}>{p.name}</option>)}
              </select>
            </div>
          )}
          <div>
            <label className={labelCss()}>Folder</label>
            <input className={inputCss()} placeholder="Photos/Italy" value={filters.folder || ""} onChange={(e) => set({ folder: e.target.value || undefined })} />
          </div>
          <div>
            <label className={labelCss()}>Extension</label>
            <input className={inputCss()} placeholder=".heic" value={filters.extension || ""} onChange={(e) => set({ extension: e.target.value || undefined })} />
          </div>
          <div>
            <label className={labelCss()}>Type</label>
            <select className={inputCss()} value={filters.type || "all"} onChange={(e) => set({ type: e.target.value === "all" ? undefined : e.target.value })}>
              {TYPE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCss()}>Disc</label>
            <select className={inputCss()} value={filters.discLabel || ""} onChange={(e) => set({ discLabel: e.target.value || undefined })}>
              <option value="">All Discs</option>
              {discs.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCss()}>Media</label>
            <select className={inputCss()} value={filters.mediaId || ""} onChange={(e) => set({ mediaId: e.target.value || undefined })}>
              <option value="">All Media</option>
              {media.map((m) => <option key={m.mediaId} value={m.mediaId}>{m.label}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCss()}>Status</label>
            <select className={inputCss()} value={filters.status || ""} onChange={(e) => set({ status: e.target.value || undefined })}>
              {STATUS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2 col-span-2 md:col-span-1">
            <div>
              <label className={labelCss()}>Created from</label>
              <input type="date" className={inputCss()} value={filters.createdFrom || ""} onChange={(e) => set({ createdFrom: e.target.value || undefined })} />
            </div>
            <div>
              <label className={labelCss()}>Created to</label>
              <input type="date" className={inputCss()} value={filters.createdTo || ""} onChange={(e) => set({ createdTo: e.target.value || undefined })} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 col-span-2 md:col-span-1">
            <div>
              <label className={labelCss()}>Modified from</label>
              <input type="date" className={inputCss()} value={filters.modifiedFrom || ""} onChange={(e) => set({ modifiedFrom: e.target.value || undefined })} />
            </div>
            <div>
              <label className={labelCss()}>Modified to</label>
              <input type="date" className={inputCss()} value={filters.modifiedTo || ""} onChange={(e) => set({ modifiedTo: e.target.value || undefined })} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function fmtSize(bytes: number | null): string {
  if (bytes == null) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = bytes, u = 0;
  while (v >= 1024 && u < units.length - 1) { v /= 1024; u += 1; }
  return `${v.toFixed(v >= 10 || u === 0 ? 0 : 1)} ${units[u]}`;
}

function fmtDate(v: string | null): string {
  if (!v) return "—";
  return v.slice(0, 10);
}

interface ExplorerResultTableProps {
  results: ArchiveSearchResult[];
  onOpen: (r: ArchiveSearchResult) => void;
  onSelect?: (r: ArchiveSearchResult) => void;
  selected?: ArchiveSearchResult | null;
  showProject?: boolean;
}

export function ExplorerResultTable({ results, onOpen, onSelect, selected, showProject = false }: ExplorerResultTableProps) {
  const [sortField, setSortField] = useState<string>("name");
  const [sortAsc, setSortAsc] = useState<boolean>(true);

  const toggleSort = (field: string) => {
    if (sortField === field) {
      setSortAsc(!sortAsc);
    } else {
      setSortField(field);
      setSortAsc(true);
    }
  };

  const sorted = useMemo(() => {
    const list = [...results];
    list.sort((a, b) => {
      let valA: any = "";
      let valB: any = "";
      switch (sortField) {
        case "name":
          valA = (a.file.name || "").toLowerCase();
          valB = (b.file.name || "").toLowerCase();
          break;
        case "project":
          valA = (a.projectName || "").toLowerCase();
          valB = (b.projectName || "").toLowerCase();
          break;
        case "size":
          valA = a.file.sizeBytes ?? 0;
          valB = b.file.sizeBytes ?? 0;
          break;
        case "type":
          valA = (a.file.type || "").toLowerCase();
          valB = (b.file.type || "").toLowerCase();
          break;
        case "modified":
          valA = a.file.modifiedAt || "";
          valB = b.file.modifiedAt || "";
          break;
        case "created":
          valA = a.file.createdAt || "";
          valB = b.file.createdAt || "";
          break;
        case "disc":
          valA = (a.discLabel || "").toLowerCase();
          valB = (b.discLabel || "").toLowerCase();
          break;
        case "status":
          valA = a.mediaStatus || "";
          valB = b.mediaStatus || "";
          break;
        default:
          valA = (a.file.name || "").toLowerCase();
          valB = (b.file.name || "").toLowerCase();
      }
      if (valA < valB) return sortAsc ? -1 : 1;
      if (valA > valB) return sortAsc ? 1 : -1;
      return 0;
    });
    return list;
  }, [results, sortField, sortAsc]);

  return (
    <div className="rounded-lg border border-border-subtle bg-surface overflow-auto max-h-[calc(100vh-320px)] shadow-sm">
      <table className="w-full min-w-max text-left font-mono text-caption">
        <thead className="sticky top-0 z-10 bg-surface-secondary border-b border-border-subtle">
          <tr className="text-foreground-subtle select-none">
            <th className="px-3 py-2 font-medium whitespace-nowrap cursor-pointer hover:text-foreground" onClick={() => toggleSort("name")}>
              File Name {sortField === "name" && (sortAsc ? "↑" : "↓")}
            </th>
            {showProject && (
              <th className="px-3 py-2 font-medium whitespace-nowrap cursor-pointer hover:text-foreground" onClick={() => toggleSort("project")}>
                Project {sortField === "project" && (sortAsc ? "↑" : "↓")}
              </th>
            )}
            <th className="px-3 py-2 font-medium whitespace-nowrap">Folder</th>
            <th className="px-3 py-2 font-medium whitespace-nowrap">Path</th>
            <th className="px-3 py-2 font-medium whitespace-nowrap cursor-pointer hover:text-foreground" onClick={() => toggleSort("size")}>
              Size {sortField === "size" && (sortAsc ? "↑" : "↓")}
            </th>
            <th className="px-3 py-2 font-medium whitespace-nowrap cursor-pointer hover:text-foreground" onClick={() => toggleSort("type")}>
              Type {sortField === "type" && (sortAsc ? "↑" : "↓")}
            </th>
            <th className="px-3 py-2 font-medium whitespace-nowrap cursor-pointer hover:text-foreground" onClick={() => toggleSort("created")}>
              Created {sortField === "created" && (sortAsc ? "↑" : "↓")}
            </th>
            <th className="px-3 py-2 font-medium whitespace-nowrap cursor-pointer hover:text-foreground" onClick={() => toggleSort("modified")}>
              Modified {sortField === "modified" && (sortAsc ? "↑" : "↓")}
            </th>
            <th className="px-3 py-2 font-medium whitespace-nowrap cursor-pointer hover:text-foreground" onClick={() => toggleSort("disc")}>
              Disc {sortField === "disc" && (sortAsc ? "↑" : "↓")}
            </th>
            <th className="px-3 py-2 font-medium whitespace-nowrap">Media</th>
            <th className="px-3 py-2 font-medium whitespace-nowrap cursor-pointer hover:text-foreground" onClick={() => toggleSort("status")}>
              Status {sortField === "status" && (sortAsc ? "↑" : "↓")}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border-subtle/40">
          {sorted.map((r) => {
            const rel = r.file.archivedRelPath || "";
            const lastSlash = rel.lastIndexOf("/");
            const folder = lastSlash >= 0 ? rel.slice(0, lastSlash) : "—";
            const mediaLabel = r.media?.volumeLabel || r.media?.mediaId || "—";
            const isRowSelected = selected && selected.projectId === r.projectId && selected.discLabel === r.discLabel && selected.file.archivedRelPath === r.file.archivedRelPath;
            return (
              <tr
                key={`${r.projectId}-${r.discLabel}-${rel}`}
                className={`transition-colors cursor-pointer ${
                  isRowSelected
                    ? "bg-accent-subtle/30 text-accent font-medium border-l-2 border-l-accent"
                    : "hover:bg-surface-hover text-foreground-muted"
                }`}
                onClick={() => onSelect?.(r)}
                onDoubleClick={() => onOpen(r)}
                title="Click to select details. Double-click to open file."
              >
                <td className="px-3 py-2 whitespace-nowrap font-medium text-foreground">{r.file.name}</td>
                {showProject && <td className="px-3 py-2 whitespace-nowrap text-foreground-subtle">{r.projectName}</td>}
                <td className="px-3 py-2 whitespace-nowrap text-foreground-muted">{folder}</td>
                <td className="px-3 py-2 whitespace-nowrap text-foreground-muted truncate max-w-[200px]" title={r.location || rel}>{rel}</td>
                <td className="px-3 py-2 whitespace-nowrap">{fmtSize(r.file.sizeBytes)}</td>
                <td className="px-3 py-2 whitespace-nowrap">{typeLabel(r.file.type)}</td>
                <td className="px-3 py-2 whitespace-nowrap text-foreground-muted">{fmtDate(r.file.createdAt)}</td>
                <td className="px-3 py-2 whitespace-nowrap text-foreground-muted">{fmtDate(r.file.modifiedAt)}</td>
                <td className="px-3 py-2 whitespace-nowrap">{r.discLabel || "—"}</td>
                <td className="px-3 py-2 whitespace-nowrap">{mediaLabel}</td>
                <td className="px-3 py-2 whitespace-nowrap"><StatusCell status={r.mediaStatus} /></td>
              </tr>
            );
          })}
          {sorted.length === 0 && (
            <tr><td colSpan={showProject ? 11 : 10} className="px-3 py-8 text-center text-foreground-muted">No matching files.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export function OfflineNotice({ result }: { result: ArchiveSearchResult }) {
  const mediaName = result.media?.volumeLabel || result.media?.mediaId || "unknown media";
  return (
    <div className="rounded-md border border-warning/25 bg-warning-subtle px-3 py-2 font-mono text-caption text-warning space-y-0.5">
      <div>File is offline.</div>
      <div>Media required: <span className="text-foreground">{mediaName}</span></div>
      <div>Disc: <span className="text-foreground">{result.discLabel || "unknown"}</span></div>
      <div>Expected location: <span className="text-foreground">{result.file.archivedRelPath}</span></div>
    </div>
  );
}

export const SEARCH_ICONS = { Search, FolderOpen, Disc3, HardDrive, FileType2 };