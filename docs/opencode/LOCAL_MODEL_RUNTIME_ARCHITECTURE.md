# ArchiveMaster — Local Model Runtime Architecture

**Document:** LOCAL_MODEL_RUNTIME_ARCHITECTURE.md
**Status:** DESIGNED (10.8) — audit + provider design only, no runtime installed; RUNTIME DETECTION IMPLEMENTED (10.9.1); MODEL DISCOVERY + CAPABILITY MAPPING IMPLEMENTED (10.9.2); CAPABILITY VALIDATION IMPLEMENTED (10.9.3); LOCAL MODEL PROVIDER IMPLEMENTED (10.9.4); INFERENCE SAFETY / LIMITS IMPLEMENTED (10.9.5); MODEL-BACKED FILE ANALYSIS IMPLEMENTED (10.9.6); MODEL-BACKED DUPLICATE ANALYSIS IMPLEMENTED (10.9.7); MODEL-BACKED COMPARISON ANALYSIS IMPLEMENTED (10.9.8); HARDENED (10.9.9)
**Canonical For:** Future local AI model integration
**Last Verified:** 2026-08-13
**Related Source Files:**
- `src/app/localIntelligence/types.ts` — `ProviderKind` already includes `"local-model"`
- `src/app/localIntelligence/provider.ts` — `LocalIntelligenceProvider` interface
- `src/app/localIntelligence/registry.ts` — `ProviderRegistry`
- `src/app/localIntelligence/service.ts` — `LocalIntelligenceService` facade
- `src/app/localIntelligence/deterministicProvider.ts` — deterministic fallback provider

---

## 1. Purpose

Define, safely and with technical justification, how a real local AI model will be
integrated through the existing `LocalIntelligenceProvider` architecture — without
installing any runtime in this milestone and without coupling the application to a
specific runtime. ArchiveMaster must remain fully functional with no model installed.

## 2. Current State

- `LocalIntelligenceProvider`, `ProviderRegistry`, `LocalIntelligenceService`,
  `DeterministicLocalProvider` are implemented and verified (10.0–10.6).
- `ProviderKind` already declares `"deterministic" | "local-model"` — the
  `local-model` slot is reserved but unused.
- No runtime, model, or model-specific dependency exists in `package.json` or source.
- The deterministic provider is the active fallback and always available.
- **Runtime detection (10.9.1)** is implemented: `electron/ollamaDetection.cjs`
  probes `/api/version` + `/api/tags` on localhost:11434 (non-invasive, no install/
  download/inference) and is exposed via `ollama:detect` IPC (`detectOllama()`).
- **Model discovery + capability mapping (10.9.2)** is implemented:
  `electron/ollamaModels.cjs` discovers models (`GET /api/tags` + `POST /api/show`,
  metadata only), normalizes `LocalModelInfo`, and maps `LocalModelCapabilities`
  conservatively (`verified | unsupported | unknown`, explicit runtime metadata only
  — no name-based inference). An informational, query-only `LocalModelRegistry` is
  included. Exposed via `ollama:model-discovery` IPC (`discoverOllamaModels()`).
  No inference, no downloads, no automatic model selection.
- **Capability validation (10.9.3)** is implemented:
  `src/app/localIntelligence/capabilityValidation.ts` — a pure, deterministic trust
  boundary between discovery and the future provider. Maps `CapabilityStatus`
  (`verified`/`unsupported`/`unknown`) to `CapabilityValidationStatus`
  (`validated`/`rejected`/`unknown`) with a conservative `safeForInference`, a
  model-level `LocalModelValidation` (`validated`/`partial`/`unknown`/`rejected`),
  and registry-style queries. No runtime access, no IPC, no inference.
- **Local Model Provider (10.9.4)** is implemented: `localModelProvider.ts`
  (`kind: "local-model"`) + `ModelRuntimeAdapter` (`ollamaAdapter.ts`) +
  `electron/ollamaInference.cjs` + `ollama:infer`/`ollama:infer:cancel` IPC. Explicit
  availability (derived from detection→discovery→validation), deterministic model
  selection, first capability `comparison-analysis` (text), response validation,
  cooperative cancellation, bounded timeout. Strictly advisory; the deterministic
  provider remains the fallback. No inference is executed without a validated model;
  no cloud, no downloads, no automatic model selection.
- **Inference Safety / Limits (10.9.5)** is implemented: `InferenceSafetyGate`
  (`src/app/localIntelligence/inferenceSafety.ts`) enforces input/output limits
  (rejection, never silent truncation), a deterministic timeout policy (renderer
  budget 15s; main-process backstop 30s), cooperative cancellation, bounded
  concurrency (`maxConcurrent` 2), and deterministic failure classification.
- **Model-backed File Analysis (10.9.6)** is implemented: the first user-facing
  capability (`model-file-analysis`) interprets deterministic `FileAnalysisResult`
  evidence (pure projection `modelFileAnalysis.ts`) through the provider + safety
  gate, returning an advisory `ModelFileAnalysisResult` with deterministic evidence
  preserved and `confidence: null`. Surfaced in `LocalIntelligencePanel` with a
  graceful fallback to deterministic analysis.
- **Model-backed Duplicate Analysis (10.9.7)** is implemented: the second
  user-facing capability (`model-duplicate-analysis`) explains an authoritative
  `DuplicateGroup` (pure projection `modelDuplicateAnalysis.ts`) through the
  provider + safety gate. Duplicate Detection stays authoritative; the model never
  decides duplicates, never recalculates similarity, and its `recommendation` is
  always `null` (no model Keep/Delete decisions).
- **Model-backed Comparison Analysis (10.9.8)** is implemented: the third
  user-facing capability (`model-comparison-analysis`) explains authoritative
  `ComparisonEvidence` (pure projection `modelComparisonAnalysis.ts`) through the
  provider + safety gate. The comparison engines stay authoritative; the model never
  recomputes the comparison and never produces Keep/Delete decisions
  (`recommendation` always `null`); no raw filesystem paths or media are sent to the
  model.
- The `ModelRuntimeAdapter`/`LocalModelProvider` are implemented behind the safety
  layer; future milestones (10.9.9+) add hardening and the final intelligence
  baseline.
- **Hardening (10.9.9)** — the complete chain was audited and consolidated: acyclic
  architecture, provider/capability integrity, mandatory safety gate, deterministic
  timeout/cancellation/concurrency, strict input/output limits (reject, never
  truncate), streaming response cap in the main process, shared evidence computation
  (no duplicate reads), and the deterministic fallback matrix verified. No new
  capability; the application remains fully functional without Ollama.

## 3. Runtime Candidates

- **Ollama** — local LLM runtime; background process exposing a local HTTP API on
  `localhost:11434`; built-in model management (`pull`/`list`); GGUF models; CPU +
  GPU (CUDA/Metal); text + vision models; OpenAI-compatible chat API; JSON output mode.
- **ONNX Runtime (`onnxruntime-node`)** — in-process native inference library;
  loads `.onnx` models directly; no server/process; CPU + DirectML/CUDA/EPs; models
  must be pre-exported to ONNX.
- **llama.cpp (`node-llama-cpp`)** — in-process GGUF inference; native binary;
  strong CPU/GPU (Metal/CUDA); no built-in model registry.
- **WebLLM** — renderer/WebGPU based; runs in the (sandboxed) renderer.
- **Transformers.js** — JS/WASM + ONNX under the hood; downloads from HuggingFace.

## 4. Runtime Comparison

| Criterion | Ollama | ONNX Runtime | llama.cpp | WebLLM | Transformers.js |
|-----------|--------|--------------|-----------|--------|-----------------|
| Desktop / Electron | ✅ external process | ⚠️ native binding | ⚠️ native binary | ⚠️ renderer | ⚠️ heavy |
| Windows / macOS / Linux | ✅ | ✅ | ✅ | ⚠️ WebGPU | ✅ |
| Offline | ✅ (after pull) | ✅ | ✅ | ✅ | ❌ (downloads) |
| Model management | ✅ built-in | ❌ manual | ❌ manual | ⚠️ | ❌ |
| Model discovery | ✅ `list`/`tags` | ❌ | ❌ | ❌ | ❌ |
| CPU inference | ✅ | ✅ | ✅ | ⚠️ | ✅ |
| GPU acceleration | ✅ CUDA/Metal | ✅ (EPs) | ✅ | ✅ WebGPU | ❌ |
| Local HTTP/API dependency | ✅ (localhost) | ❌ in-process | ❌ in-process | ❌ | ❌ |
| Process isolation | ✅ | n/a | n/a | n/a | n/a |
| Structured output | ✅ JSON mode | manual | manual | manual | manual |
| Multimodal (vision) | ✅ vision models | ⚠️ manual | ⚠️ | ⚠️ | ⚠️ |
| Cancellation | ✅ HTTP abort | ✅ (in-process) | ✅ | ✅ | ✅ |
| Streaming | ✅ | — | — | — | — |
| Packaging complexity | low (external dep) | high (native) | high (native) | n/a | high |
| User installation | required | optional | optional | none | none |
| License | MIT (client) | MIT | MIT | Apache-2.0 | Apache-2.0 |

> Note: GPU/acceleration specifics marked ⚠️ or "REQUIRES VERIFICATION" where not
> confirmable from the local environment (no runtime installed here).

## 5. Recommended Runtime

**RECOMMENDED RUNTIME: Ollama.**

**WHY:**
- **Process isolation + local HTTP** maps directly to ArchiveMaster's security model:
  the main process is the only component that talks to Ollama (localhost); the
  renderer never touches the runtime, model paths, or endpoints.
- **Built-in model management** (`pull`/`list`/`tags`) satisfies the "runtime →
  models discovered → compatible model selected → provider available" lifecycle
  without building a model registry ourselves.
- **Cross-platform** (Windows/macOS/Linux), **offline** after download, **CPU-first
  with optional GPU** (CUDA/Metal) — no code change to switch.
- **JSON-mode structured output + streaming + HTTP abort** satisfy the response-
  validation and cancellation requirements.
- **Vision models** enable the future image-analysis capability without a second
  runtime.
- **Distribution**: Ollama stays a user-installed dependency (like a local database),
  keeping ArchiveMaster's package lean. `Runtime unavailable → deterministic fallback`
  keeps the app fully functional.

## 6. Rejected Alternatives

- **ONNX Runtime** — in-process and lean, but no model registry, ONNX model
  availability is weaker for text/vision LLMs, and the native binding complicates
  Electron packaging. REJECTED for the first provider (future adapter candidate).
- **llama.cpp** — excellent performance, but native-binary packaging and no model
  management increase integration risk. DEFERRED.
- **WebLLM** — runs in the sandboxed renderer (memory/GPU constraints, WebGPU
  variability). REJECTED for the desktop main-process model.
- **Transformers.js** — in-process but heavy and downloads models from the network,
  conflicting with the offline/local-first principle. DEFERRED.

## 7. Provider Architecture

`LocalModelProvider` implements the existing `LocalIntelligenceProvider`:

```
ArchiveMaster → LocalIntelligenceService → ProviderRegistry
    ├── DeterministicLocalProvider   (ACTIVE, fallback)
    └── LocalModelProvider           (DESIGNED)
             └── ModelRuntimeAdapter (Ollama / ONNX / …)
```

`LocalModelProvider` exposes the same `{ info, analyze(request, signal) }` contract.
`info.kind = "local-model"`. It must report availability separately from the model
state (see §10) and never expose runtime-specific details to the UI.

## 8. Runtime Adapter Architecture

A thin `ModelRuntimeAdapter` hides runtime specifics:

```
LocalModelProvider → ModelRuntimeAdapter → local runtime (Ollama / ONNX)
```

Adapter responsibilities (pure interface, no React/Electron in the contract):
- `checkAvailability(): Promise<RuntimeAvailability>`
- `listModels(): Promise<ModelInfo[]>`
- `getModelInfo(id): Promise<ModelInfo | null>`
- `infer(request, signal): Promise<RuntimeInferenceResult>` (validated upstream)
- errors (runtime down / model missing / malformed response)

## 9. Model Lifecycle

```
Runtime detected (installed | not-installed | unknown)
      ↓
Models discovered (installed models + compatibility metadata)
      ↓
Compatible model selected (text / vision, size, quantization)
      ↓
Provider available (runtime ready + compatible model ready)
```

The system must distinguish: runtime installed vs not, model installed vs not,
compatible vs incompatible model, model loading vs ready. It must not assume a
single model.

## 10. Availability States

| Level | States |
|-------|--------|
| Runtime | `installed` · `not-installed` · `unknown` |
| Model | `installed` · `not-installed` · `loading` · `ready` · `incompatible` · `unknown` |
| Provider | `available` (runtime + compatible model + ready) · `unavailable` (with reason) |

"Provider unavailable" ≠ "model unavailable" — these are distinct and must be
reported separately (e.g. "Local model runtime not installed" vs "No compatible
model installed").

## 11. Security Model

- Renderer stays sandboxed (`contextIsolation: true`, `nodeIntegration: false`,
  `sandbox: true`). The renderer never talks to the runtime.
- The main process is the only component that calls the runtime (Ollama localhost
  API), behind the `ModelRuntimeAdapter`.
- No `file://`, no new arbitrary IPC, no network beyond `localhost`, no environment
  credentials, no telemetry.
- The runtime never receives arbitrary filesystem paths or full file contents — only
  the minimum necessary data (metadata, bounded text excerpts, comparison evidence,
  image-derived signals).
- **Prohibitions** (unchanged from 10.x): the provider cannot delete/rename/move/
  copy/overwrite/trash files; cannot mutate `DuplicateGroup`, `selectedPaths`, or
  Keep/Delete decisions; cannot upload content, send telemetry, call cloud AI, or
  auto-download models.

## 12. Privacy Model

No cloud, no external API, no telemetry, no analytics, no automatic model download,
no external upload. The local runtime may receive only: metadata, bounded text
excerpts, comparison evidence, and image-derived signals. It must NOT receive GPS
coordinates (availability only), full file contents, or paths, unless an explicit
future capability justifies it.

## 13. Cancellation

`AbortController` propagates end-to-end: UI → `LocalIntelligenceService` →
`LocalModelProvider` → `ModelRuntimeAdapter` → runtime request (HTTP abort for
Ollama). Defined behavior for: abort before/during inference, runtime timeout,
runtime/model unavailable, process failure, malformed response. No polling,
`setInterval`, `requestAnimationFrame`, or infinite retries.

## 14. Timeout Policy

Documented (constant/config, future-configurable) timeouts:
- startup timeout (runtime readiness probe)
- model-loading timeout
- inference timeout (per request)

A local analysis must never hang indefinitely.

## 15. Response Validation

```
Runtime response → Provider parser → validated structured result → AnalysisResult → UI
```

The raw model output is parsed and validated against a schema (type, required
fields, `recommendedPath`/`confidence`/`explanation`/`warnings`). The model's raw
text is never passed to the UI unvalidated.

## 16. Hallucination Safety

The model is advisory only: `model recommendation ≠ decision`, `model confidence ≠
truth`, `model explanation ≠ filesystem fact`. The model must not assert facts not
present in the provided evidence ("safe to delete", "duplicate", "identical",
"corrupt", "important"). Duplicate Detection remains the authority for duplicates;
comparison engines remain authoritative for comparison results.

## 17. Deterministic Fallback

No model installed → `LocalModelProvider.available = false` → the
`DeterministicLocalProvider` handles the request → the application continues
normally. The UI distinguishes **"Not available"** from **"Error"** (no alarming
errors when AI simply isn't installed).

## 18. First Model Capability

**Recommended first capability: `comparison-analysis` (text) explanation enhancement.**

The model receives the existing deterministic `ComparisonEvidence` (diff stats +
bounded text excerpts) and produces a **richer, still-advisory, evidence-grounded
explanation** with an optional numeric confidence. The deterministic provider remains
the authoritative fallback and the diff/Keep-Delete logic is untouched. This
complements (never replaces) the deterministic layer, has low hallucination risk
(bounded input, no decision authority), and exercises the full provider/adapter
pipeline before adding recommendation or vision capabilities.

Deferred model capabilities: `duplicate-analysis` explanation enhancement,
image-analysis (vision), and (later) any recommendation reasoning — all behind the
same adapter.

## 19. Future Implementation Plan

1. ~~`ModelRuntimeAdapter` interface + Ollama adapter (main-process, localhost).~~
   → **Implemented 10.9.1–10.9.4**: runtime detection, model discovery + capability
   mapping, capability validation, and the local-model provider boundary
   (`LocalModelProvider` + `ModelRuntimeAdapter`/`OllamaAdapter` +
   `electron/ollamaInference.cjs` + `ollama:detect` / `ollama:model-discovery` /
   `ollama:infer` IPC).
2. ~~`LocalModelProvider` (implements `LocalIntelligenceProvider`, `kind: "local-model"`)
   with runtime/model availability state machine.~~ → **Implemented (10.9.4).**
3. ~~Response validation/parser + timeout/cancellation wiring.~~ → **Implemented (10.9.4).**
4. ~~Register the provider (available=false when runtime absent) — app unchanged.~~ →
   **Implemented (10.9.4)** — registered alongside deterministic in `createDefaultService()`.
5. Wire the first `comparison-analysis` (text) model capability with deterministic
   fallback. → **Partially implemented (10.9.4)** — the provider implements the
   capability; end-user auto-preference wiring is deferred to a later milestone.

## 20. Explicit Non-Goals

No Ollama/ONNX/llama.cpp installation; no model download; no models in the repo; no
local server startup; no chatbot; no RAG; no embeddings; no vector DB; no cloud
provider; no autonomous agent; no automatic delete/rename/organisation; no AI-driven
file mutation. This milestone is audit + design only.
