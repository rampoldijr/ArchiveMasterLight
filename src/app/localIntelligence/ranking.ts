// Deterministic duplicate ranking — the single authoritative recommendation logic
// for duplicate groups. Pure (no React/Electron/DOM). Explainable and reproducible.

import type { FileAnalysisResult } from "../fileAnalysis";
import type { DuplicateAnalysisResult, DuplicateRankEntry } from "./types";

export const DUPLICATE_RANKING_CRITERIA = ["resolution", "fileSize", "metadataAvailability", "path"];

interface EnrichedFile {
  path: string;
  name: string;
  score: number;
  size: number;
  metadataAvailable: boolean;
  pixelCount: number | null;
}

// Single authoritative scoring primitive: image resolution (pixel count), else size.
export function scoreByResolution(pixelCount: number | null | undefined, size: number): number {
  if (pixelCount != null && pixelCount > 0) return pixelCount;
  return size;
}

function scoreFile(r: FileAnalysisResult): number {
  return scoreByResolution(r.signals.image?.pixelCount ?? null, r.signals.metadata.size ?? 0);
}

function fmtNumber(n: number): string {
  return n.toLocaleString("en-US");
}

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}

function buildExplanation(top: EnrichedFile, second: EnrichedFile): string {
  const topName = top.name;
  if (top.pixelCount != null && (second.pixelCount == null || top.pixelCount > second.pixelCount)) {
    const secondLabel = second.pixelCount != null ? fmtNumber(second.pixelCount) : "none";
    return `${topName} is recommended because it has higher image resolution (${fmtNumber(top.pixelCount)} vs ${secondLabel} pixels).`;
  }
  if (top.size > second.size) {
    return `${topName} is recommended because it has a larger source file (${fmtBytes(top.size)} vs ${fmtBytes(second.size)}).`;
  }
  return `${topName} is recommended by the deterministic ranking (${DUPLICATE_RANKING_CRITERIA.join(", ")}).`;
}

export function buildDuplicateResult(results: FileAnalysisResult[]): DuplicateAnalysisResult {
  const enriched: EnrichedFile[] = results.map((r) => ({
    path: r.path,
    name: r.signals.metadata.name ?? (r.path.split(/[\\/]/).pop() || r.path),
    score: scoreFile(r),
    size: r.signals.metadata.size ?? 0,
    metadataAvailable: r.signals.metadata.metadataAvailable,
    pixelCount: r.signals.image?.pixelCount ?? null,
  }));
  enriched.sort(
    (a, b) =>
      b.score - a.score ||
      b.size - a.size ||
      Number(b.metadataAvailable) - Number(a.metadataAvailable) ||
      a.path.localeCompare(b.path),
  );

  const ranking: DuplicateRankEntry[] = enriched.map(({ path, name, score }) => ({ path, name, score }));
  const criteria = [...DUPLICATE_RANKING_CRITERIA];

  if (enriched.length === 0) {
    return { recommendedPath: null, ranking, criteria, reason: "Insufficient local metadata to make a deterministic recommendation." };
  }
  if (enriched.length === 1) {
    return { recommendedPath: enriched[0].path, ranking, criteria, reason: `${enriched[0].name} is the only file in this group.` };
  }

  const top = enriched[0];
  const second = enriched[1];
  // Indistinguishable by resolution AND size (e.g. exact duplicates) → no recommendation.
  if (top.score === second.score && top.size === second.size) {
    return {
      recommendedPath: null,
      ranking,
      criteria,
      reason: "Insufficient local metadata to distinguish these files (identical resolution and file size).",
    };
  }

  return { recommendedPath: top.path, ranking, criteria, reason: buildExplanation(top, second) };
}
