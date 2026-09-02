// LocalModelProvider — the first real local-model provider behind the existing
// LocalIntelligenceProvider boundary. kind: "local-model".
//
// It connects: LocalIntelligenceProvider → ModelRuntimeAdapter → Ollama → a
// validated local model. Availability is explicit and derived from the existing
// detection (10.9.1) / discovery (10.9.2) / validation (10.9.3) architecture.
//
// Safety: strictly advisory. It never mutates files, DuplicateGroup, or
// Keep/Delete decisions; never deletes/renames/moves/copies/writes. The
// deterministic provider remains the fallback when the provider is unavailable.

import type { LocalIntelligenceProvider, AvailabilityRefreshable } from "./provider";
import type {
  AnalysisRequest, AnalysisResult, ComparisonAnalysisResult, ComparisonEvidence, ModelFileAnalysisResult, ModelDuplicateAnalysisResult, ModelComparisonAnalysisResult, ProviderInfo,
} from "./types";
import { AnalysisCancelledError, InvalidRequestError, UnsupportedAnalysisError } from "./types";
import type { ModelRuntimeAdapter } from "./modelRuntimeAdapter";
import { RuntimeInferenceError } from "./modelRuntimeAdapter";
import type { ModelCapability } from "./capabilityValidation";
import { getModelsByValidatedCapability } from "./capabilityValidation";
import { buildComparisonAnalysisResult } from "./comparisonAnalysis";
import { buildFileAnalysisPrompt, buildFileEvidenceSummary } from "./modelFileAnalysis";
import { buildDuplicatePrompt, buildDuplicateEvidenceSummary } from "./modelDuplicateAnalysis";
import { buildModelComparisonPrompt, buildComparisonEvidenceSummary } from "./modelComparisonAnalysis";
import { InferenceSafetyGate } from "./inferenceSafety";
import type { InferenceLimits } from "./inferenceSafety";

export const LOCAL_MODEL_PROVIDER_ID = "local-model-ollama";

export type ProviderAvailabilityState =
  | "uninitialized"
  | "not-installed"
  | "not-running"
  | "no-models"
  | "no-validated-model"
  | "ready"
  | "error";

// Injectable runtime dependencies (defaults use the existing IPC surface).
export interface LocalModelProviderDeps {
  detectOllama(): Promise<OllamaDetectionReport>;
  discoverOllamaModels(): Promise<LocalModelDiscoveryResult>;
}

function defaultDeps(): LocalModelProviderDeps {
  return {
    detectOllama: () =>
      typeof window !== "undefined" && window.archiveMaster
        ? window.archiveMaster.detectOllama()
        : Promise.resolve({
            checkedAt: new Date().toISOString(), available: false, installed: null, version: null,
            endpoint: null, endpointsProbed: [], httpStatus: null, latencyMs: null, models: [],
            modelCount: 0, modelsAvailable: false, health: "unavailable",
            message: "Desktop Ollama APIs unavailable.", error: "unavailable",
          }),
    discoverOllamaModels: () =>
      typeof window !== "undefined" && window.archiveMaster
        ? window.archiveMaster.discoverOllamaModels()
        : Promise.resolve({
            ok: false, available: false, installed: null, version: null, endpoint: null, models: [],
            modelCount: 0, metadataComplete: false, health: "unavailable",
            message: "Desktop Ollama APIs unavailable.", error: "unavailable", checkedAt: new Date().toISOString(),
          }),
  };
}

// Controlled provider-unavailable failure (never a stack trace, never "error"
// when the model simply is not installed/validated).
export class ProviderUnavailableError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "ProviderUnavailableError";
  }
}

// Deterministic, explainable model selection. Precedence:
//   1. only models whose requested capability is VALIDATED (10.9.3)
//   2. an explicit configured model, if it is among the validated candidates
//   3. stable ascending model-name ordering (tie-break)
// Never selects an unvalidated model. Never infers capability from a name.
export function selectModel(
  models: LocalModelInfo[],
  capability: ModelCapability,
  configuredModel?: string | null,
): string | null {
  const candidates = getModelsByValidatedCapability(models, capability);
  if (candidates.length === 0) return null;
  if (configuredModel && candidates.some((m) => m.name === configuredModel)) return configuredModel;
  return [...candidates].sort((a, b) => a.name.localeCompare(b.name))[0].name;
}

// Build a bounded, evidence-grounded prompt from the existing comparison
// evidence. No file contents, no paths beyond names, no GPS, no binary data.
// The prompt is synthesized from already-bounded evidence; the safety layer
// enforces input limits by rejection (never silent truncation).
export function buildComparisonPrompt(evidence: ComparisonEvidence): string {
  const lines: string[] = [
    "Analyze a local file comparison using ONLY the facts below. Do not invent facts.",
    `Comparison type: ${evidence.comparisonType}`,
  ];
  for (const f of evidence.files) {
    const parts = [`file: ${f.name}`];
    if (f.size != null) parts.push(`${f.size} bytes`);
    if (f.extension) parts.push(`extension ${f.extension}`);
    if (f.width != null && f.height != null) parts.push(`${f.width}x${f.height}`);
    lines.push(`- ${parts.join(", ")}`);
  }
  if (evidence.text) {
    const t = evidence.text;
    if (t.identical) lines.push("- text diff: identical");
    else lines.push(`- text diff: ${t.leftLines} vs ${t.rightLines} lines; +${t.additions} additions, -${t.removals} removals, ~${t.changes} changed`);
  }
  if (evidence.duplicate) {
    lines.push(`- duplicate detection: ${evidence.duplicate.type} (${evidence.duplicate.similarity}%)`);
  }
  lines.push("Write a single concise, factual sentence (under 120 words) explaining the comparison. Do not recommend keeping or deleting files.");
  return lines.join("\n");
}

export class LocalModelProvider implements LocalIntelligenceProvider, AvailabilityRefreshable {
  private state: ProviderAvailabilityState = "uninitialized";
  private unavailableReason = "Local model runtime has not been checked.";
  private models: LocalModelInfo[] = [];
  private selectedModel: string | null = null;
  private readonly runtime: ModelRuntimeAdapter;

  constructor(
    adapter: ModelRuntimeAdapter,
    private readonly deps: LocalModelProviderDeps = defaultDeps(),
    private readonly options: { configuredModel?: string; limits?: InferenceLimits } = {},
  ) {
    // The safety/limits layer always wraps the raw adapter, so the provider can
    // never reach the runtime without input/output/timeout/concurrency guards.
    this.runtime = new InferenceSafetyGate(adapter, options.limits);
  }

  get info(): ProviderInfo {
    return {
      id: LOCAL_MODEL_PROVIDER_ID,
      name: "Local Model Provider",
      kind: "local-model",
      description: "Advisory analysis using a locally-installed Ollama model. Never replaces the deterministic provider.",
      capabilities: ["comparison-analysis", "model-file-analysis", "model-duplicate-analysis", "model-comparison-analysis"],
      available: this.state === "ready",
      unavailableReason: this.state === "ready" ? undefined : this.unavailableReason,
    };
  }

  // Derive availability from detection → discovery → validation. Never fabricates.
  async refreshAvailability(): Promise<ProviderInfo> {
    try {
      const detection = await this.deps.detectOllama();
      if (!detection.available) {
        this.state = detection.installed === true ? "not-running" : detection.installed === false ? "not-installed" : "error";
        this.unavailableReason = detection.message || "Ollama runtime is unavailable.";
        this.models = [];
        this.selectedModel = null;
        return this.info;
      }

      const discovery = await this.deps.discoverOllamaModels();
      if (!discovery.ok || discovery.models.length === 0) {
        this.state = "no-models";
        this.unavailableReason = "Ollama is reachable but no models are installed.";
        this.models = [];
        this.selectedModel = null;
        return this.info;
      }

      this.models = discovery.models;
      const validated = getModelsByValidatedCapability(this.models, "text");
      if (validated.length === 0) {
        this.state = "no-validated-model";
        this.unavailableReason = "No model with a validated text capability is installed.";
        this.selectedModel = null;
        return this.info;
      }

      this.selectedModel = selectModel(validated, "text", this.options.configuredModel);
      this.state = this.selectedModel ? "ready" : "no-validated-model";
      if (!this.selectedModel) this.unavailableReason = "No model with a validated text capability is installed.";
      return this.info;
    } catch (err) {
      this.state = "error";
      this.unavailableReason = err instanceof Error ? err.message : "Failed to check local model availability.";
      this.models = [];
      this.selectedModel = null;
      return this.info;
    }
  }

  async analyze(request: AnalysisRequest, signal?: AbortSignal): Promise<AnalysisResult> {
    if (signal?.aborted) throw new AnalysisCancelledError();
    if (request.type === "comparison-analysis") return this.analyzeComparison(request, signal);
    if (request.type === "model-file-analysis") return this.analyzeModelFile(request, signal);
    if (request.type === "model-duplicate-analysis") return this.analyzeModelDuplicate(request, signal);
    if (request.type === "model-comparison-analysis") return this.analyzeModelComparison(request, signal);
    throw new UnsupportedAnalysisError(request.type);
  }

  private async ensureReady(): Promise<void> {
    // Re-verify availability so a stale "ready" state can never fabricate use.
    if (this.state !== "ready" || !this.selectedModel) await this.refreshAvailability();
    if (this.state !== "ready" || !this.selectedModel) {
      throw new ProviderUnavailableError(this.unavailableReason);
    }
  }

  private async analyzeComparison(request: AnalysisRequest, signal?: AbortSignal): Promise<AnalysisResult> {
    await this.ensureReady();
    if (!request.evidence) throw new InvalidRequestError("No comparison evidence provided.");

    const prompt = buildComparisonPrompt(request.evidence);
    const runtimeResult = await this.runtime.infer({ model: this.selectedModel!, capability: "text", prompt }, signal);
    // The safety layer returns only validated, bounded output (or throws). Do not
    // silently reinterpret a failure as a deterministic result.
    if (!runtimeResult.ok || typeof runtimeResult.text !== "string") {
      throw new RuntimeInferenceError("Local model returned no usable explanation.");
    }

    // Deterministic evidence summary + recommendation remain authoritative; the
    // model only enhances the explanation (never the recommendation).
    const deterministic = buildComparisonAnalysisResult(request.evidence);
    const explanation = runtimeResult.text;

    const payload: ComparisonAnalysisResult = {
      explanation,
      evidenceSummary: deterministic.evidenceSummary,
      recommendedPath: deterministic.recommendedPath,
    };

    return {
      ok: true,
      type: "comparison-analysis",
      provider: LOCAL_MODEL_PROVIDER_ID,
      providerKind: "local-model",
      timestamp: Date.now(),
      confidence: null,
      explanation,
      result: payload,
      warnings: [],
    };
  }

  private async analyzeModelFile(request: AnalysisRequest, signal?: AbortSignal): Promise<AnalysisResult> {
    await this.ensureReady();
    if (!Array.isArray(request.analyses) || request.analyses.length === 0) {
      throw new InvalidRequestError("No file analysis results provided.");
    }

    const fileResult = request.analyses[0];
    const prompt = buildFileAnalysisPrompt(fileResult);
    const runtimeResult = await this.runtime.infer({ model: this.selectedModel!, capability: "text", prompt }, signal);
    if (!runtimeResult.ok || typeof runtimeResult.text !== "string") {
      throw new RuntimeInferenceError("Local model returned no usable explanation.");
    }

    // Deterministic evidence summary + category remain authoritative; the model
    // only provides the advisory interpretation. Confidence stays null.
    const payload: ModelFileAnalysisResult = {
      model: this.selectedModel!,
      category: fileResult.signals?.category ?? "other",
      explanation: runtimeResult.text,
      evidenceSummary: buildFileEvidenceSummary(fileResult),
    };

    return {
      ok: true,
      type: "model-file-analysis",
      provider: LOCAL_MODEL_PROVIDER_ID,
      providerKind: "local-model",
      timestamp: Date.now(),
      confidence: null,
      explanation: runtimeResult.text,
      result: payload,
      warnings: [],
    };
  }

  private async analyzeModelDuplicate(request: AnalysisRequest, signal?: AbortSignal): Promise<AnalysisResult> {
    await this.ensureReady();
    if (!request.group) throw new InvalidRequestError("No duplicate group provided.");

    const group = request.group;
    const analyses = Array.isArray(request.analyses) ? request.analyses : [];
    const prompt = buildDuplicatePrompt(group, analyses);
    const runtimeResult = await this.runtime.infer({ model: this.selectedModel!, capability: "text", prompt }, signal);
    if (!runtimeResult.ok || typeof runtimeResult.text !== "string") {
      throw new RuntimeInferenceError("Local model returned no usable explanation.");
    }

    // Duplicate Detection remains authoritative; the model never recommends.
    const payload: ModelDuplicateAnalysisResult = {
      model: this.selectedModel!,
      groupId: group.id,
      explanation: runtimeResult.text,
      evidenceSummary: buildDuplicateEvidenceSummary(group, analyses),
      recommendation: null,
    };

    return {
      ok: true,
      type: "model-duplicate-analysis",
      provider: LOCAL_MODEL_PROVIDER_ID,
      providerKind: "local-model",
      timestamp: Date.now(),
      confidence: null,
      explanation: runtimeResult.text,
      result: payload,
      warnings: [],
    };
  }

  private async analyzeModelComparison(request: AnalysisRequest, signal?: AbortSignal): Promise<AnalysisResult> {
    await this.ensureReady();
    if (!request.evidence) throw new InvalidRequestError("No comparison evidence provided.");

    const evidence = request.evidence;
    const prompt = buildModelComparisonPrompt(evidence);
    const runtimeResult = await this.runtime.infer({ model: this.selectedModel!, capability: "text", prompt }, signal);
    if (!runtimeResult.ok || typeof runtimeResult.text !== "string") {
      throw new RuntimeInferenceError("Local model returned no usable explanation.");
    }

    // The comparison engines remain authoritative; the model never recommends.
    const payload: ModelComparisonAnalysisResult = {
      model: this.selectedModel!,
      comparisonType: evidence.comparisonType,
      explanation: runtimeResult.text,
      evidenceSummary: buildComparisonEvidenceSummary(evidence),
      recommendation: null,
    };

    return {
      ok: true,
      type: "model-comparison-analysis",
      provider: LOCAL_MODEL_PROVIDER_ID,
      providerKind: "local-model",
      timestamp: Date.now(),
      confidence: null,
      explanation: runtimeResult.text,
      result: payload,
      warnings: [],
    };
  }
}
