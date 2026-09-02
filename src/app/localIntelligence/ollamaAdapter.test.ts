// Tests for OllamaAdapter — IPC-backed ModelRuntimeAdapter (renderer side).
// Hermetic: injected fake IPC API + AbortController. No Electron, no Ollama.

import { describe, it, expect } from "vitest";
import { OllamaAdapter } from "./ollamaAdapter";
import type { OllamaInferenceApi } from "./ollamaAdapter";
import { AnalysisCancelledError } from "./types";

function fakeApi() {
  const calls: Array<{ requestId: string; model: string; prompt: string }> = [];
  let response: OllamaInferenceResult = { ok: true, text: "hi" };
  const cancelCalled: string[] = [];
  const api: OllamaInferenceApi = {
    ollamaInfer: (payload) => {
      calls.push(payload);
      return Promise.resolve(response);
    },
    cancelOllamaInfer: (requestId) => {
      cancelCalled.push(requestId);
      return Promise.resolve({ ok: true });
    },
  };
  return { api, calls, cancelCalled, setResponse: (r: OllamaInferenceResult) => { response = r; } };
}

describe("OllamaAdapter — infer", () => {
  it("returns a successful inference result", async () => {
    const f = fakeApi();
    const adapter = new OllamaAdapter(f.api);
    const r = await adapter.infer({ model: "m", capability: "text", prompt: "p" });
    expect(r).toEqual({ ok: true, text: "hi" });
    expect(f.calls.length).toBe(1);
    expect(f.calls[0].model).toBe("m");
  });

  it("returns a controlled error when no API is available", async () => {
    const adapter = new OllamaAdapter(null);
    const r = await adapter.infer({ model: "m", capability: "text", prompt: "p" });
    expect(r.ok).toBe(false);
    expect(r.error).toBeTruthy();
  });

  it("rejects an empty model", async () => {
    const f = fakeApi();
    const adapter = new OllamaAdapter(f.api);
    const r = await adapter.infer({ model: "  ", capability: "text", prompt: "p" });
    expect(r.ok).toBe(false);
    expect(r.error).toBe("No model specified.");
    expect(f.calls.length).toBe(0);
  });

  it("rejects an empty prompt", async () => {
    const f = fakeApi();
    const adapter = new OllamaAdapter(f.api);
    const r = await adapter.infer({ model: "m", capability: "text", prompt: "" });
    expect(r.ok).toBe(false);
    expect(r.error).toBe("Empty prompt.");
    expect(f.calls.length).toBe(0);
  });

  it("propagates a runtime failure result", async () => {
    const f = fakeApi();
    f.setResponse({ ok: false, text: null, error: "model-not-found" });
    const adapter = new OllamaAdapter(f.api);
    const r = await adapter.infer({ model: "m", capability: "text", prompt: "p" });
    expect(r.ok).toBe(false);
    expect(r.error).toBe("model-not-found");
  });

  it("cancels cooperatively and calls the main-process cancel", async () => {
    let resolveInfer: (r: OllamaInferenceResult) => void = () => {};
    const cancelCalled: string[] = [];
    const api: OllamaInferenceApi = {
      ollamaInfer: () => new Promise((r) => { resolveInfer = r; }),
      cancelOllamaInfer: (requestId) => { cancelCalled.push(requestId); return Promise.resolve({ ok: true }); },
    };
    const adapter = new OllamaAdapter(api);
    const controller = new AbortController();
    const pending = adapter.infer({ model: "m", capability: "text", prompt: "p" }, controller.signal);
    await new Promise((r) => setTimeout(r, 5));
    controller.abort();
    await expect(pending).rejects.toBeInstanceOf(AnalysisCancelledError);
    expect(cancelCalled.length).toBe(1);
    resolveInfer({ ok: true, text: "late" }); // resolves after cancellation; must not throw
  });

  it("throws AnalysisCancelledError when already aborted", async () => {
    const f = fakeApi();
    const adapter = new OllamaAdapter(f.api);
    const controller = new AbortController();
    controller.abort();
    await expect(adapter.infer({ model: "m", capability: "text", prompt: "p" }, controller.signal)).rejects.toBeInstanceOf(AnalysisCancelledError);
    expect(f.calls.length).toBe(0);
  });

  it("does not call cancel after the request already resolved", async () => {
    const f = fakeApi();
    const adapter = new OllamaAdapter(f.api);
    const controller = new AbortController();
    const r = await adapter.infer({ model: "m", capability: "text", prompt: "p" }, controller.signal);
    expect(r.ok).toBe(true);
    controller.abort();
    expect(f.cancelCalled.length).toBe(0);
  });
});
