# ArchiveMaster — Local Intelligence Architecture

**Document:** LOCAL_INTELLIGENCE_ARCHITECTURE.md
**Status:** FOUNDATION IMPLEMENTED (10) + LOCAL FILE ANALYSIS (10.3) + DUPLICATE ANALYSIS (10.4) + COMPARISON ANALYSIS (10.5) + USER-FACING RECOMMENDATIONS (10.6) + RUNTIME DETECTION (10.9.1) + MODEL DISCOVERY (10.9.2) + CAPABILITY VALIDATION (10.9.3) + LOCAL MODEL PROVIDER (10.9.4) + INFERENCE SAFETY / LIMITS (10.9.5) + MODEL-BACKED FILE ANALYSIS (10.9.6) + MODEL-BACKED DUPLICATE ANALYSIS (10.9.7) + MODEL-BACKED COMPARISON ANALYSIS (10.9.8) + HARDENED (10.9.9)
**Canonical For:** Local/on-device intelligence subsystem
**Last Verified:** 2026-08-13
**Related Source Files:**
- `src/app/localIntelligence/types.ts` — domain types + analysis contracts
- `src/app/localIntelligence/provider.ts` — `LocalIntelligenceProvider` interface
- `src/app/localIntelligence/deterministicProvider.ts` — deterministic local provider
- `src/app/localIntelligence/ranking.ts` — deterministic duplicate ranking + explanation (10.4)
- `src/app/localIntelligence/comparisonAnalysis.ts` — comparison evidence + explanation (10.5) + recommendation-relation classifier (10.6)
- `src/app/localIntelligence/registry.ts` — provider registry/resolver
- `src/app/localIntelligence/service.ts` — `LocalIntelligenceService` facade
- `src/app/localIntelligence/index.ts` — public exports + `createDefaultService()`
- `src/app/localIntelligence/LocalIntelligencePanel.tsx` — advisory UI (duplicate + file analysis)
- `src/app/components/ComparisonWorkspace.tsx` — UI integration point (advisory hint)
- `src/app/fileAnalysis/types.ts` — file-analysis contracts (10.3)
- `src/app/fileAnalysis/engine.ts` — `FileAnalyzer` + pure signal extraction (10.3)
- `src/app/fileAnalysis/index.ts` — exports + `createDefaultAnalyzer()` (10.3)

---

## 1. Overview

Local Intelligence is a local-first, privacy-preserving, advisory analysis layer.
It produces recommendations and explanations but **never** performs file operations.
The user remains the sole authority over file decisions.

## 2. Architecture

```
Application (ComparisonWorkspace / future callers)
    ↓
LocalIntelligenceService (facade: discovery, availability, analyze)
    ↓
ProviderRegistry (resolver by capability)
    ↓
LocalIntelligenceProvider (interface)
    ↓
DeterministicLocalProvider (today)  ·  future: Ollama / ONNX / local model
```

The rest of the application depends only on `LocalIntelligenceService` — never on
a concrete provider. New providers can be added without touching the UI or core
application.

## 3. Provider Contract

```ts
interface LocalIntelligenceProvider {
  readonly info: ProviderInfo;      // id, name, kind ("deterministic" | "local-model"),
                                     // capabilities, available, unavailableReason
  analyze(request: AnalysisRequest, signal?: AbortSignal): Promise<AnalysisResult>;
}
```

`ProviderInfo.capabilities` is a list of `AnalysisType`s the provider supports.
Availability is explicit (`available` / `unavailableReason`), never inferred.

## 4. Analysis Contract

```ts
interface AnalysisRequest { type: AnalysisType; subject: FileProfile[]; }
interface AnalysisResult {
  ok; type; provider; providerKind; timestamp;
  confidence: number | null;   // null = not applicable (never fabricated)
  explanation: string | null;  // concise user-facing summary
  result: unknown;             // structured provider-specific payload
  warnings: string[]; error?: string;
}
```

`FileProfile` is a read-only projection of existing metadata (path, name, size,
fileType, extension, width, height, modifiedAt). Local Intelligence consumes
existing services (`getFileMetadata`) and never reads the filesystem directly.

## 5. Deterministic Provider (implemented)

`DeterministicLocalProvider` exposes one honest capability: `file-recommendation`.
It ranks files by image resolution (pixels), falling back to file size, and
returns a recommended keep path + ranking + criteria. It is explicitly labelled
"deterministic" (not AI) and reports `confidence: null` (no probabilistic
confidence). Deterministic, reproducible, unit-tested.

## 5a. Local File Analysis (10.3)

`src/app/fileAnalysis/` is a dedicated, read-only analysis layer that extracts
deterministic, structured, local signals from files. It is the single evidence
source future providers consume.

```
File → FileAnalysis → FileAnalysisResult (signals) → LocalIntelligenceService → Provider → AnalysisResult
```

**File Analysis ≠ Local Intelligence:**
- File Analysis = deterministic, structured, local evidence/signals (no reasoning)
- Local Intelligence = provider-driven analysis, explanation, recommendation

Contracts: `FileAnalysisRequest`, `FileAnalysisResult`, `FileAnalysisSignals` with
per-category sub-signals — `FileMetadataSignals`, `ImageAnalysisSignals`,
`TextAnalysisSignals`, `VideoAnalysisSignals`, `PdfAnalysisSignals`.

- General signals: name, extension, fileType, size, modifiedAt, createdAt, kind,
  isRegularFile, metadataAvailable.
- Image signals: width, height, pixelCount, megapixels, aspectRatio, orientation
  (landscape/portrait/square/unknown), format, colourSpace, bitDepth, hasAlpha,
  EXIF (date/camera/lens/ISO/exposure/aperture/focal/flash), `gpsAvailable`
  (availability only — never coordinates).
- Text signals (bounded by the existing 512 KB `readTextFile` IPC): lineCount,
  characterCount, byteLength (UTF-8), empty, hasTrailingNewline, average/max line
  length, blank/non-empty line counts. CRLF/LF normalized in memory.
- Video/PDF signals: only what the current architecture provides (extension/size/
  modified via general signals); duration/codec/pageCount/author are `null`
  (never fabricated) with a warning.

The analyzer (`FileAnalyzer`) is injected with a `FileAnalysisDataSource` (wired to
`window.archiveMaster.getFileMetadata`/`readTextFile`), supports `AbortSignal`
cooperative cancellation, sequential bounded multi-file analysis, and returns
controlled `ok:false` results for missing files/directories. Deterministic and
unit-tested; the deterministic provider consumes its signals.

## 5b. Duplicate Analysis (10.4)

A dedicated `duplicate-analysis` capability on the deterministic provider consumes an
existing `DuplicateGroup` bridged through File Analysis:

```
Duplicate Detection (authoritative) → DuplicateGroup
        → FileAnalyzer → FileAnalysisResult[]
        → LocalIntelligenceService → Provider → AnalysisResult (explainable)
```

The provider is **read-only and advisory** — it never mutates files, never calls
`deleteItems`/trash/rename/move, never alters the `DuplicateGroup`, and never changes
Keep/Delete decisions. `RECOMMENDED` ≠ `KEEP`; the user remains the sole decision-maker.

Ranking (`ranking.ts`) is deterministic: resolution (pixel count) → file size →
metadata availability → path tie-breaker. The result exposes `{ recommendedPath,
ranking, criteria[], reason }` with `confidence: null` (deterministic). When files are
indistinguishable (e.g. exact duplicates with identical resolution and size), the
recommendation is `null` with an "insufficient local metadata" explanation — nothing
is fabricated. Unsupported categories fall back to generic signals only.

## 5c. Comparison Analysis (10.5)

A `comparison-analysis` capability interprets the deterministic comparison result
(the engines remain authoritative — Local Intelligence only explains facts):

```
ComparisonWorkspace → deterministic renderer (authoritative evidence)
        └── Local Intelligence → Comparison Analysis → explanation / advisory result
```

The evidence contract (`ComparisonEvidence`) is serializable, provider-independent,
and read-only: `{ comparisonType, files[] (name/size/extension/dimensions/pixelCount/
format/duration), text? (diff stats), duplicate? (type/similarity) }`.

Explanations are derived only from actual evidence:
- **text** — reuses the existing `computeDiff` stats ("identical" / "differs by X additions…")
- **image** — pixel count / dimensions / format / size from existing metadata
- **video** — duration when available, otherwise a conservative "insufficient metadata" fallback
- **pdf** — "page-level content analysis is not available locally" (no fabricated page diff)
- **generic** — conservative insufficient-evidence fallback

`confidence: null` (deterministic); a recommendation is returned only when the evidence
supports one ("Recommendation — user decision required", never "delete"). Duplicate
context may be included but similarity is never recalculated and `DuplicateGroup` is
never mutated. The panel uses `comparison-analysis` for non-duplicate comparisons and
`duplicate-analysis` for duplicate groups.

## 5d. User-facing Recommendations (10.6)

The advisory recommendation is surfaced through the existing `LocalIntelligencePanel`
(no new UI surface). Three distinct concepts are kept visually separated:

1. **Duplicate Detection recommendation** — the existing `RECOMMENDED` badge
   (`recommendedIdx`, authoritative, unchanged).
2. **Local Intelligence recommendation** — "Recommendation — user decision required:
   <file>" (advisory, `confidence: null`).
3. **User decision** — `KEEPING` / `MARKED FOR DELETION` / `NO DECISION` (the only
   mutation-capable state).

`classifyRecommendationRelation(detectedPath, intelligencePath)` (in
`comparisonAnalysis.ts`) yields `agreement` / `disagreement` / `only-detection` /
`only-intelligence` / `none`. The panel shows:
- agreement → "Both analyses recommend the same file."
- disagreement → "Local analysis differs from the duplicate detection recommendation."
- no recommendation → "Analysis available · Recommendation unavailable"

Disagreements are never auto-resolved; neither recommendation mutates decisions,
`DuplicateGroup`, selection, or the filesystem. The recommendation banner is
informational only (no Keep/Delete affordance).

## 6. Privacy Model

- local-only: no cloud inference, no external API calls, no uploads
- no file contents leave the machine
- no telemetry introduced by this feature
- no automatic model downloads
- no background inference (analysis is explicitly requested)

## 7. Security Model

- Renderer stays sandboxed (`contextIsolation: true`, `nodeIntegration: false`,
  `sandbox: true`); no CSP change, no `unsafe-eval`, no network access.
- Local Intelligence reads only data already exposed by existing IPC.
- No new IPC was required for the foundation.

## 8. File Safety (critical invariant)

Local Intelligence MUST NEVER delete, rename, move, overwrite, or modify files.
Recommendations are advisory. Keep/Delete remains owned by
`comparisonDecisions.ts` / `DecisionControls.tsx` / `ComparisonWorkspace.tsx`,
and `deleteItems()` (Recycle Bin) remains the only deletion mechanism.

## 9. Extension Points (deferred)

The provider abstraction is ready for future local providers:

- Ollama-backed local model (requires a local model runtime — not installed)
- ONNX Runtime / local inference
- deterministic image-quality scoring / blur detection (uses sharp metadata)

The local-model provider and runtime-adapter design (runtime comparison, recommended
runtime = Ollama, availability/cancellation/timeout/validation/hallucination-safety)
is documented in `LOCAL_MODEL_RUNTIME_ARCHITECTURE.md` (10.8).

### 9a. Runtime Detection (10.9.1)

The first concrete slice of the runtime integration is a non-invasive detection
layer (`electron/ollamaDetection.cjs`), exposed to the renderer as
`window.archiveMaster.detectOllama()` (`ollama:detect` IPC). It determines whether
Ollama is installed/reachable — **without** installing Ollama, downloading models,
starting the runtime, or running inference.

- Probes `GET /api/version` and `GET /api/tags` on `http://127.0.0.1:11434`
  (with `localhost` fallback), bounded by a per-request timeout.
- Read-only, best-effort binary presence check (`ollama --version` / known install
  paths) to distinguish "not installed" from "installed but not running".
- Returns `OllamaDetectionReport`: `{ available, installed, version, endpoint,
  latencyMs, models[], modelCount, modelsAvailable, health, message, error }`
  with `health ∈ { healthy, degraded, unavailable }`.

Security: detection runs **only in the main process** over localhost; the sandboxed
renderer never talks to the runtime directly (no `file://`, no new network beyond
localhost). No provider wiring or inference yet — the deterministic provider remains
the sole active provider, and the app continues to work with no runtime installed.

### 9b. Model Discovery & Capability Mapping (10.9.2)

Building on 10.9.1, `electron/ollamaModels.cjs` discovers locally-installed models
and maps capabilities conservatively — **without running any model** (no
`/api/generate`, `/api/chat`, `/api/embed`, no downloads, no automatic selection).

```
Ollama Runtime Detection (10.9.1)
        ↓
Model Discovery — GET /api/tags + POST /api/show (metadata only)
        ↓
Metadata Normalization → LocalModelInfo (unconfirmed fields = null)
        ↓
Capability Mapping → LocalModelCapabilities (verified | unsupported | unknown)
        ↓
Local Model Registry (informational, query-only)
        ↓
Future Local Model Provider (10.9.4)
```

- `LocalModelInfo` — serializable model contract (`name`, `model`, `size`, `digest`,
  `modifiedAt`, `family`, `parameterSize`, `quantizationLevel`, `capabilities`,
  `availability`, `source`). Unconfirmed fields are `null`, never invented.
- `LocalModelCapabilities` — `{ text, vision, embedding, toolUse }` with status
  `verified | unsupported | unknown`. **Explicit runtime metadata is the only source
  of `verified`**: `text` via a non-empty chat/completion `template`; `vision`/
  `embedding`/`tool-use` via the runtime `capabilities` list. Model names are never
  proof — no evidence ⇒ `unknown`.
- `LocalModelRegistry` — informational, query-only (`getModels`, `getModel(name)`,
  `getModelsByCapability(capability)`). No provider, no automatic model selection.
- Exposed via `window.archiveMaster.discoverOllamaModels()` (`ollama:model-discovery`
  IPC). The endpoint stays main-process controlled; the renderer never supplies a
  URL. Discovery is bounded (max 200 models, per-request timeouts), with no polling,
  no auto-refresh, and no background monitoring. Partial metadata is preserved.

### 9c. Capability Validation (10.9.3)

A pure, deterministic trust boundary (`src/app/localIntelligence/capabilityValidation.ts`)
between discovery and the future provider. It runs over the 10.9.2 discovery result
and requires **no runtime access and no IPC**. It answers: *"is there sufficient
evidence for ArchiveMaster to trust this capability?"* — it never runs a model.

```
Discovery (CapabilityStatus)   →   Validation (CapabilityValidationStatus)
verified    →  validated   (text = structured chat template; others = explicit runtime capability)
unsupported →  rejected    (explicit negative evidence)
unknown     →  unknown     (insufficient evidence)
```

- `CapabilityValidationResult` — `{ capability, status, reason, evidence[], source
  (metadata|runtime|none), safeForInference }`.
- `safeForInference` is conservative: `true` only when `validated`; `unknown` and
  `rejected` are never inference-safe.
- `LocalModelValidation` — model-level result with capability-specific validation,
  deterministic `overallStatus` (`validated`/`partial`/`unknown`/`rejected`),
  `safeForInference`, and `warnings`. Never one generic "model = valid".
- `validateCapability` / `validateLocalModel` / `validateLocalModels` + registry-style
  queries (`getModelValidation`, `getValidatedModels`,
  `getModelsByValidatedCapability`).
- Conservative: a model name is never proof of a capability; `unsupported` (negative
  evidence) is distinct from `unknown` (missing evidence); no inference is used to
  prove a capability. Deterministic and serializable.

### 9d. Local Model Provider (10.9.4)

The first real local-model provider behind the existing `LocalIntelligenceProvider`
boundary (`src/app/localIntelligence/localModelProvider.ts`, `id: "local-model-ollama"`,
`kind: "local-model"`). It connects detection → discovery → validation → a validated
local model through a narrow `ModelRuntimeAdapter` (`ollamaAdapter.ts`) that reaches
Ollama only via the main process (`ollama:infer`/`ollama:infer:cancel` IPC).

```
Application → LocalIntelligenceService → ProviderRegistry
    ├── DeterministicLocalProvider  (fallback, always available)
    └── LocalModelProvider          (kind: "local-model", advisory enhancement)
              └── ModelRuntimeAdapter (OllamaAdapter)
                      └── ollama:infer IPC → main process → 127.0.0.1:11434
```

- **Availability** is explicit and derived from detection→discovery→validation:
  `uninitialized | not-installed | not-running | no-models | no-validated-model |
  ready | error`. The provider never claims availability merely because its code
  exists; when unavailable, the deterministic provider handles the request.
- **Model selection** is deterministic and explainable: only models with a
  **validated** text capability are candidates; an explicit configured model (if
  validated) wins; otherwise stable ascending name order. Never unvalidated, never
  name-inferred.
- **First capability** `comparison-analysis` (text): a bounded, evidence-grounded
  prompt (`buildComparisonPrompt`) is sent; the response is validated
  (`sanitizeModelText`, bounded); the deterministic `recommendedPath` +
  `evidenceSummary` are preserved (the model only enhances the `explanation`);
  `confidence` stays `null` (never fabricated).
- **Cancellation/timeout**: `AbortSignal` propagates end-to-end (service → provider →
  adapter → `ollama:infer:cancel` → main-process `AbortController`); inference is
  bounded (per-request timeout), with no polling/retry loop.
- **Safety**: strictly advisory — no file mutation, no `deleteItems`, no
  DuplicateGroup/Keep-Delete changes, local-only, no cloud/telemetry, no arbitrary
  endpoint from the renderer. The deterministic provider remains the fallback; the
  app is never dependent on Ollama.

### 9e. Inference Safety / Limits (10.9.5)

A strict, reusable safety layer (`src/app/localIntelligence/inferenceSafety.ts`,
`InferenceSafetyGate`) sits between the provider and the runtime adapter. The
provider always wraps its adapter in this gate, so inference can never reach the
runtime without guards.

```
LocalModelProvider → InferenceSafetyGate → ModelRuntimeAdapter (OllamaAdapter) → Ollama
```

- **Input limits** (`maxPromptChars` 2000, `maxPromptBytes` 8192) — validated
  before the runtime; oversized/empty input is **rejected** (never silently
  truncated).
- **Output limits** (`maxOutputChars` 400, `maxOutputBytes` 2048) — empty/malformed/
  oversized responses are controlled failures (`empty-response`/`malformed-response`/
  `output-too-large`); oversized output is never silently truncated and presented as
  complete.
- **Timeout** (`timeoutMs` 15000 renderer budget; `INFERENCE_TIMEOUT_MS` 30000 main
  process backstop) — deterministic, controlled, distinct from cancellation.
- **Cancellation** — `AbortSignal` propagates end-to-end; capacity and listeners are
  released; maps to `AnalysisCancelledError`.
- **Concurrency** (`maxConcurrent` 2) — bounded; excess requests rejected with
  `concurrency-limit`; no queue, no workers, no polling.
- **Failure classification** — deterministic `InferenceFailureCode`
  (`invalid-request`, `invalid-model`, `capability-unavailable`,
  `provider-unavailable`, `input-too-large`, `output-too-large`, `timeout`,
  `cancelled`, `runtime-error`, `malformed-response`, `empty-response`,
  `concurrency-limit`); serializable, user-facing, no stack traces.
- **No retry loop** — one request → one outcome. Model output remains untrusted
  advisory content; it never maps to filesystem/decision mutations, and
  `confidence` is never fabricated.

### 9f. Model-backed File Analysis (10.9.6)

The first user-facing local-model capability: `model-file-analysis`. It interprets
deterministic `FileAnalysisResult` evidence through the established chain, while
the deterministic File Analysis remains authoritative for measurable facts.

```
File → FileAnalyzer → FileAnalysisResult (deterministic facts)
                              ↓
            modelFileAnalysis.ts (pure evidence projection + prompt)
                              ↓
            LocalModelProvider (model-file-analysis) → InferenceSafetyGate → Ollama
                              ↓
            advisory ModelFileAnalysisResult { model, category, explanation, evidenceSummary }
```

- **Evidence projection** (`buildFileEvidenceSummary`) emits only available
  deterministic fields (category/name/size/dimensions/format/text stats, etc.);
  unavailable values are omitted — never fabricated.
- **Prompt** (`buildFileAnalysisPrompt`) is deterministic, bounded, and instructs
  the model to remain evidence-grounded, advisory, non-mutating, and never to
  claim visual/semantic understanding unsupported by the evidence.
- **Selection** reuses the validated text-capability model selection; no
  name-inferred or unvalidated model is ever used.
- **Result** preserves deterministic `evidenceSummary` + `category`; the model only
  supplies the advisory `explanation`; `confidence` stays `null`.
- **UI** (`LocalIntelligencePanel`) shows a clearly separated "Model Analysis —
  advisory interpretation" section (provider/model/status/deterministic evidence/
  model analysis/confidence "not available"), with a graceful "unavailable" state
  when no validated model exists. Deterministic evidence remains visible and
  authoritative.
- **Fallback**: `service.refreshProviders()` (best-effort) makes the local-model
  provider available when possible; otherwise the deterministic analysis continues
  unchanged. "Model unavailable" ≠ "analysis failed".

### 9g. Model-backed Duplicate Analysis (10.9.7)

The second user-facing model-backed capability: `model-duplicate-analysis`. It
explains an authoritative `DuplicateGroup` (+ deterministic `FileAnalysisResult[]`)
through the same chain. **Duplicate Detection remains the single authority.**

```
Duplicate Detection → DuplicateGroup (authoritative)
        ↓
modelDuplicateAnalysis.ts (pure evidence projection + prompt)
        ↓
LocalModelProvider (model-duplicate-analysis) → InferenceSafetyGate → Ollama
        ↓
advisory ModelDuplicateAnalysisResult { model, groupId, explanation, evidenceSummary, recommendation: null }
```

- **Evidence projection** (`buildDuplicateEvidenceSummary`) emits only authoritative
  group facts (`type`, `similarity`/`match`, `files`, `totalSize`,
  `potentialSavings`) + available per-file signals (name/size/extension/dimensions/
  pixel count). No raw filesystem paths, no fabricated semantic/visual/similarity
  claims, no recalculation of similarity.
- **Prompt** (`buildDuplicatePrompt`) states that Duplicate Detection already
  classified the group; the model is asked only to explain the evidence — never to
  decide duplicates, never "which file to keep/delete".
- **Recommendation semantics**: the model NEVER produces a Keep/Delete
  recommendation — `recommendation` is always `null`; the authoritative Duplicate
  Detection recommendation and the user decision remain separate.
- **UI** (`LocalIntelligencePanel`) runs `model-duplicate-analysis` for duplicate
  groups (heading "Deterministic Duplicate Evidence"), keeping Duplicate Detection
  recommendation, model interpretation, and user decision visually distinct.
- **Selection/safety/fallback**: same validated text-capability selection, mandatory
  `InferenceSafetyGate`, and graceful deterministic fallback as 10.9.6.

### 9h. Model-backed Comparison Analysis (10.9.8)

The third user-facing model-backed capability: `model-comparison-analysis`. It
explains authoritative `ComparisonEvidence` (from the deterministic comparison
engines) through the same chain. **The comparison engines remain the single
authority.**

```
Deterministic Comparison → ComparisonEvidence (authoritative)
        ↓
modelComparisonAnalysis.ts (pure evidence projection + prompt)
        ↓
LocalModelProvider (model-comparison-analysis) → InferenceSafetyGate → Ollama
        ↓
advisory ModelComparisonAnalysisResult { model, comparisonType, explanation, evidenceSummary, recommendation: null }
```

- **Evidence projection** (`buildComparisonEvidenceSummary`) emits the comparison
  type + per-file facts (name/extension/size/dimensions/pixels/megapixels/format/
  duration) + text diff stats + duplicate context. **Raw filesystem paths are never
  exposed** (only file names; regression-tested). No fabricated semantic/visual/
  content claims; no recomputation of diff/similarity.
- **Prompt** (`buildModelComparisonPrompt`) states the comparison was already
  performed; the model is asked only to explain the evidence — never to recompute it,
  never "which file to keep/delete".
- **Comparison-type handling**: text (existing diff stats), image/video/pdf
  (available metadata only), generic/insufficient → conservative. No vision
  inference; no raw media sent to the model.
- **Recommendation semantics**: `recommendation` is always `null`; the deterministic
  comparison recommendation (if any) and the user decision remain separate.
- **UI** (`LocalIntelligencePanel`) runs `model-comparison-analysis` for non-duplicate
  comparisons ("Deterministic Comparison Evidence" heading) via a shared
  `buildComparisonEvidenceFor` helper; deterministic result, model interpretation,
  and user decision stay distinct.
- **Selection/safety/fallback**: same validated text-capability selection, mandatory
  `InferenceSafetyGate`, and graceful deterministic fallback as 10.9.6/10.9.7.

### 9i. Local Model Hardening (10.9.9)

A consolidation/hardening pass over the complete 10.9.x chain. No new capability.
Audit verified the chain is acyclic, secure, deterministic where required, cancellable,
bounded, privacy-preserving, and safe as the Local Model foundation.

- **Architecture integrity** — no production `localIntelligence`/`fileAnalysis` module
  imports Electron/fs/http/network; the renderer reaches Ollama only via the controlled
  IPC bridge; no UI → Ollama / UI → ModelRuntimeAdapter path; no circular dependencies.
- **Provider integrity** — deterministic provider remains the always-available fallback;
  `LocalModelProvider` is available only with a validated runtime/model; capability
  declarations match implementations; model names never prove capability.
- **Safety/limits** — every request passes `InferenceSafetyGate`; char+byte input/output
  limits reject (never truncate); deterministic timeout (15s renderer / 30s main-process
  backstop); cooperative cancellation; bounded concurrency with capacity release on all
  paths; no retry/polling/queue.
- **Hardening fixes applied** — streaming response cap in `electron/ollamaInference.cjs`
  (oversized responses aborted during accumulation) + abort-path guard; shared evidence
  computation in `LocalIntelligencePanel` (no duplicate metadata/text reads).
- **Trust boundary** — model prompts carry only deterministic evidence (no raw
  paths/media/GPS/hashes); `confidence` always `null`; model-backed `recommendation`
  always `null`; Duplicate Detection and comparison engines remain authoritative; no
  file-mutation authority in the model path.
- **Dependencies** — no AI/runtime dependencies added; Ollama remains optional external.

## 10. Deferred Capabilities

Not implemented in this milestone (explicitly deferred):

- cloud AI, autonomous file organization, automatic deletion
- embeddings / vector database, RAG, chat assistant
- OCR, face/biometric recognition, automatic semantic renaming
- automatic archive decisions

## 11. Status

FOUNDATION IMPLEMENTED — provider abstraction + deterministic provider +
registry/resolver + service + minimal UI + tests. No real AI model is connected
yet; the deterministic provider is honestly labelled as a heuristic, not AI.
