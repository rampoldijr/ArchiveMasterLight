import { useState, useEffect, useRef, useMemo } from "react";
import {
  File, Folder, Loader2, AlertTriangle, Trash2, CheckCircle2, ChevronDown,
} from "lucide-react";
import ImageComparison from "./ImageComparison";
import TextComparison from "./TextComparison";
import VideoComparison from "./VideoComparison";
import PDFComparison from "./PDFComparison";
import LocalIntelligencePanel from "../localIntelligence/LocalIntelligencePanel";
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "./ui/collapsible";
import { isPreviewableImage } from "./comparisonPreviewResolver";
import type { FileProfile } from "../localIntelligence";
import { fileTypeIcon, type ViewState, type ComparisonFile } from "./comparisonShared";
import { formatDate, formatSizeDisplay, resolveComparisonType, isTextFile, isPdfFile } from "./comparisonMath";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "./ui/dialog";
import { CandidateSelector, type CandidateItem } from "./CandidateSelector";
import DecisionControls from "./DecisionControls";
import {
  initialDecisions, setDecision, countDeleteMarked, markedForDeletion,
  summarizeDeletion,
  type Decision, type DeletionSummary,
} from "./comparisonDecisions";

export const isSamePath = (a?: string | null, b?: string | null): boolean => {
  if (!a || !b) return false;
  if (a === b) return true;
  const normA = a.replace(/\\+/g, "/").replace(/\/+/g, "/").toLowerCase();
  const normB = b.replace(/\\+/g, "/").replace(/\/+/g, "/").toLowerCase();
  return normA === normB;
};

interface ComparisonWorkspaceProps {
  files: FileSystemEntry[];
  duplicateGroup?: DuplicateGroup;
  onClose: () => void;
  onDeleted?: (deletedPaths: string[]) => void;
  canPreviousGroup?: boolean;
  canNextGroup?: boolean;
  onPreviousGroup?: () => void;
  onNextGroup?: () => void;
  onKeepBoth?: (paths: string[]) => void;
  onSkipGroup?: (paths: string[]) => void;
  groupCurrent?: number;
  groupTotal?: number;
  roots?: string[];
  keeperPath?: string;
  onChooseKeeper?: (path: string) => void;
  onDecision?: (path: string, decision: Decision) => void;
}

interface GenericComparisonProps {
  fileData: ComparisonFile;
  sha256?: string;
  keeper?: boolean;
  recommended?: boolean;
  onSetKeeper?: (path: string) => void;
  onOpenFile?: (path: string) => void;
  onOpenSourceFolder?: (path: string) => void;
  decision?: Decision;
  onDecision?: (path: string, d: Decision) => void;
}

function GenericComparison({
  fileData,
  sha256,
  keeper,
  recommended,
  onSetKeeper,
  onOpenFile,
  onOpenSourceFolder,
  decision,
  onDecision,
}: GenericComparisonProps) {
  const { entry, metadata, state, errorMessage } = fileData;
  const api = typeof window !== "undefined" ? window.archiveMaster : undefined;
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const previewLoaded = useRef(false);

  useEffect(() => {
    if (!api || previewLoaded.current) return;
    if (entry.kind !== "file") return;
    // 14.10-R1: extension may be missing on duplicate-engine entries — derive from name.
    if (!isPreviewableImage(entry)) return;
    previewLoaded.current = true;
    // Fallback chain mirrors Catalog Viewer: WIC in-memory → thumbnailProvider → raw data URL.
    const tryWic = (api as unknown as { getWicPreview?: (p:string, o?:{width:number;height:number;quality:number})=>Promise<{ok:boolean;dataUrl?:string}> }).getWicPreview;
    const tryThumb = () => api.getThumbnail(entry.path, "large").then((r)=>{ if(r.ok && r.dataUrl) setPreviewUrl(r.dataUrl); });
    const tryRaw = () => {
      const raw = (api as unknown as { getFileDataUrl?: (p:string)=>Promise<{ok:boolean;dataUrl?:string}> }).getFileDataUrl;
      if (!raw) return;
      return raw(entry.path).then((r)=>{ if(r && r.ok && r.dataUrl) setPreviewUrl(r.dataUrl); });
    };
    if (tryWic) {
      tryWic(entry.path, {width:320,height:240,quality:90}).then((res)=>{
        if(res && res.ok && res.dataUrl) setPreviewUrl(res.dataUrl);
        else tryThumb().catch(tryRaw);
      }).catch(()=>{ tryThumb().catch(tryRaw); });
    } else {
      tryThumb().catch(tryRaw);
    }
  }, [entry, api]);

  if (state === "loading") {
    return (
      <div className="flex items-center justify-center h-48 text-foreground-muted">
        <Loader2 size={20} className="animate-spin mr-2" />
        Loading metadata...
      </div>
    );
  }

  if (state === "error" || state === "unavailable") {
    return (
      <div className="flex flex-col items-center justify-center h-48 text-foreground-muted gap-2">
        <AlertTriangle size={24} className="text-warning" />
        <span className="text-caption">{errorMessage || "File unavailable."}</span>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* ─── Preview ────────────────────────────────────────────────── */}
      <div className="bg-surface-secondary border border-border-subtle rounded-lg flex items-center justify-center h-48 overflow-hidden">
        {previewUrl ? (
          <img src={previewUrl} alt={entry.name} className="max-h-full max-w-full object-contain rounded-lg" />
        ) : entry.kind === "folder" ? (
          <div className="flex flex-col items-center gap-2 text-foreground-muted">
            <Folder size={40} className="text-warning/60" />
            <span className="text-caption">Folder</span>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-2 text-foreground-muted">
            {fileTypeIcon(metadata?.fileType || entry.fileType || "file", 36)}
            <span className="text-caption">No preview available</span>
          </div>
        )}
      </div>
      {/* ─── Actions & Decision Controls ─────────────────────────── */}
      <div className="mt-2 space-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => onOpenFile ? onOpenFile(entry.path) : api?.openPath(entry.path)}
            className="px-2 py-1 rounded-md border border-border-subtle bg-surface-secondary text-caption text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors"
          >
            Open File
          </button>
          {onOpenSourceFolder && (
            <button
              type="button"
              onClick={() => onOpenSourceFolder(entry.path)}
              className="px-2 py-1 rounded-md border border-border-subtle bg-surface-secondary text-caption text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors"
            >
              Open Folder
            </button>
          )}
          {onSetKeeper && (
            <button
              type="button"
              onClick={() => onSetKeeper(entry.path)}
              className={`px-2 py-1 rounded-md border text-caption transition-colors ${
                keeper
                  ? "border-success/50 bg-success-subtle text-success font-semibold"
                  : "border-border-subtle bg-surface-secondary text-foreground-muted hover:text-foreground hover:bg-surface-hover"
              }`}
            >
              {keeper ? "Keeper ✓" : "Set as Keeper"}
            </button>
          )}
        </div>
        {onDecision && (
          <DecisionControls decision={decision ?? "undecided"} deletable={entry.kind === "file"} onDecision={(d) => onDecision(entry.path, d)} />
        )}
      </div>

      {/* ─── Metadata ───────────────────────────────────────────────── */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {fileTypeIcon(metadata?.fileType || entry.fileType || "file", 14)}
            <span className="text-caption font-mono font-semibold text-foreground truncate" title={entry.name}>{entry.name}</span>
          </div>
          {recommended && <span className="text-success text-[11px] font-semibold shrink-0">RECOMMENDED</span>}
        </div>

        {metadata?.ok && (
          <div className="space-y-0.5 text-caption">
            <div className="flex justify-between">
              <span className="text-foreground-muted">Kind</span>
              <span className="text-foreground">{entry.kind === "folder" ? "Folder" : metadata.fileType || "File"}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-foreground-muted">Size</span>
              <span className="text-foreground font-mono">{metadata.sizeFormatted || formatSizeDisplay(entry.size)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-foreground-muted">Modified</span>
              <span className="text-foreground font-mono">{formatDate(metadata.modifiedAt)}</span>
            </div>
            {metadata.createdAt && (
              <div className="flex justify-between">
                <span className="text-foreground-muted">Created</span>
                <span className="text-foreground font-mono">{formatDate(metadata.createdAt)}</span>
              </div>
            )}
            {metadata.image?.available && (
              <>
                <div className="border-t border-border-subtle pt-1 mt-1" />
                <div className="flex justify-between">
                  <span className="text-foreground-muted">Dimensions</span>
                  <span className="text-foreground font-mono">{metadata.image.width} × {metadata.image.height}</span>
                </div>
                {metadata.image.format && (
                  <div className="flex justify-between">
                    <span className="text-foreground-muted">Format</span>
                    <span className="text-foreground">{metadata.image.format}</span>
                  </div>
                )}
              </>
            )}
            {sha256 && (
              <div className="flex items-start justify-between gap-2 border-t border-border-subtle pt-1 mt-1">
                <span className="text-foreground-muted shrink-0">SHA-256</span>
                <span className="text-foreground font-mono break-all text-[11px] leading-4" title={sha256}>{sha256}</span>
              </div>
            )}
            {metadata.exif && (
              <>
                <div className="border-t border-border-subtle pt-1 mt-1" />
                <div className="text-caption font-mono uppercase tracking-wider text-foreground-muted/60">EXIF</div>
                {metadata.exif.camera && (
                  <div className="flex justify-between">
                    <span className="text-foreground-muted">Camera</span>
                    <span className="text-foreground text-caption">{[metadata.exif.camera.make, metadata.exif.camera.model].filter(Boolean).join(" ") || "—"}</span>
                  </div>
                )}
                {metadata.exif.iso != null && (
                  <div className="flex justify-between">
                    <span className="text-foreground-muted">ISO</span>
                    <span className="text-foreground font-mono">{metadata.exif.iso}</span>
                  </div>
                )}
                {metadata.exif.exposure && (
                  <div className="flex justify-between">
                    <span className="text-foreground-muted">Exposure</span>
                    <span className="text-foreground">{metadata.exif.exposure}</span>
                  </div>
                )}
                {metadata.exif.focal && (
                  <div className="flex justify-between">
                    <span className="text-foreground-muted">Focal</span>
                    <span className="text-foreground">{metadata.exif.focal}</span>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {!metadata && (
          <div className="text-caption text-foreground-muted/60">Metadata unavailable</div>
        )}
      </div>
    </div>
  );
}

export default function ComparisonWorkspace({ files, duplicateGroup, onClose, onDeleted, canPreviousGroup, canNextGroup, onPreviousGroup, onNextGroup, onKeepBoth, onSkipGroup, groupCurrent, groupTotal, roots, keeperPath, onChooseKeeper, onDecision }: ComparisonWorkspaceProps) {
  const api = typeof window !== "undefined" ? window.archiveMaster : undefined;
  const [comparisonData, setComparisonData] = useState<ComparisonFile[]>(() => {
    return files.map((entry) => ({
      entry,
      metadata: null,
      state: (typeof window === "undefined" || !api ? "unavailable" : "loading") as ViewState,
      errorMessage: !api ? "Desktop APIs unavailable. Use desktop mode." : "",
    }));
  });
  const [decisions, setDecisions] = useState<Record<string, Decision>>(() => initialDecisions(files.map((f) => f.path)));
  const [deletedPaths, setDeletedPaths] = useState<string[]>([]);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deletionSummary, setDeletionSummary] = useState<DeletionSummary | null>(null);

  useEffect(() => {
    if (!api || files.length === 0) {
      setComparisonData(files.map((entry) => ({
        entry,
        metadata: null,
        state: "unavailable" as ViewState,
        errorMessage: !api ? "Desktop APIs unavailable. Use desktop mode." : "No files provided.",
      })));
      return;
    }

    const initial: ComparisonFile[] = files.map((entry) => ({
      entry,
      metadata: null,
      state: "loading" as ViewState,
      errorMessage: "",
    }));
    setComparisonData(initial);

    files.forEach((entry, idx) => {
      api.getFileMetadata(entry.path).then((res) => {
        setComparisonData((prev) => {
          const next = [...prev];
          if (next[idx]) {
            next[idx] = {
              ...next[idx],
              metadata: res,
              state: res.ok ? "ready" : "unavailable",
              errorMessage: res.error || "",
            };
          }
          return next;
        });
      }).catch(() => {
        setComparisonData((prev) => {
          const next = [...prev];
          if (next[idx]) {
            next[idx] = { ...next[idx], state: "error", errorMessage: "Failed to load metadata." };
          }
          return next;
        });
      });
    });
  }, [files, api]);

  // ─── Keep/Delete decision state ──────────────────────────────────────

  const remainingFiles = files.filter((f) => !deletedPaths.some((dp) => isSamePath(dp, f.path)));
  const remainingData = comparisonData.filter((cd) => !deletedPaths.some((dp) => isSamePath(dp, cd.entry.path)));
  const recommendedPath = duplicateGroup && Number.isInteger(duplicateGroup.recommendedIdx) && files[duplicateGroup.recommendedIdx]
    ? files[duplicateGroup.recommendedIdx].path
    : null;

  const [selectedCandidatePath, setSelectedCandidatePath] = useState<string>(() => {
    return files.length > 1 ? files[1].path : "";
  });
  const [genericViewMode, setGenericViewMode] = useState<"dual" | "grid">("dual");

  const candidateFiles = useMemo(() => {
    return remainingData.length > 1 ? remainingData.slice(1) : [];
  }, [remainingData]);

  const activeCandidateData = useMemo(() => {
    return candidateFiles.find((c) => c.entry.path === selectedCandidatePath) || candidateFiles[0] || null;
  }, [candidateFiles, selectedCandidatePath]);

  const candidateItems: CandidateItem[] = useMemo(() => {
    return candidateFiles.map((cd, idx) => ({
      path: cd.entry.path,
      name: cd.entry.name,
      size: cd.entry.size,
      fileType: cd.entry.fileType,
      extension: cd.entry.extension,
      mtime: typeof cd.entry.modifiedAt === "string" ? new Date(cd.entry.modifiedAt).getTime() : typeof cd.entry.modifiedAt === "number" ? cd.entry.modifiedAt : undefined,
      isKeeper: isSamePath(keeperPath, cd.entry.path),
      status: isSamePath(keeperPath, cd.entry.path) ? "keeper" : "candidate",
      label: `Candidate ${idx + 1}: ${cd.entry.name}`,
    }));
  }, [candidateFiles, keeperPath]);

  const deleteMarkedCount = countDeleteMarked(decisions);
  const markedPaths = markedForDeletion(remainingFiles, decisions);

  const profiles: FileProfile[] = remainingData.map((cd) => ({
    path: cd.entry.path,
    name: cd.entry.name,
    size: cd.entry.size,
    fileType: cd.entry.fileType,
    extension: cd.entry.extension,
    width: cd.metadata?.image?.width ?? null,
    height: cd.metadata?.image?.height ?? null,
    modifiedAt: cd.entry.modifiedAt,
  }));
  const metadataReady = remainingData.length === remainingFiles.length && remainingData.every((cd) => cd.state === "ready");

  const handleDecision = (path: string, decision: Decision) => {
    setDecisions((prev) => setDecision(prev, path, decision));
    onDecision?.(path, decision);
  };

  const openFile = (filePath: string) => {
    if (!api) return;
    void api.openPath(filePath).catch(() => {});
  };

  const openSourceFolder = (filePath: string) => {
    if (!api) return;
    const parts = filePath.split(/[\\/]/);
    parts.pop();
    const folder = filePath.includes("\\") ? parts.join("\\") : parts.join("/");
    if (!folder) return;
    void api.openPath(folder).catch(() => {});
  };

  const markKeepBoth = () => {
    setDecisions((prev) => {
      const next = { ...prev };
      for (const f of remainingFiles) {
        next[f.path] = "keep";
        onDecision?.(f.path, "keep");
      }
      return next;
    });
    onKeepBoth?.(remainingFiles.map((f) => f.path));
  };

  const skipAll = () => {
    setDecisions((prev) => {
      const next = { ...prev };
      for (const f of remainingFiles) {
        next[f.path] = "undecided";
        onDecision?.(f.path, "undecided");
      }
      return next;
    });
    onSkipGroup?.(remainingFiles.map((f) => f.path));
  };

  const openConfirm = () => {
    if (markedPaths.length === 0) return;
    setConfirmOpen(true);
  };

  const confirmDeletion = async () => {
    setConfirmOpen(false);
    setDeleting(true);
    try {
      if (!api) {
        setDeletionSummary({
          requested: markedPaths.length,
          deletedCount: 0,
          failed: [{ path: "", error: "Desktop APIs unavailable." }],
        });
        return;
      }
      if (api.executeCleanup && remainingFiles.length >= 2) {
        const unselectedKeeper = remainingFiles.find((f) => !markedPaths.some((mp) => isSamePath(mp, f.path)));
        const designatedKeeper = (keeperPath && !markedPaths.some((mp) => isSamePath(keeperPath, mp))
          ? remainingFiles.find((f) => isSamePath(keeperPath, f.path))
          : unselectedKeeper) || remainingFiles[0];
        const fallbackSha256 = (duplicateGroup?.files || []).find((f) => f.sha256)?.sha256;
        const designatedKeeperFile = (duplicateGroup?.files || []).find((f) => isSamePath(f.path, designatedKeeper.path)) || {
          path: designatedKeeper.path,
          name: designatedKeeper.name,
          size: designatedKeeper.size,
          sha256: sha256ByPath.get(designatedKeeper.path) || fallbackSha256,
        };
        if (!designatedKeeperFile.sha256 && fallbackSha256) {
          designatedKeeperFile.sha256 = fallbackSha256;
        }

        const candidateFiles = markedPaths
          .filter((p) => !isSamePath(p, designatedKeeper.path))
          .map((p) => {
            const match = (duplicateGroup?.files || []).find((f) => isSamePath(f.path, p));
            if (match) return match;
            const entry = remainingFiles.find((f) => isSamePath(f.path, p));
            return {
              path: p,
              name: entry?.name || p.split(/[\\/]/).pop() || "",
              size: entry?.size,
              sha256: sha256ByPath.get(p) || designatedKeeperFile.sha256 || fallbackSha256,
            };
          });

        if (candidateFiles.length > 0) {
          const derivedRoots = Array.from(new Set(
            [designatedKeeper.path, ...candidateFiles.map((c) => c.path)].map((p) => p.replace(/[\\/][^\\/]+$/, ""))
          ));
          const effectiveRoots = roots && roots.length > 0 ? roots : derivedRoots;

          const payload = {
            roots: effectiveRoots,
            groups: [{
              groupId: duplicateGroup?.id || "group",
              classification: "exact",
              keeper: designatedKeeperFile,
              candidates: candidateFiles,
            }],
          };

          const res = await api.executeCleanup(payload);
          const moved: string[] = [];
          const errors: Array<{ path: string; error: string }> = [];

          for (const item of (res.results || [])) {
            if (item.status === "MOVED") {
              const original = markedPaths.find((mp) => isSamePath(mp, item.path)) || item.path;
              moved.push(original);
            } else {
              errors.push({ path: item.path, error: item.reason || "Failed to move to ArchiveMaster Recycle Bin." });
            }
          }

          setDeletionSummary(summarizeDeletion(markedPaths, { deleted: moved, errors }));
          if (moved.length > 0) {
            setDeletedPaths((prev) => [...prev, ...moved]);
            setDecisions((prev) => {
              const next = { ...prev };
              for (const p of moved) next[p] = "undecided";
              return next;
            });
            onDeleted?.(moved);
          }
          return;
        }
      }

      // Standalone / fallback deletion path via deleteItems if executeCleanup was unavailable
      if (api.deleteItems) {
        const res = await api.deleteItems(markedPaths);
        const rawDeleted = res.deleted || [];
        const errors = res.errors || [];
        const deleted: string[] = markedPaths.filter((mp) => rawDeleted.some((d) => isSamePath(d, mp)));

        setDeletionSummary(summarizeDeletion(markedPaths, { deleted, errors }));
        if (deleted.length > 0) {
          setDeletedPaths((prev) => [...prev, ...deleted]);
          setDecisions((prev) => {
            const next = { ...prev };
            for (const p of deleted) next[p] = "undecided";
            return next;
          });
          onDeleted?.(deleted);
        }
      }
    } catch (e) {
      setDeletionSummary({
        requested: markedPaths.length,
        deletedCount: 0,
        failed: [{ path: "", error: e instanceof Error ? e.message : "Deletion failed." }],
      });
    } finally {
      setDeleting(false);
    }
  };

  const comparisonType = remainingFiles.length > 0
    ? resolveComparisonType(remainingFiles[0].fileType || "file", remainingFiles[0].extension)
    : "generic";
  const allImages = remainingFiles.length > 0 && remainingFiles.every((f) => (f.fileType || "") === "image");
  const allText = remainingFiles.length > 0 && remainingFiles.every((f) => isTextFile(f.extension));
  const allVideo = remainingFiles.length > 0 && remainingFiles.every((f) => (f.fileType || "") === "video");
  const allPdf = remainingFiles.length > 0 && remainingFiles.every((f) => isPdfFile(f.extension));
  const columnClass = remainingFiles.length === 2 ? "grid-cols-2" : remainingFiles.length === 3 ? "grid-cols-3" : "grid-cols-1";

  // Match classification from the engine data only — never manufactured.
  const classificationOf = duplicateGroup
    ? duplicateGroup.classification
      || (duplicateGroup.type === "exact" ? "exact" : (duplicateGroup.similarity || 0) >= 98 ? "exact_visual" : (duplicateGroup.similarity || 0) >= 88 ? "near" : "possible")
    : null;
  const matchLabel = !duplicateGroup ? "" : classificationOf === "exact"
    ? "Exact · SHA-256 content match"
    : classificationOf === "exact_visual"
      ? `Exact Visual · ${duplicateGroup.similarity}% (Same image across formats or resolutions)`
      : classificationOf === "near"
        ? `Near duplicate · ${duplicateGroup.similarity}% (Likely same photograph${duplicateGroup.signals?.bestOrientation ? ` · ${duplicateGroup.signals.bestOrientation}° rotation` : ""})`
        : `Possible duplicate · ${duplicateGroup.similarity}% (Visually related images · review recommended)`;

  // Technical identity lookup: path -> sha256 (from the analysis result; never recalculated).
  const sha256ByPath = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of duplicateGroup?.files ?? []) if (f.sha256) map.set(f.path, f.sha256);
    return map;
  }, [duplicateGroup]);

  // Keyboard navigation while the workspace is active. Filtered so arrow keys
  // and Escape keep their normal meaning inside inputs/editable controls.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if (e.key === "ArrowLeft" && onPreviousGroup && canPreviousGroup) { e.preventDefault(); onPreviousGroup(); }
      else if (e.key === "ArrowRight" && onNextGroup && canNextGroup) { e.preventDefault(); onNextGroup(); }
      else if (e.key === "Escape") { e.preventDefault(); onClose(); }
    };
    if (typeof window !== "undefined") {
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    }
  }, [onPreviousGroup, onNextGroup, canPreviousGroup, canNextGroup, onClose]);

  return (
    <div className="fixed inset-0 z-50 bg-background flex flex-col" data-tauri-drag-region="false">
      {/* ─── Header ──────────────────────────────────────────────────── */}
      <div className="flex items-center justify-between px-5 py-3 border-b border-border-subtle bg-surface shrink-0">
        <div className="flex items-center gap-3">
          <button
            onClick={onClose}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-border-subtle bg-surface-secondary text-caption font-medium text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors shadow-2xs"
            title="Return to duplicate results"
          >
            ← Back to Results
          </button>
          <div className="flex items-center gap-2">
            <span className="text-body font-semibold text-foreground">Comparison Workspace</span>
            {matchLabel && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-accent/15 text-caption font-mono text-accent border border-accent/30">
                {matchLabel}
              </span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2 text-caption text-foreground-muted">
          {typeof groupCurrent === "number" && typeof groupTotal === "number" && groupTotal > 0 && (
            <span className="font-mono font-semibold text-foreground">Group {groupCurrent} / {groupTotal}</span>
          )}
          {onPreviousGroup && (
            <button
              onClick={onPreviousGroup}
              disabled={!canPreviousGroup}
              className="px-2.5 py-1 rounded-md border border-border-subtle bg-surface-secondary hover:bg-surface-hover text-foreground-muted hover:text-foreground disabled:opacity-30 transition-colors"
            >
              ← Previous
            </button>
          )}
          {onNextGroup && (
            <button
              onClick={onNextGroup}
              disabled={!canNextGroup}
              className="px-2.5 py-1 rounded-md border border-border-subtle bg-surface-secondary hover:bg-surface-hover text-foreground-muted hover:text-foreground disabled:opacity-30 transition-colors"
            >
              Next →
            </button>
          )}
          <span className="text-foreground-muted/60">·</span>
          <span>{remainingFiles.length} file{remainingFiles.length !== 1 ? "s" : ""}</span>
          <span className="text-foreground-muted/60">·</span>
          <span>{comparisonType}</span>
        </div>
      </div>

      {/* ─── Level 1 Summary & Match Evidence Bar (FD2.07) ────────────────── */}
      {duplicateGroup && duplicateGroup.signals && (
        <div className="shrink-0 border-b border-border-subtle bg-surface/50 px-5 py-2">
          {/* Level 1 Summary Row */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-caption font-semibold text-foreground">
                Match Quality: <span className="font-mono text-accent">{duplicateGroup.signals.qualityScore ?? duplicateGroup.similarity ?? "—"}%</span>
              </span>
              <span className="text-foreground-muted/40">·</span>
              <span className="inline-flex items-center rounded bg-surface-secondary px-2 py-0.5 font-mono text-metadata text-foreground">
                Confidence: <strong className="ml-1 uppercase text-accent">{String(duplicateGroup.signals.confidence || duplicateGroup.confidence || "standard")}</strong>
              </span>
              <span className="text-foreground-muted/40">·</span>
              <span className={`inline-flex items-center rounded px-2 py-0.5 font-mono text-metadata ${
                duplicateGroup.signals.signalConflict || duplicateGroup.signals.signalAgreement === 'conflict' || duplicateGroup.signals.signalAgreement === 'weak'
                  ? "bg-rose-500/10 text-rose-400 border border-rose-500/30"
                  : duplicateGroup.signals.signalAgreement === 'strong'
                  ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/30"
                  : "bg-blue-500/10 text-blue-400 border border-blue-500/30"
              }`}>
                Agreement: <strong className="ml-1 uppercase">{duplicateGroup.signals.signalAgreement || "AGREED"}</strong>
              </span>
            </div>
            <span className="font-mono text-metadata text-foreground-muted">
              {classificationOf?.toUpperCase()} · {duplicateGroup.files?.length ?? remainingFiles.length} files
            </span>
          </div>

          {/* Prominent Signal Conflict Alert Banner */}
          {(duplicateGroup.signals.signalConflict || duplicateGroup.signals.signalAgreement === 'conflict') && (
            <div className="mt-2 flex items-center gap-2 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-caption text-rose-300">
              <AlertTriangle size={15} className="shrink-0 text-rose-400" />
              <span>
                <strong>Perceptual Signal Conflict Detected:</strong> Frequency analysis (pHash) and gradient structure (dHash) show divergent similarity scores. Manual visual inspection recommended.
              </span>
            </div>
          )}

          {/* Level 2 Collapsible Technical Breakdown Drawer */}
          <Collapsible defaultOpen={false} className="mt-2">
            <CollapsibleTrigger className="flex items-center justify-between w-full rounded-md px-2 py-1 text-caption font-medium uppercase tracking-wide text-foreground-subtle hover:bg-surface-hover">
              <span>Technical Signal Breakdown & Geometry</span>
              <ChevronDown size={14} className="transition-transform" />
            </CollapsibleTrigger>
            <CollapsibleContent className="pt-2">
              <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 text-caption font-mono rounded-lg border border-border-subtle bg-surface-secondary/40 p-3">
                <div>
                  <span className="text-metadata text-foreground-muted block">Classification</span>
                  <span className="font-semibold text-foreground">{classificationOf?.toUpperCase()}</span>
                </div>
                <div>
                  <span className="text-metadata text-foreground-muted block">Quality Score</span>
                  <span className="font-semibold text-foreground">
                    {duplicateGroup.signals.qualityScore ?? duplicateGroup.similarity ?? "—"}%
                    {duplicateGroup.signals.qualityPenalty ? <span className="text-metadata text-amber-400 ml-1">(-{duplicateGroup.signals.qualityPenalty})</span> : null}
                  </span>
                </div>
                <div>
                  <span className="text-metadata text-foreground-muted block">DCT / pHash</span>
                  <span className="font-semibold text-foreground">{duplicateGroup.signals.dctSimilarity ?? "—"}%</span>
                </div>
                <div>
                  <span className="text-metadata text-foreground-muted block">Gradient / dHash</span>
                  <span className="font-semibold text-foreground">{duplicateGroup.signals.dHashSimilarity ?? "—"}%</span>
                </div>
                <div>
                  <span className="text-metadata text-foreground-muted block">Geometry Score</span>
                  <span className="font-semibold text-foreground">{duplicateGroup.signals.geometryConsistency ?? duplicateGroup.signals.aspectRatioScore ?? "—"}%</span>
                </div>
                <div>
                  <span className="text-metadata text-foreground-muted block">Orientation</span>
                  <span className="font-semibold text-foreground">{duplicateGroup.signals.bestOrientationLabel || (duplicateGroup.signals.bestOrientation ? `${duplicateGroup.signals.bestOrientation}°` : "0° (Original)")}</span>
                </div>
              </div>
              {duplicateGroup.matchReason && (
                <p className="mt-2 text-caption text-foreground-muted italic">
                  Rationale: {duplicateGroup.matchReason}
                </p>
              )}
            </CollapsibleContent>
          </Collapsible>
        </div>
      )}

      {/* ─── Model Analysis (MB49: above the grid, collapsed by default, so it
               never covers the image comparison area) ──────────────────── */}
      {remainingFiles.length >= 2 && metadataReady && (
        <div className="shrink-0 border-b border-border-subtle bg-surface/30 px-5 py-1.5">
          <Collapsible defaultOpen={false}>
            <CollapsibleTrigger className="flex items-center justify-between w-full rounded-md px-2 py-1 text-caption font-medium uppercase tracking-wide text-foreground-subtle hover:bg-surface-hover">
              Model Analysis
              <ChevronDown size={14} className="transition-transform" />
            </CollapsibleTrigger>
            <CollapsibleContent className="pt-1">
              <LocalIntelligencePanel
                files={profiles}
                paths={remainingFiles.map((f) => f.path)}
                comparisonType={comparisonType}
                duplicateGroup={duplicateGroup}
                detectedRecommendedPath={recommendedPath}
              />
            </CollapsibleContent>
          </Collapsible>
        </div>
      )}

      {/* ─── Empty state ─────────────────────────────────────────────── */}
      {files.length === 0 && (
        <div className="flex-1 flex items-center justify-center text-foreground-muted">
          <div className="text-center space-y-3">
            <File size={36} className="mx-auto text-foreground-muted/30" />
            <p className="text-body-secondary">No files selected for comparison.</p>
          </div>
        </div>
      )}

      {/* ─── All files deleted state ──────────────────────────────────── */}
      {files.length > 0 && remainingFiles.length === 0 && (
        <div className="flex-1 flex items-center justify-center text-foreground-muted">
          <div className="text-center space-y-4">
            <CheckCircle2 size={36} className="mx-auto text-success/40" />
            <p className="text-body-secondary">No files remain in this comparison.</p>
            <button onClick={onClose} className="px-4 py-1.5 rounded-md border border-border-subtle bg-surface-secondary text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors text-caption">Close</button>
          </div>
        </div>
      )}

      {/* ─── Single file state ───────────────────────────────────────── */}
      {remainingFiles.length === 1 && remainingData.length === 1 && (
        <div className="flex-1 overflow-y-auto p-5 max-w-lg mx-auto w-full" style={{ scrollbarWidth: "thin", scrollbarColor: "#26262E transparent" }}>
          <div className="bg-surface border border-border-subtle rounded-lg p-4">
            <div className="text-caption font-mono uppercase tracking-wider text-foreground-muted mb-3">FILE A</div>
            <GenericComparison fileData={remainingData[0]} sha256={sha256ByPath.get(remainingData[0].entry.path)} />
          </div>
        </div>
      )}

      {/* ─── Multi-file layout ───────────────────────────────────────── */}
      {remainingFiles.length >= 2 && (
        allText ? (
          <div className="flex-1 min-h-0 flex flex-col">
            <TextComparison files={remainingFiles} recommendedPath={recommendedPath} />
          </div>
        ) : allVideo ? (
          <div className="flex-1 min-h-0 flex flex-col">
            <VideoComparison files={remainingFiles} recommendedPath={recommendedPath} />
          </div>
        ) : allPdf && remainingData.length === remainingFiles.length ? (
          <div className="flex-1 min-h-0 flex flex-col">
            <PDFComparison comparisonFiles={remainingData} recommendedPath={recommendedPath} />
          </div>
        ) : allPdf ? (
          <div className="flex-1 flex items-center justify-center text-foreground-muted">
            <Loader2 size={20} className="animate-spin mr-2" />
            <span className="text-body">Loading…</span>
          </div>
        ) : allImages && remainingData.length === remainingFiles.length ? (
          <div className="flex-1 min-h-0 flex flex-col">
            <ImageComparison
              comparisonFiles={remainingData}
              duplicateGroup={duplicateGroup}
              recommendedPath={recommendedPath}
              onOpenFile={openFile}
              onOpenSourceFolder={openSourceFolder}
              keeperPath={keeperPath}
              onSetKeeper={onChooseKeeper}
              decisions={decisions}
              onDecision={handleDecision}
            />
          </div>
        ) : allImages ? (
          <div className="flex-1 flex items-center justify-center text-foreground-muted">
            <Loader2 size={20} className="animate-spin mr-2" />
            <span className="text-body">Loading…</span>
          </div>
        ) : remainingFiles.length === 2 ? (
          <div className="flex-1 overflow-y-auto p-5" style={{ scrollbarWidth: "thin", scrollbarColor: "#26262E transparent" }}>
            <div className="grid grid-cols-2 gap-4 h-full">
              <div className="bg-surface border border-border-subtle rounded-lg p-4 flex flex-col">
                <div className="text-caption font-mono uppercase tracking-wider text-foreground-muted mb-3 flex items-center justify-between">
                  <span>
                    FILE A · REFERENCE
                    {isSamePath(recommendedPath, remainingData[0]?.entry.path) && (
                      <span className="ml-2 text-success">· RECOMMENDED</span>
                    )}
                  </span>
                  {isSamePath(keeperPath, remainingData[0]?.entry.path) && (
                    <span className="text-success font-semibold">Keeper ✓</span>
                  )}
                </div>
                <div className="flex-1">
                  {remainingData[0] && (
                    <GenericComparison
                      fileData={remainingData[0]}
                      sha256={sha256ByPath.get(remainingData[0].entry.path)}
                      keeper={isSamePath(keeperPath, remainingData[0].entry.path)}
                      recommended={isSamePath(recommendedPath, remainingData[0].entry.path)}
                      onSetKeeper={onChooseKeeper}
                      onOpenFile={openFile}
                      onOpenSourceFolder={openSourceFolder}
                      decision={decisions[remainingData[0].entry.path] ?? "undecided"}
                      onDecision={handleDecision}
                    />
                  )}
                </div>
              </div>

              <div className="bg-surface border border-border-subtle rounded-lg p-4 flex flex-col">
                <div className="text-caption font-mono uppercase tracking-wider text-foreground-muted mb-3 flex items-center justify-between">
                  <span>
                    FILE B · CANDIDATE
                    {isSamePath(recommendedPath, remainingData[1]?.entry.path) && (
                      <span className="ml-2 text-success">· RECOMMENDED</span>
                    )}
                  </span>
                  {isSamePath(keeperPath, remainingData[1]?.entry.path) && (
                    <span className="text-success font-semibold">Keeper ✓</span>
                  )}
                </div>
                <div className="flex-1">
                  {remainingData[1] && (
                    <GenericComparison
                      fileData={remainingData[1]}
                      sha256={sha256ByPath.get(remainingData[1].entry.path)}
                      keeper={isSamePath(keeperPath, remainingData[1].entry.path)}
                      recommended={isSamePath(recommendedPath, remainingData[1].entry.path)}
                      onSetKeeper={onChooseKeeper}
                      onOpenFile={openFile}
                      onOpenSourceFolder={openSourceFolder}
                      decision={decisions[remainingData[1].entry.path] ?? "undecided"}
                      onDecision={handleDecision}
                    />
                  )}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col">
            {/* Candidate Selector & View Toggle Toolbar */}
            <div className="flex items-center justify-between gap-3 px-5 py-2 border-b border-border-subtle bg-surface/20 flex-wrap">
              <div className="flex items-center gap-2 flex-1 min-w-[280px]">
                <CandidateSelector
                  candidates={candidateItems}
                  selectedPath={activeCandidateData?.entry.path || ""}
                  onSelect={setSelectedCandidatePath}
                  keeperPath={keeperPath}
                  label="Select candidate file for comparison against Reference (File A)"
                />
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setGenericViewMode("dual")}
                  className={`px-2.5 py-1 rounded-md text-caption transition-colors ${
                    genericViewMode === "dual"
                      ? "bg-surface-secondary text-foreground font-semibold border border-border-subtle"
                      : "text-foreground-muted hover:text-foreground hover:bg-surface-hover"
                  }`}
                >
                  Dual View (A ↔ Candidate)
                </button>
                <button
                  type="button"
                  onClick={() => setGenericViewMode("grid")}
                  className={`px-2.5 py-1 rounded-md text-caption transition-colors ${
                    genericViewMode === "grid"
                      ? "bg-surface-secondary text-foreground font-semibold border border-border-subtle"
                      : "text-foreground-muted hover:text-foreground hover:bg-surface-hover"
                  }`}
                >
                  All Files Grid ({remainingFiles.length})
                </button>
              </div>
            </div>

            {genericViewMode === "dual" && remainingData[0] && activeCandidateData ? (
              <div className="flex-1 overflow-y-auto p-5" style={{ scrollbarWidth: "thin", scrollbarColor: "#26262E transparent" }}>
                <div className="grid grid-cols-2 gap-4 h-full">
                  {/* Left: Reference File */}
                  <div className="bg-surface border border-border-subtle rounded-lg p-4 flex flex-col">
                    <div className="text-caption font-mono uppercase tracking-wider text-foreground-muted mb-3 flex items-center justify-between">
                      <span>
                        FILE A · REFERENCE
                        {isSamePath(recommendedPath, remainingData[0].entry.path) && (
                          <span className="ml-2 text-success">· RECOMMENDED</span>
                        )}
                      </span>
                      {isSamePath(keeperPath, remainingData[0].entry.path) && (
                        <span className="text-success font-semibold">Keeper ✓</span>
                      )}
                    </div>
                    <div className="flex-1">
                      <GenericComparison
                        fileData={remainingData[0]}
                        sha256={sha256ByPath.get(remainingData[0].entry.path)}
                        keeper={isSamePath(keeperPath, remainingData[0].entry.path)}
                        recommended={isSamePath(recommendedPath, remainingData[0].entry.path)}
                        onSetKeeper={onChooseKeeper}
                        onOpenFile={openFile}
                        onOpenSourceFolder={openSourceFolder}
                        decision={decisions[remainingData[0].entry.path] ?? "undecided"}
                        onDecision={handleDecision}
                      />
                    </div>
                  </div>

                  {/* Right: Selected Candidate File */}
                  <div className="bg-surface border border-border-subtle rounded-lg p-4 flex flex-col">
                    <div className="text-caption font-mono uppercase tracking-wider text-foreground-muted mb-3 flex items-center justify-between">
                      <span>
                        FILE B · CANDIDATE
                        {isSamePath(recommendedPath, activeCandidateData.entry.path) && (
                          <span className="ml-2 text-success">· RECOMMENDED</span>
                        )}
                      </span>
                      {isSamePath(keeperPath, activeCandidateData.entry.path) && (
                        <span className="text-success font-semibold">Keeper ✓</span>
                      )}
                    </div>
                    <div className="flex-1">
                      <GenericComparison
                        fileData={activeCandidateData}
                        sha256={sha256ByPath.get(activeCandidateData.entry.path)}
                        keeper={isSamePath(keeperPath, activeCandidateData.entry.path)}
                        recommended={isSamePath(recommendedPath, activeCandidateData.entry.path)}
                        onSetKeeper={onChooseKeeper}
                        onOpenFile={openFile}
                        onOpenSourceFolder={openSourceFolder}
                        decision={decisions[activeCandidateData.entry.path] ?? "undecided"}
                        onDecision={handleDecision}
                      />
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto p-5" style={{ scrollbarWidth: "thin", scrollbarColor: "#26262E transparent" }}>
                <div className={`grid ${columnClass} gap-4 h-full`}>
                  {remainingData.map((fd, idx) => (
                    <div key={fd.entry.path} className="bg-surface border border-border-subtle rounded-lg p-4 flex flex-col">
                      <div className="text-caption font-mono uppercase tracking-wider text-foreground-muted mb-3 flex items-center justify-between">
                        <span>
                          FILE {String.fromCharCode(65 + idx)} {idx === 0 ? "· REFERENCE" : "· CANDIDATE"}
                          {isSamePath(recommendedPath, fd.entry.path) && (
                            <span className="ml-2 text-success">· RECOMMENDED</span>
                          )}
                        </span>
                        {isSamePath(keeperPath, fd.entry.path) && (
                          <span className="text-success font-semibold">Keeper ✓</span>
                        )}
                      </div>
                      <div className="flex-1">
                        <GenericComparison
                          fileData={fd}
                          sha256={sha256ByPath.get(fd.entry.path)}
                          keeper={isSamePath(keeperPath, fd.entry.path)}
                          recommended={isSamePath(recommendedPath, fd.entry.path)}
                          onSetKeeper={onChooseKeeper}
                          onOpenFile={openFile}
                          onOpenSourceFolder={openSourceFolder}
                          decision={decisions[fd.entry.path] ?? "undecided"}
                          onDecision={handleDecision}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )
      )}

      {/* ─── Persistent bottom action bar (MB49: fixed, never covers the grid) ── */}
      {remainingFiles.length > 0 && (
        <div className="shrink-0 border-t border-border-subtle bg-surface px-5 py-2.5 flex items-center justify-between gap-2 flex-wrap">
          <div className="text-caption text-foreground-muted">
            {deletionSummary && (
              <span className="mr-3">
                <span className={deletionSummary.failed.length === 0 ? "text-success" : "text-warning"}>
                  {deletionSummary.requested} requested · {deletionSummary.deletedCount} moved to ArchiveMaster Recycle Bin
                </span>
                {deletionSummary.failed.length > 0 && <span className="ml-2 text-warning">{deletionSummary.failed.length} failed</span>}
              </span>
            )}
            {duplicateGroup
              ? `Potential savings: ${duplicateGroup.potentialSavings > 0 ? formatSizeDisplay(duplicateGroup.potentialSavings) : "—"}`
              : `${remainingFiles.length} file${remainingFiles.length !== 1 ? "s" : ""} in comparison`}
            <span className="text-foreground-muted/40"> · </span>
            {deleteMarkedCount > 0 ? `${deleteMarkedCount} marked for deletion` : "No files marked"}
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={markKeepBoth}
              className="px-3 py-1.5 rounded-md border border-success/40 bg-success-subtle text-success hover:bg-success/20 transition-colors text-caption"
            >
              Keep All
            </button>
            <button
              onClick={skipAll}
              className="px-3 py-1.5 rounded-md border border-border-subtle bg-surface-secondary text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors text-caption"
            >
              Skip
            </button>
            <button
              onClick={openConfirm}
              disabled={deleteMarkedCount === 0 || deleting}
              className="px-3 py-1.5 rounded-md border border-error/40 bg-error-subtle text-error hover:bg-error/20 disabled:opacity-30 disabled:cursor-default transition-colors text-caption flex items-center gap-1.5"
            >
              <Trash2 size={12} />
              {deleting ? "Deleting…" : "Delete Marked Files"}
            </button>
            <button
              onClick={onClose}
              className="px-4 py-1.5 rounded-md border border-border-subtle bg-surface-secondary text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-all text-caption"
            >
              Close
            </button>
          </div>
        </div>
      )}

      {/* ─── Deletion confirmation ────────────────────────────────────── */}
      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="sm:max-w-md bg-surface text-foreground border-border-subtle">
          <DialogHeader>
            <DialogTitle>Move {markedPaths.length} file{markedPaths.length !== 1 ? "s" : ""} to ArchiveMaster Recycle Bin?</DialogTitle>
            <DialogDescription className="text-foreground-muted">
              These files will be moved to the internal ArchiveMaster Recycle Bin. You can restore them or move them to the Windows Recycle Bin at any time from Recovery & Recycle Bin.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-40 overflow-y-auto text-caption font-mono text-foreground-muted space-y-0.5" style={{ scrollbarWidth: "thin" }}>
            {markedPaths.map((p) => (
              <div key={p} className="truncate">{p}</div>
            ))}
          </div>
          <DialogFooter>
            <button
              onClick={() => setConfirmOpen(false)}
              className="px-3 py-1.5 rounded-md border border-border-subtle bg-surface-secondary text-foreground-muted hover:text-foreground transition-colors text-caption"
            >
              Cancel
            </button>
            <button
              onClick={() => void confirmDeletion()}
              className="px-3 py-1.5 rounded-md border border-error/40 bg-error-subtle text-error hover:bg-error/20 transition-colors text-caption"
            >
              Move to Recycle Bin
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
