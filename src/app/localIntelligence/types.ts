// Local Intelligence — domain types and analysis contracts.
// Pure (no React, no Electron, no DOM). Local-first, advisory, non-destructive.

import type { FileAnalysisResult } from "../fileAnalysis";

export type AnalysisType = "file-recommendation" | "duplicate-analysis" | "comparison-analysis" | "model-file-analysis" | "model-duplicate-analysis" | "model-comparison-analysis";

export type ProviderKind = "deterministic" | "local-model";

export interface ProviderInfo {
  id: string;
  name: string;
  kind: ProviderKind;
  description: string;
  capabilities: AnalysisType[];
  available: boolean;
  unavailableReason?: string;
}

// Minimal read-only description of a file, sourced from existing services
// (getFileMetadata / existing classification). Local Intelligence never reads
// the filesystem directly.
export interface FileProfile {
  path: string;
  name: string;
  size: number;
  fileType?: string;
  extension?: string;
  width?: number | null;
  height?: number | null;
  modifiedAt?: string | null;
}

export interface AnalysisRequest {
  type: AnalysisType;
  subject: FileProfile[];
  // Duplicate-analysis context (File Analysis bridge):
  group?: DuplicateGroup;
  analyses?: FileAnalysisResult[];
  // Comparison-analysis context (structured evidence):
  evidence?: ComparisonEvidence;
}

// Structured result of a `file-recommendation` analysis (deterministic heuristic).
export interface FileRecommendationResult {
  recommendedPath: string | null;
  ranking: Array<{ path: string; name: string; score: number }>;
  criteria: string;
}

// Structured result of a `duplicate-analysis` (deterministic, explainable).
export interface DuplicateRankEntry {
  path: string;
  name: string;
  score: number;
}

export interface DuplicateAnalysisResult {
  recommendedPath: string | null;
  ranking: DuplicateRankEntry[];
  criteria: string[];
  reason: string | null;
}

// ─── Comparison-analysis (intelligence-assisted interpretation) ──────────────

export type ComparisonType = "image" | "text" | "video" | "pdf" | "generic";

// Per-file deterministic facts the comparison engines actually know.
export interface ComparisonFileFact {
  path: string;
  name: string;
  size: number | null;
  extension: string | null;
  width: number | null;
  height: number | null;
  pixelCount: number | null;
  megapixels: number | null;
  format: string | null;
  duration: number | null;
}

// Structured text-diff evidence derived from the existing diff engine.
export interface TextComparisonEvidence {
  identical: boolean;
  leftLines: number;
  rightLines: number;
  additions: number;
  removals: number;
  changes: number;
}

// Provider-independent, serializable, read-only comparison evidence.
export interface ComparisonEvidence {
  comparisonType: ComparisonType;
  files: ComparisonFileFact[];
  text: TextComparisonEvidence | null;
  duplicate: { type: "exact" | "similar"; similarity: number } | null;
}

export interface ComparisonAnalysisResult {
  explanation: string;
  evidenceSummary: string[];
  recommendedPath: string | null;
}

// Structured result of a `model-file-analysis` — the first user-facing
// local-model capability. The model only interprets deterministic evidence;
// evidenceSummary and category remain deterministic facts. Advisory only.
export interface ModelFileAnalysisResult {
  model: string;
  category: string;
  explanation: string;
  evidenceSummary: string[];
}

// Structured result of a `model-duplicate-analysis`. Duplicate Detection remains
// authoritative; the model only explains the existing duplicate evidence.
// `recommendation` is always null (the model never makes Keep/Delete decisions).
export interface ModelDuplicateAnalysisResult {
  model: string;
  groupId: string;
  explanation: string;
  evidenceSummary: string[];
  recommendation: string | null;
}

// Structured result of a `model-comparison-analysis`. The deterministic comparison
// engines remain authoritative; the model only explains the existing comparison
// evidence. `recommendation` is always null.
export interface ModelComparisonAnalysisResult {
  model: string;
  comparisonType: string;
  explanation: string;
  evidenceSummary: string[];
  recommendation: string | null;
}

export interface AnalysisResult {
  ok: boolean;
  type: AnalysisType;
  provider: string;
  providerKind: ProviderKind;
  timestamp: number;
  // null = confidence not applicable (e.g. deterministic heuristics). Never fabricated.
  confidence: number | null;
  // Concise user-facing explanation. Never exposes internal model reasoning.
  explanation: string | null;
  result: unknown;
  warnings: string[];
  error?: string;
}

export interface AnalysisOutcome {
  ok: boolean;
  canceled?: boolean;
  result?: AnalysisResult;
  error?: string;
}

export class AnalysisCancelledError extends Error {
  constructor() {
    super("Analysis cancelled.");
    this.name = "AnalysisCancelledError";
  }
}

export class UnsupportedAnalysisError extends Error {
  constructor(type: string) {
    super(`Unsupported analysis type: ${type}`);
    this.name = "UnsupportedAnalysisError";
  }
}

export class InvalidRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidRequestError";
  }
}
