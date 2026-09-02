// Pure comparison-view math helpers (no React, no DOM).
// Unit-testable in a Node environment.

export interface PanPoint {
  x: number;
  y: number;
}

export const MIN_ZOOM = 0.01; // 1%
export const MAX_ZOOM = 4; // 400%
export const MIN_FIT_SCALE = 0.01;
// MEGA BATCH 45: the +/- controls step in exactly 5 percentage points from a
// 1% floor to the 400% ceiling. Steps are generated from INTEGER percentages
// (1, 5, 10, …, 395, 400) divided by 100, so every step is the canonical double
// of its percent — no accumulation drift (never 0.1499999… / 1.0500000…).
export const ZOOM_STEPS: number[] = (() => {
  const percents = [1];
  for (let p = 5; p <= 400; p += 5) percents.push(p);
  return percents.map((p) => p / 100);
})();

const RENDERABLE_IMAGE_EXTS = [".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg", ".bmp"];

function isFiniteNum(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

export function clampZoom(value: number): number {
  if (!isFiniteNum(value) || value <= 0) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));
}

export function zoomIn(current: number): number {
  const base = clampZoom(current);
  for (const step of ZOOM_STEPS) {
    if (step > base + 1e-9) return step;
  }
  return MAX_ZOOM;
}

export function zoomOut(current: number): number {
  const base = clampZoom(current);
  for (let i = ZOOM_STEPS.length - 1; i >= 0; i--) {
    if (ZOOM_STEPS[i] < base - 1e-9) return ZOOM_STEPS[i];
  }
  return MIN_ZOOM;
}

// Fit-to-screen: preserve aspect ratio, never distort, never return an
// invalid/zero/negative/NaN/Infinity scale.
export function computeFitScale(
  naturalW: number,
  naturalH: number,
  viewportW: number,
  viewportH: number,
): number {
  if (![naturalW, naturalH, viewportW, viewportH].every(isFiniteNum)) return 1;
  if (naturalW <= 0 || naturalH <= 0 || viewportW <= 0 || viewportH <= 0) return 1;
  const raw = Math.min(viewportW / naturalW, viewportH / naturalH);
  if (!isFiniteNum(raw) || raw <= 0) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_FIT_SCALE, raw));
}

// Clamp pan so the image cannot be dragged arbitrarily far off-canvas.
export function clampPan(
  pan: PanPoint,
  naturalW: number,
  naturalH: number,
  viewportW: number,
  viewportH: number,
  zoom: number,
): PanPoint {
  let x = isFiniteNum(pan?.x) ? pan.x : 0;
  let y = isFiniteNum(pan?.y) ? pan.y : 0;
  const z = clampZoom(zoom);
  const maxX = Math.max(0, (naturalW * z - viewportW) / 2);
  const maxY = Math.max(0, (naturalH * z - viewportH) / 2);
  if (isFiniteNum(maxX)) x = Math.min(maxX, Math.max(-maxX, x));
  if (isFiniteNum(maxY)) y = Math.min(maxY, Math.max(-maxY, y));
  return { x, y };
}

// Apply a zoom change to the zoom array, respecting sync.
export function computeNextZooms(
  zooms: number[],
  index: number,
  nextZoom: number,
  syncEnabled: boolean,
): number[] {
  const z = clampZoom(nextZoom);
  if (syncEnabled) return zooms.map(() => z);
  const out = zooms.slice();
  if (index >= 0 && index < out.length) out[index] = z;
  return out;
}

// Apply a pan delta to the pan array, respecting sync. No feedback loops:
// pure function returns a new array; caller stores it once.
export function computeNextPans(
  pans: PanPoint[],
  index: number,
  delta: PanPoint,
  syncEnabled: boolean,
): PanPoint[] {
  const dx = isFiniteNum(delta?.x) ? delta.x : 0;
  const dy = isFiniteNum(delta?.y) ? delta.y : 0;
  if (syncEnabled) {
    return pans.map((p) => ({ x: (p?.x || 0) + dx, y: (p?.y || 0) + dy }));
  }
  const out = pans.map((p) => ({ ...p }));
  if (index >= 0 && index < out.length) {
    out[index] = { x: (out[index].x || 0) + dx, y: (out[index].y || 0) + dy };
  }
  return out;
}

// Chromium can render these natively via <img>. HEIC/HEIF/TIFF are not
// renderable by Chromium and must fall back to a controlled unsupported state.
export function isChromiumRenderableImage(ext: string | null | undefined): boolean {
  return RENDERABLE_IMAGE_EXTS.includes((ext || "").toLowerCase());
}

export function formatZoomPercent(zoom: number): string {
  return `${Math.round(clampZoom(zoom) * 100)}%`;
}

export function initialZooms(count: number): number[] {
  return Array.from({ length: Math.max(0, count) }, () => 1);
}

export function centerPans(count: number): PanPoint[] {
  return Array.from({ length: Math.max(0, count) }, () => ({ x: 0, y: 0 }));
}

export function initialFitFlags(count: number): boolean[] {
  return Array.from({ length: Math.max(0, count) }, () => true);
}

export function isRecommended(idx: number, duplicateGroup?: DuplicateGroup): boolean {
  return !!duplicateGroup
    && Number.isInteger(duplicateGroup.recommendedIdx)
    && duplicateGroup.recommendedIdx === idx;
}

export function formatDimension(image: { width?: number | null; height?: number | null } | null | undefined): string {
  const w = image?.width;
  const h = image?.height;
  if (isFiniteNum(w) && isFiniteNum(h) && w > 0 && h > 0) return `${w} × ${h}`;
  return "—";
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatSizeDisplay(bytes: number): string {
  if (bytes === 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1073741824) return `${(bytes / 1048576).toFixed(1)} MB`;
  return `${(bytes / 1073741824).toFixed(2)} GB`;
}

// Text-readable extensions routed to TextComparison. Binary document formats
// (.pdf/.doc/.docx/.xls/.xlsx/.ppt/.pptx/.odt/.rtf), archives, and images are
// intentionally excluded — they are NOT treated as text merely by extension.
const TEXT_EXTS = new Set([
  ".txt", ".md", ".markdown", ".csv", ".tsv", ".json", ".xml", ".html", ".htm",
  ".css", ".scss", ".less", ".js", ".jsx", ".ts", ".tsx", ".cjs", ".mjs", ".py",
  ".php", ".java", ".c", ".cpp", ".h", ".hpp", ".yaml", ".yml", ".ini", ".conf",
  ".log", ".sh", ".bat", ".ps1", ".rb", ".go", ".rs", ".sql", ".srt", ".vtt",
]);

export function isTextFile(extension: string | null | undefined): boolean {
  return TEXT_EXTS.has((extension || "").toLowerCase());
}

export function isPdfFile(extension: string | null | undefined): boolean {
  return (extension || "").toLowerCase() === ".pdf";
}

export function resolveComparisonType(fileType: string, extension?: string | null): string {
  if (fileType === "image") return "image";
  if (fileType === "video") return "video";
  if (isPdfFile(extension)) return "pdf";
  if (isTextFile(extension)) return "text";
  if (fileType === "audio") return "generic";
  return "generic";
}
