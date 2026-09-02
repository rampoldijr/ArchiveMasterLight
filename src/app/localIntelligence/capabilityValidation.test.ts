// Tests for capability validation — pure, deterministic trust boundary.
// Hermetic: no Ollama, no HTTP, no runtime.

import { describe, it, expect } from "vitest";
import {
  validateCapability,
  validateLocalModel,
  validateLocalModels,
  getModelValidation,
  getValidatedModels,
  getModelsByValidatedCapability,
  CAPABILITY_KEYS,
} from "./capabilityValidation";

function mkModel(
  name: string,
  caps: Partial<LocalModelCapabilities> = {},
  extra: Partial<LocalModelInfo> = {},
): LocalModelInfo {
  return {
    name,
    model: name,
    size: 1000,
    digest: "sha256:x",
    modifiedAt: null,
    family: null,
    parameterSize: null,
    quantizationLevel: null,
    capabilities: { text: "unknown", vision: "unknown", embedding: "unknown", toolUse: "unknown", ...caps },
    availability: "available",
    source: "ollama",
    ...extra,
  };
}

describe("capability validation — validateCapability", () => {
  it("maps verified text to validated (structured metadata source)", () => {
    const r = validateCapability("text", "verified");
    expect(r.status).toBe("validated");
    expect(r.source).toBe("metadata");
    expect(r.safeForInference).toBe(true);
    expect(r.evidence.length).toBeGreaterThan(0);
  });

  it("maps verified vision/embedding/toolUse to validated (runtime source)", () => {
    for (const c of ["vision", "embedding", "toolUse"] as const) {
      const r = validateCapability(c, "verified");
      expect(r.status).toBe("validated");
      expect(r.source).toBe("runtime");
      expect(r.safeForInference).toBe(true);
    }
  });

  it("maps unsupported to rejected (not safe)", () => {
    const r = validateCapability("vision", "unsupported");
    expect(r.status).toBe("rejected");
    expect(r.safeForInference).toBe(false);
  });

  it("maps unknown to unknown (not safe)", () => {
    const r = validateCapability("embedding", "unknown");
    expect(r.status).toBe("unknown");
    expect(r.source).toBe("none");
    expect(r.safeForInference).toBe(false);
    expect(r.evidence).toEqual([]);
  });

  it("maps a missing status to unknown", () => {
    expect(validateCapability("text", undefined).status).toBe("unknown");
  });

  it("handles an invalid capability key as unknown", () => {
    const r = validateCapability("bogus" as never, "verified");
    expect(r.status).toBe("unknown");
    expect(r.safeForInference).toBe(false);
  });
});

describe("capability validation — validateLocalModel", () => {
  it("validates a fully evidenced model", () => {
    const v = validateLocalModel(mkModel("m", {
      text: "verified", vision: "verified", embedding: "verified", toolUse: "verified",
    }));
    expect(v.overallStatus).toBe("validated");
    expect(v.safeForInference).toBe(true);
    expect(v.warnings).toEqual([]);
  });

  it("validates a partially evidenced model (text only)", () => {
    const v = validateLocalModel(mkModel("llama3:8b", { text: "verified" }));
    expect(v.capabilities.text.status).toBe("validated");
    expect(v.capabilities.vision.status).toBe("unknown");
    expect(v.capabilities.embedding.status).toBe("unknown");
    expect(v.capabilities.toolUse.status).toBe("unknown");
    expect(v.overallStatus).toBe("partial");
    expect(v.safeForInference).toBe(true);
    expect(v.warnings).toContain("Partial evidence: 1 of 4 capabilities validated.");
  });

  it("reports unknown when there is no capability evidence", () => {
    const v = validateLocalModel(mkModel("m"));
    expect(v.overallStatus).toBe("unknown");
    expect(v.safeForInference).toBe(false);
    expect(v.capabilities.text.status).toBe("unknown");
  });

  it("reports rejected when there is only explicit negative evidence", () => {
    const v = validateLocalModel(mkModel("m", { vision: "unsupported" }));
    expect(v.overallStatus).toBe("rejected");
    expect(v.safeForInference).toBe(false);
    expect(v.capabilities.vision.status).toBe("rejected");
  });

  it("treats mixed verified + unsupported deterministically (partial)", () => {
    const v = validateLocalModel(mkModel("m", { text: "verified", vision: "unsupported" }));
    expect(v.capabilities.text.status).toBe("validated");
    expect(v.capabilities.vision.status).toBe("rejected");
    expect(v.overallStatus).toBe("partial");
    expect(v.safeForInference).toBe(true); // text is validated
  });

  it("never validates a capability from the model name alone", () => {
    const v = validateLocalModel(mkModel("llava-vision-embed-tool"));
    expect(v.capabilities.vision.status).not.toBe("validated");
    expect(v.capabilities.embedding.status).not.toBe("validated");
    expect(v.capabilities.toolUse.status).not.toBe("validated");
  });

  it("handles a null/malformed model without crashing", () => {
    const v = validateLocalModel(null);
    expect(v.model).toBe("");
    expect(v.overallStatus).toBe("unknown");
    expect(v.safeForInference).toBe(false);
    expect(v.warnings).toContain("Model has no name (malformed model entry).");
  });

  it("handles a model with missing capabilities object", () => {
    const v = validateLocalModel({ name: "x" } as LocalModelInfo);
    expect(v.overallStatus).toBe("unknown");
    expect(v.safeForInference).toBe(false);
  });
});

describe("capability validation — registry-style queries", () => {
  const models = [
    mkModel("a", { text: "verified", vision: "verified" }),
    mkModel("b", { text: "verified" }),
    mkModel("c", {}),
  ];

  it("getModelValidation returns the validation for a known model", () => {
    const v = getModelValidation(models, "b");
    expect(v).not.toBeNull();
    expect(v!.capabilities.text.status).toBe("validated");
  });

  it("getModelValidation returns null for an unknown model", () => {
    expect(getModelValidation(models, "missing")).toBeNull();
  });

  it("getValidatedModels returns only fully validated models", () => {
    const fully = [mkModel("full", { text: "verified", vision: "verified", embedding: "verified", toolUse: "verified" })];
    expect(getValidatedModels(models.concat(fully)).map((m) => m.name)).toEqual(["full"]);
  });

  it("getModelsByValidatedCapability filters by a specific capability", () => {
    expect(getModelsByValidatedCapability(models, "vision").map((m) => m.name)).toEqual(["a"]);
    expect(getModelsByValidatedCapability(models, "text").map((m) => m.name)).toEqual(["a", "b"]);
    expect(getModelsByValidatedCapability(models, "embedding")).toEqual([]);
  });

  it("validateLocalModels is deterministic for identical input", () => {
    const a = validateLocalModels(models);
    const b = validateLocalModels(models);
    expect(a).toEqual(b);
    expect(a.length).toBe(3);
  });
});

describe("capability validation — safety and serialization", () => {
  it("is conservative: safeForInference is false whenever status is not validated", () => {
    for (const c of CAPABILITY_KEYS) {
      expect(validateCapability(c, "unknown").safeForInference).toBe(false);
      expect(validateCapability(c, "unsupported").safeForInference).toBe(false);
    }
  });

  it("produces only serializable values", () => {
    const v = validateLocalModel(mkModel("a", { text: "verified", vision: "unsupported" }));
    const round = JSON.parse(JSON.stringify(v)) as typeof v;
    expect(round).toEqual(v);
  });

  it("is synchronous/pure (no I/O, no promises)", () => {
    const r = validateLocalModel(mkModel("a", { text: "verified" }));
    expect(r).toBeTruthy();
    expect(r instanceof Promise).toBe(false);
  });
});
