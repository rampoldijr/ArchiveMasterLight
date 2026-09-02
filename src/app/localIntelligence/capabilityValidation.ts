// Capability Validation — pure, deterministic trust boundary between the
// discovered model metadata (10.9.2) and the future LocalModelProvider (10.9.4).
//
// This layer NEVER runs a model. It answers: "given what discovery reported,
// is there sufficient evidence for ArchiveMaster to TRUST a capability?"
//
//   Discovery  → "what does Ollama's metadata say?"  (CapabilityStatus)
//   Validation → "should ArchiveMaster trust it?"      (CapabilityValidationStatus)
//
// Conservative invariants:
//   - insufficient evidence ⇒ "unknown" (never a fabricated capability)
//   - a model name is never proof of a capability
//   - no inference (/api/generate, /api/chat, /api/embed) is used to prove a
//     capability — those belong to later controlled stages
//   - "unsupported" (explicit negative evidence) is distinct from "unknown"
//     (missing evidence)

export type ModelCapability = "text" | "vision" | "embedding" | "toolUse";

export const CAPABILITY_KEYS: ModelCapability[] = ["text", "vision", "embedding", "toolUse"];

export type CapabilityValidationStatus = "validated" | "rejected" | "unknown";

export type CapabilityEvidenceSource = "metadata" | "runtime" | "none";

export interface CapabilityValidationResult {
  capability: ModelCapability;
  status: CapabilityValidationStatus;
  reason: string;
  evidence: string[];
  source: CapabilityEvidenceSource;
  safeForInference: boolean;
}

export type ModelValidationStatus = "validated" | "partial" | "unknown" | "rejected";

export interface LocalModelValidation {
  model: string;
  capabilities: {
    text: CapabilityValidationResult;
    vision: CapabilityValidationResult;
    embedding: CapabilityValidationResult;
    toolUse: CapabilityValidationResult;
  };
  overallStatus: ModelValidationStatus;
  safeForInference: boolean;
  warnings: string[];
}

// Static, deterministic evidence strings.
function evidenceFor(capability: ModelCapability): string {
  return capability === "text"
    ? "/api/show template (non-empty chat/completion template)"
    : `/api/show capabilities[] contains "${capability}"`;
}

// Map a discovered CapabilityStatus to a CapabilityValidationResult.
// Deterministic precedence:
//   unsupported → rejected   (explicit negative evidence)
//   verified    → validated  (text = structured metadata; others = explicit runtime capability)
//   unknown     → unknown    (insufficient evidence)
export function validateCapability(
  capability: ModelCapability,
  status: CapabilityStatus | undefined,
): CapabilityValidationResult {
  if (!CAPABILITY_KEYS.includes(capability)) {
    return {
      capability,
      status: "unknown",
      reason: "Unknown capability.",
      evidence: [],
      source: "none",
      safeForInference: false,
    };
  }

  if (status === "unsupported") {
    return {
      capability,
      status: "rejected",
      reason: "Runtime metadata explicitly indicates this capability is not supported.",
      evidence: ["explicit negative evidence in runtime metadata"],
      source: "metadata",
      safeForInference: false,
    };
  }

  if (status === "verified") {
    const source: CapabilityEvidenceSource = capability === "text" ? "metadata" : "runtime";
    const reason = capability === "text"
      ? "Structured chat/completion template present in runtime metadata."
      : "Explicit runtime capability declared in model metadata.";
    return {
      capability,
      status: "validated",
      reason,
      evidence: [evidenceFor(capability)],
      source,
      safeForInference: true,
    };
  }

  return {
    capability,
    status: "unknown",
    reason: "Insufficient evidence to determine support for this capability.",
    evidence: [],
    source: "none",
    safeForInference: false,
  };
}

// Model-level validation. Deterministic aggregation:
//   all validated            → validated
//   some validated (mixed)   → partial
//   none validated, ≥1 reject → rejected
//   otherwise (all unknown)  → unknown
// safeForInference (model-level) = at least one capability is validated.
export function validateLocalModel(model: LocalModelInfo | null | undefined): LocalModelValidation {
  const name = model && typeof model.name === "string" ? model.name : "";
  const caps = model && model.capabilities && typeof model.capabilities === "object"
    ? model.capabilities
    : { text: undefined, vision: undefined, embedding: undefined, toolUse: undefined };

  const results = {
    text: validateCapability("text", caps.text),
    vision: validateCapability("vision", caps.vision),
    embedding: validateCapability("embedding", caps.embedding),
    toolUse: validateCapability("toolUse", caps.toolUse),
  };

  const statuses = CAPABILITY_KEYS.map((c) => results[c].status);
  const validated = statuses.filter((s) => s === "validated").length;
  const rejected = statuses.filter((s) => s === "rejected").length;

  let overallStatus: ModelValidationStatus;
  if (validated === CAPABILITY_KEYS.length) overallStatus = "validated";
  else if (validated > 0) overallStatus = "partial";
  else if (rejected > 0) overallStatus = "rejected";
  else overallStatus = "unknown";

  const warnings: string[] = [];
  if (!name) warnings.push("Model has no name (malformed model entry).");
  if (overallStatus === "partial") warnings.push(`Partial evidence: ${validated} of ${CAPABILITY_KEYS.length} capabilities validated.`);
  if (overallStatus === "rejected") warnings.push("One or more capabilities are explicitly rejected by runtime metadata.");
  if (overallStatus === "unknown") warnings.push("No capability evidence available; nothing can be validated.");

  return {
    model: name,
    capabilities: results,
    overallStatus,
    safeForInference: validated > 0,
    warnings,
  };
}

export function validateLocalModels(models: LocalModelInfo[]): LocalModelValidation[] {
  return (Array.isArray(models) ? models : []).map((m) => validateLocalModel(m));
}

// Registry-style queries over a discovered model list (the same list the
// informational LocalModelRegistry holds). Read-only; no inference, no selection.

export function getModelValidation(models: LocalModelInfo[], name: string): LocalModelValidation | null {
  const model = (Array.isArray(models) ? models : []).find((m) => m && m.name === name);
  return model ? validateLocalModel(model) : null;
}

export function getValidatedModels(models: LocalModelInfo[]): LocalModelInfo[] {
  return (Array.isArray(models) ? models : []).filter((m) => validateLocalModel(m).overallStatus === "validated");
}

export function getModelsByValidatedCapability(models: LocalModelInfo[], capability: ModelCapability): LocalModelInfo[] {
  return (Array.isArray(models) ? models : []).filter((m) => validateLocalModel(m).capabilities[capability].status === "validated");
}
