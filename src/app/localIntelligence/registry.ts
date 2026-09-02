// Local Intelligence — provider registry and resolver.

import type { LocalIntelligenceProvider } from "./provider";
import type { AnalysisType, ProviderInfo } from "./types";

export class ProviderRegistry {
  private providers = new Map<string, LocalIntelligenceProvider>();

  register(provider: LocalIntelligenceProvider): this {
    this.providers.set(provider.info.id, provider);
    return this;
  }

  get(id: string): LocalIntelligenceProvider | undefined {
    return this.providers.get(id);
  }

  list(): ProviderInfo[] {
    return Array.from(this.providers.values()).map((p) => p.info);
  }

  // Resolve the first available provider that supports the requested capability.
  resolve(capability?: AnalysisType): LocalIntelligenceProvider | null {
    for (const provider of this.providers.values()) {
      if (!provider.info.available) continue;
      if (capability == null || provider.info.capabilities.includes(capability)) {
        return provider;
      }
    }
    return null;
  }
}
