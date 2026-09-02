// Model Runtime Adapter — narrow runtime abstraction isolating runtime-specific
// transport from the Local Model Provider. Pure contract (no React/DOM).
//
// The adapter's ONLY operation in 10.9.4 is `infer`. Runtime availability and
// model discovery already flow through the 10.9.1/10.9.2 IPC; capability
// validation is pure (10.9.3). This keeps the provider free of scattered HTTP
// details while the renderer never talks to Ollama directly.

import type { ModelCapability } from "./capabilityValidation";

// Strict inference request: only the information the selected capability needs.
export interface ModelInferenceRequest {
  model: string;
  capability: ModelCapability;
  prompt: string;
}

export interface RuntimeInferenceResult {
  ok: boolean;
  text: string | null;
  error?: string;
}

export interface ModelRuntimeAdapter {
  infer(request: ModelInferenceRequest, signal?: AbortSignal): Promise<RuntimeInferenceResult>;
}

// Controlled runtime/inference failure (never leaks stack traces or raw HTTP).
export class RuntimeInferenceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RuntimeInferenceError";
  }
}
