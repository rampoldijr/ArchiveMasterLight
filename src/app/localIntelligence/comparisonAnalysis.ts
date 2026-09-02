// Comparison analysis — deterministic, evidence-based interpretation of existing
// comparison results. Pure (no React/Electron/DOM). Read-only and advisory.
//
// The comparison engines remain authoritative; this layer only explains facts.

import type { FileAnalysisResult } from "../fileAnalysis";
import { scoreByResolution } from "./ranking";
import type {
  ComparisonAnalysisResult, ComparisonEvidence, ComparisonFileFact, ComparisonType,
  TextComparisonEvidence,
} from "./types";

function basename(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

function fmtNumber(n: number): string {
  return n.toLocaleString("en-US");
}

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}

function fmtDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

export function buildComparisonFileFact(r: FileAnalysisResult): ComparisonFileFact {
  const img = r.signals.image;
  return {
    path: r.path,
    name: r.signals.metadata.name ?? basename(r.path),
    size: r.signals.metadata.size ?? null,
    extension: r.signals.metadata.extension ?? null,
    width: img?.width ?? null,
    height: img?.height ?? null,
    pixelCount: img?.pixelCount ?? null,
    megapixels: img?.megapixels ?? null,
    format: img?.format ?? null,
    duration: r.signals.video?.duration ?? null,
  };
}

// Build evidence from File Analysis results (+ optional text-diff + duplicate context).
export function buildComparisonEvidence(
  comparisonType: ComparisonType,
  analyses: FileAnalysisResult[],
  text: TextComparisonEvidence | null,
  duplicate: { type: "exact" | "similar"; similarity: number } | null,
): ComparisonEvidence {
  return {
    comparisonType,
    files: analyses.map(buildComparisonFileFact),
    text,
    duplicate,
  };
}

function buildEvidenceSummary(evidence: ComparisonEvidence): string[] {
  return evidence.files.map((f) => {
    const parts = [f.name];
    if (f.width != null && f.height != null) parts.push(`${f.width}×${f.height}`);
    if (f.pixelCount != null) parts.push(`${fmtNumber(f.pixelCount)} px`);
    if (f.size != null) parts.push(fmtBytes(f.size));
    if (f.format) parts.push(f.format);
    return parts.join(" · ");
  });
}

function recommend(evidence: ComparisonEvidence): string | null {
  if (evidence.comparisonType !== "image" || evidence.files.length < 2) return null;
  const scored = evidence.files.map((f) => ({ path: f.path, score: scoreByResolution(f.pixelCount, f.size ?? 0) }));
  scored.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  // Only recommend when the top file is strictly better (higher resolution/size).
  return scored[0].score > scored[1].score ? scored[0].path : null;
}

function joinParts(parts: string[]): string {
  if (parts.length === 0) return "";
  if (parts.length === 1) return parts[0];
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

function explainText(evidence: ComparisonEvidence): string {
  const t = evidence.text;
  if (!t) return "The text files could not be compared (no diff evidence available).";
  if (t.identical) return "These text files are identical.";
  const parts: string[] = [];
  if (t.additions > 0) parts.push(`${t.additions} addition${t.additions === 1 ? "" : "s"}`);
  if (t.removals > 0) parts.push(`${t.removals} removal${t.removals === 1 ? "" : "s"}`);
  if (t.changes > 0) parts.push(`${t.changes} changed line${t.changes === 1 ? "" : "s"}`);
  if (parts.length === 0) return "The files have the same line count but differ in content.";
  return `The files differ by ${joinParts(parts)}.`;
}

function explainImage(evidence: ComparisonEvidence): string {
  const [a, b] = evidence.files;
  if (!a || !b) return "Insufficient local metadata to provide a detailed image comparison.";
  if (a.pixelCount != null && b.pixelCount != null && a.pixelCount !== b.pixelCount) {
    return `Image A contains ${fmtNumber(a.pixelCount)} pixels compared with ${fmtNumber(b.pixelCount)} pixels in Image B.`;
  }
  if (a.width != null && a.height != null && b.width != null && b.height != null && (a.width !== b.width || a.height !== b.height)) {
    return `Image A is ${a.width}×${a.height} while Image B is ${b.width}×${b.height}.`;
  }
  if (a.format != null && b.format != null && a.format !== b.format) {
    return `The files use different image formats: ${a.format} and ${b.format}.`;
  }
  if (a.size != null && b.size != null && a.size !== b.size) {
    return `Image A is ${fmtBytes(a.size)} compared with ${fmtBytes(b.size)} for Image B.`;
  }
  return "The images have identical measurable metadata.";
}

function explainVideo(evidence: ComparisonEvidence): string {
  const [a, b] = evidence.files;
  if (a?.duration != null && b?.duration != null && a.duration !== b.duration) {
    return `Video A is ${fmtDuration(a.duration)} while Video B is ${fmtDuration(b.duration)}.`;
  }
  return "Insufficient local metadata to provide a detailed video comparison.";
}

function explainPdf(): string {
  return "Both files are PDFs, but page-level content analysis is not available locally.";
}

function explainGeneric(): string {
  return "The files are available for comparison, but local evidence is insufficient for a deeper analysis.";
}

function buildExplanation(evidence: ComparisonEvidence): string {
  let explanation: string;
  switch (evidence.comparisonType) {
    case "text": explanation = explainText(evidence); break;
    case "image": explanation = explainImage(evidence); break;
    case "video": explanation = explainVideo(evidence); break;
    case "pdf": explanation = explainPdf(); break;
    default: explanation = explainGeneric(); break;
  }

  if (evidence.duplicate) {
    const d = evidence.duplicate;
    if (d.type === "similar") {
      explanation += ` These files were identified by the existing duplicate detector as similar (${d.similarity}%).`;
    } else {
      explanation += " These files were identified by the existing duplicate detector as exact matches.";
    }
  }
  return explanation;
}

export function buildComparisonAnalysisResult(evidence: ComparisonEvidence): ComparisonAnalysisResult {
  return {
    explanation: buildExplanation(evidence),
    evidenceSummary: buildEvidenceSummary(evidence),
    recommendedPath: recommend(evidence),
  };
}

// ─── Recommendation relationship (Duplicate Detection vs Local Intelligence) ──

export type RecommendationRelation =
  | "none"
  | "agreement"
  | "disagreement"
  | "only-detection"
  | "only-intelligence";

// Classify the relationship between the Duplicate Detection recommendation
// (path from recommendedIdx) and the Local Intelligence recommendation (path).
export function classifyRecommendationRelation(
  detectedPath: string | null | undefined,
  intelligencePath: string | null | undefined,
): RecommendationRelation {
  const hasDetected = detectedPath != null;
  const hasIntelligence = intelligencePath != null;
  if (hasDetected && hasIntelligence) {
    return detectedPath === intelligencePath ? "agreement" : "disagreement";
  }
  if (hasDetected) return "only-detection";
  if (hasIntelligence) return "only-intelligence";
  return "none";
}
