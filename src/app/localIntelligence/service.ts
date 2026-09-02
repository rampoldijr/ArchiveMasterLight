// Local Intelligence — service facade. Wraps the registry with capability
// discovery, availability checks, and analysis execution with cancellation and
// structured error mapping. The rest of the app depends only on this facade,
// never on a concrete provider.

import type { ProviderRegistry } from "./registry";
import type { AnalysisOutcome, AnalysisRequest, AnalysisType, ProviderInfo } from "./types";
import { AnalysisCancelledError, UnsupportedAnalysisError } from "./types";
import { isAvailabilityRefreshable } from "./provider";

export class LocalIntelligenceService {
  constructor(private readonly registry: ProviderRegistry) {}

  providers(): ProviderInfo[] {
    return this.registry.list();
  }

  isAvailable(capability?: AnalysisType): boolean {
    return this.registry.resolve(capability) != null;
  }

  // Best-effort: refresh any provider whose availability is dynamic. Never throws;
  // a provider that cannot refresh stays in its current (unavailable) state.
  async refreshProviders(): Promise<void> {
    for (const info of this.registry.list()) {
      const provider = this.registry.get(info.id);
      if (provider && isAvailabilityRefreshable(provider)) {
        try { await provider.refreshAvailability(); } catch { /* keep current state */ }
      }
    }
  }

  async analyze(request: AnalysisRequest, signal?: AbortSignal): Promise<AnalysisOutcome> {
    if (signal?.aborted) return { ok: false, canceled: true };

    const provider = this.registry.resolve(request.type);
    if (!provider) {
      return { ok: false, error: `No available provider for analysis type "${request.type}".` };
    }

    try {
      const result = await provider.analyze(request, signal);
      return { ok: true, result };
    } catch (err) {
      if (err instanceof AnalysisCancelledError) return { ok: false, canceled: true };
      if (err instanceof UnsupportedAnalysisError) return { ok: false, error: err.message };
      return { ok: false, error: err instanceof Error ? err.message : "Analysis failed." };
    }
  }
}
