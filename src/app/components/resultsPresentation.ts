// Presentation helpers for Duplicate Analysis Results (MEGA BATCH 42 / FD2.07). Pure.
// View / Filters / Sort / Group operate ONLY on the already-loaded result —
// they never re-analyse, re-hash, or touch the filesystem. Selection stays
// path-based; filtering only hides rows (selection ≠ visibility).
import { getFileType, normalizeExtension } from "../../engine/extensions";

export interface PresentationFile {
  path: string;
  name?: string;
  size?: number;
  mtime?: number;
  birthtime?: number;
  extension?: string;
  root?: string;
  relativePath?: string;
  rootId?: number;
  sha256?: string;
  phash?: string;
}

export interface PresentationGroupSignals {
  dctSimilarity?: number;
  dHashSimilarity?: number;
  combinedSimilarity?: number;
  qualityScore?: number;
  qualityPenalty?: number;
  signalAgreement?: 'strong' | 'moderate' | 'weak' | 'conflict';
  signalConflict?: boolean;
  geometryConsistency?: number;
  confidenceScore?: number;
  confidence?: 'high' | 'medium' | 'low';
  aspectRatioMatch?: boolean | number;
  aspectRatioScore?: number;
  bestOrientation?: number | string;
  bestOrientationLabel?: string;
  minPhashDist?: number;
  dhashDist?: number;
  sensitivity?: number;
  threshold?: number;
  sha256Match?: boolean;
}

export interface PresentationGroup {
  id?: string;
  type?: string;
  classification?: string;
  similarity?: number;
  confidence?: 'high' | 'medium' | 'low' | number;
  matchReason?: string;
  sensitivity?: number;
  threshold?: number;
  signals?: PresentationGroupSignals;
  files?: PresentationFile[];
  totalSize?: number;
  potentialSavings?: number;
  recommendedIdx?: number;
}

export interface ResultRow {
  path: string;
  name: string;
  folder: string;
  drive: string;
  root?: string;
  relativePath?: string;
  rootId?: number;
  groupId: string;
  groupIndex: number;
  classification: string;
  similarity?: number;
  qualityScore?: number;
  confidence?: 'high' | 'medium' | 'low';
  confidenceScore?: number;
  signalAgreement?: 'strong' | 'moderate' | 'weak' | 'conflict';
  signalConflict?: boolean;
  bestOrientation?: number | string;
  bestOrientationLabel?: string;
  size: number;
  created: number | null;
  modified: number | null;
  fileType: string;
  ext: string;
}

export type ViewMode = "details" | "list" | "thumbnails" | "compact";
export type SortKey =
  | "name"
  | "size"
  | "size_desc"
  | "size_asc"
  | "date"
  | "type"
  | "group"
  | "quality_desc"
  | "quality_asc"
  | "classification"
  | "path";

export type GroupBy = "group" | "folder" | "type" | "date";
export type QuickFilter = "all" | "images" | "videos" | "audio" | "documents" | "custom" | "ignored";

export interface ResultFilters {
  fileType: string | null;
  classification: string | null;
  root?: string | null;
  confidence?: 'high' | 'medium' | 'low' | null;
  searchQuery?: string;
  minSize: number | null;
  maxSize: number | null;
  startDate: string | null;
  endDate: string | null;
  customExtensions: string[];
  quick: QuickFilter;
  // MB43: Ignored items quick filter. Paths on the persisted Ignore List
  // (case-insensitive keys, matching main's ignoreList.toLookup). Only used
  // when quick === "ignored"; never re-analyse — it is a lookup over the
  // already-loaded rows.
  ignoredPaths: Set<string>;
}

export const DEFAULT_RESULT_FILTERS: ResultFilters = {
  fileType: null,
  classification: null,
  root: null,
  confidence: null,
  searchQuery: "",
  minSize: null,
  maxSize: null,
  startDate: null,
  endDate: null,
  customExtensions: [],
  quick: "all",
  ignoredPaths: new Set(),
};

function dirOf(p: string): string {
  const i = Math.max(p.lastIndexOf("\\"), p.lastIndexOf("/"));
  return i > 0 ? p.slice(0, i) : "";
}

function driveOf(p: string): string {
  const m = /^([A-Za-z]:)/.exec(p);
  return m ? m[1] : "";
}

export function classificationOf(g: PresentationGroup): string {
  if (g.classification) return g.classification;
  if (g.type === "exact") return "exact";
  if (typeof g.similarity === "number") {
    if (g.similarity >= 98) return "exact_visual";
    if (g.similarity >= 88) return "near";
    return "possible";
  }
  return "possible";
}

export function confidenceOf(g: PresentationGroup): 'high' | 'medium' | 'low' {
  if (g.signals?.confidence) return g.signals.confidence;
  if (typeof g.confidence === 'string' && (g.confidence === 'high' || g.confidence === 'medium' || g.confidence === 'low')) {
    return g.confidence;
  }
  const score = g.signals?.confidenceScore ?? g.signals?.qualityScore ?? g.similarity ?? 0;
  if (score >= 90) return 'high';
  if (score >= 75) return 'medium';
  return 'low';
}

export type ClassificationCategory = "exact" | "exact_visual" | "near" | "possible";

export interface ClassificationBadgeInfo {
  label: string;
  category: ClassificationCategory;
  tone: "success" | "info" | "warning" | "neutral";
  description: string;
}

export function getClassificationBadgeInfo(classification: string): ClassificationBadgeInfo {
  switch (classification) {
    case "exact":
      return {
        label: "Exact",
        category: "exact",
        tone: "success",
        description: "SHA-256 bitwise identical content",
      };
    case "exact_visual":
      return {
        label: "Exact Visual",
        category: "exact_visual",
        tone: "info",
        description: "Same visual image across formats or resolutions",
      };
    case "near":
      return {
        label: "Near Match",
        category: "near",
        tone: "info",
        description: "Likely same photograph with minor variation or rotation",
      };
    case "possible":
    default:
      return {
        label: "Possible",
        category: "possible",
        tone: "warning",
        description: "Visually related images (human review recommended)",
      };
  }
}

function extOf(f: PresentationFile): string {
  if (f.extension) return f.extension;
  const name = f.name || "";
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? "." + name.slice(dot + 1).toLowerCase() : "";
}

export function buildRows(groups: PresentationGroup[]): ResultRow[] {
  const rows: ResultRow[] = [];
  (groups || []).forEach((g, gi) => {
    const classification = classificationOf(g);
    const confidence = confidenceOf(g);
    const sig = g.signals;
    for (const f of (g.files || [])) {
      if (!f.path) continue;
      const ext = extOf(f);
      rows.push({
        path: f.path,
        name: f.name || f.path.split(/[\\/]/).pop() || f.path,
        folder: dirOf(f.path),
        drive: driveOf(f.path),
        root: f.root || dirOf(f.path),
        relativePath: f.relativePath || f.name || f.path.split(/[\\/]/).pop() || f.path,
        rootId: f.rootId,
        groupId: g.id || `group-${gi + 1}`,
        groupIndex: gi,
        classification,
        similarity: g.similarity,
        qualityScore: sig?.qualityScore ?? g.similarity,
        confidence,
        confidenceScore: sig?.confidenceScore,
        signalAgreement: sig?.signalAgreement,
        signalConflict: sig?.signalConflict,
        bestOrientation: sig?.bestOrientation,
        bestOrientationLabel: sig?.bestOrientationLabel,
        size: typeof f.size === "number" ? f.size : 0,
        created: typeof f.birthtime === "number" ? f.birthtime : null,
        modified: typeof f.mtime === "number" ? f.mtime : null,
        fileType: getFileType(ext),
        ext: ext.replace(/^\./, ""),
      });
    }
  });
  return rows;
}

function startOfDayMs(dateStr: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return null;
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0, 0);
  return Number.isNaN(dt.getTime()) ? null : dt.getTime();
}

function endOfDayMs(dateStr: string): number | null {
  const s = startOfDayMs(dateStr);
  return s === null ? null : s + 24 * 3600 * 1000 - 1;
}

const DOC_TYPES = new Set(["doc", "pdf", "sheet"]);

export function filterRows(rows: ResultRow[], filters: ResultFilters): ResultRow[] {
  const f = filters || DEFAULT_RESULT_FILTERS;
  const query = (f.searchQuery || "").trim().toLowerCase();

  return rows.filter((r) => {
    // Quick filter
    if (f.quick !== "all") {
      if (f.quick === "custom") {
        if (f.customExtensions.length > 0 && !f.customExtensions.includes(r.ext)) return false;
      } else if (f.quick === "ignored") {
        if (!f.ignoredPaths.has(r.path.toLowerCase())) return false;
      } else {
        const want = f.quick === "images" ? "image" : f.quick === "videos" ? "video" : f.quick === "audio" ? "audio" : "doc";
        if (want === "doc" ? !DOC_TYPES.has(r.fileType) : r.fileType !== want) return false;
      }
    }
    // File type dropdown filter
    if (f.fileType && r.fileType !== f.fileType) return false;
    // Classification dropdown filter
    if (f.classification && r.classification !== f.classification) return false;
    // Root folder dropdown filter
    if (f.root && r.root && r.root.toLowerCase() !== f.root.toLowerCase()) return false;
    // Confidence filter
    if (f.confidence && r.confidence !== f.confidence) return false;
    // Text search query across name, relativePath, folder, root, path
    if (query) {
      const matchName = r.name.toLowerCase().includes(query);
      const matchRel = (r.relativePath || "").toLowerCase().includes(query);
      const matchFolder = (r.folder || "").toLowerCase().includes(query);
      const matchRoot = (r.root || "").toLowerCase().includes(query);
      const matchPath = r.path.toLowerCase().includes(query);
      if (!matchName && !matchRel && !matchFolder && !matchRoot && !matchPath) return false;
    }
    // Size filters
    if (f.minSize !== null && r.size < f.minSize) return false;
    if (f.maxSize !== null && r.size > f.maxSize) return false;
    // Date filters
    if (f.startDate) {
      const s = startOfDayMs(f.startDate);
      if (s !== null && (r.modified === null || r.modified < s)) return false;
    }
    if (f.endDate) {
      const e = endOfDayMs(f.endDate);
      if (e !== null && (r.modified === null || r.modified > e)) return false;
    }
    return true;
  });
}

const CLASSIFICATION_ORDER: Record<string, number> = {
  exact: 0,
  exact_visual: 1,
  near: 2,
  possible: 3,
};

export function sortRows(rows: ResultRow[], key: SortKey): ResultRow[] {
  const arr = rows.slice();
  const byPath = (a: ResultRow, b: ResultRow) => a.path.localeCompare(b.path);

  switch (key) {
    case "name":
      arr.sort((a, b) => a.name.localeCompare(b.name) || byPath(a, b));
      break;
    case "size":
    case "size_asc":
      arr.sort((a, b) => a.size - b.size || byPath(a, b));
      break;
    case "size_desc":
      arr.sort((a, b) => b.size - a.size || byPath(a, b));
      break;
    case "date":
      arr.sort((a, b) => (a.modified ?? 0) - (b.modified ?? 0) || byPath(a, b));
      break;
    case "type":
      arr.sort((a, b) => a.fileType.localeCompare(b.fileType) || byPath(a, b));
      break;
    case "group":
      arr.sort((a, b) => a.groupId.localeCompare(b.groupId) || byPath(a, b));
      break;
    case "quality_desc":
      arr.sort((a, b) => ((b.qualityScore ?? b.similarity ?? 0) - (a.qualityScore ?? a.similarity ?? 0)) || byPath(a, b));
      break;
    case "quality_asc":
      arr.sort((a, b) => ((a.qualityScore ?? a.similarity ?? 0) - (b.qualityScore ?? b.similarity ?? 0)) || byPath(a, b));
      break;
    case "classification":
      arr.sort((a, b) => ((CLASSIFICATION_ORDER[a.classification] ?? 4) - (CLASSIFICATION_ORDER[b.classification] ?? 4)) || byPath(a, b));
      break;
    case "path":
      arr.sort(byPath);
      break;
    default:
      arr.sort(byPath);
  }
  return arr;
}

export interface RowBucket {
  key: string;
  label: string;
  kind: GroupBy;
  rows: ResultRow[];
}

function dateKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function groupRows(rows: ResultRow[], groupBy: GroupBy): RowBucket[] {
  const buckets = new Map<string, ResultRow[]>();
  const order: string[] = [];
  for (const r of rows) {
    const key = groupBy === "folder" ? r.folder
      : groupBy === "type" ? r.fileType
        : groupBy === "date" ? (r.modified !== null ? dateKey(r.modified) : "unknown")
          : r.groupId;
    if (!buckets.has(key)) { buckets.set(key, []); order.push(key); }
    buckets.get(key)!.push(r);
  }
  return order.map((k) => ({
    key: k,
    label: groupBy === "type" ? (k || "file") : k,
    kind: groupBy,
    rows: sortRows(buckets.get(k)!, "name"),
  }));
}

// Deterministic, stable ordering for the Group-by-Duplicate-Group presentation:
// groups keep their engine order (by first path), files within a group by path.
export function duplicateGroupBuckets(rows: ResultRow[]): RowBucket[] {
  const buckets = new Map<string, ResultRow[]>();
  const order: string[] = [];
  for (const r of rows) {
    const key = r.groupId;
    if (!buckets.has(key)) { buckets.set(key, []); order.push(key); }
    buckets.get(key)!.push(r);
  }
  return order.map((k) => ({ key: k, label: k, kind: "group" as GroupBy, rows: sortRows(buckets.get(k)!, "name") }));
}

// File-type icon mapping (consumed by the UI via comparisonShared.fileTypeIcon).
export function fileTypeToIconType(fileType: string): string {
  switch (fileType) {
    case "image": return "image";
    case "video": return "video";
    case "audio": return "audio";
    case "doc":
    case "pdf":
    case "sheet": return "document";
    case "archive": return "archive";
    case "code": return "code";
    case "executable": return "file";
    default: return "file";
  }
}

export function normalizeCustomExt(input: string): string {
  return normalizeExtension(input);
}

export interface CacheTelemetryMetrics {
  cacheHits?: number;
  cacheMisses?: number;
  cacheHitRatePercent?: number;
  hashOperations?: number;
  discoveryMs?: number;
  signatureMs?: number;
  comparisonMs?: number;
  totalMs?: number;
}

export function formatCacheTelemetry(metrics?: CacheTelemetryMetrics | null): string {
  if (!metrics) return "";
  const hits = metrics.cacheHits ?? 0;
  const misses = metrics.cacheMisses ?? 0;
  const total = hits + misses;
  if (total === 0) return "";
  const pct = typeof metrics.cacheHitRatePercent === "number"
    ? metrics.cacheHitRatePercent
    : Math.round((hits / total) * 100);
  return `${hits.toLocaleString()} hits / ${misses.toLocaleString()} misses (${pct}% cached)`;
}

export interface RootPairItem {
  pair: string;
  rootA: string;
  rootB: string;
  count: number;
  fileCount?: number;
  crossRoot: boolean;
}

export function computeRootPairMatrix(rows: ResultRow[]): RootPairItem[] {
  const byGroup = new Map<string, ResultRow[]>();
  for (const r of rows) {
    if (!byGroup.has(r.groupId)) byGroup.set(r.groupId, []);
    byGroup.get(r.groupId)!.push(r);
  }

  const pairCounts = new Map<string, RootPairItem>();
  for (const [, gRows] of byGroup) {
    if (gRows.length < 2) continue;
    const roots = gRows.map((r) => r.root || r.folder || "Root");
    const unique = Array.from(new Set(roots));
    if (unique.length === 1) {
      const key = `${unique[0]} (Internal)`;
      const cur = pairCounts.get(key) || { pair: key, rootA: unique[0], rootB: unique[0], count: 0, fileCount: 0, crossRoot: false };
      cur.count += 1;
      cur.fileCount = (cur.fileCount || 0) + gRows.length;
      pairCounts.set(key, cur);
    } else {
      for (let i = 0; i < unique.length; i++) {
        for (let j = i + 1; j < unique.length; j++) {
          const rA = unique[i];
          const rB = unique[j];
          const pairKey = [rA, rB].sort().join(" ↔ ");
          const cur = pairCounts.get(pairKey) || { pair: pairKey, rootA: rA, rootB: rB, count: 0, fileCount: 0, crossRoot: true };
          cur.count += 1;
          cur.fileCount = (cur.fileCount || 0) + gRows.length;
          pairCounts.set(pairKey, cur);
        }
      }
    }
  }
  return Array.from(pairCounts.values());
}

export interface SummaryMetrics {
  totalFiles: number;
  totalGroups: number;
  totalSavings: number;
  tierCounts: {
    exact: number;
    exact_visual: number;
    near: number;
    possible: number;
  };
  crossRootGroupsCount: number;
  uniqueRoots: string[];
}

export function computeSummaryMetrics(groups: PresentationGroup[]): SummaryMetrics {
  let totalFiles = 0;
  let totalSavings = 0;
  const tierCounts = {
    exact: 0,
    exact_visual: 0,
    near: 0,
    possible: 0,
  };
  let crossRootGroupsCount = 0;
  const rootsSet = new Set<string>();

  for (const g of groups || []) {
    const files = g.files || [];
    totalFiles += files.length;
    totalSavings += g.potentialSavings || 0;
    const classification = classificationOf(g) as ClassificationCategory;
    if (tierCounts[classification] !== undefined) {
      tierCounts[classification] += 1;
    } else {
      tierCounts.possible += 1;
    }

    const groupRoots = new Set<string>();
    for (const f of files) {
      if (f.root) {
        rootsSet.add(f.root);
        groupRoots.add(f.root);
      }
    }
    if (groupRoots.size > 1) {
      crossRootGroupsCount += 1;
    }
  }

  return {
    totalFiles,
    totalGroups: (groups || []).length,
    totalSavings,
    tierCounts,
    crossRootGroupsCount,
    uniqueRoots: Array.from(rootsSet),
  };
}

export function hasSignalConflict(signals?: PresentationGroupSignals | null): boolean {
  if (!signals) return false;
  if (signals.signalConflict === true) return true;
  if (signals.signalAgreement === 'conflict') return true;
  return false;
}