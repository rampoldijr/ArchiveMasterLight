// Inference Safety / Limits — a strict, reusable safety layer that sits between
// the LocalModelProvider and the ModelRuntimeAdapter. It governs input limits,
// output limits, timeout, cancellation, concurrency, and request/response
// validation, and classifies failures deterministically.
//
// The local model is never authoritative: its output is untrusted model-generated
// content. The safety layer never mutates files or application state, and never
// converts model text into actions. No polling, no timers beyond the single
// bounded timeout, no retries.

import type { ModelRuntimeAdapter, ModelInferenceRequest, RuntimeInferenceResult } from "./modelRuntimeAdapter";
import type { ModelCapability } from "./capabilityValidation";
import { CAPABILITY_KEYS } from "./capabilityValidation";
import { AnalysisCancelledError } from "./types";

export type InferenceFailureCode =
  | "invalid-request"
  | "invalid-model"
  | "capability-unavailable"
  | "provider-unavailable"
  | "input-too-large"
  | "output-too-large"
  | "timeout"
  | "cancelled"
  | "runtime-error"
  | "malformed-response"
  | "empty-response"
  | "concurrency-limit";

// Explicit, documented limits. Conservative; enforced BEFORE the runtime and
// re-validated on the response. Never silently truncate evidence or output.
export interface InferenceLimits {
  maxPromptChars: number;
  maxPromptBytes: number;
  maxOutputChars: number;
  maxOutputBytes: number;
  timeoutMs: number;
  maxConcurrent: number;
}

export const DEFAULT_INFERENCE_LIMITS: InferenceLimits = {
  maxPromptChars: 2000,
  maxPromptBytes: 8192,
  maxOutputChars: 400,
  maxOutputBytes: 2048,
  timeoutMs: 15000,
  maxConcurrent: 2,
};

// Controlled, serializable inference failure. `code` is deterministic for tests;
// `message` is user-facing (never a stack trace or internal transport detail).
export class InferenceError extends Error {
  constructor(public readonly code: InferenceFailureCode, message: string) {
    super(message);
    this.name = "InferenceError";
  }
}

function byteLength(s: string): number {
  try {
    return new TextEncoder().encode(s).length;
  } catch {
    return s.length * 2; // conservative UTF-8 upper bound
  }
}

function classifyRuntimeError(error: string | undefined): InferenceFailureCode {
  switch (error) {
    case "invalid-model":
    case "invalid-prompt":
    case "invalid-request-id":
      return "invalid-request";
    case "model-not-found":
      return "invalid-model";
    case "input-too-large":
      return "input-too-large";
    case "output-too-large":
      return "output-too-large";
    case "malformed-response":
      return "malformed-response";
    case "empty-response":
      return "empty-response";
    case "timeout":
    case "ETIMEDOUT":
      return "timeout";
    case "aborted":
      return "cancelled";
    default:
      return "runtime-error";
  }
}

function messageForCode(code: InferenceFailureCode): string {
  switch (code) {
    case "invalid-request": return "Invalid local-model request.";
    case "invalid-model": return "The requested model is not available.";
    case "capability-unavailable": return "The requested capability is not supported.";
    case "provider-unavailable": return "The local model provider is unavailable.";
    case "input-too-large": return "The local-model input is too large.";
    case "output-too-large": return "The local model response was too large.";
    case "timeout": return "Local model inference timed out.";
    case "runtime-error": return "Local model inference failed.";
    case "malformed-response": return "The local model returned an invalid response.";
    case "empty-response": return "The local model returned an empty response.";
    case "concurrency-limit": return "Too many concurrent local-model requests.";
    case "cancelled": return "Local model inference was cancelled.";
  }
}

export class InferenceSafetyGate implements ModelRuntimeAdapter {
  private active = 0;

  constructor(
    private readonly inner: ModelRuntimeAdapter,
    private readonly limits: InferenceLimits = DEFAULT_INFERENCE_LIMITS,
  ) {}

  async infer(request: ModelInferenceRequest, signal?: AbortSignal): Promise<RuntimeInferenceResult> {
    const model = this.validateModel(request?.model);
    const capability = this.validateCapability(request?.capability);
    const prompt = this.validatePrompt(request?.prompt);

    if (signal?.aborted) throw new AnalysisCancelledError();

    const release = this.acquire();

    const controller = new AbortController();
    let cause: "external" | "timeout" | null = null;
    const onExternalAbort = () => { cause = "external"; controller.abort(); };
    signal?.addEventListener("abort", onExternalAbort, { once: true });
    const timer = setTimeout(() => { cause = "timeout"; controller.abort(); }, this.limits.timeoutMs);

    try {
      const result = await this.inner.infer({ model, capability, prompt }, controller.signal);
      return this.validateOutput(result);
    } catch (err) {
      if (err instanceof AnalysisCancelledError) {
        if (cause === "timeout") throw new InferenceError("timeout", messageForCode("timeout"));
        throw err;
      }
      if (err instanceof InferenceError) throw err;
      throw new InferenceError("runtime-error", err instanceof Error ? err.message : messageForCode("runtime-error"));
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onExternalAbort);
      release();
    }
  }

  private validateModel(model: unknown): string {
    const m = typeof model === "string" ? model.trim() : "";
    if (!m) throw new InferenceError("invalid-model", messageForCode("invalid-model"));
    return m;
  }

  private validateCapability(capability: unknown): ModelCapability {
    if (CAPABILITY_KEYS.includes(capability as ModelCapability)) return capability as ModelCapability;
    throw new InferenceError("capability-unavailable", messageForCode("capability-unavailable"));
  }

  private validatePrompt(prompt: unknown): string {
    if (typeof prompt !== "string") throw new InferenceError("invalid-request", messageForCode("invalid-request"));
    if (prompt.length === 0) throw new InferenceError("invalid-request", messageForCode("invalid-request"));
    if (prompt.length > this.limits.maxPromptChars || byteLength(prompt) > this.limits.maxPromptBytes) {
      throw new InferenceError("input-too-large", messageForCode("input-too-large"));
    }
    return prompt;
  }

  private validateOutput(result: RuntimeInferenceResult): RuntimeInferenceResult {
    if (!result || result.ok !== true) {
      const code = classifyRuntimeError(result?.error);
      if (code === "cancelled") throw new AnalysisCancelledError();
      throw new InferenceError(code, messageForCode(code));
    }

    const raw = typeof result.text === "string" ? result.text : "";
    const cleaned = raw.replace(/\p{Cc}/gu, "").trim();

    if (!cleaned) throw new InferenceError("empty-response", messageForCode("empty-response"));
    if (cleaned.length > this.limits.maxOutputChars || byteLength(cleaned) > this.limits.maxOutputBytes) {
      // Never silently truncate and present as complete.
      throw new InferenceError("output-too-large", messageForCode("output-too-large"));
    }

    return { ok: true, text: cleaned, error: undefined };
  }

  private acquire(): () => void {
    if (this.active >= this.limits.maxConcurrent) {
      throw new InferenceError("concurrency-limit", messageForCode("concurrency-limit"));
    }
    this.active += 1;
    let released = false;
    return () => {
      if (!released) { released = true; this.active -= 1; }
    };
  }
}
