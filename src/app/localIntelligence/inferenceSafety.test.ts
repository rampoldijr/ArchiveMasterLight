// Tests for InferenceSafetyGate — input/output limits, timeout, cancellation,
// concurrency, request/response validation, and error classification.
// Hermetic: mocked inner adapter. No Ollama, no HTTP.

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { InferenceSafetyGate, InferenceError, DEFAULT_INFERENCE_LIMITS } from "./inferenceSafety";
import type { InferenceLimits } from "./inferenceSafety";
import { AnalysisCancelledError } from "./types";
import type { ModelRuntimeAdapter, ModelInferenceRequest, RuntimeInferenceResult } from "./modelRuntimeAdapter";

class MockInner implements ModelRuntimeAdapter {
  result: RuntimeInferenceResult = { ok: true, text: "hello" };
  delayMs = 0;
  aborted = false;
  calls: ModelInferenceRequest[] = [];

  async infer(request: ModelInferenceRequest, signal?: AbortSignal): Promise<RuntimeInferenceResult> {
    this.calls.push(request);
    if (signal?.aborted) throw new AnalysisCancelledError();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve(this.result);
      }, this.delayMs);
      const onAbort = () => {
        clearTimeout(timer);
        this.aborted = true;
        reject(new AnalysisCancelledError());
      };
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }
}

function gate(inner: ModelRuntimeAdapter, limits: Partial<InferenceLimits> = {}): InferenceSafetyGate {
  return new InferenceSafetyGate(inner, { ...DEFAULT_INFERENCE_LIMITS, ...limits });
}

function req(overrides: Partial<ModelInferenceRequest> = {}): ModelInferenceRequest {
  return { model: "m", capability: "text", prompt: "prompt", ...overrides };
}

function codeOf(err: unknown): string | undefined {
  return err instanceof InferenceError ? err.code : undefined;
}

describe("InferenceSafetyGate — input limits", () => {
  it("passes a valid request through unchanged", async () => {
    const inner = new MockInner();
    const g = gate(inner);
    const r = await g.infer(req());
    expect(r.ok).toBe(true);
    expect(inner.calls[0].prompt).toBe("prompt");
  });

  it("rejects an empty prompt", async () => {
    const g = gate(new MockInner());
    await expect(g.infer(req({ prompt: "" }))).rejects.toSatisfy((e: unknown) => codeOf(e) === "invalid-request");
  });

  it("rejects a non-string prompt", async () => {
    const g = gate(new MockInner());
    await expect(g.infer(req({ prompt: undefined as unknown as string }))).rejects.toSatisfy((e: unknown) => codeOf(e) === "invalid-request");
  });

  it("accepts a prompt exactly at the char limit without truncation", async () => {
    const inner = new MockInner();
    const g = gate(inner, { maxPromptChars: 6 });
    const p = "abcdef";
    const r = await g.infer(req({ prompt: p }));
    expect(r.ok).toBe(true);
    expect(inner.calls[0].prompt).toBe(p); // unchanged, not truncated
  });

  it("rejects a prompt one char over the limit (no silent truncation)", async () => {
    const inner = new MockInner();
    const g = gate(inner, { maxPromptChars: 6 });
    await expect(g.infer(req({ prompt: "abcdefg" }))).rejects.toSatisfy((e: unknown) => codeOf(e) === "input-too-large");
    expect(inner.calls.length).toBe(0); // rejected before reaching the runtime
  });

  it("rejects a prompt over the byte limit", async () => {
    const inner = new MockInner();
    const g = gate(inner, { maxPromptBytes: 4 }); // "ééé" is 6 bytes UTF-8
    await expect(g.infer(req({ prompt: "ééé" }))).rejects.toSatisfy((e: unknown) => codeOf(e) === "input-too-large");
  });
});

describe("InferenceSafetyGate — output limits", () => {
  it("accepts a valid response", async () => {
    const g = gate(new MockInner());
    expect(await g.infer(req())).toEqual({ ok: true, text: "hello", error: undefined });
  });

  it("accepts a response exactly at the output limit", async () => {
    const inner = new MockInner();
    inner.result = { ok: true, text: "abcd" };
    const g = gate(inner, { maxOutputChars: 4 });
    const r = await g.infer(req());
    expect(r.text).toBe("abcd");
  });

  it("rejects a response one char over the limit (no silent truncation)", async () => {
    const inner = new MockInner();
    inner.result = { ok: true, text: "abcde" };
    const g = gate(inner, { maxOutputChars: 4 });
    await expect(g.infer(req())).rejects.toSatisfy((e: unknown) => codeOf(e) === "output-too-large");
  });

  it("rejects an empty response", async () => {
    const inner = new MockInner();
    inner.result = { ok: true, text: "   " };
    const g = gate(inner);
    await expect(g.infer(req())).rejects.toSatisfy((e: unknown) => codeOf(e) === "empty-response");
  });

  it("strips control characters from a valid response", async () => {
    const inner = new MockInner();
    inner.result = { ok: true, text: "he\u0000llo" };
    const g = gate(inner);
    expect((await g.infer(req())).text).toBe("hello");
  });
});

describe("InferenceSafetyGate — timeout", () => {
  it("succeeds before the timeout", async () => {
    const inner = new MockInner();
    inner.delayMs = 1;
    const g = gate(inner, { timeoutMs: 200 });
    expect((await g.infer(req())).ok).toBe(true);
  });

  it("classifies timeout distinctly and releases capacity", async () => {
    const inner = new MockInner();
    inner.delayMs = 500;
    const g = gate(inner, { timeoutMs: 20 });
    await expect(g.infer(req())).rejects.toSatisfy((e: unknown) => codeOf(e) === "timeout");
    expect(inner.aborted).toBe(true); // underlying request was aborted
    // capacity released: a fast follow-up request must succeed
    inner.delayMs = 0;
    expect((await g.infer(req())).ok).toBe(true);
  });
});

describe("InferenceSafetyGate — cancellation", () => {
  it("rejects before request when the signal is already aborted", async () => {
    const g = gate(new MockInner());
    const controller = new AbortController();
    controller.abort();
    await expect(g.infer(req(), controller.signal)).rejects.toBeInstanceOf(AnalysisCancelledError);
  });

  it("cancels during the request and propagates AnalysisCancelledError", async () => {
    const inner = new MockInner();
    inner.delayMs = 500;
    const g = gate(inner);
    const controller = new AbortController();
    const pending = g.infer(req(), controller.signal);
    await new Promise((r) => setTimeout(r, 5));
    controller.abort();
    await expect(pending).rejects.toBeInstanceOf(AnalysisCancelledError);
    expect(inner.aborted).toBe(true);
  });

  it("does not cancel after the request completed", async () => {
    const inner = new MockInner();
    const g = gate(inner);
    const controller = new AbortController();
    const r = await g.infer(req(), controller.signal);
    expect(r.ok).toBe(true);
    controller.abort();
    expect(inner.aborted).toBe(false);
  });
});

describe("InferenceSafetyGate — concurrency", () => {
  it("allows up to maxConcurrent and rejects excess deterministically", async () => {
    const inner = new MockInner();
    inner.delayMs = 50;
    const g = gate(inner, { maxConcurrent: 1 });

    const first = g.infer(req());
    await new Promise((r) => setTimeout(r, 5));
    await expect(g.infer(req())).rejects.toSatisfy((e: unknown) => codeOf(e) === "concurrency-limit");

    await first; // completes and releases capacity
    expect((await g.infer(req())).ok).toBe(true);
  });

  it("releases capacity after failure", async () => {
    const inner = new MockInner();
    inner.result = { ok: false, text: null, error: "boom" };
    const g = gate(inner, { maxConcurrent: 1 });
    await expect(g.infer(req())).rejects.toSatisfy((e: unknown) => codeOf(e) === "runtime-error");
    inner.result = { ok: true, text: "ok" };
    expect((await g.infer(req())).ok).toBe(true);
  });
});

describe("InferenceSafetyGate — request/response validation", () => {
  it("rejects an empty model", async () => {
    const g = gate(new MockInner());
    await expect(g.infer(req({ model: "  " }))).rejects.toSatisfy((e: unknown) => codeOf(e) === "invalid-model");
  });

  it("rejects an unknown capability", async () => {
    const g = gate(new MockInner());
    await expect(g.infer(req({ capability: "bogus" as never }))).rejects.toSatisfy((e: unknown) => codeOf(e) === "capability-unavailable");
  });

  it("maps inner runtime error strings to controlled codes", async () => {
    const cases: Array<[string, string]> = [
      ["model-not-found", "invalid-model"],
      ["malformed-response", "malformed-response"],
      ["empty-response", "empty-response"],
      ["ETIMEDOUT", "timeout"],
      ["ECONNREFUSED", "runtime-error"],
    ];
    for (const [innerError, expectedCode] of cases) {
      const inner = new MockInner();
      inner.result = { ok: false, text: null, error: innerError };
      const g = gate(inner);
      await expect(g.infer(req())).rejects.toSatisfy((e: unknown) => codeOf(e) === expectedCode);
    }
  });
});

describe("InferenceSafetyGate — determinism & serialization", () => {
  it("produces identical results for identical inputs", async () => {
    const a = new MockInner();
    const b = new MockInner();
    const ra = await gate(a).infer(req());
    const rb = await gate(b).infer(req());
    expect(ra).toEqual(rb);
  });

  it("errors are serializable with a deterministic code", () => {
    const err = new InferenceError("output-too-large", "too large");
    const round = JSON.parse(JSON.stringify({ code: err.code, message: err.message }));
    expect(round).toEqual({ code: "output-too-large", message: "too large" });
  });
});

describe("InferenceSafetyGate — safety (no mutation path)", () => {
  it("contains no file-mutation operations in its source", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const src = readFileSync(join(here, "inferenceSafety.ts"), "utf8");
    for (const token of ["deleteItems", "trashItem", "unlink", "rmSync", "renameSync", "moveSync", "copyFile", "writeFile", "rmdir"]) {
      expect(src.includes(token)).toBe(false);
    }
  });
});
