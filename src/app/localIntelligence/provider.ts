// Local Intelligence — provider contract.
// Providers are read-only and advisory. They never mutate the filesystem.

import type { AnalysisRequest, AnalysisResult, ProviderInfo } from "./types";

export interface LocalIntelligenceProvider {
  readonly info: ProviderInfo;
  analyze(request: AnalysisRequest, signal?: AbortSignal): Promise<AnalysisResult>;
}

// Optional capability: a provider whose availability is dynamic and must be
// (re)derived from the runtime before resolution. The local-model provider
// implements this; the deterministic provider does not (always available).
export interface AvailabilityRefreshable {
  refreshAvailability(): Promise<ProviderInfo>;
}

export function isAvailabilityRefreshable(
  provider: LocalIntelligenceProvider,
): provider is LocalIntelligenceProvider & AvailabilityRefreshable {
  return typeof (provider as Partial<AvailabilityRefreshable>).refreshAvailability === "function";
}
