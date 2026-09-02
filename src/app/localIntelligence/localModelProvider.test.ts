// Tests for LocalModelProvider — provider boundary, availability state machine,
// deterministic model selection, response validation, and safety (no mutation).
// Hermetic: injected fake adapter + deps. No Ollama, no HTTP.

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  LocalModelProvider,
  selectModel,
  buildComparisonPrompt,
  ProviderUnavailableError,
  LOCAL_MODEL_PROVIDER_ID,
} from "./localModelProvider";
import { InferenceError } from "./inferenceSafety";
import { UnsupportedAnalysisError, AnalysisCancelledError, InvalidRequestError } from "./types";
import type { ModelRuntimeAdapter, ModelInferenceRequest } from "./modelRuntimeAdapter";
import type { ComparisonEvidence } from "./types";
import type { FileAnalysisResult } from "../fileAnalysis";

function mkModel(name: string, text: CapabilityStatus = "verified"): LocalModelInfo {
  return {
    name,
    model: name,
    size: 1000,
    digest: "sha256:x",
    modifiedAt: null,
    family: null,
    parameterSize: null,
    quantizationLevel: null,
    capabilities: { text, vision: "unknown", embedding: "unknown", toolUse: "unknown" },
    availability: "available",
    source: "ollama",
  };
}

function detection(available: boolean, installed: boolean | null = false, message = "unavailable"): OllamaDetectionReport {
  return {
    checkedAt: "t", available, installed, version: available ? "0.5.7" : null, endpoint: available ? "http://x" : null,
    endpointsProbed: [], httpStatus: null, latencyMs: null, models: [], modelCount: 0, modelsAvailable: false,
    health: available ? "healthy" : "unavailable", message, error: available ? null : "not-installed",
  };
}

function discovery(models: LocalModelInfo[]): LocalModelDiscoveryResult {
  return {
    ok: true, available: true, installed: true, version: "0.5.7", endpoint: "http://x", models,
    modelCount: models.length, metadataComplete: true, health: "healthy", message: "ok", error: null, checkedAt: "t",
  };
}

function evidence(): ComparisonEvidence {
  return {
    comparisonType: "text",
    files: [
      { path: "/a.txt", name: "a.txt", size: 100, extension: "txt", width: null, height: null, pixelCount: null, megapixels: null, format: null, duration: null },
      { path: "/b.txt", name: "b.txt", size: 120, extension: "txt", width: null, height: null, pixelCount: null, megapixels: null, format: null, duration: null },
    ],
    text: { identical: false, leftLines: 10, rightLines: 12, additions: 2, removals: 0, changes: 1 },
    duplicate: null,
  };
}

function fileAnalysis(): FileAnalysisResult {
  return {
    ok: true,
    path: "/a.jpg",
    analyzedAt: "t",
    warnings: [],
    signals: {
      category: "image",
      metadata: { name: "a.jpg", extension: "jpg", fileType: "image", size: 2048, modifiedAt: "2024-01-01", createdAt: null, kind: "file", isRegularFile: true, metadataAvailable: true },
      image: {
        width: 400, height: 300, pixelCount: 120000, megapixels: 0.1, aspectRatio: 1.3333,
        orientation: "landscape", format: "JPEG", colourSpace: "sRGB", bitDepth: "8", hasAlpha: false,
        orientationRaw: 1, exifAvailable: false, dateTaken: null, camera: null, lens: null,
        iso: null, exposure: null, aperture: null, focalLength: null, flash: null, gpsAvailable: null,
      },
      text: null, video: null, pdf: null,
    },
  };
}

function dupGroup(overrides: Partial<DuplicateGroup> = {}): DuplicateGroup {
  return {
    id: "similar_0",
    type: "similar",
    similarity: 90,
    files: [
      { path: "/a.jpg", name: "a.jpg", size: 2048, extension: "jpg" },
      { path: "/b.jpg", name: "b.jpg", size: 1024, extension: "jpg" },
    ],
    totalSize: 3072,
    potentialSavings: 1024,
    recommendedIdx: 0,
    ...overrides,
  };
}

class FakeAdapter implements ModelRuntimeAdapter {
  calls: ModelInferenceRequest[] = [];
  result: { ok: boolean; text: string | null; error?: string } = { ok: true, text: "They differ slightly." };
  async infer(request: ModelInferenceRequest, signal?: AbortSignal): Promise<{ ok: boolean; text: string | null; error?: string }> {
    if (signal?.aborted) throw new AnalysisCancelledError();
    this.calls.push(request);
    return this.result;
  }
}

describe("LocalModelProvider — metadata & availability", () => {
  it("reports kind local-model and initial unavailable", () => {
    const p = new LocalModelProvider(new FakeAdapter(), { detectOllama: async () => detection(false), discoverOllamaModels: async () => discovery([]) });
    expect(p.info.kind).toBe("local-model");
    expect(p.info.id).toBe(LOCAL_MODEL_PROVIDER_ID);
    expect(p.info.capabilities).toEqual(["comparison-analysis", "model-file-analysis", "model-duplicate-analysis", "model-comparison-analysis"]);
    expect(p.info.available).toBe(false);
    expect(p.info.unavailableReason).toBeTruthy();
  });

  it("marks not-installed when runtime is unavailable and not installed", async () => {
    const p = new LocalModelProvider(new FakeAdapter(), { detectOllama: async () => detection(false, false, "Ollama is not installed."), discoverOllamaModels: async () => discovery([]) });
    const info = await p.refreshAvailability();
    expect(info.available).toBe(false);
    expect(info.unavailableReason).toBe("Ollama is not installed.");
  });

  it("marks no-models when runtime is reachable but no models", async () => {
    const p = new LocalModelProvider(new FakeAdapter(), { detectOllama: async () => detection(true), discoverOllamaModels: async () => discovery([]) });
    const info = await p.refreshAvailability();
    expect(info.available).toBe(false);
    expect(info.unavailableReason).toMatch(/no models/i);
  });

  it("marks no-validated-model when no model has a validated text capability", async () => {
    const p = new LocalModelProvider(new FakeAdapter(), { detectOllama: async () => detection(true), discoverOllamaModels: async () => discovery([mkModel("m", "unknown")]) });
    const info = await p.refreshAvailability();
    expect(info.available).toBe(false);
    expect(info.unavailableReason).toMatch(/validated text capability/i);
  });

  it("becomes ready when a validated text model exists", async () => {
    const p = new LocalModelProvider(new FakeAdapter(), { detectOllama: async () => detection(true), discoverOllamaModels: async () => discovery([mkModel("llama3:8b")]) });
    const info = await p.refreshAvailability();
    expect(info.available).toBe(true);
    expect(info.unavailableReason).toBeUndefined();
  });
});

describe("LocalModelProvider — model selection", () => {
  it("selects the name-ordered first validated model deterministically", () => {
    const models = [mkModel("z"), mkModel("a"), mkModel("m")];
    expect(selectModel(models, "text")).toBe("a");
  });

  it("returns null when no validated model", () => {
    expect(selectModel([mkModel("x", "unknown")], "text")).toBeNull();
  });

  it("honors an explicit configured model when it is validated", () => {
    const models = [mkModel("z"), mkModel("a")];
    expect(selectModel(models, "text", "z")).toBe("z");
  });

  it("ignores a configured model that is not validated", () => {
    const models = [mkModel("a"), mkModel("z", "unknown")];
    expect(selectModel(models, "text", "z")).toBe("a");
  });
});

describe("LocalModelProvider — analyze", () => {
  it("produces a correct AnalysisResult with providerKind local-model", async () => {
    const adapter = new FakeAdapter();
    const p = new LocalModelProvider(adapter, { detectOllama: async () => detection(true), discoverOllamaModels: async () => discovery([mkModel("m")]) });
    await p.refreshAvailability();

    const result = await p.analyze({ type: "comparison-analysis", subject: [], evidence: evidence() });
    expect(result.ok).toBe(true);
    expect(result.provider).toBe(LOCAL_MODEL_PROVIDER_ID);
    expect(result.providerKind).toBe("local-model");
    expect(result.confidence).toBeNull();
    expect(result.explanation).toBe("They differ slightly.");
    expect(adapter.calls.length).toBe(1);
    expect(adapter.calls[0].model).toBe("m");
    expect(adapter.calls[0].capability).toBe("text");
  });

  it("keeps the deterministic recommendation and evidence summary", async () => {
    const adapter = new FakeAdapter();
    const p = new LocalModelProvider(adapter, { detectOllama: async () => detection(true), discoverOllamaModels: async () => discovery([mkModel("m")]) });
    await p.refreshAvailability();
    const result = await p.analyze({ type: "comparison-analysis", subject: [], evidence: evidence() });
    const payload = result.result as { recommendedPath: string | null; evidenceSummary: string[] };
    expect(payload.recommendedPath).toBeNull();
    expect(Array.isArray(payload.evidenceSummary)).toBe(true);
    expect(payload.evidenceSummary.length).toBe(2);
  });

  it("throws ProviderUnavailableError when not ready", async () => {
    const p = new LocalModelProvider(new FakeAdapter(), { detectOllama: async () => detection(false), discoverOllamaModels: async () => discovery([]) });
    await expect(p.analyze({ type: "comparison-analysis", subject: [], evidence: evidence() })).rejects.toBeInstanceOf(ProviderUnavailableError);
  });

  it("throws UnsupportedAnalysisError for other analysis types", async () => {
    const p = new LocalModelProvider(new FakeAdapter(), { detectOllama: async () => detection(true), discoverOllamaModels: async () => discovery([mkModel("m")]) });
    await p.refreshAvailability();
    await expect(p.analyze({ type: "duplicate-analysis", subject: [] })).rejects.toBeInstanceOf(UnsupportedAnalysisError);
  });

  it("rejects empty model output with a controlled error (no silent deterministic fallback)", async () => {
    const adapter = new FakeAdapter();
    adapter.result = { ok: true, text: "   " };
    const p = new LocalModelProvider(adapter, { detectOllama: async () => detection(true), discoverOllamaModels: async () => discovery([mkModel("m")]) });
    await p.refreshAvailability();
    await expect(p.analyze({ type: "comparison-analysis", subject: [], evidence: evidence() }))
      .rejects.toSatisfy((e: unknown) => e instanceof InferenceError && (e as InferenceError).code === "empty-response");
  });

  it("rejects oversized model output with a controlled error", async () => {
    const adapter = new FakeAdapter();
    adapter.result = { ok: true, text: "x".repeat(500) };
    const p = new LocalModelProvider(adapter, { detectOllama: async () => detection(true), discoverOllamaModels: async () => discovery([mkModel("m")]) });
    await p.refreshAvailability();
    await expect(p.analyze({ type: "comparison-analysis", subject: [], evidence: evidence() }))
      .rejects.toSatisfy((e: unknown) => e instanceof InferenceError && (e as InferenceError).code === "output-too-large");
  });

  it("propagates cancellation", async () => {
    const adapter = new FakeAdapter();
    const p = new LocalModelProvider(adapter, { detectOllama: async () => detection(true), discoverOllamaModels: async () => discovery([mkModel("m")]) });
    await p.refreshAvailability();
    const controller = new AbortController();
    controller.abort();
    await expect(p.analyze({ type: "comparison-analysis", subject: [], evidence: evidence() }, controller.signal)).rejects.toBeInstanceOf(AnalysisCancelledError);
  });
});

describe("LocalModelProvider — model-file-analysis", () => {
  it("produces an advisory model-backed result with providerKind local-model", async () => {
    const adapter = new FakeAdapter();
    adapter.result = { ok: true, text: "This is a modest-resolution JPEG." };
    const p = new LocalModelProvider(adapter, { detectOllama: async () => detection(true), discoverOllamaModels: async () => discovery([mkModel("m")]) });
    await p.refreshAvailability();

    const result = await p.analyze({ type: "model-file-analysis", subject: [], analyses: [fileAnalysis()] });
    expect(result.ok).toBe(true);
    expect(result.provider).toBe(LOCAL_MODEL_PROVIDER_ID);
    expect(result.providerKind).toBe("local-model");
    expect(result.confidence).toBeNull();
    expect(result.type).toBe("model-file-analysis");

    const payload = result.result as { model: string; category: string; explanation: string; evidenceSummary: string[] };
    expect(payload.model).toBe("m");
    expect(payload.category).toBe("image");
    expect(payload.explanation).toBe("This is a modest-resolution JPEG.");
    expect(payload.evidenceSummary).toContain("category: image");
    expect(payload.evidenceSummary).toContain("dimensions: 400×300");
    expect(adapter.calls[0].capability).toBe("text");
  });

  it("preserves deterministic evidence alongside the model interpretation", async () => {
    const adapter = new FakeAdapter();
    adapter.result = { ok: true, text: "advisory interpretation" };
    const p = new LocalModelProvider(adapter, { detectOllama: async () => detection(true), discoverOllamaModels: async () => discovery([mkModel("m")]) });
    await p.refreshAvailability();
    const result = await p.analyze({ type: "model-file-analysis", subject: [], analyses: [fileAnalysis()] });
    const payload = result.result as { evidenceSummary: string[] };
    expect(payload.evidenceSummary).toContain("format: JPEG"); // deterministic fact preserved
    expect(payload.evidenceSummary.join("\n")).not.toContain("camera:"); // unavailable not fabricated
  });

  it("throws InvalidRequestError when no analyses are provided", async () => {
    const p = new LocalModelProvider(new FakeAdapter(), { detectOllama: async () => detection(true), discoverOllamaModels: async () => discovery([mkModel("m")]) });
    await p.refreshAvailability();
    await expect(p.analyze({ type: "model-file-analysis", subject: [] })).rejects.toBeInstanceOf(InvalidRequestError);
  });

  it("throws ProviderUnavailableError when no validated model is available", async () => {
    const p = new LocalModelProvider(new FakeAdapter(), { detectOllama: async () => detection(true), discoverOllamaModels: async () => discovery([mkModel("m", "unknown")]) });
    await p.refreshAvailability();
    await expect(p.analyze({ type: "model-file-analysis", subject: [], analyses: [fileAnalysis()] }))
      .rejects.toBeInstanceOf(ProviderUnavailableError);
  });

  it("rejects oversized model output with a controlled error", async () => {
    const adapter = new FakeAdapter();
    adapter.result = { ok: true, text: "x".repeat(500) };
    const p = new LocalModelProvider(adapter, { detectOllama: async () => detection(true), discoverOllamaModels: async () => discovery([mkModel("m")]) });
    await p.refreshAvailability();
    await expect(p.analyze({ type: "model-file-analysis", subject: [], analyses: [fileAnalysis()] }))
      .rejects.toSatisfy((e: unknown) => e instanceof InferenceError && (e as InferenceError).code === "output-too-large");
  });
});

describe("LocalModelProvider — model-duplicate-analysis", () => {
  it("produces an advisory result with recommendation null and confidence null", async () => {
    const adapter = new FakeAdapter();
    adapter.result = { ok: true, text: "The two files share identical dimensions but differ in size." };
    const p = new LocalModelProvider(adapter, { detectOllama: async () => detection(true), discoverOllamaModels: async () => discovery([mkModel("m")]) });
    await p.refreshAvailability();

    const result = await p.analyze({ type: "model-duplicate-analysis", subject: [], group: dupGroup(), analyses: [fileAnalysis()] });
    expect(result.ok).toBe(true);
    expect(result.providerKind).toBe("local-model");
    expect(result.type).toBe("model-duplicate-analysis");
    expect(result.confidence).toBeNull();

    const payload = result.result as { model: string; groupId: string; explanation: string; evidenceSummary: string[]; recommendation: string | null };
    expect(payload.model).toBe("m");
    expect(payload.groupId).toBe("similar_0");
    expect(payload.explanation).toBe("The two files share identical dimensions but differ in size.");
    expect(payload.recommendation).toBeNull();
    expect(payload.evidenceSummary).toContain("type: similar");
    expect(payload.evidenceSummary).toContain("similarity: 90%");
  });

  it("does not mutate the DuplicateGroup", async () => {
    const adapter = new FakeAdapter();
    adapter.result = { ok: true, text: "advisory" };
    const p = new LocalModelProvider(adapter, { detectOllama: async () => detection(true), discoverOllamaModels: async () => discovery([mkModel("m")]) });
    await p.refreshAvailability();
    const g = dupGroup();
    const snapshot = JSON.stringify(g);
    await p.analyze({ type: "model-duplicate-analysis", subject: [], group: g, analyses: [] });
    expect(JSON.stringify(g)).toBe(snapshot);
  });

  it("throws InvalidRequestError when no group is provided", async () => {
    const p = new LocalModelProvider(new FakeAdapter(), { detectOllama: async () => detection(true), discoverOllamaModels: async () => discovery([mkModel("m")]) });
    await p.refreshAvailability();
    await expect(p.analyze({ type: "model-duplicate-analysis", subject: [] })).rejects.toBeInstanceOf(InvalidRequestError);
  });

  it("throws ProviderUnavailableError when no validated model", async () => {
    const p = new LocalModelProvider(new FakeAdapter(), { detectOllama: async () => detection(true), discoverOllamaModels: async () => discovery([mkModel("m", "unknown")]) });
    await p.refreshAvailability();
    await expect(p.analyze({ type: "model-duplicate-analysis", subject: [], group: dupGroup() }))
      .rejects.toBeInstanceOf(ProviderUnavailableError);
  });

  it("rejects oversized model output with a controlled error", async () => {
    const adapter = new FakeAdapter();
    adapter.result = { ok: true, text: "x".repeat(500) };
    const p = new LocalModelProvider(adapter, { detectOllama: async () => detection(true), discoverOllamaModels: async () => discovery([mkModel("m")]) });
    await p.refreshAvailability();
    await expect(p.analyze({ type: "model-duplicate-analysis", subject: [], group: dupGroup() }))
      .rejects.toSatisfy((e: unknown) => e instanceof InferenceError && (e as InferenceError).code === "output-too-large");
  });
});

describe("LocalModelProvider — model-comparison-analysis", () => {
  it("produces an advisory result with recommendation null and confidence null", async () => {
    const adapter = new FakeAdapter();
    adapter.result = { ok: true, text: "The files differ by measurable text changes." };
    const p = new LocalModelProvider(adapter, { detectOllama: async () => detection(true), discoverOllamaModels: async () => discovery([mkModel("m")]) });
    await p.refreshAvailability();

    const result = await p.analyze({ type: "model-comparison-analysis", subject: [], evidence: evidence() });
    expect(result.ok).toBe(true);
    expect(result.providerKind).toBe("local-model");
    expect(result.type).toBe("model-comparison-analysis");
    expect(result.confidence).toBeNull();

    const payload = result.result as { model: string; comparisonType: string; explanation: string; evidenceSummary: string[]; recommendation: string | null };
    expect(payload.model).toBe("m");
    expect(payload.comparisonType).toBe("text");
    expect(payload.explanation).toBe("The files differ by measurable text changes.");
    expect(payload.recommendation).toBeNull();
    expect(payload.evidenceSummary).toContain("comparison type: text");
  });

  it("does not mutate the ComparisonEvidence", async () => {
    const adapter = new FakeAdapter();
    adapter.result = { ok: true, text: "advisory" };
    const p = new LocalModelProvider(adapter, { detectOllama: async () => detection(true), discoverOllamaModels: async () => discovery([mkModel("m")]) });
    await p.refreshAvailability();
    const ev = evidence();
    const snapshot = JSON.stringify(ev);
    await p.analyze({ type: "model-comparison-analysis", subject: [], evidence: ev });
    expect(JSON.stringify(ev)).toBe(snapshot);
  });

  it("throws InvalidRequestError when no evidence is provided", async () => {
    const p = new LocalModelProvider(new FakeAdapter(), { detectOllama: async () => detection(true), discoverOllamaModels: async () => discovery([mkModel("m")]) });
    await p.refreshAvailability();
    await expect(p.analyze({ type: "model-comparison-analysis", subject: [] })).rejects.toBeInstanceOf(InvalidRequestError);
  });

  it("throws ProviderUnavailableError when no validated model", async () => {
    const p = new LocalModelProvider(new FakeAdapter(), { detectOllama: async () => detection(true), discoverOllamaModels: async () => discovery([mkModel("m", "unknown")]) });
    await p.refreshAvailability();
    await expect(p.analyze({ type: "model-comparison-analysis", subject: [], evidence: evidence() }))
      .rejects.toBeInstanceOf(ProviderUnavailableError);
  });

  it("rejects oversized model output with a controlled error", async () => {
    const adapter = new FakeAdapter();
    adapter.result = { ok: true, text: "x".repeat(500) };
    const p = new LocalModelProvider(adapter, { detectOllama: async () => detection(true), discoverOllamaModels: async () => discovery([mkModel("m")]) });
    await p.refreshAvailability();
    await expect(p.analyze({ type: "model-comparison-analysis", subject: [], evidence: evidence() }))
      .rejects.toSatisfy((e: unknown) => e instanceof InferenceError && (e as InferenceError).code === "output-too-large");
  });
});

describe("LocalModelProvider — helpers", () => {
  it("builds a bounded, evidence-grounded prompt", () => {
    const prompt = buildComparisonPrompt(evidence());
    expect(prompt).toContain("comparison");
    expect(prompt).toContain("a.txt");
    expect(prompt).toContain("+2 additions");
    expect(prompt.length).toBeLessThanOrEqual(2000);
  });
});

describe("LocalModelProvider — safety (no mutation path)", () => {
  it("contains no file-mutation operations in its source", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const src = readFileSync(join(here, "localModelProvider.ts"), "utf8");
    for (const token of ["deleteItems", "trashItem", "unlink", "rmSync", "renameSync", "moveSync", "copyFile", "writeFile", "rmdir"]) {
      expect(src.includes(token)).toBe(false);
    }
  });
});
