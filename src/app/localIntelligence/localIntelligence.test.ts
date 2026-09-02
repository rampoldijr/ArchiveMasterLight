import { describe, it, expect } from "vitest";
import {
  createDefaultService, LocalIntelligenceService, ProviderRegistry, DeterministicLocalProvider,
  DETERMINISTIC_PROVIDER_ID,
  type LocalIntelligenceProvider, type FileProfile, type AnalysisRequest, type AnalysisType,
} from "./index";

function profile(overrides: Partial<FileProfile> = {}): FileProfile {
  return { path: "/a.jpg", name: "a.jpg", size: 1000, ...overrides };
}

function mockProvider(overrides: Partial<LocalIntelligenceProvider["info"]> & { throwError?: Error }): LocalIntelligenceProvider {
  const info = {
    id: "mock", name: "Mock", kind: "deterministic" as const, description: "mock",
    capabilities: ["file-recommendation"] as AnalysisType[], available: true,
    ...overrides,
  };
  return {
    info,
    analyze: async () => {
      if (overrides.throwError) throw overrides.throwError;
      return {
        ok: true, type: "file-recommendation", provider: info.id, providerKind: "deterministic",
        timestamp: 0, confidence: null, explanation: "mock", result: {}, warnings: [],
      };
    },
  };
}

describe("localIntelligence — default service", () => {
  it("is available for file-recommendation", () => {
    expect(createDefaultService().isAvailable("file-recommendation")).toBe(true);
  });

  it("discovers provider capabilities", () => {
    const service = createDefaultService();
    const providers = service.providers();
    expect(providers.length).toBe(2);
    expect(providers[0].id).toBe(DETERMINISTIC_PROVIDER_ID);
    expect(providers[0].kind).toBe("deterministic");
    expect(providers[0].capabilities).toContain("file-recommendation");
    // The local-model provider is registered alongside deterministic and is
    // unavailable by default (fallback stays deterministic).
    expect(providers[1].id).toBe("local-model-ollama");
    expect(providers[1].kind).toBe("local-model");
    expect(providers[1].available).toBe(false);
  });
});

describe("localIntelligence — deterministic provider", () => {
  const provider = new DeterministicLocalProvider();

  it("ranks files by resolution (then size) and recommends the top", async () => {
    const req: AnalysisRequest = {
      type: "file-recommendation",
      subject: [
        profile({ path: "/a.jpg", name: "a.jpg", width: 400, height: 300, size: 100 }),
        profile({ path: "/b.jpg", name: "b.jpg", width: 100, height: 100, size: 999999 }),
        profile({ path: "/c.txt", name: "c.txt", size: 500 }),
      ],
    };
    const res = await provider.analyze(req);
    expect(res.ok).toBe(true);
    const result = res.result as { recommendedPath: string | null; ranking: Array<{ path: string; score: number }> };
    expect(result.recommendedPath).toBe("/a.jpg");
    expect(result.ranking.map((r) => r.path)).toEqual(["/a.jpg", "/b.jpg", "/c.txt"]);
    expect(result.ranking[0].score).toBe(400 * 300);
    expect(result.ranking[2].score).toBe(500);
  });

  it("is deterministic", async () => {
    const req: AnalysisRequest = {
      type: "file-recommendation",
      subject: [
        profile({ path: "/x.jpg", width: 200, height: 200 }),
        profile({ path: "/y.jpg", width: 100, height: 100 }),
      ],
    };
    const a = await provider.analyze(req);
    const b = await provider.analyze(req);
    expect((a.result as { ranking: unknown }).ranking).toEqual((b.result as { ranking: unknown }).ranking);
    expect((a.result as { recommendedPath: unknown }).recommendedPath)
      .toBe((b.result as { recommendedPath: unknown }).recommendedPath);
  });

  it("reports confidence as null (not applicable)", async () => {
    const res = await provider.analyze({ type: "file-recommendation", subject: [profile()] });
    expect(res.confidence).toBeNull();
  });

  it("labels itself as deterministic, not AI", async () => {
    const res = await provider.analyze({ type: "file-recommendation", subject: [profile()] });
    expect(res.providerKind).toBe("deterministic");
    expect(res.explanation).toContain("not AI");
  });

  it("throws on empty subject", async () => {
    await expect(provider.analyze({ type: "file-recommendation", subject: [] })).rejects.toThrow(/No files/);
  });

  it("throws on unsupported analysis type", async () => {
    await expect(
      provider.analyze({ type: "bogus" as unknown as AnalysisType, subject: [profile()] }),
    ).rejects.toThrow(/Unsupported analysis type/);
  });
});

describe("localIntelligence — service (registry + errors + cancellation)", () => {
  it("maps unavailable provider to an error", async () => {
    const unavailable = mockProvider({ available: false, unavailableReason: "offline" });
    const service = new LocalIntelligenceService(new ProviderRegistry().register(unavailable));
    expect(service.isAvailable("file-recommendation")).toBe(false);
    const out = await service.analyze({ type: "file-recommendation", subject: [profile()] });
    expect(out.ok).toBe(false);
    expect(out.error).toContain("No available provider");
  });

  it("maps provider errors", async () => {
    const failing = mockProvider({ throwError: new Error("boom") });
    const service = new LocalIntelligenceService(new ProviderRegistry().register(failing));
    const out = await service.analyze({ type: "file-recommendation", subject: [profile()] });
    expect(out.ok).toBe(false);
    expect(out.error).toBe("boom");
  });

  it("maps cancellation", async () => {
    const service = createDefaultService();
    const controller = new AbortController();
    controller.abort();
    const out = await service.analyze({ type: "file-recommendation", subject: [profile()] }, controller.signal);
    expect(out.ok).toBe(false);
    expect(out.canceled).toBe(true);
  });

  it("resolves a provider for a capability", () => {
    const registry = new ProviderRegistry().register(new DeterministicLocalProvider());
    expect(registry.resolve("file-recommendation")?.info.id).toBe(DETERMINISTIC_PROVIDER_ID);
    expect(registry.resolve(undefined)?.info.id).toBe(DETERMINISTIC_PROVIDER_ID);
  });

  it("returns null when no provider supports a capability", () => {
    const noCaps = mockProvider({ capabilities: [] });
    const registry = new ProviderRegistry().register(noCaps);
    expect(registry.resolve("file-recommendation")).toBeNull();
  });

  it("returns a valid outcome for the default service", async () => {
    const service = createDefaultService();
    const out = await service.analyze({
      type: "file-recommendation",
      subject: [profile({ path: "/x.jpg", width: 10, height: 10 }), profile({ path: "/y.jpg", width: 20, height: 20 })],
    });
    expect(out.ok).toBe(true);
    expect(out.result?.provider).toBe(DETERMINISTIC_PROVIDER_ID);
  });
});
