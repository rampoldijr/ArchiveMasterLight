// Presentation helpers for Duplicate Analysis Results (MEGA BATCH 42). Pure.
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
}
export interface PresentationGroup {
  id?: string;
  type?: string;
  classification?: string;
  similarity?: number;
  files?: PresentationFile[];
}

export interface ResultRow {
  path: string;
  name: string;
  folder: string;
  drive: string;
  groupId: string;
  groupIndex: number;
  classification: string;
  size: number;
  created: number | null;
  modified: number | null;
  fileType: string;
  ext: string;
}

export type ViewMode = "details" | "list" | "thumbnails" | "compact";
export type SortKey = "name" | "size" | "date" | "type" | "group";
export type GroupBy = "group" | "folder" | "type" | "date";
export type QuickFilter = "all" | "images" | "videos" | "audio" | "documents" | "custom" | "ignored";

export interface ResultFilters {
  fileType: string | null;
  classification: string | null;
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
function classificationOf(g: PresentationGroup): string {
  return g.classification || (g.type === "exact" ? "exact" : (g.similarity && g.similarity >= 95 ? "near" : "possible"));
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
    for (const f of (g.files || [])) {
      if (!f.path) continue;
      const ext = extOf(f);
      rows.push({
        path: f.path,
        name: f.name || f.path.split(/[\\/]/).pop() || f.path,
        folder: dirOf(f.path),
        drive: driveOf(f.path),
        groupId: g.id || `group-${gi + 1}`,
        groupIndex: gi,
        classification,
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
  return rows.filter((r) => {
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
    if (f.fileType && r.fileType !== f.fileType) return false;
    if (f.classification && r.classification !== f.classification) return false;
    if (f.minSize !== null && r.size < f.minSize) return false;
    if (f.maxSize !== null && r.size > f.maxSize) return false;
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

export function sortRows(rows: ResultRow[], key: SortKey): ResultRow[] {
  const arr = rows.slice();
  const byPath = (a: ResultRow, b: ResultRow) => a.path.localeCompare(b.path);
  switch (key) {
    case "name": arr.sort((a, b) => a.name.localeCompare(b.name) || byPath(a, b)); break;
    case "size": arr.sort((a, b) => a.size - b.size || byPath(a, b)); break;
    case "date": arr.sort((a, b) => (a.modified ?? 0) - (b.modified ?? 0) || byPath(a, b)); break;
    case "type": arr.sort((a, b) => a.fileType.localeCompare(b.fileType) || byPath(a, b)); break;
    case "group": arr.sort((a, b) => a.groupId.localeCompare(b.groupId) || byPath(a, b)); break;
    default: arr.sort(byPath);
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