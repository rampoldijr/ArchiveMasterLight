// OllamaAdapter — ModelRuntimeAdapter backed by the main-process Ollama IPC.
//
// The renderer never talks to Ollama directly; it calls the narrow IPC surface
// exposed by the preload bridge, and the main process performs the localhost
// request. The Ollama endpoint is application-controlled (never supplied by the
// renderer). Cancellation is cooperative: aborting the signal notifies the main
// process to abort the in-flight request and rejects with AnalysisCancelledError.

import { AnalysisCancelledError } from "./types";
import type { ModelRuntimeAdapter, ModelInferenceRequest, RuntimeInferenceResult } from "./modelRuntimeAdapter";

// Minimal IPC surface consumed by this adapter (injectable for hermetic tests).
export interface OllamaInferenceApi {
  ollamaInfer(payload: { requestId: string; model: string; prompt: string }): Promise<OllamaInferenceResult>;
  cancelOllamaInfer(requestId: string): Promise<{ ok: boolean }>;
}

function defaultApi(): OllamaInferenceApi | null {
  if (typeof window === "undefined") return null;
  const api = window.archiveMaster;
  if (api && typeof api.ollamaInfer === "function" && typeof api.cancelOllamaInfer === "function") {
    return {
      ollamaInfer: (payload) => api.ollamaInfer(payload),
      cancelOllamaInfer: (requestId) => api.cancelOllamaInfer(requestId),
    };
  }
  return null;
}

function makeRequestId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

export class OllamaAdapter implements ModelRuntimeAdapter {
  constructor(private readonly api: OllamaInferenceApi | null = defaultApi()) {}

  async infer(request: ModelInferenceRequest, signal?: AbortSignal): Promise<RuntimeInferenceResult> {
    if (signal?.aborted) throw new AnalysisCancelledError();

    const api = this.api;
    if (!api) return { ok: false, text: null, error: "Desktop Ollama APIs unavailable." };

    const model = typeof request.model === "string" ? request.model.trim() : "";
    const prompt = typeof request.prompt === "string" ? request.prompt : "";
    if (!model) return { ok: false, text: null, error: "No model specified." };
    if (!prompt) return { ok: false, text: null, error: "Empty prompt." };

    const requestId = makeRequestId();

    return new Promise<RuntimeInferenceResult>((resolve, reject) => {
      let settled = false;
      const onAbort = () => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener("abort", onAbort);
        try { void api.cancelOllamaInfer(requestId); } catch { /* ignore */ }
        reject(new AnalysisCancelledError());
      };

      signal?.addEventListener("abort", onAbort, { once: true });

      api.ollamaInfer({ requestId, model, prompt })
        .then((res) => {
          if (settled) return;
          settled = true;
          signal?.removeEventListener("abort", onAbort);
          resolve(res);
        })
        .catch((err) => {
          if (settled) return;
          settled = true;
          signal?.removeEventListener("abort", onAbort);
          reject(err instanceof Error ? err : new Error(String(err)));
        });
    });
  }
}
