// Deterministic Local Provider — transparent, reproducible ranking heuristics.
// This is NOT AI and is explicitly labelled as such. It provides two honest
// capabilities: "file-recommendation" (rank files by resolution, then size) and
// "duplicate-analysis" (explainable duplicate-group ranking from File Analysis).

import type { LocalIntelligenceProvider } from "./provider";
import type {
  AnalysisRequest, AnalysisResult, FileProfile, FileRecommendationResult, ProviderInfo,
} from "./types";
import { AnalysisCancelledError, InvalidRequestError, UnsupportedAnalysisError } from "./types";
import { buildDuplicateResult, scoreByResolution } from "./ranking";
import { buildComparisonAnalysisResult } from "./comparisonAnalysis";

export const DETERMINISTIC_PROVIDER_ID = "deterministic-local";

function scoreProfile(f: FileProfile): number {
  const px = f.width != null && f.height != null && f.width > 0 && f.height > 0 ? f.width * f.height : null;
  return scoreByResolution(px, f.size);
}

export class DeterministicLocalProvider implements LocalIntelligenceProvider {
  readonly info: ProviderInfo = {
    id: DETERMINISTIC_PROVIDER_ID,
    name: "Deterministic Local Provider",
    kind: "deterministic",
    description: "Transparent, reproducible ranking heuristics. Not AI.",
    capabilities: ["file-recommendation", "duplicate-analysis", "comparison-analysis"],
    available: true,
  };

  async analyze(request: AnalysisRequest, signal?: AbortSignal): Promise<AnalysisResult> {
    if (signal?.aborted) throw new AnalysisCancelledError();
    if (request.type === "file-recommendation") return this.analyzeFileRecommendation(request);
    if (request.type === "duplicate-analysis") return this.analyzeDuplicates(request, signal);
    if (request.type === "comparison-analysis") return this.analyzeComparison(request, signal);
    throw new UnsupportedAnalysisError(request.type);
  }

  private analyzeFileRecommendation(request: AnalysisRequest): AnalysisResult {
    if (!Array.isArray(request.subject) || request.subject.length === 0) {
      throw new InvalidRequestError("No files provided for analysis.");
    }

    const scored = request.subject.map((f) => ({ ...f, score: scoreProfile(f) }));
    scored.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));

    const result: FileRecommendationResult = {
      recommendedPath: scored.length > 0 ? scored[0].path : null,
      ranking: scored.map((f) => ({ path: f.path, name: f.name, score: f.score })),
      criteria: "image resolution (pixels), otherwise file size — deterministic heuristic",
    };

    return {
      ok: true,
      type: "file-recommendation",
      provider: this.info.id,
      providerKind: "deterministic",
      timestamp: Date.now(),
      confidence: null,
      explanation:
        "Deterministic heuristic: ranked files by image resolution (then file size). This is a transparent, reproducible rule, not AI, and has no probabilistic confidence.",
      result,
      warnings: [],
    };
  }

  private analyzeDuplicates(request: AnalysisRequest, signal?: AbortSignal): AnalysisResult {
    if (signal?.aborted) throw new AnalysisCancelledError();
    if (!request.analyses) throw new InvalidRequestError("No file analysis results provided.");

    const result = buildDuplicateResult(request.analyses);

    return {
      ok: true,
      type: "duplicate-analysis",
      provider: this.info.id,
      providerKind: "deterministic",
      timestamp: Date.now(),
      confidence: null,
      explanation: result.reason,
      result,
      warnings: [],
    };
  }

  private analyzeComparison(request: AnalysisRequest, signal?: AbortSignal): AnalysisResult {
    if (signal?.aborted) throw new AnalysisCancelledError();
    if (!request.evidence) throw new InvalidRequestError("No comparison evidence provided.");

    const result = buildComparisonAnalysisResult(request.evidence);

    return {
      ok: true,
      type: "comparison-analysis",
      provider: this.info.id,
      providerKind: "deterministic",
      timestamp: Date.now(),
      confidence: null,
      explanation: result.explanation,
      result,
      warnings: [],
    };
  }
}
