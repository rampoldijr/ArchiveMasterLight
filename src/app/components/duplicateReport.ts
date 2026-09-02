// Duplicate Analysis reporting — pure builders. Produces JSON and CSV from the
// already-computed engine result (never re-runs analysis, never touches source).
import { formatSizeDisplay } from "./comparisonMath";

export interface ReportFile { path: string; name: string; size: number; mtime?: number; extension?: string; sha256?: string; }
export interface ReportGroup {
  id?: string; type?: string; classification?: string; similarity?: number; mediaType?: string;
  files: ReportFile[]; totalSize?: number; potentialSavings?: number; recommendedIdx?: number;
}
export interface ReportResult {
  ok: boolean; status?: string; cancelled?: boolean; hasErrors?: boolean;
  groups: ReportGroup[]; totalFiles?: number; errors?: { path?: string; error?: string }[];
  cacheHits?: number; cacheMisses?: number; hashOperations?: number;
}
export interface ReportOptions { recursive: boolean; minSize: number; maxSize: number; }

export interface DuplicateAnalysisReport {
  reportType: "duplicate-analysis";
  version: string;
  generatedAt: string;
  status: string;
  cancelled: boolean;
  hasErrors: boolean;
  sources: string[];
  options: ReportOptions;
  summary: {
    totalFiles: number;
    duplicateGroups: number;
    exactGroups: number;
    nearGroups: number;
    possibleGroups: number;
    totalDuplicateFiles: number;
    potentialSavings: number;
    errors: number;
    cacheHits: number;
    cacheMisses: number;
    hashOperations: number;
  };
  groups: {
    groupNumber: number;
    id: string;
    type: string;
    classification: string;
    similarity?: number;
    mediaType?: string;
    fileCount: number;
    totalSize: number;
    potentialSavings: number;
    recommendedIdx?: number;
    files: { path: string; name: string; size: number; extension?: string; mtime?: number; sha256?: string }[];
  }[];
  errors: { path: string; error: string }[];
}

const REPORT_VERSION = "1.0.0";

export function buildReportJson(result: ReportResult, sources: string[], options: ReportOptions): DuplicateAnalysisReport {
  const groups = Array.isArray(result.groups) ? result.groups : [];
  const errors = Array.isArray(result.errors) ? result.errors : [];
  const classificationOf = (g: ReportGroup): string =>
    g.classification || (g.type === "exact" ? "exact" : (g.similarity || 0) >= 95 ? "near" : "possible");

  const summary = {
    totalFiles: result.totalFiles ?? 0,
    duplicateGroups: groups.length,
    exactGroups: groups.filter((g) => classificationOf(g) === "exact").length,
    nearGroups: groups.filter((g) => classificationOf(g) === "near").length,
    possibleGroups: groups.filter((g) => classificationOf(g) === "possible").length,
    totalDuplicateFiles: groups.reduce((s, g) => s + (g.files ? g.files.length : 0), 0),
    potentialSavings: groups.reduce((s, g) => s + (g.potentialSavings || 0), 0),
    errors: errors.length,
    cacheHits: result.cacheHits || 0,
    cacheMisses: result.cacheMisses || 0,
    hashOperations: result.hashOperations || 0,
  };

  return {
    reportType: "duplicate-analysis",
    version: REPORT_VERSION,
    generatedAt: new Date().toISOString(),
    status: result.status || "success",
    cancelled: !!result.cancelled,
    hasErrors: !!result.hasErrors,
    sources: Array.isArray(sources) ? sources : [],
    options,
    summary,
    groups: groups.map((g, i) => ({
      groupNumber: i + 1,
      id: g.id || "",
      type: g.type || "exact",
      classification: classificationOf(g),
      ...(typeof g.similarity === "number" ? { similarity: g.similarity } : {}),
      ...(g.mediaType ? { mediaType: g.mediaType } : {}),
      fileCount: g.files ? g.files.length : 0,
      totalSize: g.totalSize || 0,
      potentialSavings: g.potentialSavings || 0,
      ...(typeof g.recommendedIdx === "number" ? { recommendedIdx: g.recommendedIdx } : {}),
      files: (g.files || []).map((f) => ({
        path: f.path,
        name: f.name,
        size: f.size,
        ...(f.extension ? { extension: f.extension } : {}),
        ...(typeof f.mtime === "number" ? { mtime: f.mtime } : {}),
        ...(f.sha256 ? { sha256: f.sha256 } : {}),
      })),
    })),
    errors: errors.map((e) => ({ path: e.path || "", error: e.error || "" })),
  };
}

function csvEscape(v: unknown): string {
  const s = String(v ?? "");
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function buildReportCsv(result: ReportResult): string {
  const groups = Array.isArray(result.groups) ? result.groups : [];
  const rows: string[] = ["Group,Classification,Filename,Full Path,Size,SHA-256,Group Savings"];
  groups.forEach((g, i) => {
    const classification = g.classification || (g.type === "exact" ? "exact" : (g.similarity || 0) >= 95 ? "near" : "possible");
    const savings = formatSizeDisplay(g.potentialSavings || 0);
    for (const f of g.files || []) {
      rows.push([
        csvEscape(i + 1),
        csvEscape(classification),
        csvEscape(f.name),
        csvEscape(f.path),
        csvEscape(f.size),
        csvEscape(f.sha256 || ""),
        csvEscape(savings),
      ].join(","));
    }
  });
  // UTF-8 BOM so Excel keeps Unicode filenames intact.
  return "\uFEFF" + rows.join("\r\n") + "\r\n";
}