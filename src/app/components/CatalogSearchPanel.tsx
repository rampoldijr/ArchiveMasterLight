// MB52 — Catalog Viewer "Project Database Search": search + filter the project's
// canonical `.archive` index (read-only). Results are surfaced through the EXISTING
// Catalog Viewer file presentation (thumbnails / View / Select All / Copy / Cut /
// Paste / Delete) via onResults — this panel renders only the search controls, so
// there is never a second, duplicated file view.
import { useCallback, useEffect, useRef, useState } from "react";
import { SearchFilterPanel } from "./archiveSearchUi";
import type { ArchiveSearchFilters, ArchiveSearchResult } from "../../types/electron";

const api = (globalThis as unknown as { archiveMaster?: Record<string, unknown> }).archiveMaster as unknown as {
  indexSearch: (indexPath: string, filters: ArchiveSearchFilters) => Promise<{ ok: boolean; error?: string; results?: ArchiveSearchResult[]; count?: number }>;
  listDirectory: (dirPath: string) => Promise<{ ok: boolean; entries?: Array<{ name: string; kind: string }> }>;
};

function hasActiveFilters(f: ArchiveSearchFilters): boolean {
  return !!(f.query && f.query.trim().length >= 2) || !!f.folder || !!f.extension
    || (!!f.type && f.type !== "all") || !!f.discLabel || !!f.mediaId || !!f.status
    || !!f.createdFrom || !!f.createdTo || !!f.modifiedFrom || !!f.modifiedTo;
}

interface CatalogSearchPanelProps {
  archiveRoot: string;
  active: boolean;
  onActive: (active: boolean) => void;
  onResults: (results: ArchiveSearchResult[]) => void;
  onError: (error: string | null) => void;
  onIndexPath?: (indexPath: string | null) => void;
}

export default function CatalogSearchPanel({ archiveRoot, onActive, onResults, onError, onIndexPath }: CatalogSearchPanelProps) {
  const [filters, setFilters] = useState<ArchiveSearchFilters>({});
  const [hasIndex, setHasIndex] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(false);
  const indexPathRef = useRef<string | null>(null);
  const debounceRef = useRef<number | null>(null);

  useEffect(() => {
    indexPathRef.current = null;
    if (!archiveRoot) { setHasIndex(null); return; }
    if (!api?.indexSearch) { setHasIndex(false); return; }
    void (async () => {
      let indexPath: string | null = null;
      if (api.listDirectory) {
        const dir = await api.listDirectory(archiveRoot).catch(() => null);
        const archive = dir && dir.ok && dir.entries ? dir.entries.find((e) => e.kind !== 'folder' && e.name.toLowerCase().endsWith('.archive')) : null;
        if (archive) indexPath = `${archiveRoot.replace(/[\\/]+$/, "")}\\${archive.name}`;
      }
      indexPathRef.current = indexPath;
      onIndexPath?.(indexPath);
      if (!indexPath) { setHasIndex(false); onError("No project database (.archive) found in this folder."); return; }
      const probe = await api.indexSearch(indexPath, {}).catch(() => null);
      setHasIndex(!!(probe && probe.ok));
      onError(probe && probe.ok ? null : (probe?.error || "No project database (.archive) found in this folder."));
    })();
  }, [archiveRoot, onError]);

  const runSearch = useCallback(async (f: ArchiveSearchFilters) => {
    const indexPath = indexPathRef.current;
    const activeNow = hasActiveFilters(f);
    if (!api?.indexSearch || !indexPath || !activeNow) {
      onResults([]);
      onActive(false);
      onError(null);
      return;
    }
    setLoading(true);
    const res = await api.indexSearch(indexPath, f).catch(() => null);
    setLoading(false);
    if (res && res.ok) {
      onResults(res.results || []);
      onActive(true);
      onError(null);
    }
  }, [onResults, onActive, onError]);

  useEffect(() => {
    if (!hasIndex) return;
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => { void runSearch(filters); }, 350);
    return () => { if (debounceRef.current) window.clearTimeout(debounceRef.current); };
  }, [filters, hasIndex, runSearch]);

  if (hasIndex === false) return null;

  return (
    <div className="space-y-3">
      <SearchFilterPanel filters={filters} onChange={setFilters} />
      <div className="text-caption text-foreground-muted">
        {loading ? "Searching…" : "Search this project's database (offline files remain searchable). Results appear in the viewer below."}
      </div>
    </div>
  );
}