import React, { useState, useRef, useEffect, useCallback, useMemo } from "react";
import {
  HardDrive, Folder, FolderOpen, File, Image, Video, FileText, Music, Archive,
  ChevronLeft, ChevronRight, ArrowUp, Home, RotateCw, Search,
  FolderPlus, Copy, Scissors, ClipboardPaste, Pencil, Trash2,
  Grid3x3, List, Rows3, LayoutGrid, AlignJustify,
  Monitor, Download, PictureInPicture2,
  ScanSearch, X, Check, Loader2,
  ArrowUpDown, FolderHeart, MapPin, GitCompareArrows,
} from "lucide-react";
import {
  ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator,
  ContextMenuShortcut, ContextMenuSub, ContextMenuSubContent,
  ContextMenuSubTrigger, ContextMenuTrigger,
} from "./ui/context-menu";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import ComparisonWorkspace from "./ComparisonWorkspace";
import { buildDuplicateExceptionKeyFromPaths } from "../duplicateDecisionPersistence";
import { Button, IconButton, StatusBadge } from "./ui/design";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "./ui/dialog";

type ViewMode = "large" | "medium" | "small" | "list" | "details";
type SortBy = "name" | "date" | "size" | "type";
type PageMode = "home" | "browse" | "search" | "duplicates";

interface FilesPageProps {
  duplicateExceptions?: string[];
  onDuplicateDecision?: (payload: { action: "keep-both" | "skipped"; files: string[]; exceptionKey?: string }) => void;
  onNavigateToRecovery?: () => void;
}

function getParentDir(p: string): string {
  const idx = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
  if (idx <= 0) return p;
  return p.substring(0, idx);
}

const IMG_EXTS = new Set([".jpg",".jpeg",".png",".gif",".webp",".bmp",".svg",".heic",".heif",".tif",".tiff"]);

function formatDate(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatSizeDisplay(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1073741824) return `${(bytes / 1048576).toFixed(1)} MB`;
  return `${(bytes / 1073741824).toFixed(1)} GB`;
}

function kindIcon(entry: { kind: string; fileType?: string }, size = 14) {
  if (entry.kind === "folder") return <Folder size={size} className="text-warning flex-shrink-0" />;
  switch (entry.fileType) {
    case "image":   return <Image size={size} className="text-info flex-shrink-0" />;
    case "video":   return <Video size={size} className="text-purple-400 flex-shrink-0" />;
    case "audio":   return <Music size={size} className="text-pink-400 flex-shrink-0" />;
    case "document":return <FileText size={size} className="text-error flex-shrink-0" />;
    case "archive": return <Archive size={size} className="text-warning flex-shrink-0" />;
    case "code":    return <FileText size={size} className="text-success flex-shrink-0" />;
    default:        return <File size={size} className="text-foreground-muted flex-shrink-0" />;
  }
}

function isImageFile(ext: string): boolean {
  return IMG_EXTS.has(ext);
}

function fileTypeFromExt(ext: string): string {
  const e = (ext || "").toLowerCase();
  const image = new Set([".jpg",".jpeg",".png",".gif",".webp",".bmp",".svg",".heic",".heif",".tif",".tiff",".raw"]);
  const video = new Set([".mp4",".mkv",".mov",".avi",".wmv",".webm",".m4v"]);
  const audio = new Set([".mp3",".wav",".flac",".aac",".ogg",".wma",".m4a"]);
  const doc = new Set([".pdf",".doc",".docx",".xls",".xlsx",".ppt",".pptx",".txt",".md",".csv",".rtf",".odt"]);
  const code = new Set([".js",".ts",".jsx",".tsx",".py",".java",".c",".cpp",".h",".css",".html",".json",".xml",".yaml",".yml"]);
  const archive = new Set([".zip",".rar",".7z",".tar",".gz",".bz2"]);
  if (image.has(e)) return "image";
  if (video.has(e)) return "video";
  if (audio.has(e)) return "audio";
  if (doc.has(e)) return "document";
  if (code.has(e)) return "code";
  if (archive.has(e)) return "archive";
  return "file";
}

function groupFileToEntry(f: { path: string; name: string; size: number; mtime?: number; extension?: string }): FileSystemEntry {
  const ext = (f.extension || (f.name.includes(".") ? "." + (f.name.split(".").pop() || "").toLowerCase() : "")).toLowerCase();
  return {
    name: f.name,
    path: f.path,
    kind: "file",
    size: f.size,
    sizeFormatted: formatSizeDisplay(f.size),
    modifiedAt: f.mtime ? new Date(f.mtime).toISOString() : "",
    createdAt: null,
    extension: ext,
    fileType: fileTypeFromExt(ext),
  } as unknown as FileSystemEntry;
}

function buildDuplicateExceptionKeyFromGroup(group: DuplicateGroup): string {
  const keys = (group.files || [])
    .map((f) => {
      if (f.sha256) return `sha:${String(f.sha256).toLowerCase()}`;
      return `path:${String(f.path || "").replace(/\\/g, "/").toLowerCase()}`;
    })
    .filter(Boolean)
    .sort();
  return keys.join("|");
}

function isPathEqualOrChild(childPath: string, parentPath: string): boolean {
  const normChild = childPath.replace(/\\/g, "/").toLowerCase().replace(/\/+$/, "");
  const normParent = parentPath.replace(/\\/g, "/").toLowerCase().replace(/\/+$/, "");
  return normChild === normParent || normChild.startsWith(normParent + "/");
}

export default function FilesPage({ duplicateExceptions = [], onDuplicateDecision, onNavigateToRecovery }: FilesPageProps) {
  const api = window.archiveMaster;
  const [mode, setMode] = useState<PageMode>("home");
  const [currentPath, setCurrentPath] = useState<string | null>(null);
  const [entries, setEntries] = useState<FileSystemEntry[]>([]);
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbItem[]>([]);
  const [loading, setLoading] = useState(false);

  const [historyBack, setHistoryBack] = useState<string[]>([]);
  const [historyForward, setHistoryForward] = useState<string[]>([]);

  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [focusedPath, setFocusedPath] = useState<string | null>(null);

  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [showProperties, setShowProperties] = useState(false);

  const [viewMode, setViewMode] = useState<ViewMode>("details");
  const [sortBy, setSortBy] = useState<SortBy>("name");
  const [sortAsc, setSortAsc] = useState(true);

  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<FileSystemEntry[]>([]);
  const [searching, setSearching] = useState(false);

  const [clipboard, setClipboard] = useState<{ op: "copy" | "move"; items: string[] } | null>(null);
  const [hasOsClipboard, setHasOsClipboard] = useState(false);

  useEffect(() => {
    let active = true;
    const checkClipboard = async () => {
      if (!api?.clipboardGetFiles) return;
      try {
        const res = await api.clipboardGetFiles();
        if (active && res && res.ok && Array.isArray(res.sources)) {
          setHasOsClipboard(res.sources.length > 0);
        }
      } catch {
        if (active) setHasOsClipboard(false);
      }
    };
    void checkClipboard();
    window.addEventListener("focus", checkClipboard);
    return () => {
      active = false;
      window.removeEventListener("focus", checkClipboard);
    };
  }, [api]);

  const [discoveredProjects, setDiscoveredProjects] = useState<DiscoveredProject[]>([]);
  const [locations, setLocations] = useState<FileLocation[]>([]);
  const [volumes, setVolumes] = useState<FileVolume[]>([]);

  const [dupsRunning, setDupsRunning] = useState(false);
  const [dupsGroups, setDupsGroups] = useState<DuplicateGroup[]>([]);
  const [dupsProgress, setDupsProgress] = useState("");
  const [dupsTotalFiles, setDupsTotalFiles] = useState(0);
  const [dupsKindFilter, setDupsKindFilter] = useState<"all" | "exact" | "near" | "possible">("all");
  const [dupsMediaFilter, setDupsMediaFilter] = useState<"all" | "images" | "videos" | "documents" | "pdf" | "audio" | "raw" | "mixed" | "other">("all");
  const [dupsSimilarityFilter, setDupsSimilarityFilter] = useState<70 | 80 | 90 | 95 | 100>(70);

  const [metadataResult, setMetadataResult] = useState<MetadataResult | null>(null);
  const [metadataLoading, setMetadataLoading] = useState(false);

  const [thumbnailCache, setThumbnailCache] = useState<Map<string, string>>(new Map());
  const thumbLoading = useRef<Set<string>>(new Set());

  const [renameTarget, setRenameTarget] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const renameInputRef = useRef<HTMLInputElement>(null);

  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);

  const [comparisonOpen, setComparisonOpen] = useState(false);
  const [comparisonFiles, setComparisonFiles] = useState<FileSystemEntry[]>([]);
  const [comparisonGroup, setComparisonGroup] = useState<DuplicateGroup | undefined>(undefined);
  const [comparisonGroupIndex, setComparisonGroupIndex] = useState<number | null>(null);

  // ─── Toast ──────────────────────────────────────────────────────────────

  const showToast = (msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3000);
  };

  // ─── Data loading ───────────────────────────────────────────────────────

  const loadDirectory = useCallback(async (dirPath: string) => {
    if (!api) return;
    setLoading(true);
    setSelectedPaths(new Set());
    setFocusedPath(null);
    setRenameTarget(null);
    try {
      const [res, crumbs] = await Promise.all([
        api.listDirectory(dirPath),
        api.getBreadcrumbs(dirPath).catch(() => ({ ok: true, breadcrumbs: [] })),
      ]);
      setCurrentPath(dirPath);
      if (res.ok && res.entries) setEntries(res.entries);
      else setEntries([]);
      if (crumbs.ok) setBreadcrumbs(crumbs.breadcrumbs);
      setMode("browse");
    } catch {
      showToast("Failed to load directory.");
      setEntries([]);
    } finally {
      setLoading(false);
    }
  }, [api]);

  const loadHome = useCallback(async () => {
    if (!api) return;
    setMode("home");
    setCurrentPath(null);
    setEntries([]);
    setBreadcrumbs([]);
    setLoading(true);
    try {
      const [projRes, locRes] = await Promise.all([
        api.discoverProjects().catch(() => ({ ok: false, projects: [] })),
        api.getLocations().catch(() => ({ ok: false, locations: [], volumes: [] })),
      ]);
      if (projRes.ok) setDiscoveredProjects(projRes.projects);
      if (locRes.ok) { setLocations(locRes.locations); setVolumes(locRes.volumes); }
    } catch {
      /* silent */
    } finally {
      setLoading(false);
    }
  }, [api]);

  // ─── Path helpers ───────────────────────────────────────────────────────

  const parentPath = useCallback((p: string) => {
    if (!p) return null;
    const sep = p.includes("\\") ? "\\" : "/";
    const parts = p.split(sep).filter(Boolean);
    if (parts.length <= 1) return sep === "\\" ? "C:\\" : "/";
    parts.pop();
    return sep === "\\" ? parts.join(sep) + "\\" : "/" + parts.join(sep);
  }, []);

  const navigatedTo = useCallback((target: string, addHistory: boolean) => {
    if (addHistory && currentPath) {
      setHistoryBack((prev) => [...prev, currentPath]);
    }
    setHistoryForward([]);
    if (!addHistory) {
      setHistoryForward([]);
      setHistoryBack([]);
    }
    loadDirectory(target);
  }, [currentPath, loadDirectory]);

  const reload = useCallback(() => {
    if (currentPath) loadDirectory(currentPath);
  }, [currentPath, loadDirectory]);

  // ─── Navigation ─────────────────────────────────────────────────────────

  const goTo = useCallback((p: string) => {
    navigatedTo(p, true);
  }, [navigatedTo]);

  const goBack = useCallback(() => {
    if (historyBack.length === 0) return;
    const prev = historyBack[historyBack.length - 1];
    setHistoryBack((h) => h.slice(0, -1));
    if (currentPath) setHistoryForward((h) => [...h, currentPath]);
    setCurrentPath(prev);
    loadDirectory(prev);
  }, [historyBack, currentPath, loadDirectory]);

  const goForward = useCallback(() => {
    if (historyForward.length === 0) return;
    const next = historyForward[historyForward.length - 1];
    setHistoryForward((h) => h.slice(0, -1));
    if (currentPath) setHistoryBack((h) => [...h, currentPath]);
    setCurrentPath(next);
    loadDirectory(next);
  }, [historyForward, currentPath, loadDirectory]);

  const goUp = useCallback(() => {
    if (!currentPath) return;
    const p = parentPath(currentPath);
    if (p) navigatedTo(p, true);
  }, [currentPath, parentPath, navigatedTo]);

  const goToProjectRoot = useCallback(async (proj: DiscoveredProject) => {
    if (!api) return;
    setLoading(true);
    setHistoryBack([]);
    setHistoryForward([]);
    try {
      const res = await api.listDirectory(proj.path);
      setCurrentPath(proj.path);
      if (res.ok && res.entries) {
        // Only show directories (discs) at project root
        const discs = res.entries.filter((e: FileSystemEntry) => e.kind === "folder");
        setEntries(discs);
      } else setEntries([]);
      setBreadcrumbs([{ name: proj.name, path: proj.path }]);
      setSelectedPaths(new Set());
      setMode("browse");
    } catch {
      showToast("Failed to open project.");
    } finally {
      setLoading(false);
    }
  }, [api]);

  // ─── Sorting ────────────────────────────────────────────────────────────

  const sortedEntries = useMemo(() => {
    const list = [...entries];
    list.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "folder" ? -1 : 1;
      let cmp = 0;
      switch (sortBy) {
        case "name": cmp = a.name.localeCompare(b.name); break;
        case "date": cmp = (b.modifiedAt || "").localeCompare(a.modifiedAt || ""); break;
        case "size": cmp = a.size - b.size; break;
        case "type": cmp = (a.extension || "").localeCompare(b.extension || ""); break;
      }
      return sortAsc ? cmp : -cmp;
    });
    return list;
  }, [entries, sortBy, sortAsc]);

  const handleSortChange = (col: SortBy) => {
    if (sortBy === col) setSortAsc((v) => !v);
    else { setSortBy(col); setSortAsc(true); }
  };

  const displayedEntries = mode === "search" ? searchResults : sortedEntries;

  // ─── Selection ──────────────────────────────────────────────────────────

  const handleItemClick = useCallback((targetPath: string, e: React.MouseEvent) => {
    if (e.shiftKey) {
      const currentList = displayedEntries.map((item) => item.path);
      const targetIdx = currentList.indexOf(targetPath);
      if (targetIdx === -1) return;
      let startIdx = focusedPath ? currentList.indexOf(focusedPath) : -1;
      if (startIdx === -1) startIdx = 0;
      const low = Math.min(startIdx, targetIdx);
      const high = Math.max(startIdx, targetIdx);
      const range = currentList.slice(low, high + 1);
      setSelectedPaths(new Set(range));
      setFocusedPath(targetPath);
    } else if (e.ctrlKey || e.metaKey) {
      setSelectedPaths((prev) => {
        const next = new Set(prev);
        if (next.has(targetPath)) next.delete(targetPath);
        else next.add(targetPath);
        return next;
      });
      setFocusedPath(targetPath);
    } else {
      setSelectedPaths(new Set([targetPath]));
      setFocusedPath(targetPath);
    }
  }, [displayedEntries, focusedPath]);

  const selectAll = useCallback(() => {
    setSelectedPaths(new Set(displayedEntries.map((e) => e.path)));
  }, [displayedEntries]);

  const clearSelection = useCallback(() => {
    setSelectedPaths(new Set());
    setFocusedPath(null);
  }, []);

  // ─── Operations ─────────────────────────────────────────────────────────

  const createFolder = async () => {
    if (!api || !currentPath) return;
    const res = await api.createFolder(currentPath);
    if (res.ok) { showToast("Folder created."); reload(); }
    else showToast(res.error || "Failed to create folder.");
  };

  const promptDeleteSelected = useCallback(() => {
    if (selectedPaths.size === 0) return;
    setConfirmDeleteOpen(true);
  }, [selectedPaths.size]);

  const executeDelete = useCallback(async () => {
    setConfirmDeleteOpen(false);
    if (!api || selectedPaths.size === 0) return;
    const paths = Array.from(selectedPaths);
    try {
      const res = await api.deleteItems(paths);
      if (res.ok) {
        showToast(`${res.deleted.length} item(s) moved to ArchiveMaster Recycle Bin.`);
        clearSelection();
        reload();
      } else {
        const errDetail = res.errors?.[0]?.error || "Delete failed.";
        showToast(`Delete failed: ${errDetail}`);
      }
    } catch (err) {
      showToast(`Delete failed: ${err instanceof Error ? err.message : "unknown error"}`);
    }
  }, [api, selectedPaths, clearSelection, reload]);

  const renameItem = async (itemPath: string, newName: string) => {
    if (!api) return;
    const res = await api.renameItem(itemPath, newName);
    if (res.ok) { setRenameTarget(null); reload(); }
    else showToast(res.error || "Rename failed.");
  };

  const copySelected = useCallback(async () => {
    if (selectedPaths.size === 0) return;
    const paths = Array.from(selectedPaths);
    setClipboard({ op: "copy", items: paths });
    setHasOsClipboard(true);
    if (api?.clipboardSetFiles) {
      try {
        await api.clipboardSetFiles(paths, "copy");
      } catch {
        /* fallback to local React state */
      }
    }
    showToast(paths.length === 1 ? "1 item copied." : `${paths.length} items copied.`);
  }, [selectedPaths, api]);

  const cutSelected = useCallback(async () => {
    if (selectedPaths.size === 0) return;
    const paths = Array.from(selectedPaths);
    setClipboard({ op: "move", items: paths });
    setHasOsClipboard(true);
    if (api?.clipboardSetFiles) {
      try {
        await api.clipboardSetFiles(paths, "cut");
      } catch {
        /* fallback to local React state */
      }
    }
    showToast(paths.length === 1 ? "1 item cut." : `${paths.length} items cut.`);
  }, [selectedPaths, api]);

  const copyPathSelected = useCallback(async () => {
    if (selectedPaths.size === 0) return;
    const paths = Array.from(selectedPaths);
    const isWindows = typeof navigator !== "undefined" && navigator.userAgent.includes("Windows");
    const newline = isWindows ? "\r\n" : "\n";
    const text = paths.join(newline);
    let success = false;
    if (api?.clipboardWriteText) {
      try {
        const res = await api.clipboardWriteText(text);
        if (res && res.ok) success = true;
      } catch {
        /* try fallback */
      }
    }
    if (!success && typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        success = true;
      } catch {
        success = false;
      }
    }
    if (success) {
      showToast(paths.length === 1 ? "Path copied to clipboard." : `${paths.length} paths copied to clipboard.`);
    } else {
      showToast("Failed to copy path.");
    }
  }, [selectedPaths, api]);

  const selectedTotalBytes = useMemo(() => {
    let sum = 0;
    for (const p of selectedPaths) {
      const e = entries.find((x) => x.path === p);
      if (e && e.kind === "file") sum += e.size || 0;
    }
    return sum;
  }, [selectedPaths, entries]);

  const pasteItems = useCallback(async () => {
    if (!api || !currentPath) return;
    let itemsToPaste: string[] = [];
    let op: "copy" | "move" = clipboard?.op === "move" ? "move" : "copy";

    // 1. Authoritative check of OS clipboard
    if (api.clipboardGetFiles) {
      try {
        const clipRes = await api.clipboardGetFiles();
        if (clipRes && clipRes.ok && Array.isArray(clipRes.sources) && clipRes.sources.length > 0) {
          itemsToPaste = clipRes.sources;
          op = clipRes.effect === 2 ? "move" : "copy";
        }
      } catch {
        /* ignore */
      }
    }

    // 2. Fallback to local React clipboard state if OS clipboard returned no files
    if (itemsToPaste.length === 0 && clipboard && clipboard.items.length > 0) {
      itemsToPaste = clipboard.items;
      op = clipboard.op;
    }

    if (itemsToPaste.length === 0) {
      showToast("Nothing on clipboard to paste.");
      return;
    }

    // 3. Prevent pasting a directory into itself or its own subdirectories
    for (const src of itemsToPaste) {
      if (isPathEqualOrChild(currentPath, src)) {
        showToast("Cannot paste a folder into itself or its subfolder.");
        return;
      }
    }

    const fn = op === "copy" ? api.copyItems : api.moveItems;
    try {
      const res = await fn(itemsToPaste, currentPath);
      const successCount = (res as { copied?: string[] }).copied?.length ?? (res as { moved?: string[] }).moved?.length ?? 0;
      const conflicts = (res as { conflicts?: Array<{ path: string; dest?: string }> })?.conflicts ?? [];
      const errorCount = (res?.errors?.length ?? 0) + conflicts.length;

      if (successCount > 0 && errorCount === 0) {
        showToast(`${successCount} item(s) ${op === "move" ? "moved" : "copied"}.`);
        if (op === "move") {
          setClipboard(null);
          if (api.clipboardClear && api.clipboardGetFiles) {
            try {
              const currentClip = await api.clipboardGetFiles();
              if (currentClip && currentClip.ok && Array.isArray(currentClip.sources) && currentClip.effect === 2) {
                const currentSet = new Set(currentClip.sources.map((p) => p.toLowerCase()));
                const isSame = itemsToPaste.length === currentClip.sources.length &&
                  itemsToPaste.every((p) => currentSet.has(p.toLowerCase()));
                if (isSame) {
                  await api.clipboardClear();
                  setHasOsClipboard(false);
                }
              }
            } catch {
              /* ignore */
            }
          }
        }
        reload();
      } else if (successCount > 0 && errorCount > 0) {
        showToast(`${successCount} item(s) ${op === "move" ? "moved" : "copied"}, ${errorCount} failed.`);
        reload();
      } else {
        const errDetail = res?.errors?.[0]?.error || (conflicts.length ? "Conflict: destination item already exists." : "Paste failed.");
        showToast(`Paste failed: ${errDetail}`);
      }
    } catch (err) {
      showToast(`Paste failed: ${err instanceof Error ? err.message : "unknown error"}`);
    }
  }, [api, currentPath, clipboard, reload]);

  // ─── Thumbnails ─────────────────────────────────────────────────────────

  const getThumbnailUrl = useCallback(async (filePath: string, size: string): Promise<string | null> => {
    if (!api) return null;
    const cached = thumbnailCache.get(filePath);
    if (cached) return cached;
    if (thumbLoading.current.has(filePath)) return null;
    thumbLoading.current.add(filePath);
    try {
      const res = await api.getThumbnail(filePath, size);
      if (res.ok && res.dataUrl) {
        setThumbnailCache((prev) => new Map(prev).set(filePath, res.dataUrl));
        return res.dataUrl;
      }
      return null;
    } catch { return null; }
    finally { thumbLoading.current.delete(filePath); }
  }, [api, thumbnailCache]);

  // ─── Metadata / Details Pane ────────────────────────────────────────────

  const loadMetadata = useCallback(async (filePath: string) => {
    if (!api) return;
    setMetadataLoading(true);
    try {
      const res = await api.getFileMetadata(filePath);
      if (res.ok) setMetadataResult(res);
      else setMetadataResult(null);
    } catch { setMetadataResult(null); }
    finally { setMetadataLoading(false); }
  }, [api]);

  // ─── Search ─────────────────────────────────────────────────────────────

  const runSearch = useCallback(async (query: string) => {
    if (!api || !currentPath) return;
    const q = query.trim();
    if (!q) {
      setMode("browse");
      setSearchResults([]);
      return;
    }
    setSearching(true);
    setMode("search");
    try {
      const res = await api.searchFiles(currentPath, q);
      if (res.ok) setSearchResults(res.results);
      else setSearchResults([]);
    } catch { setSearchResults([]); }
    finally { setSearching(false); }
  }, [api, currentPath]);

  // ─── Duplicates ─────────────────────────────────────────────────────────

  const runDuplicateAnalysis = useCallback(async () => {
    if (!api || !currentPath) return;
    setMode("duplicates");
    setDupsRunning(true);
    setDupsGroups([]);
    setDupsProgress("Starting...");
    try {
      const dispose = api.onDuplicateProgress((data) => {
        setDupsProgress(`${data.phase || "analyzing"} (${data.current ?? 0}/${data.total ?? "?"})`);
      });
      const res = await api.analyzeDuplicates(currentPath, "all");
      dispose();
      if (res.ok) {
        setDupsGroups(res.groups);
        setDupsTotalFiles(res.totalFiles ?? 0);
      } else {
        showToast(res.error || "Duplicate analysis failed.");
        setMode("browse");
      }
    } catch (e) {
      showToast(`Duplicate analysis error: ${e instanceof Error ? e.message : "unknown"}`);
      setMode("browse");
    } finally {
      setDupsRunning(false);
      setDupsProgress("");
    }
  }, [api, currentPath]);

  // ─── Effects ────────────────────────────────────────────────────────────

  useEffect(() => {
    loadHome();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (selectedPaths.size === 1) {
      const [path] = selectedPaths;
      if (mode === "browse" || mode === "search") loadMetadata(path);
    } else {
      setMetadataResult(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPaths, mode]);

  // ─── Keyboard ───────────────────────────────────────────────────────────

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || (target as HTMLElement).isContentEditable) return;

      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && e.shiftKey && (e.key === "C" || e.key === "c")) {
        e.preventDefault();
        void copyPathSelected();
      } else if (e.altKey && e.key === "Enter") {
        e.preventDefault();
        if (selectedPaths.size > 0) setShowProperties(true);
      } else if (e.key === "Delete") {
        e.preventDefault();
        promptDeleteSelected();
      } else if (ctrl && e.key === "c") {
        e.preventDefault();
        copySelected();
      } else if (ctrl && e.key === "x") {
        e.preventDefault();
        cutSelected();
      } else if (ctrl && e.key === "v") {
        e.preventDefault();
        void pasteItems();
      } else if (ctrl && e.key === "a") {
        e.preventDefault();
        selectAll();
      } else if (e.key === "F2" && focusedPath) {
        e.preventDefault();
        const entry = entries.find((x) => x.path === focusedPath);
        if (entry) {
          setRenameTarget(focusedPath);
          setRenameValue(entry.name);
          setTimeout(() => renameInputRef.current?.focus(), 0);
        }
      } else if (e.key === "Backspace" && !ctrl && !e.altKey) {
        e.preventDefault();
        goUp();
      } else if (e.key === "F5") {
        e.preventDefault();
        reload();
      } else if (e.key === "Escape") {
        clearSelection();
        setRenameTarget(null);
        setShowProperties(false);
        setConfirmDeleteOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, selectedPaths, focusedPath, currentPath, clipboard]);

  // ─── Render helpers ─────────────────────────────────────────────────────

  const renderThumbContent = (entry: FileSystemEntry) => {
    if (entry.kind === "folder") return <FolderOpen size={40} className="text-warning" />;
    if (isImageFile(entry.extension || "")) {
      const cached = thumbnailCache.get(entry.path);
      if (cached) return <img src={cached} alt={entry.name} className="w-full h-full object-cover rounded-md" loading="lazy" />;
      void getThumbnailUrl(entry.path, viewMode === "large" ? "large" : "medium");
    }
    return kindIcon(entry, 40);
  };

  // ─── Main render ────────────────────────────────────────────────────────

  const isEmpty = !api;
  const isBrowsing = mode === "browse" || mode === "search" || mode === "duplicates";
  const showDups = mode === "duplicates";
  const selCount = selectedPaths.size;
  const singleSelEntry = selCount === 1 ? entries.find((e) => e.path === [...selectedPaths][0]) : null;

  const normalizedGroups = useMemo(() => {
    return dupsGroups.map((g) => {
      const classification = g.classification || (g.type === "exact" ? "exact" : ((g.similarity || 0) >= 95 ? "near" : "possible"));
      const mediaType = g.mediaType || "other";
      const confidence = g.confidence ?? g.similarity ?? 0;
      return { ...g, classification, mediaType, confidence };
    });
  }, [dupsGroups]);

  const filteredDupsGroups = useMemo(() => {
    const exceptionSet = new Set((duplicateExceptions || []).map((x) => String(x).toLowerCase()));
    return normalizedGroups.filter((g) => {
      const groupKey = buildDuplicateExceptionKeyFromGroup(g as DuplicateGroup).toLowerCase();
      if (groupKey && exceptionSet.has(groupKey)) return false;
      const byKind = dupsKindFilter === "all" || g.classification === dupsKindFilter;
      const byMedia = dupsMediaFilter === "all" || g.mediaType === dupsMediaFilter;
      const bySimilarity = g.type === "exact" ? true : (g.similarity || 0) >= dupsSimilarityFilter;
      return byKind && byMedia && bySimilarity;
    });
  }, [normalizedGroups, dupsKindFilter, dupsMediaFilter, dupsSimilarityFilter, duplicateExceptions]);

  const selectedFileEntries = displayedEntries.filter((e) => selectedPaths.has(e.path) && e.kind === "file");

  // ─── Comparison ─────────────────────────────────────────────────────────

  const openComparison = (files: FileSystemEntry[], group?: DuplicateGroup, groupIndex?: number) => {
    if (files.length < 2) return;
    setComparisonFiles(files);
    setComparisonGroup(group);
    setComparisonGroupIndex(typeof groupIndex === "number" ? groupIndex : null);
    setComparisonOpen(true);
  };

  const openGroupComparison = (group: DuplicateGroup, index: number) => {
    openComparison((group.files || []).map(groupFileToEntry), group, index);
  };

  const openSelectionComparison = () => {
    if (selectedFileEntries.length < 2) {
      showToast("Select at least 2 files to compare.");
      return;
    }
    openComparison(selectedFileEntries);
  };

  const closeComparison = () => {
    setComparisonOpen(false);
    setComparisonFiles([]);
    setComparisonGroup(undefined);
    setComparisonGroupIndex(null);
  };

  const openAdjacentGroupComparison = (delta: -1 | 1) => {
    if (comparisonGroupIndex == null) return;
    const next = comparisonGroupIndex + delta;
    if (next < 0 || next >= filteredDupsGroups.length) return;
    const target = filteredDupsGroups[next];
    openGroupComparison(target, next);
  };

  const handleComparisonDeleted = (deletedPaths: string[]) => {
    const s = new Set(deletedPaths);
    setEntries((prev) => prev.filter((e) => !s.has(e.path)));
    setSearchResults((prev) => prev.filter((e) => !s.has(e.path)));
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      for (const p of deletedPaths) next.delete(p);
      return next;
    });
    showToast(`${deletedPaths.length} file${deletedPaths.length !== 1 ? "s" : ""} moved to Recycle Bin.`);
  };

  const handleComparisonKeepBoth = (paths: string[]) => {
    if (!paths || paths.length === 0) return;
    const exceptionKey = buildDuplicateExceptionKeyFromPaths(paths);
    onDuplicateDecision?.({ action: "keep-both", files: paths, exceptionKey });
    showToast("Keep Both recorded for this project.");
  };

  const handleComparisonSkip = (paths: string[]) => {
    if (!paths || paths.length === 0) return;
    onDuplicateDecision?.({ action: "skipped", files: paths });
    showToast("Group skipped.");
  };

  return (
    <div ref={containerRef} className="flex h-full bg-background" data-tauri-drag-region="false">
      {/* ─── Sidebar ────────────────────────────────────────────────────── */}
      <aside className="flex w-56 min-w-[14rem] flex-col overflow-y-auto border-r border-border-subtle bg-surface" style={{ scrollbarWidth: "thin", scrollbarColor: "#26262E transparent" }}>
        {/* Home */}
        <button
          onClick={() => { setHistoryBack([]); setHistoryForward([]); loadHome(); }}
          aria-current={mode === "home" ? "page" : undefined}
          className={`flex w-full items-center gap-2 px-4 py-2.5 text-body-secondary font-medium transition-colors ${
            mode === "home" ? "border-r-2 border-accent bg-accent-subtle text-accent" : "text-foreground-muted hover:bg-surface-hover hover:text-foreground"
          }`}
        >
          <Home size={15} aria-hidden />
          Files Home
        </button>

        {/* Projects Section */}
        {discoveredProjects.length > 0 && (
          <div className="mt-2">
            <div className="px-4 py-1 text-metadata font-medium uppercase tracking-wide text-foreground-subtle">Projects</div>
            {discoveredProjects.slice(0, 8).map((p) => (
              <button
                key={p.path}
                onClick={() => goToProjectRoot(p)}
                className="flex w-full items-center gap-2 truncate px-4 py-1.5 text-caption text-foreground-muted transition-colors hover:bg-surface-hover hover:text-foreground"
                title={p.path}
              >
                <FolderHeart size={13} className="shrink-0 text-accent" aria-hidden />
                <span className="truncate">{p.name}</span>
              </button>
            ))}
          </div>
        )}

        {/* Quick Access */}
        <div className={discoveredProjects.length > 0 ? "mt-2" : "mt-3"}>
          <div className="px-4 py-1 text-metadata font-medium uppercase tracking-wide text-foreground-subtle">Quick Access</div>
          {(() => {
            const hasDesktop = locations.some((loc) => loc.id === "desktop");
            const renderRecycleBinButton = () => (
              <button
                key="virtual-archive-recycle-bin"
                onClick={() => {
                  if (onNavigateToRecovery) onNavigateToRecovery();
                }}
                className="flex w-full items-center gap-2 px-4 py-1.5 text-caption text-foreground-muted transition-colors hover:bg-surface-hover hover:text-foreground group"
                title="ArchiveMaster Recycle Bin"
              >
                <Trash2 size={13} className="shrink-0 text-accent group-hover:text-accent-hover" aria-hidden />
                <span className="truncate">ArchiveMaster Recycle Bin</span>
              </button>
            );

            return (
              <>
                {!hasDesktop && renderRecycleBinButton()}
                {locations.map((loc) => {
                  let icon = <Folder size={13} className="shrink-0 text-info" aria-hidden />;
                  if (loc.id === "desktop") icon = <Monitor size={13} className="shrink-0 text-info" aria-hidden />;
                  else if (loc.id === "documents") icon = <FileText size={13} className="shrink-0 text-info" aria-hidden />;
                  else if (loc.id === "downloads") icon = <Download size={13} className="shrink-0 text-info" aria-hidden />;
                  else if (loc.id === "pictures") icon = <PictureInPicture2 size={13} className="shrink-0 text-info" aria-hidden />;
                  else if (loc.id === "videos") icon = <Video size={13} className="shrink-0 text-info" aria-hidden />;
                  else if (loc.id === "music") icon = <Music size={13} className="shrink-0 text-info" aria-hidden />;
                  return (
                    <React.Fragment key={loc.id}>
                      <button
                        onClick={() => loadDirectory(loc.path)}
                        className="flex w-full items-center gap-2 px-4 py-1.5 text-caption text-foreground-muted transition-colors hover:bg-surface-hover hover:text-foreground"
                      >
                        {icon}
                        <span className="truncate">{loc.name}</span>
                      </button>
                      {loc.id === "desktop" && renderRecycleBinButton()}
                    </React.Fragment>
                  );
                })}
              </>
            );
          })()}
        </div>

        {/* Drives */}
        {volumes.length > 0 && (
          <div className="mt-2">
            <div className="px-4 py-1 text-metadata font-medium uppercase tracking-wide text-foreground-subtle">Drives</div>
            {volumes.map((v) => (
              <button
                key={v.id}
                onClick={() => loadDirectory(v.path)}
                className="flex w-full items-center gap-2 truncate px-4 py-1.5 text-caption text-foreground-muted transition-colors hover:bg-surface-hover hover:text-foreground"
                title={v.path}
              >
                <HardDrive size={13} className="shrink-0 text-foreground-subtle" aria-hidden />
                <span className="truncate">{v.name}</span>
              </button>
            ))}
          </div>
        )}

        {/* Current browsing context indicator */}
        {isBrowsing && (
          <div className="mt-auto border-t border-border-subtle p-3">
            <div className="truncate font-mono text-metadata text-foreground-subtle" title={currentPath || ""}>
              {currentPath || "No path"}
            </div>
          </div>
        )}
      </aside>

      {/* ─── Main content ────────────────────────────────────────────────── */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* ─── Navigation bar ──────────────────────────────────────────── */}
        {isBrowsing && (
          <div className="flex items-center gap-1 border-b border-border-subtle bg-surface px-3 py-1.5">
            <IconButton aria-label="Back" tooltip="Back" onClick={goBack} disabled={historyBack.length === 0}>
              <ChevronLeft size={16} />
            </IconButton>
            <IconButton aria-label="Forward" tooltip="Forward" onClick={goForward} disabled={historyForward.length === 0}>
              <ChevronRight size={16} />
            </IconButton>
            <IconButton aria-label="Up" tooltip="Up" onClick={goUp} disabled={!currentPath}>
              <ArrowUp size={16} />
            </IconButton>
            <IconButton aria-label="Refresh" tooltip="Refresh" onClick={reload}>
              <RotateCw size={16} />
            </IconButton>

            {/* Breadcrumb */}
            <div className="mx-2 flex flex-1 items-center gap-0.5 overflow-x-auto" style={{ scrollbarWidth: "none" }}>
              {breadcrumbs.map((b, i) => (
                <React.Fragment key={b.path}>
                  {i > 0 && <ChevronRight size={11} className="shrink-0 text-foreground-subtle" aria-hidden />}
                  <button
                    onClick={() => goTo(b.path)}
                    className={`whitespace-nowrap rounded px-1.5 py-0.5 font-mono text-caption transition-colors hover:bg-surface-hover ${
                      i === breadcrumbs.length - 1 ? "font-semibold text-foreground" : "text-foreground-muted"
                    }`}
                  >
                    {b.name || b.path}
                  </button>
                </React.Fragment>
              ))}
            </div>

            {/* Search */}
            <div className="relative w-56">
              <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-foreground-subtle" aria-hidden />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") void runSearch(searchQuery); }}
                placeholder="Search files..."
                className="w-full rounded-lg border border-border-subtle bg-surface-secondary py-1.5 pl-8 pr-7 text-caption text-foreground placeholder:text-foreground-subtle focus:border-accent focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
              {searchQuery && (
                <button
                  onClick={() => { setSearchQuery(""); setMode("browse"); setSearchResults([]); }}
                  aria-label="Clear search"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-foreground-muted hover:text-foreground"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          </div>
        )}

        {/* ─── Command bar ──────────────────────────────────────────────── */}
        {isBrowsing && !showDups && (
          <div className="flex items-center gap-1 border-b border-border-subtle/50 bg-surface px-3 py-1.5">
            <Button variant="ghost" size="sm" onClick={createFolder}>
              <FolderPlus size={14} /> New Folder
            </Button>
            <div className="mx-1 h-4 w-px bg-border" aria-hidden />
            <Button variant="ghost" size="sm" onClick={copySelected} disabled={selCount === 0} title="Copy (Ctrl+C)">
              <Copy size={14} /> Copy
            </Button>
            <Button variant="ghost" size="sm" onClick={cutSelected} disabled={selCount === 0} title="Cut (Ctrl+X)">
              <Scissors size={14} /> Cut
            </Button>
            <Button variant="ghost" size="sm" onClick={() => void pasteItems()} disabled={!clipboard && !hasOsClipboard} title="Paste (Ctrl+V)">
              <ClipboardPaste size={14} /> Paste
            </Button>
            <Button variant="ghost" size="sm" onClick={() => void copyPathSelected()} disabled={selCount === 0} title="Copy Path (Ctrl+Shift+C)">
              <MapPin size={14} /> Copy Path
            </Button>
            <div className="mx-1 h-4 w-px bg-border" aria-hidden />
            <Button
              variant="ghost"
              size="sm"
              onClick={() => { if (selCount === 1) { const p = [...selectedPaths][0]; const e = entries.find(x => x.path === p); if (e) { setRenameTarget(p); setRenameValue(e.name); setTimeout(() => renameInputRef.current?.focus(), 0); } } }}
              disabled={selCount !== 1}
              title="Rename (F2)"
            >
              <Pencil size={14} /> Rename
            </Button>
            <Button variant="ghost" size="sm" onClick={promptDeleteSelected} disabled={selCount === 0} className="text-error hover:bg-error-subtle hover:text-error" title="Delete to Recycle Bin (Delete)">
              <Trash2 size={14} /> Delete
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setShowProperties(true)} disabled={selCount === 0} title="Properties (Alt+Enter)">
              <FileText size={14} /> Properties
            </Button>
            <div className="mx-1 h-4 w-px bg-border" aria-hidden />
            <Button variant="ghost" size="sm" onClick={openSelectionComparison} disabled={selectedFileEntries.length < 2}>
              <GitCompareArrows size={14} /> Compare
            </Button>
            <div className="flex-1" />
            <Button variant="secondary" size="sm" onClick={() => void runDuplicateAnalysis()}>
              <ScanSearch size={14} /> Find Duplicates
            </Button>
            <div className="mx-1 h-4 w-px bg-border" aria-hidden />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm">
                  {viewMode === "large" ? <Grid3x3 size={14} /> : viewMode === "medium" ? <LayoutGrid size={14} /> : viewMode === "small" ? <Rows3 size={14} /> : viewMode === "list" ? <List size={14} /> : <AlignJustify size={14} />}
                  View
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="w-40">
                {(["large", "medium", "small", "list", "details"] as ViewMode[]).map((v) => (
                  <DropdownMenuItem key={v} onClick={() => setViewMode(v)} className="gap-2 text-caption">
                    {v === "large" ? <Grid3x3 size={14} /> : v === "medium" ? <LayoutGrid size={14} /> : v === "small" ? <Rows3 size={14} /> : v === "list" ? <List size={14} /> : <AlignJustify size={14} />}
                    <span>{v === "large" ? "Large Icons" : v === "medium" ? "Medium Icons" : v === "small" ? "Small Icons" : v === "list" ? "List" : "Details"}</span>
                    {viewMode === v && <Check size={12} className="ml-auto text-accent" />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <Button variant="ghost" size="sm" onClick={selectAll}>
              Select All
            </Button>
          </div>
        )}

        {/* ─── Duplicates header ───────────────────────────────────────── */}
        {showDups && (
          <div className="flex items-center gap-2 border-b border-border-subtle/50 bg-surface px-3 py-2">
            <IconButton aria-label="Close duplicate analysis" tooltip="Close" onClick={() => setMode("browse")}>
              <X size={16} />
            </IconButton>
            <span className="text-body font-semibold">Duplicate Analysis</span>
            {dupsRunning ? (
              <span className="flex items-center gap-1.5 text-caption text-foreground-muted">
                <Loader2 size={12} className="animate-spin" /> {dupsProgress}
              </span>
            ) : (
              <span className="text-caption text-foreground-muted">
                {filteredDupsGroups.length} groups found
              </span>
            )}
            <span className="ml-auto text-metadata text-foreground-subtle">
              {dupsTotalFiles} files · {formatSizeDisplay(filteredDupsGroups.reduce((s: number, g: DuplicateGroup) => s + (g.potentialSavings || 0), 0))} potential savings
            </span>
          </div>
        )}

        {/* ─── File area ────────────────────────────────────────────────── */}
        <div className="flex-1 flex overflow-hidden">
          <div className="flex-1 overflow-y-auto" style={{ scrollbarWidth: "thin", scrollbarColor: "#26262E transparent" }}>
            {/* Home */}
            {mode === "home" && (
              <div className="p-6">
                {discoveredProjects.length > 0 && (
                  <div className="mb-6">
                    <h2 className="mb-3 text-label font-medium uppercase tracking-wide text-foreground-subtle">ArchiveMaster Projects</h2>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {discoveredProjects.map((proj) => (
                        <button
                          key={proj.path}
                          onClick={() => goToProjectRoot(proj)}
                          className="rounded-lg border border-border-subtle bg-surface p-4 text-left transition-colors hover:border-accent/40 hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-focus-ring"
                        >
                          <div className="flex items-start gap-3">
                            <FolderHeart size={22} className="mt-0.5 shrink-0 text-accent" aria-hidden />
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-body font-semibold text-foreground">{proj.name}</div>
                              <div className="mt-1 space-y-0.5 text-caption text-foreground-muted">
                                <div>{proj.discCount} disc{proj.discCount !== 1 ? "s" : ""} · {proj.totalFiles.toLocaleString()} files · {proj.sizeFormatted}</div>
                                {proj.buildDate && <div>{formatDate(proj.buildDate)}</div>}
                              </div>
                            </div>
                            {proj.hasState && (
                              <StatusBadge status="warning" label="Paused" className="shrink-0" />
                            )}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {volumes.length > 0 && (
                  <div className="mb-6">
                    <h2 className="mb-3 text-label font-medium uppercase tracking-wide text-foreground-subtle">Drives</h2>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                      {volumes.map((v) => (
                        <button
                          key={v.id}
                          onClick={() => loadDirectory(v.path)}
                          className="flex items-center gap-2.5 rounded-lg border border-border-subtle bg-surface p-3 text-left transition-colors hover:border-accent/40 hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-focus-ring"
                        >
                          <HardDrive size={16} className="shrink-0 text-foreground-subtle" aria-hidden />
                          <div className="min-w-0">
                            <div className="truncate text-body-secondary font-medium text-foreground">{v.name}</div>
                            <div className="text-metadata text-foreground-subtle">{v.path}</div>
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div>
                  <h2 className="mb-3 text-label font-medium uppercase tracking-wide text-foreground-subtle">Quick Access</h2>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                    {(() => {
                      const hasDesktop = locations.some((loc) => loc.id === "desktop");
                      const renderRecycleBinCard = () => (
                        <button
                          key="virtual-archive-recycle-bin-card"
                          onClick={() => {
                            if (onNavigateToRecovery) onNavigateToRecovery();
                          }}
                          className="flex items-center gap-2.5 rounded-lg border border-accent/30 bg-surface p-3 text-left transition-colors hover:border-accent hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-focus-ring group"
                          title="ArchiveMaster Recycle Bin"
                        >
                          <Trash2 size={16} className="shrink-0 text-accent group-hover:text-accent-hover" aria-hidden />
                          <span className="truncate text-body-secondary font-medium text-foreground">ArchiveMaster Recycle Bin</span>
                        </button>
                      );

                      return (
                        <>
                          {!hasDesktop && renderRecycleBinCard()}
                          {locations.map((loc) => {
                            let Icon = Folder;
                            if (loc.id === "desktop") Icon = Monitor;
                            else if (loc.id === "documents") Icon = FileText;
                            else if (loc.id === "downloads") Icon = Download;
                            else if (loc.id === "pictures") Icon = PictureInPicture2;
                            else if (loc.id === "videos") Icon = Video;
                            else if (loc.id === "music") Icon = Music;
                            return (
                              <React.Fragment key={loc.id}>
                                <button
                                  onClick={() => loadDirectory(loc.path)}
                                  className="flex items-center gap-2.5 rounded-lg border border-border-subtle bg-surface p-3 text-left transition-colors hover:border-accent/40 hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-focus-ring"
                                >
                                  <Icon size={16} className="shrink-0 text-info" aria-hidden />
                                  <span className="truncate text-body-secondary font-medium text-foreground">{loc.name}</span>
                                </button>
                                {loc.id === "desktop" && renderRecycleBinCard()}
                              </React.Fragment>
                            );
                          })}
                        </>
                      );
                    })()}
                  </div>
                </div>

                {discoveredProjects.length === 0 && locations.length === 0 && volumes.length === 0 && (
                  <div className="py-20 text-center text-body text-foreground-muted">
                    <HardDrive size={40} className="mx-auto mb-4 opacity-30" />
                    <p>Access locations from the sidebar to browse files.</p>
                  </div>
                )}
              </div>
            )}

            {/* Duplicates */}
            {showDups && (
              <div className="p-4 space-y-3">
                {dupsRunning && (
                  <div className="flex items-center justify-center py-12 text-foreground-muted text-body flex-col gap-2">
                    <Loader2 size={24} className="animate-spin text-primary" />
                    <span>{dupsProgress}</span>
                  </div>
                )}
                {!dupsRunning && (
                  <div className="rounded-lg border border-border-subtle bg-surface p-3">
                    <div className="grid gap-2 md:grid-cols-3">
                      <label className="flex flex-col gap-1 text-metadata font-medium text-foreground-muted">
                        Classification
                        <select value={dupsKindFilter} onChange={(e) => setDupsKindFilter(e.target.value as typeof dupsKindFilter)} className="rounded border border-border-subtle bg-surface-secondary px-2 py-1.5 text-caption text-foreground focus:border-accent">
                          <option value="all">All</option>
                          <option value="exact">Exact</option>
                          <option value="near">Near Duplicate</option>
                          <option value="possible">Possible Match</option>
                        </select>
                      </label>
                      <label className="flex flex-col gap-1 text-metadata font-medium text-foreground-muted">
                        Media Type
                        <select value={dupsMediaFilter} onChange={(e) => setDupsMediaFilter(e.target.value as typeof dupsMediaFilter)} className="rounded border border-border-subtle bg-surface-secondary px-2 py-1.5 text-caption text-foreground focus:border-accent">
                          <option value="all">All</option>
                          <option value="images">Images</option>
                          <option value="videos">Videos</option>
                          <option value="documents">Documents</option>
                          <option value="pdf">PDF</option>
                          <option value="audio">Audio</option>
                          <option value="raw">RAW</option>
                          <option value="mixed">Mixed</option>
                          <option value="other">Other</option>
                        </select>
                      </label>
                      <label className="flex flex-col gap-1 text-metadata font-medium text-foreground-muted">
                        Similarity
                        <select value={dupsSimilarityFilter} onChange={(e) => setDupsSimilarityFilter(Number(e.target.value) as 70 | 80 | 90 | 95 | 100)} className="rounded border border-border-subtle bg-surface-secondary px-2 py-1.5 text-caption text-foreground focus:border-accent">
                          <option value={70}>70%</option>
                          <option value={80}>80%</option>
                          <option value={90}>90%</option>
                          <option value={95}>95%</option>
                          <option value={100}>100%</option>
                        </select>
                      </label>
                    </div>
                  </div>
                )}
                {!dupsRunning && dupsGroups.length === 0 && (
                  <div className="text-center py-12 text-foreground-muted text-body">No duplicates found.</div>
                )}
                {!dupsRunning && dupsGroups.length > 0 && filteredDupsGroups.length === 0 && (
                  <div className="text-center py-10 text-foreground-muted text-body">No groups match the current filters.</div>
                )}
                {filteredDupsGroups.slice(0, 100).map((g, gi) => (
                  <div key={g.id || gi} className="rounded-lg border border-border-subtle bg-surface p-3">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-body-secondary font-semibold text-foreground">
                        Group {gi + 1}: {g.files.length} files · {formatSizeDisplay(g.potentialSavings || 0)} savings
                      </span>
                      <div className="flex items-center gap-2">
                        <StatusBadge status="neutral" label={g.classification || (g.type === "exact" ? "exact" : "near")} />
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => openGroupComparison(g, gi)}
                          disabled={g.files.length < 2}
                        >
                          <GitCompareArrows size={13} /> Compare
                        </Button>
                      </div>
                    </div>
                    <div className="space-y-1">
                      {g.files.map((f, fi) => (
                        <div key={f.path + fi} className={`flex items-center gap-2 rounded px-2 py-0.5 text-caption text-foreground-muted ${fi === g.recommendedIdx ? "border border-accent/20 bg-accent-subtle" : ""}`}>
                          {kindIcon({ kind: "file", fileType: "file" }, 12)}
                          <span className="flex-1 truncate">{f.name || f.path}</span>
                          <span className="font-mono text-metadata">{formatSizeDisplay(f.size)}</span>
                          {fi === g.recommendedIdx && <StatusBadge status="success" label="KEEP" />}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Browse / Search */}
            {isBrowsing && !showDups && (
              <ContextMenu>
                <ContextMenuTrigger className="block h-full" disabled={isEmpty}>
                  {loading || searching ? (
                    <div className="flex items-center justify-center h-32 text-foreground-muted text-body">
                      <Loader2 size={18} className="animate-spin mr-2" />
                      Loading...
                    </div>
                  ) : displayedEntries.length === 0 ? (
                    <div className="text-center py-16 text-foreground-muted text-body">
                      {mode === "search" ? "No results found." : "This folder is empty."}
                    </div>
                  ) : viewMode === "details" ? (
                    /* ─── Details table ────────────────────────────────── */
                    <table className="w-full text-body">
                      <thead>
                        <tr className="sticky top-0 z-10 border-b border-border-subtle bg-surface">
                          <th className="w-8 px-2 text-center">
                            <input
                              type="checkbox"
                              checked={displayedEntries.length > 0 && selectedPaths.size === displayedEntries.length}
                              onChange={(e) => {
                                if (e.target.checked) selectAll();
                                else clearSelection();
                              }}
                              className="size-3.5 rounded border-border-subtle text-accent focus:ring-accent"
                              aria-label="Select all"
                            />
                          </th>
                          <th className="w-8"></th>
                          {(["name", "date", "size", "type"] as const).map((col) => (
                            <th key={col} onClick={() => handleSortChange(col)} className={`select-none cursor-pointer px-3 py-2 text-left text-metadata font-medium uppercase tracking-wide text-foreground-subtle transition-colors hover:text-foreground ${col === "name" ? "" : "hidden md:table-cell"}`}>
                              <span className="inline-flex items-center gap-1">
                                {col === "name" ? "Name" : col === "date" ? "Date Modified" : col === "size" ? "Size" : "Type"}
                                {sortBy === col && <ArrowUpDown size={10} className={sortAsc ? "" : "rotate-180"} />}
                              </span>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {displayedEntries.map((entry) => (
                          <tr
                            key={entry.path}
                            onClick={(e) => handleItemClick(entry.path, e)}
                            onDoubleClick={() => entry.kind === "folder" ? goTo(entry.path) : null}
                            className={`cursor-pointer border-b border-border-subtle/30 transition-colors hover:bg-surface-hover ${
                              selectedPaths.has(entry.path) ? "bg-selected-overlay" : ""
                            } ${clipboard?.op === "move" && clipboard.items.includes(entry.path) ? "opacity-50" : ""}`}
                          >
                            <td className="w-8 px-2 text-center" onClick={(e) => e.stopPropagation()}>
                              <input
                                type="checkbox"
                                checked={selectedPaths.has(entry.path)}
                                onChange={(e) => {
                                  e.stopPropagation();
                                  setSelectedPaths((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(entry.path)) next.delete(entry.path);
                                    else next.add(entry.path);
                                    return next;
                                  });
                                  setFocusedPath(entry.path);
                                }}
                                className="size-3.5 rounded border-border-subtle text-accent focus:ring-accent"
                                aria-label={`Select ${entry.name}`}
                              />
                            </td>
                            <td className="pl-1 pr-2">{kindIcon(entry, 14)}</td>
                            <td className="px-3 py-2">
                              {renameTarget === entry.path ? (
                                <input
                                  ref={renameInputRef}
                                  value={renameValue}
                                  onChange={(e) => setRenameValue(e.target.value)}
                                  onBlur={() => { void renameItem(entry.path, renameValue); }}
                                  onKeyDown={(e) => { if (e.key === "Enter") void renameItem(entry.path, renameValue); else if (e.key === "Escape") setRenameTarget(null); }}
                                  onClick={(e) => e.stopPropagation()}
                                  className="w-full rounded border border-accent/50 bg-surface px-2 py-0.5 font-mono text-caption text-foreground focus:outline-none"
                                  autoFocus
                                />
                              ) : (
                                <span className="block max-w-[400px] truncate font-mono text-caption text-foreground">{entry.name}</span>
                              )}
                            </td>
                            <td className="hidden px-3 py-2 font-mono text-caption text-foreground-muted md:table-cell">{formatDate(entry.modifiedAt)}</td>
                            <td className="hidden px-3 py-2 font-mono text-caption text-foreground-muted md:table-cell">{entry.sizeFormatted || (entry.kind === "folder" ? "—" : formatSizeDisplay(entry.size))}</td>
                            <td className="hidden px-3 py-2 text-caption text-foreground-muted md:table-cell">{entry.extension || entry.fileType}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    /* ─── Icon views ───────────────────────────────────── */
                    <div
                      onClick={(e) => {
                        if (e.target === e.currentTarget) clearSelection();
                      }}
                      className={`p-3 grid gap-2 ${
                        viewMode === "large" ? "grid-cols-4 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-8 xl:grid-cols-10" :
                        viewMode === "medium" ? "grid-cols-5 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10 xl:grid-cols-12" :
                        viewMode === "small" ? "grid-cols-8 sm:grid-cols-10 md:grid-cols-12 lg:grid-cols-14" :
                        "grid-cols-1"
                      }`}
                    >
                      {displayedEntries.map((entry) => (
                        <button
                          key={entry.path}
                          onClick={(e) => handleItemClick(entry.path, e)}
                          onDoubleClick={() => entry.kind === "folder" ? goTo(entry.path) : null}
                          aria-pressed={selectedPaths.has(entry.path)}
                          className={`flex flex-col items-center rounded-lg p-2 text-center transition-colors cursor-pointer focus-visible:ring-2 focus-visible:ring-focus-ring ${
                            selectedPaths.has(entry.path) ? "bg-selected-overlay ring-1 ring-accent/40" : "hover:bg-surface-hover"
                          } ${viewMode === "list" ? "flex-row gap-3 px-3 py-1.5 text-left" : ""} ${
                            clipboard?.op === "move" && clipboard.items.includes(entry.path) ? "opacity-50" : ""
                          }`}
                        >
                          <div className={`flex items-center justify-center ${viewMode === "large" ? "w-14 h-14" : viewMode === "medium" ? "w-11 h-11" : viewMode === "small" ? "w-8 h-8" : "w-5 h-5"} mb-1 overflow-hidden`}>
                            {viewMode !== "list" ? renderThumbContent(entry) : kindIcon(entry, 14)}
                          </div>
                          {renameTarget === entry.path ? (
                            <input
                              ref={renameInputRef}
                              value={renameValue}
                              onChange={(e) => setRenameValue(e.target.value)}
                              onBlur={() => { void renameItem(entry.path, renameValue); }}
                              onKeyDown={(e) => { if (e.key === "Enter") void renameItem(entry.path, renameValue); else if (e.key === "Escape") setRenameTarget(null); }}
                              onClick={(e) => e.stopPropagation()}
                              className="w-full rounded border border-accent/50 bg-surface px-1 py-0 text-center font-mono text-caption text-foreground focus:outline-none"
                              autoFocus
                            />
                          ) : (
                            <span className={`font-mono leading-tight text-foreground line-clamp-2 break-all ${
                              viewMode === "large" ? "w-16 text-caption" : viewMode === "medium" ? "w-14 text-caption" : viewMode === "small" ? "w-12 text-metadata" : "flex-1 text-caption"
                            }`}>{entry.name}</span>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </ContextMenuTrigger>
                <ContextMenuContent className="w-56">
                  {selCount === 1 && singleSelEntry && singleSelEntry.kind === "folder" && (
                    <ContextMenuItem onClick={() => goTo(singleSelEntry.path)}>Open</ContextMenuItem>
                  )}
                  <ContextMenuItem onClick={createFolder}>New Folder</ContextMenuItem>
                  <ContextMenuSeparator />
                  <ContextMenuItem disabled={selCount === 0} onClick={copySelected}>Copy<ContextMenuShortcut>Ctrl+C</ContextMenuShortcut></ContextMenuItem>
                  <ContextMenuItem disabled={selCount === 0} onClick={cutSelected}>Cut<ContextMenuShortcut>Ctrl+X</ContextMenuShortcut></ContextMenuItem>
                  <ContextMenuItem disabled={!clipboard && !hasOsClipboard} onClick={() => void pasteItems()}>Paste<ContextMenuShortcut>Ctrl+V</ContextMenuShortcut></ContextMenuItem>
                  <ContextMenuItem disabled={selCount === 0} onClick={() => void copyPathSelected()}>Copy Path<ContextMenuShortcut>Ctrl+Shift+C</ContextMenuShortcut></ContextMenuItem>
                  {selCount === 1 && (
                    <ContextMenuItem onClick={() => { const p = [...selectedPaths][0]; const e = entries.find(x => x.path === p); if (e) { setRenameTarget(p); setRenameValue(e.name); setTimeout(() => renameInputRef.current?.focus(), 0); } }}>Rename<ContextMenuShortcut>F2</ContextMenuShortcut></ContextMenuItem>
                  )}
                  <ContextMenuSeparator />
                  <ContextMenuItem disabled={selCount === 0} onClick={promptDeleteSelected} className="text-error">Delete<ContextMenuShortcut>Del</ContextMenuShortcut></ContextMenuItem>
                  <ContextMenuItem disabled={selCount === 0} onClick={() => setShowProperties(true)}>Properties<ContextMenuShortcut>Alt+Enter</ContextMenuShortcut></ContextMenuItem>
                  <ContextMenuSeparator />
                  <ContextMenuItem disabled={selectedFileEntries.length < 2} onClick={openSelectionComparison}>Compare<ContextMenuShortcut>2+ files</ContextMenuShortcut></ContextMenuItem>
                  <ContextMenuSeparator />
                  <ContextMenuItem onClick={selectAll}>Select All<ContextMenuShortcut>Ctrl+A</ContextMenuShortcut></ContextMenuItem>
                  <ContextMenuSub>
                    <ContextMenuSubTrigger>Sort by</ContextMenuSubTrigger>
                    <ContextMenuSubContent className="w-40">
                      {(["name", "date", "size", "type"] as const).map((s) => (
                        <ContextMenuItem key={s} onClick={() => { setSortBy(s); setSortAsc(true); }}>
                          {s === "name" ? "Name" : s === "date" ? "Date" : s === "size" ? "Size" : "Type"}
                          {sortBy === s && <Check size={12} className="ml-auto" />}
                        </ContextMenuItem>
                      ))}
                    </ContextMenuSubContent>
                  </ContextMenuSub>
                  <ContextMenuSub>
                    <ContextMenuSubTrigger>View</ContextMenuSubTrigger>
                    <ContextMenuSubContent className="w-40">
                      {(["large", "medium", "small", "list", "details"] as ViewMode[]).map((v) => (
                        <ContextMenuItem key={v} onClick={() => setViewMode(v)}>
                          {v === "large" ? "Large Icons" : v === "medium" ? "Medium Icons" : v === "small" ? "Small Icons" : v === "list" ? "List" : "Details"}
                          {viewMode === v && <Check size={12} className="ml-auto" />}
                        </ContextMenuItem>
                      ))}
                    </ContextMenuSubContent>
                  </ContextMenuSub>
                </ContextMenuContent>
              </ContextMenu>
            )}
          </div>

          {/* ─── Details Pane ──────────────────────────────────────────── */}
          {isBrowsing && !showDups && selCount === 1 && (
            <aside className="w-56 min-w-[14rem] overflow-y-auto border-l border-border-subtle bg-surface p-3" style={{ scrollbarWidth: "thin", scrollbarColor: "#26262E transparent" }}>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-metadata font-medium uppercase tracking-wide text-foreground-subtle">Details</span>
                <button onClick={clearSelection} aria-label="Close details" className="rounded p-0.5 text-foreground-muted hover:text-foreground"><X size={12} /></button>
              </div>
              {metadataLoading ? (
                <div className="flex justify-center py-6"><Loader2 size={16} className="animate-spin text-foreground-muted" /></div>
              ) : metadataResult?.ok ? (
                <div className="space-y-2 text-caption">
                  {metadataResult.image?.available && (
                    <div className="mb-2 flex aspect-square w-full items-center justify-center overflow-hidden rounded-md bg-surface-secondary">
                      {(() => {
                        const cached = thumbnailCache.get(metadataResult.path || "");
                        if (cached) return <img src={cached} alt="" className="h-full w-full object-cover" />;
                        if (singleSelEntry) void getThumbnailUrl(singleSelEntry.path, "large");
                        return kindIcon({ kind: "file", fileType: metadataResult.fileType }, 32);
                      })()}
                    </div>
                  )}
                  <div className="flex justify-between"><span className="text-foreground-muted">Name</span><span className="max-w-[120px] truncate text-right font-medium text-foreground">{metadataResult.name}</span></div>
                  <div className="flex justify-between"><span className="text-foreground-muted">Type</span><span className="text-right text-foreground">{metadataResult.fileType || metadataResult.extension}</span></div>
                  <div className="flex justify-between"><span className="text-foreground-muted">Kind</span><span className="text-right text-foreground">{metadataResult.kind}</span></div>
                  <div className="flex justify-between"><span className="text-foreground-muted">Size</span><span className="text-right font-mono text-foreground">{metadataResult.sizeFormatted || formatSizeDisplay(metadataResult.size || 0)}</span></div>
                  <div className="flex justify-between"><span className="text-foreground-muted">Modified</span><span className="text-right font-mono text-metadata text-foreground">{formatDate(metadataResult.modifiedAt || "")}</span></div>
                  {metadataResult.createdAt && (
                    <div className="flex justify-between"><span className="text-foreground-muted">Created</span><span className="text-right font-mono text-metadata text-foreground">{formatDate(metadataResult.createdAt)}</span></div>
                  )}
                  {metadataResult.image?.available && (
                    <>
                      <div className="mt-2 border-t border-border-subtle pt-2" />
                      <div className="text-metadata font-medium uppercase tracking-wide text-foreground-subtle">Image</div>
                      {metadataResult.image.width && <div className="flex justify-between"><span className="text-foreground-muted">Dimensions</span><span className="text-right font-mono text-foreground">{metadataResult.image.width} × {metadataResult.image.height}</span></div>}
                      {metadataResult.image.format && <div className="flex justify-between"><span className="text-foreground-muted">Format</span><span className="text-right text-foreground">{metadataResult.image.format}</span></div>}
                    </>
                  )}
                  {metadataResult.exif && (
                    <>
                      <div className="mt-2 border-t border-border-subtle pt-2" />
                      <div className="text-metadata font-medium uppercase tracking-wide text-foreground-subtle">EXIF</div>
                      {metadataResult.exif.camera && <div className="flex justify-between"><span className="text-foreground-muted">Camera</span><span className="text-right text-metadata text-foreground">{[metadataResult.exif.camera.make, metadataResult.exif.camera.model].filter(Boolean).join(" ") || "—"}</span></div>}
                      {metadataResult.exif.iso != null && <div className="flex justify-between"><span className="text-foreground-muted">ISO</span><span className="text-right font-mono text-foreground">{metadataResult.exif.iso}</span></div>}
                      {metadataResult.exif.exposure && <div className="flex justify-between"><span className="text-foreground-muted">Exposure</span><span className="text-right text-foreground">{metadataResult.exif.exposure}</span></div>}
                      {metadataResult.exif.focal && <div className="flex justify-between"><span className="text-foreground-muted">Focal</span><span className="text-right text-foreground">{metadataResult.exif.focal}</span></div>}
                      {metadataResult.exif.hasGps && <div className="flex justify-between"><span className="text-foreground-muted">GPS</span><span className="flex items-center gap-1 text-right text-foreground"><MapPin size={10} className="text-success" /> Available</span></div>}
                    </>
                  )}
                </div>
              ) : (
                <div className="py-4 text-center text-caption text-foreground-muted">Select a file to see details.</div>
              )}
            </aside>
          )}
        </div>

        {/* ─── Status bar ───────────────────────────────────────────────── */}
        {isBrowsing && !showDups && (
          <div className="flex items-center justify-between border-t border-border-subtle bg-surface px-3 py-0.5 font-mono text-metadata text-foreground-subtle">
            <span>{displayedEntries.length} item{displayedEntries.length !== 1 ? "s" : ""}{selCount > 0 ? ` · ${selCount} selected` : ""}</span>
            <span>
              {clipboard ? `${clipboard.op === "copy" ? "Copied" : "Cut"} ${clipboard.items.length} item(s) — Ctrl+V to paste` : ""}
            </span>
          </div>
        )}
      </div>

      {/* ─── Comparison Workspace overlay ───────────────────────────────── */}
      {comparisonOpen && (
        <ComparisonWorkspace
          key={comparisonGroupIndex ?? 0}
          files={comparisonFiles}
          duplicateGroup={comparisonGroup}
          onClose={closeComparison}
          onDeleted={handleComparisonDeleted}
          canPreviousGroup={comparisonGroupIndex != null && comparisonGroupIndex > 0}
          canNextGroup={comparisonGroupIndex != null && comparisonGroupIndex < filteredDupsGroups.length - 1}
          onPreviousGroup={() => openAdjacentGroupComparison(-1)}
          onNextGroup={() => openAdjacentGroupComparison(1)}
          onKeepBoth={handleComparisonKeepBoth}
          onSkipGroup={handleComparisonSkip}
          groupCurrent={comparisonGroupIndex != null ? comparisonGroupIndex + 1 : undefined}
          groupTotal={filteredDupsGroups.length}
        />
      )}

      {/* ─── Delete Confirmation Dialog ─────────────────────────────────── */}
      <Dialog open={confirmDeleteOpen} onOpenChange={setConfirmDeleteOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-foreground">
              <Trash2 className="text-error" size={18} />
              Move to ArchiveMaster Recycle Bin
            </DialogTitle>
            <DialogDescription className="text-foreground-muted">
              Are you sure you want to move {selCount} selected item{selCount > 1 ? "s" : ""} to the ArchiveMaster Recycle Bin?
            </DialogDescription>
          </DialogHeader>
          <div className="py-2 text-caption text-foreground-muted">
            Items can be restored to their original location at any time from the ArchiveMaster Recycle Bin.
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="secondary" onClick={() => setConfirmDeleteOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => void executeDelete()}>
              <Trash2 size={14} /> Move to Recycle Bin
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ─── Properties Dialog ─────────────────────────────────────────── */}
      <Dialog open={showProperties} onOpenChange={setShowProperties}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-foreground">
              <FileText className="text-accent" size={18} />
              {selCount === 1 ? (singleSelEntry?.name || "Item Properties") : `${selCount} Items Selected`}
            </DialogTitle>
            <DialogDescription className="text-foreground-muted">
              {selCount === 1 ? "Item details and filesystem attributes" : "Aggregated details for selected items"}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2 text-caption">
            {selCount === 1 && singleSelEntry ? (
              <>
                <div className="flex justify-between border-b border-border-subtle/40 pb-1.5">
                  <span className="text-foreground-muted">Type:</span>
                  <span className="font-medium text-foreground">
                    {singleSelEntry.kind === "folder" ? "File folder" : singleSelEntry.fileType ? `${singleSelEntry.fileType.toUpperCase()} file (${singleSelEntry.extension || ""})` : (singleSelEntry.extension || "File")}
                  </span>
                </div>
                <div className="flex justify-between border-b border-border-subtle/40 pb-1.5">
                  <span className="text-foreground-muted">Size:</span>
                  <span className="font-mono text-foreground">
                    {singleSelEntry.sizeFormatted || (singleSelEntry.kind === "folder" ? "—" : formatSizeDisplay(singleSelEntry.size))}
                  </span>
                </div>
                <div className="flex flex-col gap-1 border-b border-border-subtle/40 pb-1.5">
                  <span className="text-foreground-muted">Location:</span>
                  <span className="font-mono text-metadata text-foreground break-all select-all">
                    {getParentDir(singleSelEntry.path)}
                  </span>
                </div>
                <div className="flex justify-between border-b border-border-subtle/40 pb-1.5">
                  <span className="text-foreground-muted">Date Modified:</span>
                  <span className="font-mono text-foreground">{formatDate(singleSelEntry.modifiedAt)}</span>
                </div>
                {singleSelEntry.createdAt && (
                  <div className="flex justify-between border-b border-border-subtle/40 pb-1.5">
                    <span className="text-foreground-muted">Date Created:</span>
                    <span className="font-mono text-foreground">{formatDate(singleSelEntry.createdAt)}</span>
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="flex justify-between border-b border-border-subtle/40 pb-1.5">
                  <span className="text-foreground-muted">Selected Count:</span>
                  <span className="font-medium text-foreground">{selCount} items</span>
                </div>
                <div className="flex justify-between border-b border-border-subtle/40 pb-1.5">
                  <span className="text-foreground-muted">Total Size:</span>
                  <span className="font-mono text-foreground">{formatSizeDisplay(selectedTotalBytes)}</span>
                </div>
                <div className="flex flex-col gap-1 border-b border-border-subtle/40 pb-1.5">
                  <span className="text-foreground-muted">Location:</span>
                  <span className="font-mono text-metadata text-foreground break-all select-all">
                    {currentPath || "Various"}
                  </span>
                </div>
              </>
            )}
          </div>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setShowProperties(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ─── Toast ──────────────────────────────────────────────────────── */}
      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 bg-surface border border-border-subtle rounded-lg px-4 py-2 text-caption text-foreground shadow-lg animate-in fade-in slide-in-from-bottom-2">
          {toast}
        </div>
      )}
    </div>
  );
}
