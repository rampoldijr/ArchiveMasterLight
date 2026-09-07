// MB53 — Global Search across all registered project `.archive` databases.
// Offline-capable: search reads the authoritative `.archive` indexes, never a
// filesystem rescan. Results distinguish found-in-index from accessible.
import { useCallback, useEffect, useRef, useState } from "react";
import { Database, FolderPlus, Trash2, ExternalLink } from "lucide-react";
import { Button, PageHeader, Spinner } from "./ui/design";
import { SearchFilterPanel, ExplorerResultTable, OfflineNotice } from "./archiveSearchUi";
import type { ArchiveSearchFilters, ArchiveSearchResult, RegistryProjectEntry } from "../../types/electron";

const api = (globalThis as unknown as { archiveMaster?: Record<string, unknown> }).archiveMaster as unknown as {
  registryList: () => Promise<{ ok: boolean; projects?: RegistryProjectEntry[]; error?: string }>;
  registryAdd: (dir: string) => Promise<{ ok: boolean; project?: RegistryProjectEntry; error?: string }>;
  registryRemove: (indexPath: string) => Promise<{ ok: boolean; error?: string }>;
  searchGlobal: (filters: ArchiveSearchFilters) => Promise<{ ok: boolean; results?: ArchiveSearchResult[]; projectErrors?: Array<{ projectName: string; status: string; error?: string }>; count?: number; error?: string }>;
  indexOpen: (indexPath: string, sha256: string, verifyHash?: boolean) => Promise<{ ok: boolean; error?: string; offline?: unknown }>;
  openDirectoryDialog: () => Promise<{ canceled: boolean; path: string | null }>;
};

export default function GlobalSearchPage() {
  const [projects, setProjects] = useState<RegistryProjectEntry[]>([]);
  const [filters, setFilters] = useState<ArchiveSearchFilters>({});
  const [results, setResults] = useState<ArchiveSearchResult[]>([]);
  const [projectErrors, setProjectErrors] = useState<Array<{ projectName: string; status: string; error?: string }>>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [selected, setSelected] = useState<ArchiveSearchResult | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const [openOffline, setOpenOffline] = useState<ArchiveSearchResult | null>(null);
  const [dbError, setDbError] = useState<string | null>(null);
  const debounceRef = useRef<number | null>(null);

  const refreshRegistry = useCallback(async () => {
    if (!api?.registryList) return;
    const res = await api.registryList().catch(() => null);
    if (res && res.ok && res.projects) setProjects(res.projects);
  }, []);

  useEffect(() => { void refreshRegistry(); }, [refreshRegistry]);

  const runSearch = useCallback(async (f: ArchiveSearchFilters) => {
    if (!api?.searchGlobal) return;
    const q = (f.query || "").trim();
    const hasFilters = !!f.folder || !!f.extension || (!!f.type && f.type !== "all") || !!f.discLabel || !!f.mediaId || !!f.status
      || !!f.createdFrom || !!f.createdTo || !!f.modifiedFrom || !!f.modifiedTo || !!f.projectName;
    if (q.length < 2 && !hasFilters) {
      setResults([]);
      setSearched(false);
      setSelected(null);
      setOpenOffline(null);
      return;
    }
    setLoading(true);
    const res = await api.searchGlobal(f).catch(() => null);
    setLoading(false);
    if (res && res.ok) {
      setResults(res.results || []);
      setProjectErrors(res.projectErrors || []);
      setSearched(true);
      setSelected(null);
      setOpenOffline(null);
      setOpenError(null);
    }
  }, []);

  useEffect(() => {
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => { void runSearch(filters); }, 350);
    return () => { if (debounceRef.current) window.clearTimeout(debounceRef.current); };
  }, [filters, runSearch]);

  const addDatabase = async () => {
    if (!api?.openDirectoryDialog) return;
    const pick = await api.openDirectoryDialog();
    if (pick.canceled || !pick.path) return;
    setDbError(null);
    const res = await api.registryAdd(pick.path).catch(() => null);
    if (res && res.ok && res.project) {
      await refreshRegistry();
    } else {
      setDbError((res && res.error) || "Could not add the project database.");
    }
  };

  const removeDatabase = async (indexPath: string) => {
    await api?.registryRemove(indexPath).catch(() => {});
    await refreshRegistry();
  };

  const openResult = async (r: ArchiveSearchResult) => {
    setSelected(r);
    setOpenError(null);
    setOpenOffline(null);
    if (!r.accessible) {
      setOpenOffline(r);
      return;
    }
    if (!api?.indexOpen) return;
    const res = await api.indexOpen(r.indexPath || "", r.file.sha256 || "", true).catch(() => null);
    if (res && !res.ok) {
      setOpenError(res.error || "Could not open the file.");
      if (res.offline) setOpenOffline(r);
    }
  };

  // Distinct disc/media options from the current result set (all registered projects).
  const discOpts = [...new Set(results.map((r) => r.discLabel).filter(Boolean))] as string[];
  const mediaOpts = [...new Map(results.filter((r) => r.media).map((r) => [r.media!.mediaId, r.media!])).values()]
    .map((m) => ({ mediaId: m.mediaId, label: m.volumeLabel || m.mediaId }));

  return (
    <div className="max-w-[1280px] mx-auto px-6 py-8">
      <PageHeader title="Global Search" description="Search every registered project database — offline included." />
      <div className="mt-6 space-y-4">
        {/* MB54 audit: Project Databases management bar sits ABOVE the search bar. */}
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border-subtle bg-surface-secondary/30 px-3 py-2">
          <Database size={15} className="text-foreground-muted" />
          <span className="text-caption font-medium uppercase tracking-wide text-foreground-subtle">Project Databases</span>
          <span className="text-caption font-mono text-foreground-muted">{projects.length} registered</span>
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <Button variant="outline" size="sm" onClick={addDatabase}>
              <FolderPlus size={13} />
              Add Project Database
            </Button>
            <div className="flex flex-wrap gap-1.5">
              {projects.map((p) => (
                <span key={p.indexPath} className="inline-flex items-center gap-1.5 rounded-md border border-border-subtle bg-surface px-2 py-1 font-mono text-caption text-foreground-muted">
                  {p.projectName}
                  {p.status === "invalid" && <span className="text-error">· INVALID</span>}
                  {p.status === "unavailable" && <span className="text-warning">· UNAVAILABLE</span>}
                  <button onClick={() => removeDatabase(p.indexPath)} className="text-foreground-muted hover:text-error" aria-label={`Remove ${p.projectName}`}>
                    <Trash2 size={11} />
                  </button>
                </span>
              ))}
            </div>
          </div>
        </div>
        {dbError && (
          <div className="rounded-md border border-error/30 bg-error-subtle px-3 py-2 font-mono text-caption text-error">{dbError}</div>
        )}
        <SearchFilterPanel
          filters={filters}
          onChange={setFilters}
          discs={discOpts}
          media={mediaOpts}
          projects={projects.map((p) => ({ name: p.projectName, value: p.projectName }))}
          showProject
        />
        {projectErrors.length > 0 && (
          <div className="rounded-md border border-warning/25 bg-warning-subtle px-3 py-2 font-mono text-caption text-warning">
            {projectErrors.length} project database(s) could not be searched ({projectErrors.map((e) => `${e.projectName} (${e.status.toUpperCase()})`).join(", ")}).
          </div>
        )}
        <div className="flex items-center justify-between">
          <div className="text-caption text-foreground-muted">
            {loading ? "Searching…" : searched ? `${results.length} result${results.length === 1 ? "" : "s"} across registered projects` : "Type at least 2 characters or enable filters to search."}
          </div>
          {loading && <Spinner />}
        </div>
        {searched && !loading && (
          <ExplorerResultTable results={results} onOpen={(r) => void openResult(r)} showProject />
        )}
        {selected && !loading && (
          <div className="rounded-lg border border-border-subtle bg-surface-secondary/30 px-4 py-3">
            <div className="flex items-center gap-2 text-body font-mono text-foreground">
              <ExternalLink size={14} className="text-accent" />
              {selected.file.name}
            </div>
            {openOffline && <div className="mt-2"><OfflineNotice result={selected} /></div>}
            {!openOffline && openError && (
              <div className="mt-2 rounded-md border border-error/30 bg-error-subtle px-3 py-2 font-mono text-caption text-error">{openError}</div>
            )}
            {!openOffline && !openError && (
              <div className="mt-2 text-caption text-foreground-muted">Opened through validated main-process access.</div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}