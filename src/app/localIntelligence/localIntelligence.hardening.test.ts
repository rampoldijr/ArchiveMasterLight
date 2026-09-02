// 10.9.9 — Local Model Hardening tests.
// Architecture integrity, provider/capability truthfulness, evidence/output trust
// boundaries, and deterministic-fallback invariants. Hermetic: source-level scans
// + injected providers. No Ollama, no HTTP.

import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  createDefaultService,
  DeterministicLocalProvider,
  DETERMINISTIC_PROVIDER_ID,
  LocalModelProvider,
  ProviderRegistry,
  LocalIntelligenceService,
} from "./index";
import { validateCapability, validateLocalModel } from "./capabilityValidation";
import type { ModelRuntimeAdapter } from "./modelRuntimeAdapter";
import type { LocalModelProviderDeps } from "./localModelProvider";
import type { FileAnalysisResult } from "../fileAnalysis";

const HERE = dirname(fileURLToPath(import.meta.url));

function productionSources(dir: string, exts: string[]): string[] {
  return readdirSync(dir)
    .filter((f) => exts.some((e) => f.endsWith(e)) && !f.includes(".test."))
    .map((f) => join(dir, f));
}

function readAll(files: string[]): string {
  return files.map((f) => readFileSync(f, "utf8")).join("\n");
}

describe("hardening — architecture integrity (source scan)", () => {
  it("localIntelligence production modules never import Electron/fs/network primitives", () => {
    const src = readAll(productionSources(HERE, [".ts", ".tsx"]));
    for (const token of [
      'from "electron"', "from 'electron'", 'require("electron")', "require('electron')",
      "node:fs", "node:http", "node:https", "node:net", "node:child_process",
      "XMLHttpRequest", "new WebSocket", "11434", "http://", "https://",
    ]) {
      expect(src.includes(token)).toBe(false);
    }
  });

  it("fileAnalysis production modules are read-only and never import Local Intelligence", () => {
    const faDir = join(HERE, "..", "fileAnalysis");
    const src = readAll(productionSources(faDir, [".ts"]));
    expect(src).not.toContain("localIntelligence");
    for (const token of ["deleteItems", "trashItem", "unlink", "renameSync", "moveSync", "copyFile", "writeFile", "rmdir", "rmSync"]) {
      expect(src.includes(token)).toBe(false);
    }
  });

  it("localIntelligence production modules contain no filesystem-mutation authority", () => {
    const src = readAll(productionSources(HERE, [".ts"]));
    for (const token of ["deleteItems", "trashItem", "unlink", "renameSync", "moveSync", "copyFile", "writeFile", "rmdir", "rmSync", "setDecision"]) {
      expect(src.includes(token)).toBe(false);
    }
  });
});

describe("hardening — provider integrity", () => {
  it("deterministic provider capability declarations match its implementation", () => {
    const p = new DeterministicLocalProvider();
    expect(p.info.available).toBe(true);
    expect([...p.info.capabilities].sort()).toEqual(["comparison-analysis", "duplicate-analysis", "file-recommendation"]);
  });

  it("local-model provider capability declarations match its implementation", () => {
    const p = new LocalModelProvider(new NoopAdapter());
    expect(p.info.kind).toBe("local-model");
    expect([...p.info.capabilities].sort()).toEqual([
      "comparison-analysis", "model-comparison-analysis", "model-duplicate-analysis", "model-file-analysis",
    ]);
    expect(p.info.available).toBe(false); // unavailable until a validated runtime/model exists
  });

  it("deterministic fallback remains available with the local-model provider present", async () => {
    const service = createDefaultService();
    await service.refreshProviders(); // no Ollama → local-model stays unavailable
    expect(service.isAvailable("file-recommendation")).toBe(true);
    expect(service.isAvailable("duplicate-analysis")).toBe(true);
    expect(service.isAvailable("comparison-analysis")).toBe(true);
    expect(service.isAvailable("model-file-analysis")).toBe(false);

    const registry = new ProviderRegistry().register(new DeterministicLocalProvider()).register(new LocalModelProvider(new NoopAdapter()));
    const resolved = registry.resolve("comparison-analysis");
    expect(resolved?.info.id).toBe(DETERMINISTIC_PROVIDER_ID);
  });
});

describe("hardening — capability / model-name integrity", () => {
  it("a model name never proves a capability", () => {
    const v = validateLocalModel({
      name: "llava-vision-embed-tool",
      model: "llava-vision-embed-tool",
      size: 1, digest: null, modifiedAt: null, family: null, parameterSize: null, quantizationLevel: null,
      capabilities: { text: "unknown", vision: "unknown", embedding: "unknown", toolUse: "unknown" },
      availability: "available", source: "ollama",
    });
    expect(v.capabilities.vision.status).toBe("unknown");
    expect(v.capabilities.embedding.status).toBe("unknown");
    expect(v.safeForInference).toBe(false);
  });

  it("unknown remains unknown; unsupported remains rejected (never validated)", () => {
    expect(validateCapability("vision", "unknown").status).toBe("unknown");
    expect(validateCapability("vision", "unsupported").status).toBe("rejected");
    expect(validateCapability("text", "verified").status).toBe("validated");
  });
});

describe("hardening — model output trust boundary (confidence + recommendation)", () => {
  const deps: LocalModelProviderDeps = {
    detectOllama: async () => ({
      checkedAt: "t", available: true, installed: true, version: "0.5.7", endpoint: "http://x",
      endpointsProbed: [], httpStatus: 200, latencyMs: 1, models: [], modelCount: 0, modelsAvailable: false,
      health: "healthy", message: "ok", error: null,
    }),
    discoverOllamaModels: async () => ({
      ok: true, available: true, installed: true, version: "0.5.7", endpoint: "http://x",
      models: [{
        name: "m", model: "m", size: 1, digest: null, modifiedAt: null, family: null, parameterSize: null, quantizationLevel: null,
        capabilities: { text: "verified", vision: "unknown", embedding: "unknown", toolUse: "unknown" },
        availability: "available", source: "ollama",
      }],
      modelCount: 1, metadataComplete: true, health: "healthy", message: "ok", error: null, checkedAt: "t",
    }),
  };

  class TextAdapter implements ModelRuntimeAdapter {
    async infer(): Promise<{ ok: boolean; text: string | null; error?: string }> {
      return { ok: true, text: "advisory interpretation only" };
    }
  }

  const fileAnalysis: FileAnalysisResult = {
    ok: true, path: "/a.jpg", analyzedAt: "t", warnings: [],
    signals: {
      category: "image",
      metadata: { name: "a.jpg", extension: "jpg", fileType: "image", size: 1, modifiedAt: null, createdAt: null, kind: "file", isRegularFile: true, metadataAvailable: true },
      image: { width: 1, height: 1, pixelCount: 1, megapixels: 0, aspectRatio: 1, orientation: "square", format: "jpeg", colourSpace: null, bitDepth: null, hasAlpha: null, orientationRaw: null, exifAvailable: false, dateTaken: null, camera: null, lens: null, iso: null, exposure: null, aperture: null, focalLength: null, flash: null, gpsAvailable: null },
      text: null, video: null, pdf: null,
    },
  };

  it("model-backed results keep confidence null and recommendation null", async () => {
    const p = new LocalModelProvider(new TextAdapter(), deps);
    await p.refreshAvailability();

    const f = await p.analyze({ type: "model-file-analysis", subject: [], analyses: [fileAnalysis] });
    expect(f.confidence).toBeNull();
    expect((f.result as { recommendation?: unknown }).recommendation).toBeUndefined();

    const group: DuplicateGroup = { id: "g", type: "exact", similarity: 100, files: [{ path: "/a.jpg", name: "a.jpg", size: 1 }], totalSize: 1, potentialSavings: 0, recommendedIdx: 0 };
    const d = await p.analyze({ type: "model-duplicate-analysis", subject: [], group, analyses: [] });
    expect(d.confidence).toBeNull();
    expect((d.result as { recommendation: unknown }).recommendation).toBeNull();

    const c = await p.analyze({ type: "model-comparison-analysis", subject: [], evidence: { comparisonType: "text", files: [], text: null, duplicate: null } });
    expect(c.confidence).toBeNull();
    expect((c.result as { recommendation: unknown }).recommendation).toBeNull();
  });

  it("service maps provider-unavailable to a controlled error, not a crash", async () => {
    const unavailableModel = new LocalModelProvider(new TextAdapter(), {
      ...deps,
      discoverOllamaModels: async () => ({ ...(await deps.discoverOllamaModels()), models: [] }),
    });
    const service = new LocalIntelligenceService(new ProviderRegistry().register(unavailableModel));
    const out = await service.analyze({ type: "model-file-analysis", subject: [], analyses: [fileAnalysis] });
    expect(out.ok).toBe(false);
    expect(out.error).toBeTruthy();
  });
});

class NoopAdapter implements ModelRuntimeAdapter {
  async infer(): Promise<{ ok: boolean; text: null; error: string }> {
    return { ok: false, text: null, error: "unused" };
  }
}
