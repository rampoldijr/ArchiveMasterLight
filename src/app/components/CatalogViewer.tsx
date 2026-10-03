import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Search, ExternalLink, Trash2, ChevronLeft, ChevronRight, Maximize2, ZoomIn, ZoomOut, Image as ImageIcon, FileText, Film, Music, FileArchive, X, FolderOpen, Edit3, Move, Grid3x3, List, Rows3, LayoutGrid, AlignJustify, Copy, Scissors, ClipboardPaste } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/dropdown-menu";
import ComparisonWorkspace from "./ComparisonWorkspace";
import { resolvePreviewExtension } from "./comparisonPreviewResolver";
import { buildDuplicateExceptionKeyFromPaths } from "../duplicateDecisionPersistence";
import { Button, IconButton, StatusBadge, PageHeader } from "./ui/design";
import CatalogSearchPanel from "./CatalogSearchPanel";
import type { ArchiveSearchResult } from "../../types/electron";

type ViewerFile = {
  name: string;
  relPath: string;
  absolutePath: string;
  size: number;
  sizeFormatted: string;
  modifiedAt: string;
  extension: string;
  fileType: string;
  indexSha?: string | null;
  indexOffline?: boolean;
  capabilities: { catalogable: boolean; previewable: boolean; thumbnailable: boolean; heicPreview: boolean; openable: boolean; type: string; extension: string };
};
type ViewMode = "large" | "medium" | "small" | "list" | "details";
type SortBy = "name" | "date" | "size" | "type";

function decodeTextPreview(dataUrl: string): string {
  try {
    const comma = dataUrl.indexOf(",");
    if (comma < 0) return "Preview unavailable.";
    const raw = atob(dataUrl.slice(comma + 1));
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    let text = new TextDecoder("utf-8").decode(bytes);
    if (text.length > 100000) text = text.slice(0, 100000) + "\n… (preview truncated)";
    return text;
  } catch {
    return "Preview unavailable.";
  }
}

interface CatalogViewerProps {
  duplicateExceptions?: string[];
  onDuplicateDecision?: (payload: { action: "keep-both" | "skipped"; files: string[]; exceptionKey?: string }) => void;
}

interface CatalogSessionState {
  archiveRoot: string;
  discs: string[];
  selectedDisc: string;
  files: ViewerFile[];
  query: string;
  selectedIdx: number;
  viewMode: ViewMode;
  sortBy: SortBy;
  sortAsc: boolean;
  searchResults: ArchiveSearchResult[];
  searchActive: boolean;
  indexPath: string | null;
}

let catalogSession: CatalogSessionState = {
  archiveRoot: "",
  discs: [],
  selectedDisc: "",
  files: [],
  query: "",
  selectedIdx: -1,
  viewMode: "large",
  sortBy: "name",
  sortAsc: true,
  searchResults: [],
  searchActive: false,
  indexPath: null,
};

export default function CatalogViewer({ duplicateExceptions = [], onDuplicateDecision }: CatalogViewerProps) {
  const [archiveRoot, setArchiveRoot] = useState<string>(() => catalogSession.archiveRoot);
  const [discs, setDiscs] = useState<string[]>(() => catalogSession.discs);
  const [selectedDisc, setSelectedDisc] = useState<string>(() => catalogSession.selectedDisc);
  const [files, setFiles] = useState<ViewerFile[]>(() => catalogSession.files);
  const [query, setQuery] = useState(() => catalogSession.query);
  const [selectedIdx, setSelectedIdx] = useState<number>(() => catalogSession.selectedIdx);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [quickViewOpen, setQuickViewOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [thumbUrls, setThumbUrls] = useState<Map<string,string>>(new Map());
  const previewCache = useRef<Map<string,string>>(new Map());
  const [selectedRels, setSelectedRels] = useState<Set<string>>(new Set());
  const [viewMode, setViewMode] = useState<ViewMode>(() => catalogSession.viewMode);
  const [sortBy, setSortBy] = useState<SortBy>(() => catalogSession.sortBy);
  const [sortAsc, setSortAsc] = useState(() => catalogSession.sortAsc);
  const [dupsGroups, setDupsGroups] = useState<DuplicateGroup[]>([]);
  const [comparisonOpen, setComparisonOpen] = useState(false);
  const [comparisonFiles, setComparisonFiles] = useState<FileSystemEntry[]>([]);
  const [comparisonGroup, setComparisonGroup] = useState<DuplicateGroup | undefined>(undefined);

  // MB52 audit fix — project database search results are shown THROUGH the
  // existing viewer (never a second file view). When search is active, the
  // loaded files are replaced by the index search results.
  const [searchResults, setSearchResults] = useState<ArchiveSearchResult[]>(() => catalogSession.searchResults);
  const [searchActive, setSearchActive] = useState(() => catalogSession.searchActive);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [openMessage, setOpenMessage] = useState<{ text: string; offline?: boolean } | null>(null);
  const [indexPath, setIndexPath] = useState<string | null>(() => catalogSession.indexPath);

  useEffect(() => {
    catalogSession = {
      archiveRoot,
      discs,
      selectedDisc,
      files,
      query,
      selectedIdx,
      viewMode,
      sortBy,
      sortAsc,
      searchResults,
      searchActive,
      indexPath,
    };
  }, [archiveRoot, discs, selectedDisc, files, query, selectedIdx, viewMode, sortBy, sortAsc, searchResults, searchActive, indexPath]);

  const resetCatalogView = useCallback(() => {
    catalogSession = {
      archiveRoot: "",
      discs: [],
      selectedDisc: "",
      files: [],
      query: "",
      selectedIdx: -1,
      viewMode: "large",
      sortBy: "name",
      sortAsc: true,
      searchResults: [],
      searchActive: false,
      indexPath: null,
    };
    setArchiveRoot("");
    setDiscs([]);
    setSelectedDisc("");
    setFiles([]);
    setQuery("");
    setSelectedIdx(-1);
    setPreviewUrl(null);
    setPreviewError(null);
    setQuickViewOpen(false);
    setFullscreen(false);
    setThumbUrls(new Map());
    previewCache.current.clear();
    setSelectedRels(new Set());
    setSearchResults([]);
    setSearchActive(false);
    setSearchError(null);
    setOpenMessage(null);
    setIndexPath(null);
  }, []);

  const mappedSearchFiles = useMemo<ViewerFile[]>(() => searchResults.map((r) => ({
    name: r.file.name,
    relPath: r.file.archivedRelPath,
    absolutePath: r.location || r.file.archivedRelPath,
    size: r.file.sizeBytes ?? 0,
    sizeFormatted: `${((r.file.sizeBytes ?? 0) / 1024).toFixed(1)} KB`,
    modifiedAt: r.file.modifiedAt || r.file.createdAt || "",
    extension: r.file.ext || "",
    fileType: r.file.type || "file",
    indexSha: r.file.sha256,
    indexOffline: !r.accessible,
    capabilities: {
      catalogable: true,
      previewable: false,
      thumbnailable: false,
      heicPreview: false,
      openable: r.accessible,
      type: r.file.type || "file",
      extension: r.file.ext || "",
    },
  })), [searchResults]);

  useEffect(()=>{ console.log("CatalogViewer mounted"); }, []);
  useEffect(()=>{
    const onErr=(e: ErrorEvent)=> console.error("CatalogViewer window error", e.message, e.error?.stack);
    const onRej=(e: PromiseRejectionEvent)=> console.error("CatalogViewer unhandledrejection", e.reason);
    window.addEventListener("error", onErr);
    window.addEventListener("unhandledrejection", onRej);
    return()=>{ window.removeEventListener("error", onErr); window.removeEventListener("unhandledrejection", onRej); };
  }, []);

  const api = (globalThis as unknown as { archiveMaster?: Record<string, unknown> }).archiveMaster as unknown as {
    listCatalogs: (r:string)=>Promise<{ok:boolean; discs:string[]; master:string|null; error?:string}>;
    loadCatalogFiles: (r:string,d:string)=>Promise<{ok:boolean; files:ViewerFile[]; error?:string}>;
    getCatalogPreview: (r:string,p:string, opts?:{width?:number;height?:number;quality?:number})=>Promise<{ok:boolean; dataUrl?:string; error?:string}>;
    openCatalogFile: (r:string,p:string)=>Promise<{ok:boolean; error?:string}>;
    indexOpen: (indexPath: string, sha256: string, verifyHash?: boolean) => Promise<{ ok: boolean; error?: string; offline?: unknown }>;
    copyItems: (sources:string[], destDir:string)=>Promise<{ok:boolean; copied?:string[]; moved?:string[]; errors?:{path:string; error:string}[]}>;
    moveItems: (sources:string[], destDir:string)=>Promise<{ok:boolean; copied?:string[]; moved?:string[]; errors?:{path:string; error:string}[]}>;
    clipboardSetFiles?: (sources:string[], action:"copy"|"cut")=>Promise<{ok:boolean; error?:string}>;
    clipboardGetFiles?: ()=>Promise<{ok:boolean; sources?:string[]; effect?:number; error?:string}>;
    deleteCatalogFile: (r:string,p:string)=>Promise<{ok:boolean; error?:string}>;
    renameCatalogFile: (r:string,p:string,newName:string)=>Promise<{ok:boolean; newRelPath?:string; error?:string}>;
    moveCatalogFile: (r:string,p:string, destDisc:string)=>Promise<{ok:boolean; newRelPath?:string; error?:string}>;
    openSourceFolder: (r:string,p:string)=>Promise<{ok:boolean; error?:string}>;
    openDirectoryDialog: ()=>Promise<{canceled:boolean; path:string|null}>;
    analyzeDuplicates: (root:string, type?:string)=>Promise<{ok:boolean; groups:DuplicateGroup[]; error?:string}>;
    onDuplicateProgress: (cb:(d:{phase:string})=>void)=>()=>void;
  } | undefined;

  const chooseArchiveRoot = useCallback(async () => {
    if (!api?.openDirectoryDialog) return;
    const res = await api.openDirectoryDialog();
    if (!res.canceled && res.path) setArchiveRoot(res.path);
  }, [api]);

  const loadDiscs = useCallback(async (root: string) => {
    if (!api || !root) return;
    const res = await api.listCatalogs(root);
    if (res.ok) {
      setDiscs(res.discs);
      if (res.discs.length>0 && !selectedDisc) setSelectedDisc(res.discs[0]);
    }
  }, [api, selectedDisc]);

  useEffect(()=>{ if (archiveRoot) void loadDiscs(archiveRoot); }, [archiveRoot, loadDiscs]);

useEffect(()=>{
    if (!api || !archiveRoot || !selectedDisc || searchActive) { setFiles([]); return; }
    void (async()=>{
      const res = await api.loadCatalogFiles(archiveRoot, selectedDisc);
      if (res.ok) setFiles(res.files); else setFiles([]);
      setSelectedIdx(-1); setPreviewUrl(null); setPreviewError(null); setQuickViewOpen(false); setFullscreen(false);
      setThumbUrls(new Map());
      previewCache.current.clear();
      setSelectedRels(new Set());
    })();
  }, [api, archiveRoot, selectedDisc, searchActive]);

  const displayedFiles = useMemo(() => (searchActive ? mappedSearchFiles : files), [searchActive, mappedSearchFiles, files]);

  const filteredBase = useMemo(()=>{
    const q = query.trim().toLowerCase();
    if (!q) return displayedFiles;
    return displayedFiles.filter(f=> f.name.toLowerCase().includes(q) || f.relPath.toLowerCase().includes(q) || f.extension.toLowerCase().includes(q));
  }, [displayedFiles, query]);

  const filtered = useMemo(()=>{
    const list=[...filteredBase];
    list.sort((a,b)=>{
      let cmp=0;
      switch(sortBy){
        case "name": cmp=a.name.localeCompare(b.name); break;
        case "date": cmp=(b.modifiedAt||"").localeCompare(a.modifiedAt||""); break;
        case "size": cmp=a.size-b.size; break;
        case "type": cmp=(a.extension||"").localeCompare(b.extension||""); break;
      }
      return sortAsc?cmp:-cmp;
    });
    return list;
  }, [filteredBase, sortBy, sortAsc]);

  const selected = selectedIdx>=0 && selectedIdx<filtered.length ? filtered[selectedIdx] : null;

  const lastSelectedIdxRef = useRef<number | null>(null);
  const toggleSelect = useCallback((rel:string, ctrl:boolean, shift:boolean, idx:number)=>{
    if(shift && lastSelectedIdxRef.current !== null){
      const start=Math.min(lastSelectedIdxRef.current, idx);
      const end=Math.max(lastSelectedIdxRef.current, idx);
      const range=filtered.slice(start, end+1).map(f=>f.relPath);
      setSelectedRels(prev=>{
        const next=new Set(prev);
        for(const r of range) next.add(r);
        return next;
      });
    } else {
      setSelectedRels(prev=>{
        const next=new Set(prev);
        if(ctrl){
          if(next.has(rel)) next.delete(rel); else next.add(rel);
        } else {
          next.clear(); next.add(rel);
        }
        return next;
      });
      lastSelectedIdxRef.current=idx;
    }
  }, [filtered]);

  const selectAll = useCallback(()=>{
    setSelectedRels(new Set(filtered.map(f=>f.relPath)));
  }, [filtered]);

  const handleSelect = useCallback((e: React.MouseEvent, rel:string, idx:number)=>{
    const ctrl = e.ctrlKey || e.metaKey;
    const shift = e.shiftKey;
    toggleSelect(rel, ctrl, shift, idx);
  }, [toggleSelect]);

const clearSelection = useCallback(()=> setSelectedRels(new Set()), []);

  // ── Clipboard: Copy / Cut / Paste — REAL Windows OS clipboard (MB54 audit).
  // Copy/Cut write the Windows clipboard so the user can Ctrl+V in File
  // Explorer; Paste reads the clipboard (from ArchiveMaster or Explorer) and
  // routes the file operation through the main-process files engine.
  const absolutePathsOf = useCallback((rels: Set<string>): string[] =>
    Array.from(rels).map((rel) => displayedFiles.find((f) => f.relPath === rel)?.absolutePath).filter((p): p is string => !!p),
    [displayedFiles]);

  const copySelected = useCallback(async () => {
    const items = absolutePathsOf(selectedRels);
    if (items.length > 0) await api?.clipboardSetFiles?.(items, "copy");
  }, [selectedRels, absolutePathsOf]);

  const cutSelected = useCallback(async () => {
    const items = absolutePathsOf(selectedRels);
    if (items.length > 0) await api?.clipboardSetFiles?.(items, "cut");
  }, [selectedRels, absolutePathsOf]);

  const copyCurrent = useCallback(async () => {
    if (selected) await api?.clipboardSetFiles?.([selected.absolutePath], "copy");
  }, [selected]);

  const cutCurrent = useCallback(async () => {
    if (selected) await api?.clipboardSetFiles?.([selected.absolutePath], "cut");
  }, [selected]);

  const pasteItems = useCallback(async () => {
    if (!api || !archiveRoot || !selectedDisc) return;
    const clip = await api.clipboardGetFiles?.().catch(() => null);
    const items = clip && clip.ok && clip.sources && clip.sources.length > 0 ? clip.sources : null;
    if (!items) return;
    const isCut = !!(clip && clip.effect === 2);
    const destDir = `${archiveRoot.replace(/[\\/]+$/, "")}\\${selectedDisc}`;
    try {
      const res = isCut
        ? await api.moveItems(items, destDir)
        : await api.copyItems(items, destDir);
      if (isCut) {
        const moved = new Set(items);
        setFiles((prev) => prev.filter((f) => !moved.has(f.absolutePath)));
        setSelectedRels(new Set());
      }
      console.log("Catalog clipboard paste:", isCut ? "move" : "copy", res);
    } catch (err) {
      console.error("Catalog clipboard paste failed", err);
    }
  }, [api, archiveRoot, selectedDisc]);

  // Keyboard shortcuts: Ctrl+A select all, Ctrl+C/X/V copy/cut/paste.
  useEffect(()=>{
    const onKey=(e: KeyboardEvent)=>{
      const target=e.target as HTMLElement | null;
      if(target && (target.tagName==="INPUT" || target.tagName==="TEXTAREA" || target.isContentEditable)) return;
      if((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==="a"){
        e.preventDefault();
        selectAll();
      } else if((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==="c"){
        e.preventDefault();
        copySelected();
      } else if((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==="x"){
        e.preventDefault();
        cutSelected();
      } else if((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==="v"){
        e.preventDefault();
        void pasteItems();
      }
    };
    window.addEventListener("keydown", onKey);
    return ()=> window.removeEventListener("keydown", onKey);
  }, [selectAll, copySelected, cutSelected, pasteItems]);

  const allSelected = filtered.length>0 && selectedRels.size===filtered.length;
  const someSelected = selectedRels.size>0 && !allSelected;

  const deleteSelected = useCallback(async ()=>{
    if(!api || !archiveRoot || selectedRels.size===0) return;
    if(!confirm(`Delete ${selectedRels.size} selected file(s)? They will be moved to Recycle Bin.`)) return;
    const toDelete=[...selectedRels];
    for(const rel of toDelete){
      await api.deleteCatalogFile(archiveRoot, rel);
    }
    setFiles(prev=> prev.filter(p=> !selectedRels.has(p.relPath)));
    previewCache.current.forEach((_,k)=>{ for(const rel of toDelete) if(k.startsWith(rel)) previewCache.current.delete(k); });
    setThumbUrls(prev=>{ const m=new Map(prev); for(const rel of toDelete) m.delete(rel); return m; });
    const shouldClose = selected ? selectedRels.has(selected.relPath) : false;
    setSelectedRels(new Set());
    if(shouldClose){ setQuickViewOpen(false); setPreviewUrl(null); setPreviewError(null); setFullscreen(false); }
  }, [api, archiveRoot, selectedRels, selected]);

  const getPreviewCached = useCallback(async (relPath:string, width:number, height:number, quality=90)=>{
    const key=`${relPath}|${width}x${height}|${quality}`;
    const cached=previewCache.current.get(key);
    if(cached) return cached;
    if(!api || !archiveRoot) return null;
    const res=await api.getCatalogPreview(archiveRoot, relPath, {width, height, quality});
    if(res.ok && res.dataUrl){
      if(previewCache.current.size>200){
        const first=previewCache.current.keys().next().value;
        if(first) previewCache.current.delete(first);
      }
      previewCache.current.set(key, res.dataUrl);
      return res.dataUrl;
    }
    return null;
  }, [api, archiveRoot]);

  const thumbObserverRef = useRef<IntersectionObserver | null>(null);
  const observedElsRef = useRef<Map<string, Element>>(new Map());

  useEffect(()=>{
    if(!api || !archiveRoot) return;
    if(thumbObserverRef.current) thumbObserverRef.current.disconnect();
    const obs = new IntersectionObserver((entries)=>{
      for(const entry of entries){
        if(!entry.isIntersecting) continue;
        const el = entry.target as HTMLElement;
        const rel = el.getAttribute("data-thumb-rel");
        if(!rel) continue;
        obs.unobserve(el);
        observedElsRef.current.delete(rel);
        if(thumbUrls.has(rel) || previewCache.current.has(`${rel}|320x240|90`) || previewCache.current.has(`${rel}|320x240|20`)) continue;
        const file = filtered.find(f=>f.relPath===rel);
        if(!file || !file.capabilities.previewable) continue;
        void getPreviewCached(rel, 320,240,90).then(url=>{
          if(url) setThumbUrls(prev=>{ if(prev.has(rel)) return prev; const m=new Map(prev); m.set(rel, url); return m; });
        });
      }
    }, { root:null, rootMargin:"320px", threshold:0.01 });
    thumbObserverRef.current = obs;
    for(const [, el] of observedElsRef.current.entries()){
      if(el.isConnected) obs.observe(el);
    }
    return ()=> obs.disconnect();
  }, [api, archiveRoot, filtered, getPreviewCached, thumbUrls]);

  // fallback: if IntersectionObserver not triggering (jsdom), preload first visible batch via cache
  useEffect(()=>{
    if(thumbUrls.size>0) return;
    if(!api || !archiveRoot || filtered.length===0) return;
    if(typeof IntersectionObserver !== "undefined" && thumbObserverRef.current) return;
    let cancelled=false;
    const toLoad=filtered.slice(0,36).filter(f=>f.capabilities.previewable);
    (async()=>{
      for(const f of toLoad){
        if(cancelled) break;
        const url=await getPreviewCached(f.relPath, 320,240,90);
        if(url && !cancelled) setThumbUrls(prev=>{ if(prev.has(f.relPath)) return prev; const m=new Map(prev); m.set(f.relPath, url); return m; });
      }
    })();
    return ()=>{ cancelled=true; };
  }, [filtered, api, archiveRoot, getPreviewCached, thumbUrls]);

  const carouselUrls = useMemo(()=>{
    if(!selected) return new Map<string,string>();
    const map=new Map<string,string>();
    const start=Math.max(0, selectedIdx-6);
    const end=Math.min(filtered.length, selectedIdx+7);
    for(let i=start;i<end;i++){
      const f=filtered[i];
      const key=`${f.relPath}|120x120|75`;
      const cached=previewCache.current.get(key);
      if(cached) map.set(f.relPath, cached);
    }
    return map;
  }, [selected, selectedIdx, filtered]);

  useEffect(()=>{
    if(!quickViewOpen || !selected) return;
    const start=Math.max(0, selectedIdx-6);
    const end=Math.min(filtered.length, selectedIdx+7);
    for(let i=start;i<end;i++){
      const f=filtered[i];
      const key=`${f.relPath}|120x120|75`;
      if(!previewCache.current.has(key) && f.capabilities.previewable){
        void getPreviewCached(f.relPath, 120,120,75).then(url=>{
          if(url) setThumbUrls(prev=>{ const m=new Map(prev); m.set(f.relPath, url); return m; });
        });
      }
    }
  }, [quickViewOpen, selected, selectedIdx, filtered, getPreviewCached]);

  const openPreview = useCallback(async (idx:number) => {
    const f = filtered[idx];
    if (!f || !api || !archiveRoot) return;
    setSelectedIdx(idx); setQuickViewOpen(true); setZoom(1); setPreviewError(null); setPreviewUrl(null);
    if (!f.capabilities.previewable) { setPreviewError("Preview unavailable. Open with system application."); return; }
    const url=await getPreviewCached(f.relPath, 1600,1200,90);
    if(url) setPreviewUrl(url);
    else {
      const res=await api.getCatalogPreview(archiveRoot, f.relPath, {width:1600,height:1200,quality:90});
      if(res.ok && res.dataUrl) setPreviewUrl(res.dataUrl); else setPreviewError(res.error || "Preview unavailable.");
    }
  }, [filtered, api, archiveRoot, getPreviewCached]);

  const closePreview = useCallback(()=>{ setQuickViewOpen(false); setPreviewUrl(null); setPreviewError(null); setFullscreen(false); }, []);
  const next = useCallback(()=>{ if (selectedIdx < filtered.length-1) void openPreview(selectedIdx+1); }, [selectedIdx, filtered.length, openPreview]);
  const prev = useCallback(()=>{ if (selectedIdx > 0) void openPreview(selectedIdx-1); }, [selectedIdx, openPreview]);
  const openOriginal = useCallback(async ()=>{
    if (!selected || !api) return;
    // MB52 — index search results open through the validated main-process path
    // (media connected + path identity check); offline results explain the media.
    if (selected.indexSha) {
      if (selected.indexOffline) {
        setOpenMessage({ text: `File is offline. Connect the required media to open "${selected.name}".`, offline: true });
        return;
      }
      if (!indexPath) { setOpenMessage({ text: "Project database path is unavailable.", offline: false }); return; }
      const res = await api.indexOpen(indexPath, selected.indexSha, true).catch(() => null);
      if (!res || !res.ok) {
        setOpenMessage({ text: (res && res.error) || "Could not open the file.", offline: !!(res && res.offline) });
      }
      return;
    }
    if (!archiveRoot) return;
    await api.openCatalogFile(archiveRoot, selected.relPath);
  }, [selected, api, archiveRoot, indexPath]);
  const openSourceFolder = useCallback(async ()=>{ if (!selected || !api || !archiveRoot) return; await api.openSourceFolder(archiveRoot, selected.relPath); }, [selected, api, archiveRoot]);
  const deleteOriginal = useCallback(async ()=>{
    if (!selected || !api || !archiveRoot) return;
    if (!confirm(`Delete ${selected.name}? It will be moved to Recycle Bin.`)) return;
    const res = await api.deleteCatalogFile(archiveRoot, selected.relPath);
    if (res.ok) { setFiles(prev=> prev.filter(p=> p.relPath!==selected.relPath)); setSelectedRels(prev=>{ const n=new Set(prev); n.delete(selected.relPath); return n; }); closePreview(); } else alert(res.error || "Delete failed");
  }, [selected, api, archiveRoot, closePreview]);

  const renameOriginal = useCallback(async ()=>{
    if (!selected || !api || !archiveRoot) return;
    const newName = prompt(`Rename ${selected.name} to:`, selected.name);
    if (!newName || newName===selected.name) return;
    const res = await api.renameCatalogFile(archiveRoot, selected.relPath, newName);
    if (res.ok) {
      setFiles(prev=> prev.map(p=> p.relPath===selected.relPath ? {...p, name:newName, relPath:res.newRelPath||p.relPath } : p));
      closePreview();
    } else alert(res.error || 'Rename failed');
  }, [selected, api, archiveRoot, closePreview]);

  const moveOriginal = useCallback(async ()=>{
    if (!selected || !api || !archiveRoot || discs.length<2) return;
    const dest = prompt(`Move ${selected.name} to disc (${discs.join(', ')}):`, discs.find(d=>d!==selectedDisc) || discs[0]);
    if (!dest || !discs.includes(dest)) return;
    const res = await api.moveCatalogFile(archiveRoot, selected.relPath, dest);
    if (res.ok) { setFiles(prev=> prev.filter(p=> p.relPath!==selected.relPath)); closePreview(); } else alert(res.error || 'Move failed');
  }, [selected, api, archiveRoot, discs, selectedDisc, closePreview]);

const openComparison = useCallback((files: FileSystemEntry[], group?: DuplicateGroup)=>{
    setComparisonFiles(files);
    setComparisonGroup(group);
    setComparisonOpen(true);
  }, []);

  const handleKeepBoth = useCallback((paths:string[])=>{
    if(!onDuplicateDecision) return;
    const exceptionKey = buildDuplicateExceptionKeyFromPaths(paths);
    onDuplicateDecision({action:'keep-both', files:paths, exceptionKey});
  }, [onDuplicateDecision]);

  const handleSkip = useCallback((paths:string[])=>{
    onDuplicateDecision?.({action:'skipped', files:paths});
  }, [onDuplicateDecision]);

  const handleDeleted = useCallback((deleted:string[])=>{
    const s=new Set(deleted);
    setFiles(prev=> prev.filter(f=> !s.has(f.absolutePath) && !s.has(f.relPath)));
    setSelectedRels(prev=>{ const n=new Set(prev); for(const p of deleted) n.delete(p); return n; });
  }, []);

  const filteredDups = useMemo(()=>{
    const exSet=new Set((duplicateExceptions||[]).map(x=>String(x).toLowerCase()));
    return dupsGroups.filter(g=>{
      const key=buildDuplicateExceptionKeyFromPaths((g.files||[]).map(f=>f.path)).toLowerCase();
      if(key && exSet.has(key)) return false;
      return true;
    });
  }, [dupsGroups, duplicateExceptions]);

  return (
    <div className="mx-auto max-w-[980px] px-6 py-6 space-y-5">
      <PageHeader
        className="px-0 pt-0"
        title="Catalog Viewer"
        description="Browse and inspect a built archive, disc by disc."
        actions={
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={resetCatalogView}>
              New Catalog View
            </Button>
            <StatusBadge status="neutral" label={`${filtered.length.toLocaleString()} files${selectedDisc ? ` · ${selectedDisc}` : ""} · ${selectedRels.size} selected`} />
          </div>
        }
      />
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface p-3">
        <Button variant="secondary" onClick={chooseArchiveRoot}>Select Archive Folder</Button>
        <input value={archiveRoot} onChange={e=>setArchiveRoot(e.target.value)} placeholder="Archive root (e.g. …/My Archives/My Archive – 25-08-2026)" className="min-w-64 flex-1 rounded-lg border border-border-subtle bg-surface-secondary px-3 py-1.5 font-mono text-body text-foreground placeholder:text-foreground-muted/50 focus:border-accent focus-visible:ring-2 focus-visible:ring-focus-ring" />
        {discs.length>0 && (
          <select value={selectedDisc} onChange={e=>setSelectedDisc(e.target.value)} className="rounded-lg border border-border-subtle bg-surface px-2 py-1.5 text-body text-foreground focus:border-accent focus-visible:ring-2 focus-visible:ring-focus-ring">
            {discs.map(d=> <option key={d} value={d}>{d}</option>)}
          </select>
        )}
      </div>

      {/* MB52 — project database search (read-only, offline-capable). Results
          are rendered THROUGH the existing viewer below (no duplicated file view). */}
      <CatalogSearchPanel
        archiveRoot={archiveRoot}
        active={searchActive}
        onActive={setSearchActive}
        onResults={(r) => { setSearchResults(r); setOpenMessage(null); }}
        onError={setSearchError}
        onIndexPath={setIndexPath}
      />
      {searchError && !searchActive && (
        <div className="rounded-md border border-warning/25 bg-warning-subtle px-3 py-2 font-mono text-caption text-warning">{searchError}</div>
      )}
      {searchActive && (
        <div className="flex items-center justify-between rounded-md border border-accent/25 bg-accent-subtle px-3 py-2 font-mono text-caption text-accent">
          <span>{mappedSearchFiles.length} result{mappedSearchFiles.length === 1 ? "" : "s"} — project database search</span>
          <Button variant="ghost" size="sm" onClick={() => { setSearchActive(false); setSearchResults([]); setOpenMessage(null); }}>Exit Search</Button>
        </div>
      )}
      {openMessage && (
        <div className={`rounded-md border px-3 py-2 font-mono text-caption ${openMessage.offline ? "border-warning/25 bg-warning-subtle text-warning" : "border-error/30 bg-error-subtle text-error"}`}>
          {openMessage.text}
        </div>
      )}

      {/* Toolbar: View, Find Duplicates, Select All, Delete Selected, Sort */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface p-2">
        <label className="flex items-center gap-1 text-caption text-foreground-muted">
          {viewMode==="large"?<Grid3x3 size={14}/>:viewMode==="medium"?<LayoutGrid size={14}/>:viewMode==="small"?<Rows3 size={14}/>:viewMode==="list"?<List size={14}/>:<AlignJustify size={14}/>}
          <select
            value={viewMode}
            onChange={(e) => setViewMode(e.target.value as ViewMode)}
            aria-label="Catalog view"
            className="rounded-md border border-border-subtle bg-surface-secondary px-2 py-1 font-mono text-foreground focus:border-accent focus:outline-none"
          >
            <option value="details">Details</option>
            <option value="list">List</option>
            <option value="large">Thumbnails</option>
            <option value="small">Compact</option>
          </select>
        </label>
        <Button
          variant="ghost"
          size="sm"
          onClick={async () => {
            if (!api?.analyzeDuplicates || !archiveRoot) return;
            const res = await api.analyzeDuplicates(archiveRoot, 'all');
            if (res?.ok && res.groups) {
              setDupsGroups(res.groups);
            }
          }}
        >
          Find Duplicates
        </Button>
        <label className="flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1.5 text-caption text-foreground-muted hover:bg-surface-hover hover:text-foreground">
          <input type="checkbox" checked={allSelected} ref={el=>{ if(el) el.indeterminate=someSelected; }} onChange={()=> allSelected?clearSelection():selectAll()} className="size-3.5" />
          Select All
        </label>
        {selectedRels.size>0 && <Button variant="ghost" size="sm" onClick={clearSelection}>Clear Selection</Button>}
        <Button variant="ghost" size="sm" onClick={copySelected} disabled={selectedRels.size===0}>
          <Copy size={14}/> Copy
        </Button>
        <Button variant="ghost" size="sm" onClick={cutSelected} disabled={selectedRels.size===0}>
          <Scissors size={14}/> Cut
        </Button>
        <Button variant="ghost" size="sm" onClick={()=>void pasteItems()}>
          <ClipboardPaste size={14}/> Paste
        </Button>
        <Button variant="ghost" size="sm" onClick={deleteSelected} disabled={selectedRels.size===0} className="text-error hover:bg-error-subtle hover:text-error">
          <Trash2 size={14}/> Delete Selected ({selectedRels.size})
        </Button>
        <div className="flex-1" />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm">Sort: {sortBy}</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {(["name","date","size","type"] as SortBy[]).map(s=>(
              <DropdownMenuItem key={s} onClick={()=> setSortBy(s)}>{s} {sortBy===s && (sortAsc?"↑":"↓")}</DropdownMenuItem>
            ))}
            <DropdownMenuItem onClick={()=> setSortAsc(v=>!v)}>Toggle Asc/Desc ({sortAsc?"Asc":"Desc"})</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-foreground-subtle" aria-hidden />
          <input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search by name, path or extension…" className="w-full rounded-lg border border-border-subtle bg-surface-secondary py-2 pl-9 pr-3 text-body text-foreground placeholder:text-foreground-muted/50 focus:border-accent focus-visible:ring-2 focus-visible:ring-focus-ring"/>
        </div>
        <span className="font-mono text-caption text-foreground-muted">{archiveRoot?"Relative paths ✓":"Select an archive"}</span>
      </div>

      {/* Duplicates panel */}
      {filteredDups.length>0 && (
        <div className="space-y-2 rounded-lg border border-border bg-surface p-3">
          <div className="text-body-secondary font-semibold text-foreground">Duplicate Groups: {filteredDups.length}</div>
          {filteredDups.slice(0,5).map((g,i)=>(
            <div key={g.id||i} className="flex items-center justify-between rounded bg-surface-secondary p-2 text-caption text-foreground-muted">
              <span>{g.files.length} files · {g.type} {g.classification} {g.similarity}%</span>
              <Button
                variant="secondary"
                size="sm"
                onClick={()=>{
                  const entries=g.files.map(f=> ({name:f.name,path:f.path,kind:"file",size:f.size,sizeFormatted:`${f.size} B`,modifiedAt:f.mtime?new Date(f.mtime).toISOString():"",createdAt:null,extension:resolvePreviewExtension({extension:f.extension,name:f.name}),fileType:"file"} as FileSystemEntry));
                  openComparison(entries,g);
                }}
              >Compare</Button>
            </div>
          ))}
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={()=>{ if(filteredDups[0]){ const g=filteredDups[0]; const e=g.files.map(f=>({name:f.name,path:f.path,kind:"file",size:f.size,sizeFormatted:`${f.size} B`,modifiedAt:"",createdAt:null,extension:resolvePreviewExtension({extension:f.extension,name:f.name}),fileType:"file"} as FileSystemEntry)); openComparison(e,g); } }}>Open Comparison</Button>
          </div>
        </div>
      )}

      {/* File grid/list */}
      {viewMode==="details" ? (
        <div className="max-h-[55vh] overflow-auto rounded-lg border border-border bg-surface">
          <table className="w-full min-w-max">
            <thead className="sticky top-0 z-10 bg-surface text-foreground-subtle">
              <tr>
                <th className="p-2 text-left"><input type="checkbox" checked={allSelected} ref={el=>{ if(el) el.indeterminate=someSelected; }} onChange={()=> allSelected?clearSelection():selectAll()} /></th>
                <th className="cursor-pointer p-2 text-left text-metadata font-medium uppercase tracking-wide" onClick={()=>{ if(sortBy==='name') setSortAsc(v=>!v); else setSortBy('name'); }}>Name</th>
                <th className="cursor-pointer p-2 text-left text-metadata font-medium uppercase tracking-wide" onClick={()=>{ if(sortBy==='date') setSortAsc(v=>!v); else setSortBy('date'); }}>Date</th>
                <th className="cursor-pointer p-2 text-right text-metadata font-medium uppercase tracking-wide" onClick={()=>{ if(sortBy==='size') setSortAsc(v=>!v); else setSortBy('size'); }}>Size</th>
                <th className="p-2 text-left text-metadata font-medium uppercase tracking-wide">Type</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((f, idx)=>(
                <tr key={f.relPath} onClick={(e)=> handleSelect(e, f.relPath, idx)} className={`cursor-pointer border-t border-border transition-colors hover:bg-surface-hover ${selectedRels.has(f.relPath)?"bg-selected-overlay":""}`}>
                  <td className="p-2"><input type="checkbox" checked={selectedRels.has(f.relPath)} onChange={(e)=>{ e.stopPropagation(); toggleSelect(f.relPath, true, false, idx); }} onClick={e=>e.stopPropagation()} /></td>
                  <td className="p-2 text-caption text-foreground whitespace-nowrap"><span>{f.name}</span><span className="ml-2 text-metadata text-foreground-subtle">{f.relPath}</span></td>
                  <td className="p-2 text-caption text-foreground-muted whitespace-nowrap">{f.modifiedAt.slice(0,10)}</td>
                  <td className="p-2 text-right text-caption text-foreground-muted whitespace-nowrap">{f.sizeFormatted}</td>
                  <td className="p-2 text-caption text-foreground-muted whitespace-nowrap">{f.extension}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : viewMode==="list" ? (
        <div className="space-y-1">
          {filtered.map((f,idx)=>(
            <div key={f.relPath} onClick={(e)=> handleSelect(e, f.relPath, idx)} className={`flex items-center gap-3 rounded border p-2 ${selectedRels.has(f.relPath)?"border-accent/40 bg-selected-overlay":"border-border bg-surface hover:bg-surface-hover"}`}>
              <input type="checkbox" checked={selectedRels.has(f.relPath)} onChange={(e)=>{ e.stopPropagation(); toggleSelect(f.relPath,true,false,idx); }} onClick={e=>e.stopPropagation()} />
              <span className="flex-1 truncate text-caption text-foreground">{f.name} <span className="text-foreground-muted">· {f.relPath}</span></span>
              <span className="text-metadata text-foreground-muted">{f.sizeFormatted}</span>
              <Button variant="outline" size="sm" onClick={(e)=>{ e.stopPropagation(); void openPreview(idx); }}>Preview</Button>
            </div>
          ))}
        </div>
      ) : (
        <div className={`grid gap-3 ${viewMode==="large"?"grid-cols-[repeat(auto-fill,minmax(170px,1fr))]":viewMode==="medium"?"grid-cols-[repeat(auto-fill,minmax(140px,1fr))]":"grid-cols-[repeat(auto-fill,minmax(110px,1fr))]"}`}>
          {filtered.map((f, idx)=> {
            const thumb=thumbUrls.get(f.relPath);
            const isSelected=selectedRels.has(f.relPath);
            return (
            <div key={f.relPath} data-thumb-rel={f.relPath} ref={el=>{ if(el){ observedElsRef.current.set(f.relPath, el); thumbObserverRef.current?.observe(el); } else { const prev=observedElsRef.current.get(f.relPath); if(prev) thumbObserverRef.current?.unobserve(prev); observedElsRef.current.delete(f.relPath); } }} onClick={(e)=> handleSelect(e, f.relPath, idx)} className={`overflow-hidden rounded-lg border text-left cursor-pointer transition-colors hover:border-accent/40 focus-visible:ring-2 focus-visible:ring-focus-ring ${isSelected?"border-accent/60 bg-selected-overlay":"border-border bg-surface"} ${selectedIdx===idx?"ring-1 ring-accent/40":""}`}>
              <div onClick={(e)=>{ e.stopPropagation(); void openPreview(idx); }} className={`flex items-center justify-center overflow-hidden bg-surface-secondary ${viewMode==="large"?"h-24":viewMode==="medium"?"h-20":"h-16"} cursor-pointer`}>
                {thumb ? <img src={thumb} alt={f.name} className="h-full w-full object-cover" loading="lazy" /> : f.capabilities.previewable ? <span className="flex flex-col items-center gap-1 text-caption text-foreground-muted"><ImageIcon size={viewMode==="large"?20:16}/>loading…</span> : f.fileType==="video"?<Film size={20} className="text-foreground-muted"/>: f.fileType==="audio"?<Music size={20} className="text-foreground-muted"/>: f.fileType==="archive"?<FileArchive size={20} className="text-foreground-muted"/>:<FileText size={20} className="text-foreground-muted"/>}
              </div>
              <div className="p-2.5">
                <div className="flex items-start gap-1.5">
                  <input type="checkbox" checked={isSelected} onChange={(e)=>{ e.stopPropagation(); toggleSelect(f.relPath,true,false,idx); }} onClick={e=>e.stopPropagation()} className="mt-0.5 size-3.5 flex-shrink-0" />
                  <div className="flex-1 truncate text-caption font-medium text-foreground" title={f.name}>{f.name}</div>
                </div>
                <div className="truncate font-mono text-metadata text-foreground-muted">{f.relPath}</div>
                <div className="font-mono text-metadata text-foreground-subtle">{f.sizeFormatted} · {f.extension||"no-ext"}</div>
                <div className="mt-1 flex flex-wrap gap-1 font-mono text-metadata text-foreground-subtle">
                  {f.capabilities.previewable && <span className="rounded bg-success-subtle px-1 text-success">preview</span>}
                  {f.capabilities.heicPreview && <span className="rounded bg-info-subtle px-1 text-info">HEIC</span>}
                </div>
              </div>
            </div>
            );
          })}
        </div>
      )}
      {filtered.length===0 && <div className="py-12 text-center text-body text-foreground-muted">No files — select an archive and disc.</div>}

      {quickViewOpen && selected && (
        <div className={`fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 ${fullscreen?"p-0":"p-6"}`} onClick={closePreview}>
          <div onClick={e=>e.stopPropagation()} className={`bg-surface border border-border-subtle rounded-xl flex flex-col overflow-hidden shadow-2xl ${fullscreen?"w-screen h-screen rounded-none":"w-[min(96vw,1020px)] h-[min(90vh,740px)]"}`}>
            {/* ── Header ── */}
            <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-border-subtle bg-surface">
              <div className="min-w-0 flex-1">
                <div className="text-body font-semibold text-foreground truncate">{selected.name}</div>
                <div className="text-caption text-foreground-muted truncate mt-0.5">{selected.relPath}</div>
              </div>
              <div className="flex items-center gap-1">
                <IconButton aria-label="Close" tooltip="Close (Esc)" onClick={closePreview}><X size={16}/></IconButton>
              </div>
            </div>

            {/* ── Toolbar ── */}
            <div className="flex items-center justify-between gap-2 px-5 py-2 border-b border-border-subtle bg-surface-secondary/50">
              <div className="flex items-center gap-1">
                <IconButton aria-label="Previous" tooltip="Previous" onClick={prev} disabled={selectedIdx<=0}><ChevronLeft size={15}/></IconButton>
                <IconButton aria-label="Next" tooltip="Next" onClick={next} disabled={selectedIdx>=filtered.length-1}><ChevronRight size={15}/></IconButton>
                <div className="w-px h-4 bg-border-subtle mx-1" />
                <IconButton aria-label="Zoom out" tooltip="Zoom out" onClick={()=>setZoom(z=>Math.max(0.25, z-0.25))}><ZoomOut size={15}/></IconButton>
                <span className="text-caption font-mono text-foreground-muted min-w-[3rem] text-center">{Math.round(zoom*100)}%</span>
                <IconButton aria-label="Zoom in" tooltip="Zoom in" onClick={()=>setZoom(z=>Math.min(4, z+0.25))}><ZoomIn size={15}/></IconButton>
                <Button variant="ghost" size="sm" onClick={()=>setZoom(1)}>100%</Button>
                <div className="w-px h-4 bg-border-subtle mx-1" />
                <IconButton aria-label="Toggle fullscreen" tooltip="Fullscreen (F)" onClick={()=>setFullscreen(v=>!v)}><Maximize2 size={15}/></IconButton>
              </div>
              <div className="flex items-center gap-1.5">
                <Button variant="primary" size="sm" onClick={openOriginal}><ExternalLink size={13}/>Open</Button>
                <Button variant="outline" size="sm" onClick={copyCurrent}><Copy size={13}/>Copy</Button>
                <Button variant="outline" size="sm" onClick={cutCurrent}><Scissors size={13}/>Cut</Button>
                <Button variant="outline" size="sm" onClick={openSourceFolder}><FolderOpen size={13}/>Folder</Button>
                <Button variant="outline" size="sm" onClick={renameOriginal}><Edit3 size={13}/>Rename</Button>
                <Button variant="outline" size="sm" onClick={moveOriginal} disabled={discs.length<2}><Move size={13}/>Move</Button>
                <Button variant="danger" size="sm" onClick={deleteOriginal}><Trash2 size={13}/>Delete</Button>
              </div>
            </div>

            {/* ── Preview Area ── */}
            <div className="flex-1 overflow-auto bg-surface-secondary flex items-center justify-center p-4">
              {previewUrl ? (
                selected.extension==="pdf" ? <iframe src={previewUrl} title="preview" className="w-full h-full bg-white rounded-lg" /> :
                selected.fileType==="video" || ["mp4","webm","ogg","mov"].includes(selected.extension) ? <video src={previewUrl} controls style={{transform:`scale(${zoom})`, transformOrigin:"center"}} className="max-w-full max-h-full rounded-lg"/> :
                /^data:text\/|^data:application\/(json|xml|javascript)/.test(previewUrl) ? (
                  <pre className="w-full h-full overflow-auto rounded-lg bg-[#0d0d10] p-4 font-mono text-[12px] leading-5 text-foreground whitespace-pre-wrap break-words" style={{ scrollbarWidth: "thin", scrollbarColor: "#26262E transparent" }}>{decodeTextPreview(previewUrl)}</pre>
                ) :
                <img src={previewUrl} alt={selected.name} style={{transform:`scale(${zoom})`, transformOrigin:"center"}} className="max-w-full max-h-full object-contain rounded-lg" onLoad={e=>{ (e.target as HTMLImageElement).style.opacity='1'; }} />
              ) : (
                <div className="text-body-secondary text-foreground-muted text-center max-w-md space-y-4">
                  <div>{previewError || "Loading preview…"}</div>
                  <Button variant="primary" size="sm" onClick={openOriginal}><ExternalLink size={13}/>Open with system application</Button>
                  <div className="text-caption text-foreground-muted/60">Thumbnail preview only — opening targets the original file.</div>
                </div>
              )}
            </div>

            {/* ── Carousel Strip ── */}
            <div className="px-3 py-2.5 border-t border-border-subtle flex items-center gap-1.5 overflow-x-auto bg-surface">
              {filtered.slice(Math.max(0, selectedIdx-6), Math.min(filtered.length, selectedIdx+7)).map((f,i)=>{
                const absIdx = Math.max(0, selectedIdx-6)+i;
                const cThumb=thumbUrls.get(f.relPath) || carouselUrls.get(f.relPath);
                const isActive = absIdx===selectedIdx;
                return (
                  <button key={f.relPath} onClick={()=>void openPreview(absIdx)} className={`flex-shrink-0 w-[4.5rem] h-[3rem] rounded-md overflow-hidden flex items-center justify-center transition-all ${isActive?"ring-2 ring-accent bg-accent-subtle":"bg-surface-secondary hover:bg-surface-hover"}`}>
                    {cThumb ? <img src={cThumb} alt={f.name} className="w-full h-full object-cover" /> : f.capabilities.previewable ? <span className="text-caption text-foreground-muted">…</span> : <span className="text-caption text-foreground-muted">FILE</span>}
                  </button>
                );
              })}
            </div>

            {/* ── Status Bar ── */}
            <div className="px-5 py-2 border-t border-border-subtle flex items-center justify-between text-caption text-foreground-muted bg-surface">
              <span>{selectedIdx+1} / {filtered.length}{selected.capabilities.heicPreview ? " · HEIC format" : ""}</span>
              <span className="text-foreground-muted/50">{selected.sizeFormatted}</span>
            </div>
          </div>
        </div>
      )}

      {comparisonOpen && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4" onClick={()=> setComparisonOpen(false)}>
          <div onClick={e=>e.stopPropagation()} className="bg-surface border border-border-subtle rounded-xl w-[min(96vw,1100px)] h-[85vh] overflow-auto p-4">
            <ComparisonWorkspace files={comparisonFiles} duplicateGroup={comparisonGroup} onClose={()=> setComparisonOpen(false)} onDeleted={handleDeleted} onKeepBoth={handleKeepBoth} onSkipGroup={handleSkip} />
          </div>
        </div>
      )}
    </div>
  );
}

