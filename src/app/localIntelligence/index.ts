// Local Intelligence — public exports.
// Consume this module for provider discovery/analysis. Do not import concrete
// providers directly (except DeterministicLocalProvider for wiring a registry).

export { LocalIntelligenceService } from "./service";
export { ProviderRegistry } from "./registry";
export { DeterministicLocalProvider, DETERMINISTIC_PROVIDER_ID } from "./deterministicProvider";
export { buildDuplicateResult, scoreByResolution, DUPLICATE_RANKING_CRITERIA } from "./ranking";
export { buildComparisonEvidence, buildComparisonAnalysisResult, buildComparisonFileFact, classifyRecommendationRelation } from "./comparisonAnalysis";
export type { RecommendationRelation } from "./comparisonAnalysis";
export { buildFileAnalysisPrompt, buildFileEvidenceSummary } from "./modelFileAnalysis";
export { buildDuplicatePrompt, buildDuplicateEvidenceSummary } from "./modelDuplicateAnalysis";
export { buildModelComparisonPrompt, buildComparisonEvidenceSummary } from "./modelComparisonAnalysis";
export {
  validateCapability,
  validateLocalModel,
  validateLocalModels,
  getModelValidation,
  getValidatedModels,
  getModelsByValidatedCapability,
  CAPABILITY_KEYS,
} from "./capabilityValidation";
export type {
  ModelCapability,
  CapabilityValidationStatus,
  CapabilityValidationResult,
  CapabilityEvidenceSource,
  ModelValidationStatus,
  LocalModelValidation,
} from "./capabilityValidation";
export { LocalModelProvider, LOCAL_MODEL_PROVIDER_ID, selectModel, buildComparisonPrompt, ProviderUnavailableError } from "./localModelProvider";
export type { ProviderAvailabilityState, LocalModelProviderDeps } from "./localModelProvider";
export { OllamaAdapter } from "./ollamaAdapter";
export type { OllamaInferenceApi } from "./ollamaAdapter";
export type { ModelRuntimeAdapter, ModelInferenceRequest, RuntimeInferenceResult } from "./modelRuntimeAdapter";
export { RuntimeInferenceError } from "./modelRuntimeAdapter";
export { InferenceSafetyGate, InferenceError, DEFAULT_INFERENCE_LIMITS } from "./inferenceSafety";
export type { InferenceFailureCode, InferenceLimits } from "./inferenceSafety";
export type { LocalIntelligenceProvider, AvailabilityRefreshable } from "./provider";
export { isAvailabilityRefreshable } from "./provider";
export {
  AnalysisCancelledError,
  UnsupportedAnalysisError,
  InvalidRequestError,
} from "./types";
export type {
  AnalysisType,
  ProviderKind,
  ProviderInfo,
  FileProfile,
  AnalysisRequest,
  AnalysisResult,
  AnalysisOutcome,
  FileRecommendationResult,
  DuplicateAnalysisResult,
  DuplicateRankEntry,
  ComparisonType,
  ComparisonFileFact,
  TextComparisonEvidence,
  ComparisonEvidence,
  ComparisonAnalysisResult,
  ModelFileAnalysisResult,
  ModelDuplicateAnalysisResult,
  ModelComparisonAnalysisResult,
} from "./types";

import { DeterministicLocalProvider } from "./deterministicProvider";
import { ProviderRegistry } from "./registry";
import { LocalIntelligenceService } from "./service";
import { LocalModelProvider } from "./localModelProvider";
import { OllamaAdapter } from "./ollamaAdapter";

// Default service wired with the deterministic local provider (fallback) and the
// local-model provider (advisory enhancement, unavailable unless a validated
// Ollama model is detected). No cloud, no network beyond localhost.
export function createDefaultService(): LocalIntelligenceService {
  const registry = new ProviderRegistry();
  registry.register(new DeterministicLocalProvider());
  registry.register(new LocalModelProvider(new OllamaAdapter()));
  return new LocalIntelligenceService(registry);
}

// Local-model provider wired to the real Ollama adapter (used by tests or future
// wiring; availability must be refreshed explicitly via refreshAvailability()).
export function createLocalModelProvider(): LocalModelProvider {
  return new LocalModelProvider(new OllamaAdapter());
}
