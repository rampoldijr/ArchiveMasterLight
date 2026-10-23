import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Database,
  FolderPlus,
  X,
  ExternalLink,
  FolderOpen,
  Copy,
  Check,
  Palette,
  Search,
  FilterX,
  Layers,
  FileText,
  Info,
  BookOpen,
  Play,
} from "lucide-react";
import { Button, Spinner } from "./ui/design";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { SearchFilterPanel, ExplorerResultTable, OfflineNotice, TYPE_OPTIONS, typeLabel } from "./archiveSearchUi";
import { resolveProjectTheme } from "./projectThemes";
import ProjectThemeModal from "./ProjectThemeModal";
import type { ArchiveSearchFilters, ArchiveSearchResult, RegistryProjectEntry, ProjectTheme } from "../../types/electron";
import { SearchRequestSequencer } from "./searchRequestSequencer";

const api = (globalThis as unknown as { archiveMaster?: Record<string, unknown> }).archiveMaster as unknown as {
  registryList: () => Promise<{ ok: boolean; projects?: RegistryProjectEntry[]; totalSizeBytes?: number; warningThresholdBytes?: number; error?: string }>;
  registryAdd: (dir: string) => Promise<{ ok: boolean; project?: RegistryProjectEntry; error?: string }>;
  registryRemove: (indexPath: string) => Promise<{ ok: boolean; error?: string }>;
  registrySetTheme: (indexPath: string, theme: ProjectTheme | null) => Promise<{ ok: boolean; project?: RegistryProjectEntry; error?: string }>;
  onRegistryUpdated?: (callback: (data: unknown) => void) => () => void;
  searchGlobal: (filters: ArchiveSearchFilters) => Promise<{ ok: boolean; results?: ArchiveSearchResult[]; projectErrors?: Array<{ projectName: string; status: string; error?: string }>; count?: number; error?: string }>;
  indexOpen: (indexPath: string, sha256: string, verifyHash?: boolean, relPath?: string, location?: string) => Promise<{ ok: boolean; error?: string; offline?: unknown }>;
  openDirectoryDialog: () => Promise<{ canceled: boolean; path: string | null }>;
  openPath: (targetPath: string) => Promise<{ ok: boolean; error?: string }>;
  openCatalog?: (rootPath: string, rel: string) => Promise<{ ok: boolean; url?: string; error?: string }>;
  clipboardSetFiles: (sources: string[], action: string) => Promise<{ ok: boolean; error?: string }>;
  clipboardWriteText?: (text: string) => Promise<{ ok: boolean; error?: string }>;
};

function normalizeDashes(str: string): string {
  if (typeof str !== "string") return "";
  return str.replace(/[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g, "-");
}

function formatSize(bytes: number | null | undefined): string {
  if (bytes == null || bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = bytes;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u += 1;
  }
  return `${v.toFixed(v >= 10 || u === 0 ? 0 : 1)} ${units[u]}`;
}

function formatDate(v: string | null | undefined): string {
  if (!v) return "—";
  try {
    const d = new Date(v);
    if (isNaN(d.getTime())) return v.slice(0, 10);
    return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  } catch {
    return v.slice(0, 10);
  }
}

let cachedGlobalSearchState: {
  filters: ArchiveSearchFilters;
  selectedProject: RegistryProjectEntry | null;
  results: ArchiveSearchResult[];
  searched: boolean;
  selectedResult: ArchiveSearchResult | null;
} | null = null;

export interface ProjectStatusDescriptor {
  label: "COMPLETED" | "CANCELLED" | "NOT COMPLETED" | "OFFLINE" | "INVALID";
  className: string;
  canContinue: boolean;
}

export function getProjectStatusBadge(project: RegistryProjectEntry): ProjectStatusDescriptor {
  if (project.status === "invalid") {
    return {
      label: "INVALID",
      className: "bg-error-subtle text-error border border-error/30",
      canContinue: false,
    };
  }
  if (project.status === "unavailable" || project.status === "offline") {
    return {
      label: "OFFLINE",
      className: "bg-warning-subtle text-warning border border-warning/30",
      canContinue: false,
    };
  }
  const raw = (project.projectStatus || "").toLowerCase();
  if (raw === "complete" || raw === "completed" || raw === "closed") {
    return {
      label: "COMPLETED",
      className: "bg-success-subtle text-success border border-success/30",
      canContinue: false,
    };
  }
  if (raw === "cancelled" || raw === "canceled") {
    return {
      label: "CANCELLED",
      className: "bg-warning-subtle text-warning border border-warning/30",
      canContinue: true,
    };
  }
  return {
    label: "NOT COMPLETED",
    className: "bg-info-subtle text-info border border-info/30",
    canContinue: true,
  };
}

export interface GlobalSearchPageProps {
  initialProjectName?: string | null;
  onContinueProject?: (indexPath: string) => void;
}

export default function GlobalSearchPage({ initialProjectName, onContinueProject }: GlobalSearchPageProps = {}) {
  const isTargetingInitial = Boolean(initialProjectName);
  const [projects, setProjects] = useState<RegistryProjectEntry[]>([]);
  const [filters, setFilters] = useState<ArchiveSearchFilters>(() => {
    if (isTargetingInitial) return { projectName: initialProjectName || undefined };
    return cachedGlobalSearchState?.filters || {};
  });
  const [selectedProject, setSelectedProject] = useState<RegistryProjectEntry | null>(() => {
    if (isTargetingInitial) return null;
    return cachedGlobalSearchState?.selectedProject || null;
  });
  const [projectSearchFilter, setProjectSearchFilter] = useState<string>("");
  const [results, setResults] = useState<ArchiveSearchResult[]>(() => {
    if (isTargetingInitial) return [];
    return cachedGlobalSearchState?.results || [];
  });
  const [projectErrors, setProjectErrors] = useState<Array<{ projectName: string; status: string; error?: string }>>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState<boolean>(() => {
    if (isTargetingInitial) return false;
    return cachedGlobalSearchState?.searched || false;
  });
  const [selectedResult, setSelectedResult] = useState<ArchiveSearchResult | null>(() => {
    if (isTargetingInitial) return null;
    return cachedGlobalSearchState?.selectedResult || null;
  });
  const [openError, setOpenError] = useState<string | null>(null);
  const [openOffline, setOpenOffline] = useState<ArchiveSearchResult | null>(null);
  const [dbError, setDbError] = useState<string | null>(null);
  const [copiedNotification, setCopiedNotification] = useState<boolean>(false);

  useEffect(() => {
    cachedGlobalSearchState = {
      filters,
      selectedProject,
      results,
      searched,
      selectedResult,
    };
  }, [filters, selectedProject, results, searched, selectedResult]);

  // Modals state
  const [projectToUnregister, setProjectToUnregister] = useState<RegistryProjectEntry | null>(null);
  const [projectToTheme, setProjectToTheme] = useState<RegistryProjectEntry | null>(null);

  const debounceRef = useRef<number | null>(null);
  const sequencerRef = useRef<SearchRequestSequencer<{ ok: boolean; results?: ArchiveSearchResult[]; projectErrors?: Array<{ projectName: string; status: string; error?: string }> } | null>>(
    new SearchRequestSequencer({
      onLoadingChange: (isLoading) => setLoading(isLoading),
      onSuccess: (res) => {
        if (res && res.ok) {
          setResults(res.results || []);
          setProjectErrors(res.projectErrors || []);
          setSearched(true);
          setSelectedResult(null);
          setOpenOffline(null);
          setOpenError(null);
        } else if (res && !res.ok) {
          setResults([]);
          setProjectErrors(res.projectErrors || []);
          setSearched(true);
        }
      },
      onClear: () => {
        setResults([]);
        setSearched(false);
        setSelectedResult(null);
        setOpenOffline(null);
      },
    })
  );

  useEffect(() => {
    return () => {
      sequencerRef.current.unmount();
    };
  }, []);

  const refreshRegistry = useCallback(async () => {
    if (!api?.registryList) return;
    const res = await api.registryList().catch(() => null);
    if (res && res.ok && res.projects) {
      setProjects(res.projects);
      if (initialProjectName) {
        const normInitial = normalizeDashes(initialProjectName).trim().toLowerCase();
        const match = res.projects.find((p) => {
          const normName = normalizeDashes(p.projectName).trim().toLowerCase();
          return normName === normInitial || normalizeDashes(p.indexPath).toLowerCase().includes(normInitial);
        });
        if (match) {
          setSelectedProject(match);
          setFilters((prev) => ({ ...prev, projectName: match.projectName }));
        }
      }
    }
  }, [initialProjectName]);

  useEffect(() => {
    void refreshRegistry();
    const unsub = api?.onRegistryUpdated?.(() => {
      void refreshRegistry();
    });
    return () => {
      unsub?.();
    };
  }, [refreshRegistry]);

  // Aggregate statistics
  const totalDiscs = useMemo(() => projects.reduce((sum, p) => sum + (p.discCount || 1), 0), [projects]);
  const totalFiles = useMemo(() => projects.reduce((sum, p) => sum + (p.fileCount || 0), 0), [projects]);
  const totalStorageBytes = useMemo(
    () => projects.reduce((sum, p) => sum + (p.totalArchiveSizeBytes || p.sizeBytes || 0), 0),
    [projects]
  );

  // Filtered projects for sidebar list
  const visibleProjects = useMemo(() => {
    if (!projectSearchFilter.trim()) return projects;
    const q = normalizeDashes(projectSearchFilter.trim()).toLowerCase();
    return projects.filter(
      (p) =>
        normalizeDashes(p.projectName).toLowerCase().includes(q) ||
        (p.theme?.name && normalizeDashes(p.theme.name).toLowerCase().includes(q)) ||
        normalizeDashes(p.indexPath).toLowerCase().includes(q)
    );
  }, [projects, projectSearchFilter]);

  const runSearch = useCallback(
    async (f: ArchiveSearchFilters, activeProj: RegistryProjectEntry | null) => {
      if (!api?.searchGlobal) return;
      const q = (f.query || "").trim();
      const effectiveProjectName = activeProj ? activeProj.projectName : f.projectName;
      const hasFilters =
        !!f.folder ||
        !!f.extension ||
        (!!f.type && f.type !== "all") ||
        !!f.discLabel ||
        !!f.mediaId ||
        !!f.status ||
        !!f.createdFrom ||
        !!f.createdTo ||
        !!f.modifiedFrom ||
        !!f.modifiedTo;

      // When in "All Projects" mode (no specific project selected), require a search query or filter
      // to avoid an unbounded multi-project dump, preserving the overview dashboard.
      // When a specific project is selected, run search to display all files for that project (All Files).
      if (!effectiveProjectName && q.length < 1 && !hasFilters) {
        sequencerRef.current.clear();
        return;
      }

      const searchPayload: ArchiveSearchFilters = {
        ...f,
        projectName: effectiveProjectName,
      };

      sequencerRef.current.execute(() => api.searchGlobal(searchPayload).catch(() => null));
    },
    []
  );

  useEffect(() => {
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      void runSearch(filters, selectedProject);
    }, 150);
    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    };
  }, [filters, selectedProject, runSearch]);

  const handleSelectProject = (project: RegistryProjectEntry | null) => {
    setSelectedProject(project);
    setFilters((prev) => ({
      ...prev,
      projectName: project ? project.projectName : undefined,
    }));
    // If a search query is present, it will automatically re-run scoped to this project
  };

  const addDatabase = async () => {
    if (!api?.openDirectoryDialog) return;
    const pick = await api.openDirectoryDialog();
    if (pick.canceled || !pick.path) return;
    setDbError(null);
    const res = await api.registryAdd(pick.path).catch(() => null);
    if (res && res.ok && res.project) {
      await refreshRegistry();
      setSelectedProject(res.project);
    } else {
      setDbError((res && res.error) || "Could not add the project database.");
    }
  };

  const confirmUnregister = async () => {
    if (!projectToUnregister) return;
    const target = projectToUnregister;
    setProjectToUnregister(null);
    await api?.registryRemove(target.indexPath).catch(() => {});
    if (selectedProject?.indexPath === target.indexPath) {
      setSelectedProject(null);
      setFilters((prev) => ({ ...prev, projectName: undefined }));
    }
    await refreshRegistry();
  };

  const handleSaveTheme = async (indexPath: string, theme: ProjectTheme | null) => {
    if (!api?.registrySetTheme) return;
    await api.registrySetTheme(indexPath, theme).catch(() => {});
    await refreshRegistry();
    if (selectedProject?.indexPath === indexPath) {
      setSelectedProject((prev) => (prev ? { ...prev, theme } : null));
    }
  };

  const openResult = async (r: ArchiveSearchResult) => {
    setSelectedResult(r);
    setOpenError(null);
    setOpenOffline(null);
    if (!r.accessible && !r.location) {
      setOpenOffline(r);
      return;
    }
    if (api?.indexOpen) {
      const res = await api.indexOpen(
        r.indexPath || "",
        r.file.sha256 || "",
        false,
        r.file.archivedRelPath,
        r.location || undefined
      ).catch(() => null);
      if (res && res.ok) return;
      if (res && res.offline) {
        setOpenOffline(r);
        setOpenError(res.error || "File is offline.");
        return;
      }
      if (res && res.error) {
        setOpenError(res.error);
        return;
      }
    }
    if (r.location && api?.openPath) {
      const res = await api.openPath(r.location).catch(() => null);
      if (res && !res.ok) {
        setOpenError(res.error || "Could not open the file.");
      }
      return;
    }
    setOpenError("Could not open file: physical path is unavailable.");
  };

  const handleOpenFolderLocation = async (r: ArchiveSearchResult) => {
    if (!api?.openPath) return;
    const target = r.location || r.destinationPath;
    if (target) {
      // Open directory containing the file
      const dir = target.replace(/[/\\][^/\\]+$/, "");
      await api.openPath(dir).catch(() => {});
    }
  };

  const handleCopyPath = async (r: ArchiveSearchResult) => {
    const textToCopy = r.location || r.file.archivedRelPath || "";
    if (!textToCopy) return;
    let copied = false;
    if (api?.clipboardWriteText) {
      const res = await api.clipboardWriteText(textToCopy).catch(() => null);
      if (res && res.ok) copied = true;
    }
    if (!copied && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(textToCopy);
        copied = true;
      } catch {
        /* ignore */
      }
    }
    if (!copied && api?.clipboardSetFiles) {
      try {
        await api.clipboardSetFiles([textToCopy], "copy");
        copied = true;
      } catch {
        /* ignore */
      }
    }
    if (copied) {
      setCopiedNotification(true);
      setTimeout(() => setCopiedNotification(false), 2000);
    }
  };

  const handleShowInCatalog = async (r: ArchiveSearchResult) => {
    const pName = r.projectName || "Archive";
    const dLabel = r.discLabel || "DISC_001";
    const fileName = r.file?.name || "";
    const discDirName = `${pName} - ${dLabel}`;
    const discCatalogName = `Catalog ${pName} - ${dLabel}.html`;
    const masterCatalogName = `Catalog ${pName}.html`;

    // Candidate root and rel paths
    let root = "";
    let rel = "";

    // Prefer serving from the parent archive directory if available, so both the
    // disc catalog and Master Catalog (and any disc sibling directories) are accessible.
    if (r.destinationPath) {
      root = r.destinationPath;
      rel = `${discDirName}/${discCatalogName}`;
    } else if (r.indexPath) {
      const idx = r.indexPath.lastIndexOf("\\");
      root = idx > 0 ? r.indexPath.slice(0, idx) : r.indexPath;
      rel = masterCatalogName;
    } else if (r.location) {
      const idx = r.location.lastIndexOf("\\");
      root = idx > 0 ? r.location.slice(0, idx) : r.location;
      rel = discCatalogName;
    }

    if (fileName && rel) {
      rel += `?q=${encodeURIComponent(fileName)}`;
    }

    if (root && api?.openCatalog) {
      const res = await api.openCatalog(root, rel).catch(() => null);
      if (res && res.ok) return;
    }
    // Fallback: direct openPath on candidate HTML files
    if (root && api?.openPath) {
      const directRel = rel.split("?")[0].replace(/\//g, "\\");
      const directPath = `${root}\\${directRel}`;
      const res = await api.openPath(directPath).catch(() => null);
      if (res && res.ok) return;
    }
    if (r.location && api?.openPath) {
      await api.openPath(r.location).catch(() => {});
    }
  };

  // Distinct disc and media options
  const discOpts = useMemo(() => [...new Set(results.map((r) => r.discLabel).filter(Boolean))] as string[], [results]);
  const mediaOpts = useMemo(
    () =>
      [...new Map(results.filter((r) => r.media).map((r) => [r.media!.mediaId, r.media!])).values()].map((m) => ({
        mediaId: m.mediaId,
        label: m.volumeLabel || m.mediaId,
      })),
    [results]
  );

  return (
    <div className="flex flex-col h-full overflow-hidden bg-background text-foreground">
      {/* Header */}
      <div className="flex-shrink-0 border-b border-border-subtle bg-surface px-6 py-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <div className="flex size-7 items-center justify-center rounded-md bg-accent-subtle text-accent">
                <Search size={16} />
              </div>
              <h1 className="text-lg font-semibold tracking-tight text-foreground">Global Search</h1>
            </div>
            <p className="mt-0.5 text-caption text-foreground-muted">
              Central discovery and offline navigation across all registered archive databases.
            </p>
          </div>

          <div className="flex items-center gap-3">
            {/* Global Stats Badge */}
            <div className="hidden sm:flex items-center gap-2.5 rounded-lg border border-border-subtle bg-surface-secondary/40 px-3 py-1.5 font-mono text-caption text-foreground-muted">
              <span>
                <strong className="text-foreground">{projects.length}</strong> project{projects.length === 1 ? "" : "s"}
              </span>
              <span className="text-border-subtle">·</span>
              <span>
                <strong className="text-foreground">{totalDiscs}</strong> disc{totalDiscs === 1 ? "" : "s"}
              </span>
              <span className="text-border-subtle">·</span>
              <span>
                <strong className="text-foreground">{totalFiles.toLocaleString()}</strong> files
              </span>
              <span className="text-border-subtle">·</span>
              <span className="text-accent">{formatSize(totalStorageBytes)}</span>
            </div>

            <Button variant="primary" size="sm" onClick={addDatabase}>
              <FolderPlus size={14} />
              Add Project Database
            </Button>
          </div>
        </div>

        {dbError && (
          <div className="mt-3 rounded-md border border-error/30 bg-error-subtle px-3 py-2 font-mono text-caption text-error flex items-center justify-between">
            <span>{dbError}</span>
            <button onClick={() => setDbError(null)} className="text-error hover:text-foreground">
              <X size={14} />
            </button>
          </div>
        )}
      </div>

      {/* Main 2-Column Split Workspace */}
      <div className="flex flex-1 overflow-hidden">
        {/* Left Column: Registered Projects Sidebar */}
        <aside className="w-80 flex-shrink-0 border-r border-border-subtle bg-surface flex flex-col overflow-hidden">
          <div className="p-3 border-b border-border-subtle space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-caption font-semibold uppercase tracking-wider text-foreground-subtle">
                Registered Projects ({projects.length})
              </span>
              <span className="text-caption font-mono text-foreground-muted">Offline-Ready</span>
            </div>
            {/* Filter projects input */}
            <div className="relative">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-foreground-muted" />
              <input
                type="text"
                value={projectSearchFilter}
                onChange={(e) => setProjectSearchFilter(e.target.value)}
                placeholder="Filter projects..."
                className="w-full bg-surface-secondary border border-border-subtle rounded-md pl-8 pr-2.5 py-1 text-caption text-foreground font-mono placeholder:text-foreground-muted/50 focus:outline-none focus:border-accent"
              />
              {projectSearchFilter && (
                <button
                  onClick={() => setProjectSearchFilter("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-foreground-muted hover:text-foreground"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          </div>

          {/* Project List Scrollable Area */}
          <div className="flex-1 overflow-y-auto p-2 space-y-1.5" style={{ scrollbarWidth: "thin" }}>
            {/* "All Projects" selection chip */}
            <button
              type="button"
              onClick={() => handleSelectProject(null)}
              className={`w-full text-left rounded-lg border p-2.5 transition-all flex items-center gap-3 ${
                selectedProject === null
                  ? "border-accent bg-accent-subtle/30 ring-1 ring-accent text-foreground font-medium"
                  : "border-border-subtle bg-surface-secondary/30 hover:bg-surface-secondary text-foreground-muted hover:text-foreground"
              }`}
            >
              <div
                className={`flex size-8 shrink-0 items-center justify-center rounded-md border ${
                  selectedProject === null
                    ? "bg-accent text-white border-accent"
                    : "bg-surface text-foreground-subtle border-border-subtle"
                }`}
              >
                <Layers size={16} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-body font-semibold text-foreground flex items-center justify-between">
                  <span>All Projects</span>
                  <span className="text-caption font-mono text-foreground-muted">{projects.length}</span>
                </div>
                <div className="text-caption font-mono text-foreground-muted truncate">
                  Search across all registered databases
                </div>
              </div>
            </button>

            {/* Individual Project Cards */}
            {visibleProjects.map((p) => {
              const isSelected = selectedProject?.indexPath === p.indexPath;
              const theme = resolveProjectTheme(p);
              const ThemeIcon = theme.icon;
              return (
                <div
                  key={p.indexPath}
                  onClick={() => handleSelectProject(p)}
                  className={`group relative rounded-lg border p-2.5 transition-all cursor-pointer ${
                    isSelected
                      ? "border-accent bg-accent-subtle/25 ring-1 ring-accent shadow-sm"
                      : "border-border-subtle bg-surface-secondary/20 hover:bg-surface-secondary/60 hover:border-border"
                  }`}
                  style={{
                    borderLeftColor: isSelected ? theme.accent : undefined,
                    borderLeftWidth: isSelected ? "4px" : undefined,
                  }}
                >
                  <div className="flex items-start gap-2.5">
                    {/* Project Themed Icon */}
                    <div
                      className="flex size-8 shrink-0 items-center justify-center rounded-md border shadow-sm transition-colors mt-0.5 overflow-hidden p-1"
                      style={{
                        backgroundColor: theme.bgSubtle,
                        borderColor: theme.borderSubtle,
                        color: theme.accent,
                      }}
                    >
                      {theme.customIconDataUrl ? (
                        <img src={theme.customIconDataUrl} alt={p.projectName} className="size-full object-contain" />
                      ) : (
                        <ThemeIcon size={16} />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-semibold text-body text-foreground truncate" title={p.projectName}>
                          {p.projectName}
                        </span>
                        {(() => {
                          const statusInfo = getProjectStatusBadge(p);
                          return (
                            <span className={`shrink-0 px-1.5 py-0.5 rounded text-[10px] font-mono font-medium ${statusInfo.className}`}>
                              {statusInfo.label}
                            </span>
                          );
                        })()}
                      </div>

                      {/* Project Stats */}
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 text-caption font-mono text-foreground-muted">
                        <span>
                          {p.discCount || 1} disc{(p.discCount || 1) === 1 ? "" : "s"}
                        </span>
                        <span>·</span>
                        <span>{(p.fileCount || 0).toLocaleString()} files</span>
                        <span>·</span>
                        <span className="text-foreground-subtle font-medium">
                          {formatSize(p.totalArchiveSizeBytes || p.sizeBytes)}
                        </span>
                      </div>

                      {/* Project Date */}
                      <div className="mt-0.5 flex items-center justify-between text-[11px] font-mono text-foreground-muted/70">
                        <span>{formatDate(p.createdAt || p.registeredAt)}</span>
                        {p.theme?.preset && (
                          <span className="capitalize text-accent/80 font-sans">{p.theme.preset}</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Card Actions (Continue, theme customizer & safe remove) */}
                  <div className="mt-2 pt-1.5 border-t border-border-subtle/50 flex items-center justify-end gap-1 opacity-80 group-hover:opacity-100 transition-opacity">
                    {(() => {
                      const statusInfo = getProjectStatusBadge(p);
                      if (!statusInfo.canContinue || !onContinueProject) return null;
                      return (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onContinueProject(p.configPath || p.indexPath);
                          }}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-mono text-accent hover:bg-accent/10 transition-colors"
                          title="Continue Project in Workspace"
                        >
                          <Play size={11} />
                          Continue
                        </button>
                      );
                    })()}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setProjectToTheme(p);
                      }}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-mono text-foreground-muted hover:text-accent hover:bg-surface transition-colors"
                      title="Customize Visual Theme"
                    >
                      <Palette size={11} />
                      Theme
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setProjectToUnregister(p);
                      }}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-mono text-foreground-muted hover:text-error hover:bg-surface transition-colors"
                      title={`Remove ${p.projectName} from Global Search`}
                      aria-label={`Remove ${p.projectName} from Global Search`}
                    >
                      <X size={11} />
                      Remove
                    </button>
                  </div>
                </div>
              );
            })}

            {projects.length === 0 && (
              <div className="p-6 text-center text-foreground-muted space-y-3">
                <Database size={24} className="mx-auto text-foreground-muted/50" />
                <div className="text-caption">No projects registered yet.</div>
                <Button variant="outline" size="sm" onClick={addDatabase} className="w-full">
                  <FolderPlus size={13} />
                  Add Project Database
                </Button>
              </div>
            )}
          </div>
        </aside>

        {/* Right Column: Search & Results Workspace */}
        <main className="flex-1 flex flex-col overflow-hidden bg-background">
          {/* Top Search Controls Bar */}
          <div className="p-4 border-b border-border-subtle bg-surface-secondary/20 space-y-3 flex-shrink-0">
            {/* Search Scope Tabs & Search Input */}
            <div className="flex flex-wrap items-center gap-2">
              {/* Scope Selector */}
              <div className="inline-flex rounded-lg border border-border-subtle bg-surface p-0.5 font-mono text-caption">
                <button
                  type="button"
                  onClick={() => handleSelectProject(null)}
                  className={`px-3 py-1 rounded-md transition-colors ${
                    selectedProject === null
                      ? "bg-accent text-white font-medium shadow-sm"
                      : "text-foreground-muted hover:text-foreground"
                  }`}
                >
                  Search All Projects
                </button>
                {selectedProject && (
                  <button
                    type="button"
                    onClick={() => handleSelectProject(selectedProject)}
                    className="px-3 py-1 rounded-md bg-accent text-white font-medium shadow-sm flex items-center gap-1.5 truncate max-w-[200px]"
                  >
                    <span>Search in {selectedProject.projectName}</span>
                  </button>
                )}
              </div>

              {/* Quick Type Filter Pills */}
              <div className="hidden lg:flex items-center gap-1 ml-auto overflow-x-auto">
                {TYPE_OPTIONS.slice(0, 6).map((opt) => {
                  const isSelected = (filters.type || "all") === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() =>
                        setFilters((prev) => ({
                          ...prev,
                          type: opt.value === "all" ? undefined : opt.value,
                        }))
                      }
                      className={`px-2 py-0.5 rounded-md text-caption font-mono border transition-colors ${
                        isSelected
                          ? "border-accent bg-accent-subtle text-accent font-semibold"
                          : "border-border-subtle bg-surface text-foreground-muted hover:text-foreground"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Main Search Input & Advanced Filters Toggle */}
            <SearchFilterPanel
              filters={filters}
              onChange={setFilters}
              discs={discOpts}
              media={mediaOpts}
              projects={projects.map((p) => ({ name: p.projectName, value: p.projectName }))}
              showProject={selectedProject === null}
            />

            {projectErrors.length > 0 && (
              <div className="rounded-md border border-warning/25 bg-warning-subtle px-3 py-2 font-mono text-caption text-warning flex items-center gap-2">
                <Info size={14} className="shrink-0" />
                <span>
                  {projectErrors.length} project database(s) could not be searched (
                  {projectErrors.map((e) => `${e.projectName} (${e.status.toUpperCase()})`).join(", ")}).
                </span>
              </div>
            )}
          </div>

          {/* Central Area: Results vs Initial Dashboard vs Project Details */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4" style={{ scrollbarWidth: "thin" }}>
            {/* Status indicator line */}
            <div className="flex items-center justify-between text-caption text-foreground-muted font-mono">
              <div>
                {loading ? (
                  <span className="flex items-center gap-2">
                    <Spinner /> Searching registered archives…
                  </span>
                ) : searched ? (
                  <span>
                    <strong className="text-foreground">{results.length}</strong> result
                    {results.length === 1 ? "" : "s"} found{" "}
                    {selectedProject ? `in ${selectedProject.projectName}` : "across all registered projects"}
                  </span>
                ) : selectedProject ? (
                  <span>
                    Selected project: <strong className="text-foreground">{selectedProject.projectName}</strong>
                  </span>
                ) : (
                  <span>All registered projects ready to search</span>
                )}
              </div>
              {searched && (
                <button
                  type="button"
                  onClick={() => {
                    setFilters({});
                    setSearched(false);
                    setResults([]);
                  }}
                  className="hover:text-foreground text-foreground-muted flex items-center gap-1"
                >
                  <FilterX size={12} /> Clear Results
                </button>
              )}
            </div>

            {/* STATE 1: Search Active with Results */}
            {searched && !loading && (
              <ExplorerResultTable
                results={results}
                onOpen={(r) => void openResult(r)}
                onSelect={(r) => setSelectedResult(r)}
                selected={selectedResult}
                showProject={selectedProject === null}
              />
            )}

            {/* STATE 2: Search Active with NO results */}
            {searched && !loading && results.length === 0 && (
              <div className="rounded-xl border border-border-subtle bg-surface p-8 text-center space-y-3 max-w-md mx-auto my-8">
                <Search size={32} className="mx-auto text-foreground-muted/40" />
                <div className="text-body font-medium text-foreground">No matching files found</div>
                <p className="text-caption text-foreground-muted">
                  No files matched your search criteria in{" "}
                  {selectedProject ? selectedProject.projectName : "registered databases"}. Try searching for another
                  keyword, extension, or clear active filters.
                </p>
                <Button variant="outline" size="sm" onClick={() => setFilters({})}>
                  <FilterX size={13} />
                  Reset Filters
                </Button>
              </div>
            )}

            {/* STATE 3: No search query executed yet & Single Project Selected */}
            {!searched && !loading && selectedProject && (
              <div className="space-y-4 max-w-4xl mx-auto my-4">
                {(() => {
                  const theme = resolveProjectTheme(selectedProject);
                  const ThemeIcon = theme.icon;
                  return (
                    <div
                      className="rounded-xl border p-6 space-y-4 shadow-sm"
                      style={{ backgroundColor: theme.bgSubtle, borderColor: theme.borderSubtle }}
                    >
                      <div className="flex items-start justify-between">
                        <div className="flex items-center gap-3.5">
                          <div
                            className="flex size-12 items-center justify-center rounded-xl border shadow overflow-hidden p-1.5"
                            style={{
                              backgroundColor: theme.bgSubtle,
                              borderColor: theme.borderSubtle,
                              color: theme.accent,
                            }}
                          >
                            {theme.customIconDataUrl ? (
                              <img
                                src={theme.customIconDataUrl}
                                alt={selectedProject.projectName}
                                className="size-full object-contain"
                              />
                            ) : (
                              <ThemeIcon size={24} />
                            )}
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <h2 className="text-xl font-bold text-foreground">{selectedProject.projectName}</h2>
                              <span
                                className="px-2 py-0.5 rounded-full text-caption font-mono font-medium border"
                                style={{
                                  backgroundColor: theme.bgSubtle,
                                  borderColor: theme.borderSubtle,
                                  color: theme.accent,
                                }}
                              >
                                {theme.label}
                              </span>
                              {(() => {
                                const statusInfo = getProjectStatusBadge(selectedProject);
                                return (
                                  <span className={`px-2 py-0.5 rounded-full text-caption font-mono font-medium ${statusInfo.className}`}>
                                    {statusInfo.label}
                                  </span>
                                );
                              })()}
                            </div>
                            <p className="text-caption font-mono text-foreground-muted truncate max-w-lg mt-0.5">
                              {selectedProject.indexPath}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          {(() => {
                            const statusInfo = getProjectStatusBadge(selectedProject);
                            if (!statusInfo.canContinue || !onContinueProject) return null;
                            return (
                              <Button
                                variant="primary"
                                size="sm"
                                onClick={() => onContinueProject(selectedProject.configPath || selectedProject.indexPath)}
                                title="Continue this project in Workspace"
                              >
                                <Play size={13} />
                                Continue Project
                              </Button>
                            );
                          })()}
                          <Button variant="outline" size="sm" onClick={() => setProjectToTheme(selectedProject)}>
                            <Palette size={13} />
                            Customize Theme
                          </Button>
                        </div>
                      </div>

                      {/* Project Metrics Grid */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
                        <div className="rounded-lg border border-border-subtle bg-surface/80 p-3">
                          <div className="text-caption font-medium uppercase tracking-wider text-foreground-subtle">
                            Discs
                          </div>
                          <div className="text-xl font-bold font-mono text-foreground mt-1">
                            {selectedProject.discCount || 1}
                          </div>
                        </div>
                        <div className="rounded-lg border border-border-subtle bg-surface/80 p-3">
                          <div className="text-caption font-medium uppercase tracking-wider text-foreground-subtle">
                            Files
                          </div>
                          <div className="text-xl font-bold font-mono text-foreground mt-1">
                            {(selectedProject.fileCount || 0).toLocaleString()}
                          </div>
                        </div>
                        <div className="rounded-lg border border-border-subtle bg-surface/80 p-3">
                          <div className="text-caption font-medium uppercase tracking-wider text-foreground-subtle">
                            Archive Size
                          </div>
                          <div className="text-xl font-bold font-mono text-accent mt-1">
                            {formatSize(selectedProject.totalArchiveSizeBytes || selectedProject.sizeBytes)}
                          </div>
                        </div>
                        <div className="rounded-lg border border-border-subtle bg-surface/80 p-3">
                          <div className="text-caption font-medium uppercase tracking-wider text-foreground-subtle">
                            Indexed Date
                          </div>
                          <div className="text-sm font-semibold font-mono text-foreground mt-1 truncate">
                            {formatDate(selectedProject.createdAt || selectedProject.registeredAt)}
                          </div>
                        </div>
                      </div>

                      {/* Search in Project Prompt */}
                      <div className="rounded-lg border border-border-subtle bg-surface/60 p-4 flex items-center justify-between">
                        <div className="space-y-0.5">
                          <div className="text-body font-medium text-foreground">
                            Ready to search in {selectedProject.projectName}
                          </div>
                          <div className="text-caption text-foreground-muted">
                            Type a filename, folder path, or keyword in the search bar above to query this project.
                          </div>
                        </div>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            const inputEl = document.querySelector<HTMLInputElement>("input[placeholder*='Search by filename']");
                            inputEl?.focus();
                          }}
                        >
                          <Search size={13} />
                          Search this Project
                        </Button>
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}

            {/* STATE 4: No search query executed yet & "All Projects" Selected (Initial Overview) */}
            {!searched && !loading && selectedProject === null && (
              <div className="space-y-6 max-w-5xl mx-auto my-4">
                {/* Global Summary Card */}
                <div className="rounded-xl border border-border-subtle bg-surface p-6 shadow-sm space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h2 className="text-lg font-bold text-foreground">Global Archive Discovery Center</h2>
                      <p className="text-caption text-foreground-muted mt-0.5">
                        Unified search and instant discovery across all your offline and online ArchiveMaster databases.
                      </p>
                    </div>
                    <Button variant="outline" size="sm" onClick={addDatabase}>
                      <FolderPlus size={13} />
                      Add Project Database
                    </Button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
                    <div className="rounded-lg border border-border-subtle bg-surface-secondary/40 p-3.5">
                      <div className="text-caption font-medium uppercase tracking-wider text-foreground-subtle">
                        Registered Projects
                      </div>
                      <div className="text-2xl font-bold font-mono text-foreground mt-1">{projects.length}</div>
                    </div>
                    <div className="rounded-lg border border-border-subtle bg-surface-secondary/40 p-3.5">
                      <div className="text-caption font-medium uppercase tracking-wider text-foreground-subtle">
                        Total Discs
                      </div>
                      <div className="text-2xl font-bold font-mono text-foreground mt-1">{totalDiscs}</div>
                    </div>
                    <div className="rounded-lg border border-border-subtle bg-surface-secondary/40 p-3.5">
                      <div className="text-caption font-medium uppercase tracking-wider text-foreground-subtle">
                        Total Files
                      </div>
                      <div className="text-2xl font-bold font-mono text-foreground mt-1">
                        {totalFiles.toLocaleString()}
                      </div>
                    </div>
                    <div className="rounded-lg border border-border-subtle bg-surface-secondary/40 p-3.5">
                      <div className="text-caption font-medium uppercase tracking-wider text-foreground-subtle">
                        Total Storage
                      </div>
                      <div className="text-2xl font-bold font-mono text-accent mt-1">
                        {formatSize(totalStorageBytes)}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Registered Projects Grid */}
                <div className="space-y-3">
                  <div className="text-caption font-semibold uppercase tracking-wider text-foreground-subtle flex items-center justify-between">
                    <span>Registered Databases ({projects.length})</span>
                    <span className="text-foreground-muted font-normal">Click any project to inspect details</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {projects.map((p) => {
                      const theme = resolveProjectTheme(p);
                      const ThemeIcon = theme.icon;
                      return (
                        <div
                          key={p.indexPath}
                          onClick={() => handleSelectProject(p)}
                          className="rounded-xl border p-4 transition-all hover:shadow-md cursor-pointer hover:border-accent space-y-3"
                          style={{ backgroundColor: theme.bgSubtle, borderColor: theme.borderSubtle }}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2.5">
                              <div
                                className="flex size-9 items-center justify-center rounded-lg border shadow-sm overflow-hidden p-1"
                                style={{
                                  backgroundColor: theme.bgSubtle,
                                  borderColor: theme.borderSubtle,
                                  color: theme.accent,
                                }}
                              >
                                {theme.customIconDataUrl ? (
                                  <img src={theme.customIconDataUrl} alt={p.projectName} className="size-full object-contain" />
                                ) : (
                                  <ThemeIcon size={18} />
                                )}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="font-semibold text-body text-foreground truncate" title={p.projectName}>
                                  {p.projectName}
                                </div>
                                <span className="text-[11px] font-mono text-foreground-muted">
                                  {formatDate(p.createdAt || p.registeredAt)}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center justify-between text-caption font-mono border-t border-border-subtle/40 pt-2 text-foreground-muted">
                            <span>
                              {p.discCount || 1} disc{(p.discCount || 1) === 1 ? "" : "s"} ·{" "}
                              {(p.fileCount || 0).toLocaleString()} files
                            </span>
                            <span className="font-semibold text-accent">
                              {formatSize(p.totalArchiveSizeBytes || p.sizeBytes)}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Selected Result File Details Bottom Drawer */}
          {selectedResult && (
            <div className="flex-shrink-0 border-t border-border-subtle bg-surface p-4 space-y-3 shadow-elevation-2">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-accent-subtle text-accent">
                    <FileText size={16} />
                  </div>
                  <div className="min-w-0">
                    <div className="font-semibold text-body text-foreground truncate">{selectedResult.file.name}</div>
                    <div className="text-caption font-mono text-foreground-muted flex items-center gap-2 truncate">
                      <span>Project: <strong className="text-foreground">{selectedResult.projectName}</strong></span>
                      <span>·</span>
                      <span>Disc: <strong className="text-foreground">{selectedResult.discLabel || "—"}</strong></span>
                      <span>·</span>
                      <span>Size: <strong>{formatSize(selectedResult.file.sizeBytes)}</strong></span>
                      <span>·</span>
                      <span>Type: <strong>{typeLabel(selectedResult.file.type)}</strong></span>
                    </div>
                  </div>
                </div>

                {/* Actions */}
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="outline" size="sm" onClick={() => void handleCopyPath(selectedResult)}>
                    {copiedNotification ? <Check size={13} className="text-success" /> : <Copy size={13} />}
                    {copiedNotification ? "Copied!" : "Copy Path"}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => void handleOpenFolderLocation(selectedResult)}>
                    <FolderOpen size={13} />
                    Open Folder
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => void handleShowInCatalog(selectedResult)}>
                    <BookOpen size={13} />
                    Show in Catalog
                  </Button>
                  <Button variant="primary" size="sm" onClick={() => void openResult(selectedResult)}>
                    <ExternalLink size={13} />
                    Open File
                  </Button>
                  <button
                    type="button"
                    onClick={() => setSelectedResult(null)}
                    className="text-foreground-muted hover:text-foreground p-1 rounded"
                    aria-label="Close details"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>

              {/* Extended Metadata Line */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-[11px] font-mono bg-surface-secondary/40 rounded-lg p-2 border border-border-subtle">
                <div className="truncate" title={selectedResult.file.archivedRelPath}>
                  <span className="text-foreground-subtle">Relative Path:</span>{" "}
                  <span className="text-foreground">{selectedResult.file.archivedRelPath}</span>
                </div>
                <div className="truncate" title={selectedResult.location || "—"}>
                  <span className="text-foreground-subtle">Location:</span>{" "}
                  <span className="text-foreground">{selectedResult.location || "—"}</span>
                </div>
                <div className="truncate">
                  <span className="text-foreground-subtle">Modified:</span>{" "}
                  <span className="text-foreground">{formatDate(selectedResult.file.modifiedAt)}</span>
                </div>
                <div className="truncate" title={selectedResult.file.sha256 || "—"}>
                  <span className="text-foreground-subtle">SHA-256:</span>{" "}
                  <span className="text-foreground">{selectedResult.file.sha256 ? `${selectedResult.file.sha256.slice(0, 16)}…` : "—"}</span>
                </div>
              </div>

              {openOffline && <OfflineNotice result={selectedResult} />}
              {!openOffline && openError && (
                <div className="rounded-md border border-error/30 bg-error-subtle px-3 py-1.5 font-mono text-caption text-error">
                  {openError}
                </div>
              )}
            </div>
          )}
        </main>
      </div>

      {/* Remove from Global Search Safe Confirmation Dialog */}
      <Dialog
        open={!!projectToUnregister}
        onOpenChange={(open) => {
          if (!open) setProjectToUnregister(null);
        }}
      >
        <DialogContent className="sm:max-w-md bg-surface text-foreground border-border-subtle">
          <DialogHeader>
            <DialogTitle>Remove from Global Search</DialogTitle>
            <DialogDescription className="text-foreground-muted">
              Are you sure you want to remove <strong className="text-foreground">{projectToUnregister?.projectName}</strong> from Global Search?
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-md border border-border-subtle bg-surface-secondary/40 p-3 text-caption text-foreground-muted space-y-1.5">
            <p className="font-medium text-foreground">Data Safety Notice:</p>
            <p>
              This removes the project database from Global Search only. Your physical archive files, folders, Disc
              directories, and .archive database will <strong>NOT</strong> be deleted or modified.
            </p>
            <p className="text-foreground-subtle">
              You can re-add this project at any time using <em>Add Project Database</em>.
            </p>
          </div>
          <DialogFooter className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" size="sm" onClick={() => setProjectToUnregister(null)}>
              Cancel
            </Button>
            <Button variant="secondary" size="sm" onClick={() => void confirmUnregister()}>
              Remove from Global Search
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Theme Customization Modal */}
      <ProjectThemeModal
        open={!!projectToTheme}
        project={projectToTheme}
        onClose={() => setProjectToTheme(null)}
        onSave={handleSaveTheme}
      />
    </div>
  );
}