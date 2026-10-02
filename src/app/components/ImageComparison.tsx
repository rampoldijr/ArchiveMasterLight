import { useState, useEffect, useRef, useCallback } from "react";
import {
  Image, Loader2, AlertTriangle, ZoomIn, ZoomOut, Maximize, RotateCcw, ChevronDown,
} from "lucide-react";
import {
  clampZoom, zoomIn, zoomOut, computeFitScale, clampPan,
  computeNextZooms, computeNextPans, isChromiumRenderableImage, formatZoomPercent,
  initialZooms, centerPans, initialFitFlags, isRecommended, formatDimension,
  formatDate, formatSizeDisplay,
  type PanPoint,
} from "./comparisonMath";
import { fileTypeIcon, type ComparisonFile } from "./comparisonShared";
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "./ui/collapsible";
import DecisionControls from "./DecisionControls";
import { CandidateSelector } from "./CandidateSelector";

const isSamePath = (a?: string | null, b?: string | null): boolean => {
  if (!a || !b) return false;
  if (a === b) return true;
  return a.replace(/\\+/g, "/").toLowerCase() === b.replace(/\\+/g, "/").toLowerCase();
};

interface ImageComparisonProps {
  comparisonFiles: ComparisonFile[];
  duplicateGroup?: DuplicateGroup;
  recommendedPath?: string | null;
  onOpenFile?: (path: string) => void;
  onOpenSourceFolder?: (path: string) => void;
  keeperPath?: string | null;
  onSetKeeper?: (path: string) => void;
  decisions?: Record<string, "keep" | "delete" | "undecided">;
  onDecision?: (path: string, d: "keep" | "delete" | "undecided") => void;
}

type ImageLoadState = "loading" | "ready" | "unsupported" | "error";

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <span className="text-foreground-muted shrink-0">{label}</span>
      <span className="text-foreground text-right break-all">{value}</span>
    </div>
  );
}

function MetadataPanel({ file }: { file: ComparisonFile }) {
  const { entry, metadata } = file;

  if (!metadata || !metadata.ok) {
    return (
      <div className="bg-surface border border-border-subtle rounded-lg p-3">
        <div className="text-caption text-foreground-muted">
          {file.state === "error" || file.state === "unavailable"
            ? file.errorMessage || "Metadata unavailable."
            : "Loading metadata…"}
        </div>
      </div>
    );
  }

  const img = metadata.image;
  const exif = metadata.exif;

  return (
    <div className="bg-surface border border-border-subtle rounded-lg p-3">
      <div className="flex items-center gap-2 mb-2">
        {fileTypeIcon(metadata.fileType || entry.fileType || "file", 14)}
        <span className="text-[12px] font-mono font-semibold text-foreground truncate" title={entry.name}>
          {entry.name}
        </span>
      </div>

      <div className="space-y-0.5 text-caption">
        <Row label="Type" value={metadata.fileType || "File"} />
        <Row label="Size" value={metadata.sizeFormatted || formatSizeDisplay(entry.size)} />

        {img?.available && (
          <>
            <div className="border-t border-border-subtle pt-1 mt-1" />
            <Row label="Dimensions" value={formatDimension(img)} />
            {img.format && <Row label="Format" value={img.format} />}
            {img.space && <Row label="Colour space" value={img.space} />}
            {img.depth && <Row label="Bit depth" value={img.depth} />}
            {img.hasAlpha != null && <Row label="Alpha" value={img.hasAlpha ? "Yes" : "No"} />}
            {img.orientation != null && <Row label="Orientation" value={String(img.orientation)} />}
          </>
        )}

        {exif && (
          <Collapsible defaultOpen={false} className="mt-1">
            <CollapsibleTrigger className="flex w-full items-center justify-between rounded-md border border-border-subtle bg-surface-secondary/40 px-2 py-1 text-caption font-medium uppercase tracking-wide text-foreground-subtle">
              Camera Info
              <ChevronDown size={12} className="transition-transform" />
            </CollapsibleTrigger>
            <CollapsibleContent className="space-y-0.5 pt-1">
              {exif.date && <Row label="Date taken" value={formatDate(exif.date)} />}
              {exif.camera?.make && <Row label="Camera" value={[exif.camera.make, exif.camera.model].filter(Boolean).join(" ")} />}
              {exif.camera?.lens && <Row label="Lens" value={exif.camera.lens} />}
              {exif.iso != null && <Row label="ISO" value={String(exif.iso)} />}
              {exif.exposure && <Row label="Exposure" value={exif.exposure} />}
              {exif.aperture != null && <Row label="Aperture" value={`f/${exif.aperture}`} />}
              {exif.focal && <Row label="Focal length" value={exif.focal} />}
              {exif.flash && <Row label="Flash" value={exif.flash} />}
              <Row label="GPS" value={exif.hasGps ? "Available" : "—"} />
            </CollapsibleContent>
          </Collapsible>
        )}
      </div>
    </div>
  );
}

interface ImagePaneProps {
  file: ComparisonFile;
  index: number;
  label: string;
  recommended: boolean;
  zoom: number;
  pan: PanPoint;
  fit: boolean;
  pannable: boolean;
  onZoom: (index: number, deltaY: number) => void;
  onPan: (index: number, delta: PanPoint) => void;
  onNaturalSize: (index: number, w: number, h: number) => void;
  onViewportSize: (index: number, w: number, h: number) => void;
  onOpenFile?: (path: string) => void;
  onOpenSourceFolder?: (path: string) => void;
  keeper?: boolean;
  onSetKeeper?: (path: string) => void;
  decision?: "keep" | "delete" | "undecided";
  onDecision?: (path: string, d: "keep" | "delete" | "undecided") => void;
}

function ImagePane({
  file, index, label, recommended, zoom, pan, fit, pannable,
  onZoom, onPan, onNaturalSize, onViewportSize, onOpenFile, onOpenSourceFolder,
  keeper, onSetKeeper, decision, onDecision,
}: ImagePaneProps) {
  const { entry } = file;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onZoomRef = useRef(onZoom);
  onZoomRef.current = onZoom;

  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [loadState, setLoadState] = useState<ImageLoadState>("loading");
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ active: boolean; lastX: number; lastY: number }>({
    active: false, lastX: 0, lastY: 0,
  });

  const ext = (entry.extension || "").toLowerCase();
  const renderable = isChromiumRenderableImage(ext);

  // Load full-resolution data URL on demand (only when this pane mounts).
  useEffect(() => {
    let cancelled = false;
    const api = window.archiveMaster;
    if (!api) { setLoadState("error"); return; }
    if (!renderable) {
      setLoadState("unsupported");
      api.getThumbnail(entry.path, "large").then((res) => {
        if (!cancelled && res.ok && res.dataUrl) setThumbUrl(res.dataUrl);
      }).catch(() => {});
      return;
    }
    setLoadState("loading");
    setDataUrl(null);
    api.getFileDataUrl(entry.path).then((res) => {
      if (cancelled) return;
      if (res.ok && res.dataUrl) { setDataUrl(res.dataUrl); setLoadState("ready"); }
      else setLoadState("error");
    }).catch(() => { if (!cancelled) setLoadState("error"); });
    return () => { cancelled = true; };
  }, [entry.path, renderable]);

  // Report viewport size for fit-to-screen (ResizeObserver, fires only on resize).
  const onViewportSizeRef = useRef(onViewportSize);
  onViewportSizeRef.current = onViewportSize;
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) onViewportSizeRef.current(index, e.contentRect.width, e.contentRect.height);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [index]);

  // Mouse-wheel zoom (native listener so preventDefault reliably stops scrolling).
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const handler = (e: WheelEvent) => {
      e.preventDefault();
      onZoomRef.current(index, e.deltaY);
    };
    el.addEventListener("wheel", handler, { passive: false });
    return () => el.removeEventListener("wheel", handler);
  }, [index]);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pannable) return;
    dragRef.current = { active: true, lastX: e.clientX, lastY: e.clientY };
    setDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.lastX;
    const dy = e.clientY - dragRef.current.lastY;
    dragRef.current = { ...dragRef.current, lastX: e.clientX, lastY: e.clientY };
    onPan(index, { x: dx, y: dy });
  };
  const onPointerUp = () => {
    dragRef.current.active = false;
    setDragging(false);
  };

  return (
    <div className="flex flex-col">
      <div className="flex items-center justify-between mb-1.5 min-h-[18px] whitespace-nowrap">
        <div className="text-caption font-mono uppercase tracking-widest text-foreground-muted overflow-hidden">
          {label}
          {recommended && <span className="ml-2 text-success">· RECOMMENDED</span>}
        </div>
        <div className="text-caption font-mono text-foreground-muted shrink-0">{formatZoomPercent(zoom)}</div>
      </div>

      <div
        ref={containerRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className={`relative bg-surface-secondary border border-border-subtle rounded-lg overflow-hidden select-none ${
          pannable ? (dragging ? "cursor-grabbing" : "cursor-grab") : ""
        }`}
        style={{ height: "42vh", touchAction: "none" }}
      >
        {loadState === "loading" && (
          <div className="absolute inset-0 flex items-center justify-center text-foreground-muted">
            <Loader2 size={20} className="animate-spin mr-2" />
            <span className="text-[12px]">Loading image…</span>
          </div>
        )}

        {loadState === "unsupported" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-foreground-muted gap-2 p-4">
            {thumbUrl ? (
              <img src={thumbUrl} alt={entry.name} draggable={false} className="max-h-[70%] max-w-full object-contain rounded" />
            ) : (
              <Image size={32} className="opacity-30" />
            )}
            <span className="text-[12px] text-center">
              Full-resolution preview not available for {ext || "this format"}.
            </span>
          </div>
        )}

        {loadState === "error" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-foreground-muted gap-2 p-4">
            <AlertTriangle size={24} className="text-warning" />
            <span className="text-[12px] text-center">Unable to display this image.</span>
          </div>
        )}

        {loadState === "ready" && dataUrl && (
          <div className="absolute inset-0 flex items-center justify-center">
            <img
              src={dataUrl}
              alt={entry.name}
              draggable={false}
              onLoad={(e) => onNaturalSize(index, e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)}
              onError={() => setLoadState("error")}
              className="max-w-none select-none"
              style={{
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                transformOrigin: "center center",
              }}
            />
          </div>
        )}

        {fit && loadState === "ready" && (
          <span className="absolute bottom-2 right-2 text-caption font-mono text-foreground-muted/70 bg-background/60 px-1.5 py-0.5 rounded">
            Fit
          </span>
        )}
      </div>

      {(onOpenFile || onOpenSourceFolder || onSetKeeper || onDecision) && (
        <div className="mt-1.5 space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {onOpenFile && (
              <button
                type="button"
                onClick={() => onOpenFile(entry.path)}
                className="px-2 py-1 rounded-md border border-border-subtle bg-surface-secondary text-caption text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors"
              >
                Open File
              </button>
            )}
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
                className={`px-2 py-1 rounded-md border text-caption transition-colors ${keeper ? "border-success/50 bg-success-subtle text-success" : "border-border-subtle bg-surface-secondary text-foreground-muted hover:text-foreground hover:bg-surface-hover"}`}
              >
                {keeper ? "Keeper ✓" : "Set as Keeper"}
              </button>
            )}
          </div>
          {onDecision && (
            <DecisionControls decision={decision ?? "undecided"} deletable onDecision={(d) => onDecision(entry.path, d)} />
          )}
        </div>
      )}
    </div>
  );
}

export default function ImageComparison({ comparisonFiles, duplicateGroup, recommendedPath, onOpenFile, onOpenSourceFolder, keeperPath, onSetKeeper, decisions, onDecision }: ImageComparisonProps) {
  const count = comparisonFiles.length;
  // MB46 P13: user-selectable 2–6 columns; slots A–F each hold an independent
  // file selection. Default 2 columns (backward compatible with MB45 behaviour).
  const [columns, setColumns] = useState<number>(() => Math.min(2, Math.max(2, count)));
  const [slots, setSlots] = useState<number[]>(() => Array.from({ length: Math.min(2, Math.max(2, count)) }, (_, i) => i));
  const [syncZoom, setSyncZoom] = useState(false);
  const [syncPan, setSyncPan] = useState(false);
  const [zooms, setZooms] = useState<number[]>(() => initialZooms(count));
  const [pans, setPans] = useState<PanPoint[]>(() => centerPans(count));
  const [fitFlags, setFitFlags] = useState<boolean[]>(() => initialFitFlags(count));
  const [natural, setNatural] = useState<{ w: number; h: number }[]>(() =>
    Array.from({ length: count }, () => ({ w: 0, h: 0 })),
  );
  const [viewports, setViewports] = useState<{ w: number; h: number }[]>(() =>
    Array.from({ length: count }, () => ({ w: 0, h: 0 })),
  );

  // Resize the slot model when the column count changes. Existing selections are
  // kept; new slots pick unused file indices; invalid slots are reset.
  const changeColumns = (n: number) => {
    const target = Math.max(2, Math.min(n, 6, count));
    setColumns(target);
    setSlots((prev) => {
      const used = new Set(prev.slice(0, target));
      const next = prev.slice(0, target);
      for (let i = next.length; i < target; i += 1) {
        let idx = i;
        while (used.has(idx) && idx + 1 < count) idx += 1;
        if (idx >= count) idx = i;
        used.add(idx);
        next.push(idx);
      }
      return next.map((v) => Math.max(0, Math.min(count - 1, v)));
    });
  };

  const setSlot = (slotIndex: number, fileIdx: number) => {
    setSlots((prev) => {
      const next = prev.slice();
      const clamped = Math.max(0, Math.min(count - 1, fileIdx));
      next[slotIndex] = clamped;
      return next;
    });
  };

  const fitScaleOf = (i: number) => computeFitScale(natural[i].w, natural[i].h, viewports[i].w, viewports[i].h);
  const displayZoom = (i: number) => (fitFlags[i] ? fitScaleOf(i) : clampZoom(zooms[i]));
  const displayPan = (i: number) => (fitFlags[i]
    ? { x: 0, y: 0 }
    : clampPan(pans[i], natural[i].w, natural[i].h, viewports[i].w, viewports[i].h, zooms[i]));
  const pannable = (i: number) => {
    const z = displayZoom(i);
    return natural[i].w * z > viewports[i].w + 1 || natural[i].h * z > viewports[i].h + 1;
  };

  const handleNaturalSize = useCallback((index: number, w: number, h: number) => {
    setNatural((prev) => {
      if (prev[index] && prev[index].w === w && prev[index].h === h) return prev;
      const next = prev.slice();
      next[index] = { w, h };
      return next;
    });
  }, []);

  const handleViewportSize = useCallback((index: number, w: number, h: number) => {
    setViewports((prev) => {
      if (prev[index] && prev[index].w === w && prev[index].h === h) return prev;
      const next = prev.slice();
      next[index] = { w, h };
      return next;
    });
  }, []);

  const handleZoom = useCallback((index: number, deltaY: number) => {
    setZooms((prev) => {
      const cur = fitFlags[index]
        ? computeFitScale(natural[index].w, natural[index].h, viewports[index].w, viewports[index].h)
        : prev[index];
      const next = deltaY < 0 ? zoomIn(cur) : zoomOut(cur);
      return computeNextZooms(prev, index, next, syncZoom);
    });
    setFitFlags((prev) => prev.map((f, k) => (syncZoom || k === index ? false : f)));
  }, [fitFlags, natural, viewports, syncZoom]);

  const handlePan = useCallback((index: number, delta: PanPoint) => {
    setPans((prev) => computeNextPans(prev, index, delta, syncPan));
    setFitFlags((prev) => prev.map((f, k) => (syncPan || k === index ? false : f)));
  }, [syncPan]);

  const zoomAll = (step: (c: number) => number) => {
    setZooms((prev) => prev.map((z, i) => step(fitFlags[i] ? fitScaleOf(i) : z)));
    setFitFlags((prev) => prev.map(() => false));
  };
  const doFit = () => {
    setFitFlags((prev) => prev.map(() => true));
    setPans((prev) => prev.map(() => ({ x: 0, y: 0 })));
  };
  const doActualSize = () => {
    setZooms((prev) => prev.map(() => 1));
    setFitFlags((prev) => prev.map(() => false));
    setPans((prev) => prev.map(() => ({ x: 0, y: 0 })));
  };
  const doReset = () => doFit();

  if (count < 2) {
    return (
      <div className="flex-1 flex items-center justify-center text-foreground-muted text-body">
        Not enough images to compare.
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* ─── Toolbar ─────────────────────────────────────────────────── */}
      <div className="flex items-center gap-2 px-4 py-2 border-b border-border-subtle bg-surface/30 flex-wrap">
        <button onClick={() => zoomAll(zoomOut)} title="Zoom out"
          className="p-1.5 rounded-md border border-border-subtle bg-surface-secondary text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors">
          <ZoomOut size={14} />
        </button>
        <span className="text-caption font-mono text-foreground-muted min-w-[44px] text-center">
          {formatZoomPercent(displayZoom(slots[0]))}
        </span>
        <button onClick={() => zoomAll(zoomIn)} title="Zoom in"
          className="p-1.5 rounded-md border border-border-subtle bg-surface-secondary text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors">
          <ZoomIn size={14} />
        </button>

        <div className="w-px h-5 bg-border mx-1" />

        <label className="flex items-center gap-1 text-caption text-foreground-muted">Columns
          <select
            value={columns}
            onChange={(e) => changeColumns(Number(e.target.value))}
            aria-label="Comparison columns"
            className="rounded-md border border-border-subtle bg-surface-secondary px-2 py-1 font-mono text-foreground focus:border-accent focus:outline-none"
          >
            {[2, 3, 4, 5, 6].filter((n) => n <= count).map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>

        <div className="w-px h-5 bg-border mx-1" />

        <button onClick={doFit} title="Fit to screen"
          className="px-2.5 py-1.5 rounded-md border border-border-subtle bg-surface-secondary text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors text-caption flex items-center gap-1.5">
          <Maximize size={13} />
          Fit
        </button>
        <button onClick={doActualSize} title="Actual size (100%)"
          className="px-2.5 py-1.5 rounded-md border border-border-subtle bg-surface-secondary text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors text-caption">
          100%
        </button>
        <button onClick={doReset} title="Reset view"
          className="px-2.5 py-1.5 rounded-md border border-border-subtle bg-surface-secondary text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors text-caption flex items-center gap-1.5">
          <RotateCcw size={13} />
          Reset
        </button>

        <div className="w-px h-5 bg-border mx-1" />

        <button onClick={() => setSyncZoom((v) => !v)} title="Sync zoom"
          className={`px-2.5 py-1.5 rounded-md border text-caption transition-colors ${
            syncZoom
              ? "border-primary/40 bg-primary/10 text-primary"
              : "border-border-subtle bg-surface-secondary text-foreground-muted hover:text-foreground"
          }`}>
          Sync Zoom
        </button>
        <button onClick={() => setSyncPan((v) => !v)} title="Sync pan"
          className={`px-2.5 py-1.5 rounded-md border text-caption transition-colors ${
            syncPan
              ? "border-primary/40 bg-primary/10 text-primary"
              : "border-border-subtle bg-surface-secondary text-foreground-muted hover:text-foreground"
          }`}>
          Sync Pan
        </button>
      </div>

      {/* ─── Duplicate info strip ─────────────────────────────────────── */}
      {duplicateGroup && (
        <div className="flex items-center gap-2 px-4 py-1.5 text-caption text-foreground-muted border-b border-border-subtle flex-wrap">
          <span className="font-medium text-foreground">
            {duplicateGroup.type === "exact" ? "Exact Match" : `Similar · ${duplicateGroup.similarity}%`}
          </span>
          <span className="text-foreground-muted/30">·</span>
          <span>{duplicateGroup.files.length} files</span>
          {duplicateGroup.potentialSavings > 0 && (
            <>
              <span className="text-foreground-muted/30">·</span>
              <span>Potential savings {formatSizeDisplay(duplicateGroup.potentialSavings)}</span>
            </>
          )}
        </div>
      )}

      {/* ─── 3+ Files Candidate Selector & View Toolbar ─── */}
      {count > 2 ? (
        <div className="flex items-center justify-between gap-3 px-4 py-2 border-b border-border-subtle bg-surface/20 flex-wrap">
          <div className="flex items-center gap-2 flex-1 min-w-[280px]">
            <CandidateSelector
              candidates={comparisonFiles.slice(1).map((f, idx) => ({
                path: f.entry.path,
                name: f.entry.name,
                size: f.entry.size,
                fileType: f.entry.fileType,
                extension: f.entry.extension,
                isKeeper: isSamePath(keeperPath, f.entry.path),
                label: `Candidate ${String.fromCharCode(66 + idx)}: ${f.entry.name}`,
              }))}
              selectedPath={comparisonFiles[slots[1]]?.entry.path || ""}
              onSelect={(p) => {
                const idx = comparisonFiles.findIndex((f) => f.entry.path === p);
                if (idx >= 0) setSlot(1, idx);
              }}
              keeperPath={keeperPath}
              label="Select candidate image to compare against Reference (File A)"
            />
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => changeColumns(2)}
              className={`px-2.5 py-1 rounded-md text-caption transition-colors ${
                columns === 2
                  ? "bg-surface-secondary text-foreground font-semibold border border-border-subtle shadow-2xs"
                  : "text-foreground-muted hover:text-foreground hover:bg-surface-hover"
              }`}
            >
              Dual View (A ↔ Candidate)
            </button>
            <button
              type="button"
              onClick={() => changeColumns(Math.min(count, 4))}
              className={`px-2.5 py-1 rounded-md text-caption transition-colors ${
                columns > 2
                  ? "bg-surface-secondary text-foreground font-semibold border border-border-subtle shadow-2xs"
                  : "text-foreground-muted hover:text-foreground hover:bg-surface-hover"
              }`}
            >
              Grid View ({count} Files)
            </button>
          </div>
        </div>
      ) : null}

      {/* ─── Panes + metadata ────────────────────────────────────────── */}
      <div
        className="flex-1 min-h-0 overflow-auto p-4"
        style={{ scrollbarWidth: "thin", scrollbarColor: "#26262E transparent" }}
      >
        <div className="grid items-start gap-4" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, minWidth: `${columns * 280}px` }}>
          {slots.map((fileIdx, slot) => {
            const file = comparisonFiles[fileIdx];
            if (!file) return null;
            return (
              <div key={`${slot}-${file.entry.path}`} className="space-y-3 min-w-0" data-slot={String.fromCharCode(65 + slot)}>
                {/* Image {String.fromCharCode(65 + slot)} slot mapping */}
                <ImagePane
                  file={file}
                  index={fileIdx}
                  label={slot === 0 ? "REFERENCE FILE · File A" : `CANDIDATE FILE · File ${String.fromCharCode(65 + slot)}`}
                  recommended={recommendedPath != null ? file.entry.path === recommendedPath : isRecommended(fileIdx, duplicateGroup)}
                  zoom={displayZoom(fileIdx)}
                  pan={displayPan(fileIdx)}
                  fit={fitFlags[fileIdx]}
                  pannable={pannable(fileIdx)}
                  onZoom={handleZoom}
                  onPan={handlePan}
                  onNaturalSize={handleNaturalSize}
                  onViewportSize={handleViewportSize}
                  onOpenFile={onOpenFile}
                  onOpenSourceFolder={onOpenSourceFolder}
                  keeper={keeperPath != null && keeperPath === file.entry.path}
                  onSetKeeper={onSetKeeper}
                  decision={decisions ? decisions[file.entry.path] ?? "undecided" : "undecided"}
                  onDecision={onDecision}
                />
                <MetadataPanel file={file} />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
