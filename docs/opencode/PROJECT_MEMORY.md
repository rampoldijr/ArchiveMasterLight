# ArchiveMaster — Project Memory

**Document:** PROJECT_MEMORY.md  
**Status:** CANONICAL  
**Canonical For:** Project overview, architecture decisions, invariants  
**Last Verified:** 2026-08-25 (14.7)  
**Related Documents:**
- SYSTEM_INDEX.md — subsystem file map
- CURRENT_STATE.md — live status snapshot
- DEVELOPMENT_RULES.md — mandatory workflow
- CHANGELOG.md — feature timeline

---

## 1. What ArchiveMaster Is

ArchiveMaster is an **Electron desktop application** that organizes large collections
of mixed files into structured disc-ready folders for optical media (DVD, Blu-ray,
M-Disc) or long-term storage.

Core workflow:
1. Configure project (source folders, destination, media profile, organization rules)
2. Scan sources (recursive file discovery, metadata extraction, hashing)
3. Generate Archive Plan (optimal distribution across discs respecting capacity)
4. Build Archive (atomic file copy with optional SHA-256 verification)
5. Review output (per-disc catalog HTML, master catalog, PDF disc labels)

## 2. What ArchiveMaster Is NOT

- NOT a generic file manager / Windows Explorer replacement
- NOT a cloud service — all processing is local
- NOT a backup tool — files are reorganized, not versioned
- NOT a duplicate cleaner — duplicate detection informs the plan but does not auto-delete
- NOT a media server — catalogs are static HTML, not a web app

## 3. Architecture

Three-layer Electron architecture:

```
Renderer (React + Vite)  ←→  Preload Bridge  ←→  Main Process (Node/Electron)
   src/app/App.tsx              preload.cjs           electron/main.cjs
   src/app/components/          electron.d.ts         electron/buildState.cjs
   src/engine/                                        electron/buildIdentity.cjs
                                                      electron/fileSystem.cjs (et al.)
```

**Rule:** All heavy I/O lives in the main process. The renderer accesses nothing
directly — only through `window.archiveMaster` (contextBridge API).

## 4. Technology Stack

- **Runtime:** Electron 33.2.1, Node.js
- **Renderer:** React 18.3.1, TypeScript 5.8.3, Vite 6.3.5, Tailwind CSS 4
- **Build Tools:** electron-builder 25.1.8 (NSIS, Windows ARM64 target)
- **Testing:** Vitest 4.1.10
- **Key Libraries:** sharp (image processing), pdfkit (labels), exifr (EXIF), lucide-react (icons), @radix-ui/react-* (primitives)

## 5. Main Subsystems

| Subsystem | Authority | Description |
|-----------|-----------|-------------|
| BUILD ARCHIVE | `src/app/App.tsx` + `electron/main.cjs` | Scan → Plan → Build → Catalog |
| BUILD STATE | `electron/buildState.cjs` | Atomic `.archive-state.json` persistence |
| BUILD IDENTITY | `electron/buildIdentity.cjs` | Source+plan fingerprint validation for resume |
| FILES | `src/app/components/FilesPage.tsx` | Project-centric file browser with Explorer-like UX |
| FILE OPERATIONS | `electron/fileOperations.cjs` | Copy, move, delete (trash), rename, create folder |
| FILESYSTEM | `electron/fileSystem.cjs` | Directory listing, search, breadcrumbs, locations |
| THUMBNAILS | `electron/thumbnailProvider.cjs` + `electron/wicImageProvider.cjs` + `wic-image-helper.ps1` | Windows WIC (`DecodePixelWidth`) thumbnails + persistent worker + disk cache. Sharp/libvips removed (WDAC) — never reintroduce |
| THUMBNAIL ESTIMATION | `electron/thumbnailEstimation.cjs` | Plan-time thumbnail size math; default quality 20 |
| METADATA | `electron/metadataProvider.cjs` | File metadata + image dimensions + EXIF extraction |
| CATALOG VIEWER | `src/app/components/CatalogViewer.tsx` + `electron/catalogViewer.cjs` + `electron/catalogSecurity.cjs` | Disc browsing, lazy thumbnails (IntersectionObserver + previewCache LRU), Windows selection, in-memory HEIC/JPG WIC previews, protected file operations |
| BUILD REPORT | `electron/buildReportName.cjs` (+ finalize in `buildFinalization.cjs`) | Dynamic `build-report - <Project>.json`; protected against delete/rename/open-as-project; legacy fixed name must never be written |
| DUPLICATE ENGINE | `electron/duplicateEngine.cjs` | Perceptual hash + SHA-256 exact detection; excludes any `thumbs/` directory before analysis |
| PROJECT DISCOVERY | `electron/projectDiscovery.cjs` | Scans for ArchiveMaster projects by structural markers (dynamic build-report aware) |
| CATALOG MASTER | `electron/main.cjs` (inline) | Per-disc HTML catalogs + master catalog + labels PDF |
| IPC/BRIDGE | `electron/preload.cjs` | contextBridge API (archiveMaster) |
| SETTINGS | `src/app/App.tsx` (appSettings) + `electron/main.cjs` (settings.json) | theme/language persisted; Default Source/Destination applied to NEW projects only; Parallel Copy Threads → build `parallelCopies` (1–16); Auto-open Reports persisted; placebos (Archive Database, Auto-backup) removed; Hash locked to SHA-256 |
| BUILD HISTORY | `electron/buildHistory.cjs` (+ BuildHistoryDashboard UI) | Read-model dashboard deriving records from existing build/verification reports and state files; watched folders persisted in settings.json; strictly observational |
| ARCHIVE VERIFICATION | `electron/archiveVerifier.cjs` (+ VerifyArchiveCard UI) | Read-only post-build health check: structure manifest diff + streaming SHA-256 full mode; protected dynamic `verification - *.json` |
| REGRESSION SUITE | `scripts/test-baseline.cjs` + `scripts/e2e/` + `electron/e2eBridge.cjs` | `npm run test:baseline` gate: tsc/eslint/vitest/build/checks/node -c + real-Electron E2E (bridge env-gated by ARCHIVEMASTER_E2E=1) |
| LOCAL INTELLIGENCE | `src/app/localIntelligence/` | Advisory local analysis + provider abstraction |

## 6. Development Philosophy

- **Surgical changes over rewrites.** Never rewrite a working subsystem.
- **Audit before modifying.** Read the current source, do not trust old docs.
- **Backend is the authority.** State, validation, persistence live in main process.
- **Project-centric.** Files module prioritizes ArchiveMaster projects over generic browsing.
- **Cross-platform ready.** No hardcoded Windows paths in renderer. All paths through IPC.
- **Documentation is part of the development lifecycle.** Must be read before and updated after changes.
- **Source code is authoritative for current behaviour.** Documentation must reflect the code, not historical plans.
- **Historical documents must never be used as implementation instructions.** Always consult canonical docs and source first.
- **Git restoration must never be used to recover previous functionality.** Use surgical edits instead.

## 7. Critical Invariants

### BUILD ARCHIVE UI
- Expected Result section is **absent** (removed in FIX 13)
- Building Archive popup/modal is **absent** (removed in FIX 13.2)
- Current Operation is the **only** build progress UI
- `currentStepIdx` starts at `-1`, never `0` or `4`
- Progress is IPC-driven via `build:progress` events
- `suggestProjectName()` is module-level, not inside `App()`
- Pause/Save/Resume use existing backend IPC (`build:pause`, `build:resume`, `build:saveProgress`)

### PROJECT LIFECYCLE / REPORT (14.6+)
- Build report name is ALWAYS dynamic: `build-report - <Project>.json` (`buildReportName.cjs`). The fixed legacy `build-report.json` must never be written.
- Dynamic reports are protected: no delete, no rename, never opened as `.archive` project.
- Thumbnail default for NEW projects = quality 20 + generation ON; saved per-project values are never overwritten on reopen.
- Settings may not ship placebo controls; every visible control must have backend + persistence + runtime effect (Archive Database / Auto-backup removed).
- Hash Algorithm is SHA-256 by design across scan/dedupe/integrity/reconciliation.

### DATA SAFETY
- `C:\ronaldo-dev\Arquivos para Teste\Geral` is the official read-only test dataset (~1,625 files / ~731 HEIC). No app code or test may create/modify/delete anything inside it.
- Destructive/E2E operations target only disposable locations under `Teste Realizado` or `%TEMP%`.
- Duplicate analysis excludes every `thumbs/` directory — generated thumbnails can never join duplicate groups.
- Verify Archive is strictly READ-ONLY against the archive; its only permitted write is the protected `verification - <Project>.json` report.
- Build checkpoints belong to a project: `.archive-state.json` carries projectId/buildId; a state from another project is never resumable and never modified.
- Detect Duplicates OFF means the duplicate engine is NOT invoked for that scan/plan/build.
- Build History is a derived READ MODEL over existing reports/state; it must never become a second source of truth or gain destructive powers.
- Design System (docs/design + src/app/components/ui/design + src/styles/tokens.css) is presentation-only: it must never import or implement engines, IPC, filesystem, schema, or security logic.
- Workspace (Phase 04) is the canonical example of PageHeader -> Section -> Field/OptionCard; future page redesigns should follow it.
- E2E native-dialog bridge (`electron/e2eBridge.cjs`) runs ONLY with env `ARCHIVEMASTER_E2E=1` and overrides only the four OS picker channels; it must never become a production bypass.

### BASELINE INVARIANTS (14.8 FREEZE)
1. Build-report naming is dynamic: `build-report - <Project>.json` (collision `-01…`); fixed legacy name never written.
2. Verification-report naming is dynamic: `verification - <Project>.json` (collision `-01…`); `verification.json` never written.
3. Both report families are PROTECTED: no delete/rename/move; never opened as `.archive` projects.
4. Verify Archive is READ-ONLY against the archive — only permitted write is its own report.
5. SHA-256 is the canonical hash everywhere (scan, dedupe, integrity, verify). No MD5/SHA-1.
6. Thumbnails are excluded from duplicate analysis before grouping.
7. HEIC previews/thumbnails use Windows WIC only — no Sharp/libvips/native `.node`.
8. Catalog Viewer loads thumbnails lazily (IntersectionObserver) over an in-memory LRU preview cache.
9. Project schema is `ArchiveProjectV3`; new-project defaults thumbnails ON @ 20%, saved values never reset.
10. Electron security: `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, single contextBridge namespace.
11. Source dataset `Geral` is inviolable for app code and tests alike.
12. No Git mutations during development rounds; work stays in the working tree.
13. `npm run test:baseline` must PASS (exit 0) before and after every implementation round.

- Backend pause model: current file finishes atomically, then next `copyOne()` waits

### FILES
- FilesPage.tsx is a standalone React component (not inline in App.tsx)
- Rendered as `<FilesPage />`, never `FilesPage()`
- Remains project-centric — not a generic file browser
- All filesystem access through IPC abstraction
- No hardcoded Windows paths in renderer

### GENERAL
- `buildState.cjs` is the sole persistence authority
- `buildIdentity.cjs` is the sole resume validation authority
- No git restore of source files without explicit authorization
- No duplicate architectures (one persistence, one identity, one plan)
- CSP is injected per-mode by `vite.config.ts` (`cspPlugin`): production uses a strict policy (`script-src 'self'`, no `unsafe-eval`, no inline scripts); dev uses a dev-only policy for React refresh/HMR
- Production CSP must not carry `unsafe-eval` or inline script directives
- Interactive indicators (`Radio`/`Checkbox`) render as decorative `<span>` — never nested `<button>`

### COMPARISON WORKSPACE
- Image comparison renders through `getFileDataUrl()` IPC data URLs — never `file://`
- Image zoom is bounded to 25%–400%; negative/zero/NaN/Infinity values are sanitized to 100%
- Comparison math is pure and unit-tested in `comparisonMath.ts`; the UI component (`ImageComparison.tsx`) only consumes it
- `ComparisonWorkspace` and `ImageComparison` are JSX components (`<Component />`), never plain function calls
- FilesPage owns only `comparisonOpen`/`comparisonFiles`/`comparisonGroup`; the workspace owns all comparison UI state (zoom/pan/sync)
- Compare reuses existing `DuplicateGroup[]` results — duplicate detection is never re-run in the workspace
- Decision state is `undecided | keep | delete` per file; `recommendedIdx`/RECOMMENDED is advisory and never auto-converts to keep
- Deletion is never automatic: files must be explicitly marked DELETE and confirmed; the only deletion mechanism is `deleteItems()` (Recycle Bin)
- Directories are never eligible for deletion; missing/inaccessible files are revalidated before deletion and reported on failure
- Text comparison uses the existing `readTextFile()` IPC (`files:readText`, 512 KB bound); the diff engine (`textComparisonDiff.ts`) is pure line-oriented LCS, read-only, CRLF-normalized in memory only
- Video comparison uses native browser media playback via the `media://` streaming protocol — no FFmpeg, no conversion backend, no `file://`
- Only two video panes are mounted simultaneously; sync playback/seek uses a timestamp guard (feedback-loop safe)
- Unsupported video containers/codecs (.mov/.avi/.mkv/.wmv) fail gracefully with a thumbnail fallback — never silently claimed as supported
- CSP includes `media-src 'self' media:` and `frame-src 'self' media:` to permit the sandboxed media streaming scheme
- PDF comparison uses Chromium's native PDF viewer via `<iframe src="media://…">` (no pdf.js, no conversion); "Open in default application" (`shell.openPath`) is always available as a fallback

### LOCAL INTELLIGENCE
- Local Intelligence is local-first and advisory: it produces analysis/recommendations but never deletes, renames, moves, overwrites, or modifies files
- The application depends only on `LocalIntelligenceService` (facade), never on a concrete provider; the provider boundary (`LocalIntelligenceProvider` + `ProviderRegistry`) is the isolation layer
- The deterministic provider is honestly labelled "deterministic" (not AI) and reports `confidence: null` — confidence is never fabricated
- No cloud inference, no external API calls, no network access, no telemetry, no automatic model downloads, no background inference
- Keep/Delete remains owned by `comparisonDecisions.ts`/`DecisionControls.tsx`/`ComparisonWorkspace.tsx`; `deleteItems()` (Recycle Bin) remains the only deletion mechanism

### FILE ANALYSIS
- File Analysis (`src/app/fileAnalysis/`) is strictly read-only — it never deletes, renames, moves, copies, writes, overwrites, or trashes files
- File Analysis does not make deletion decisions and does not alter DuplicateGroup, selection, or Keep/Delete state; it produces evidence only
- Local Intelligence consumes analysis signals but does not gain filesystem-mutation authority
- Existing metadata providers (`metadataProvider.cjs` via `getFileMetadata`) remain authoritative for metadata; `readTextFile` IPC remains the bounded (512 KB) text-content authority
- Analysis must be cooperative-cancellable (`AbortSignal`) and deterministic for deterministic inputs
- Missing information remains `null`/unavailable rather than fabricated (no invented author/codec/page-count/quality/confidence)

### DUPLICATE ANALYSIS
- Duplicate Detection remains authoritative; Local Intelligence never decides whether files are duplicates and never re-runs detection
- `duplicate-analysis` is a deterministic, advisory capability — it consumes `DuplicateGroup` + `FileAnalysisResult` and produces `{ recommendedPath, ranking, criteria[], reason }` with `confidence: null`
- The provider is strictly read-only: it never calls `deleteItems`/trash/rename/move/copy/write, never mutates `DuplicateGroup`, and never alters Keep/Delete decisions
- `RECOMMENDED` (recommendation) ≠ `KEEP`; the user explicitly decides Keep/Delete — no autonomous deletion
- Indistinguishable files (e.g. exact duplicates) yield a `null` recommendation with an "insufficient local metadata" explanation

### COMPARISON ANALYSIS
- The deterministic comparison engines (Image/Text/Video/PDF) remain authoritative; `comparison-analysis` only explains facts from existing evidence
- Comparison evidence (`ComparisonEvidence`) is serializable, provider-independent, and read-only; no comparison algorithm is duplicated (text reuses `computeDiff`)
- Explanations are derived only from actual evidence — never fabricated (no object/scene/quality semantics, no PDF page diff, no video scene analysis)
- `confidence: null` for deterministic analysis; a recommendation is advisory only ("Recommendation — user decision required", never "delete") and never changes Keep/Delete state
- The Duplicate Detection `RECOMMENDED` (recommendedIdx) and the Local Intelligence recommendation are distinct; agreement/disagreement is shown explicitly and never auto-resolved
- The recommendation UI is informational only (no Keep/Delete affordance); it never mutates decisions, DuplicateGroup, selection, or the filesystem
- A future `local-model` provider will implement the existing `LocalIntelligenceProvider` behind a `ModelRuntimeAdapter`; the renderer never talks to the runtime, only the main process does (localhost), and the deterministic provider remains the fallback so the app works with no model installed
- Runtime detection (`electron/ollamaDetection.cjs` → `ollama:detect` → `detectOllama()`) is non-invasive and main-process-only: it never installs Ollama, downloads models, starts the runtime, or runs inference; it only performs localhost HTTP GETs (`/api/version`, `/api/tags`) plus a read-only binary presence check
- Model discovery (`electron/ollamaModels.cjs` → `ollama:model-discovery` → `discoverOllamaModels()`) is metadata-only and main-process-only: it never runs inference (`/api/generate`, `/api/chat`, `/api/embed`), never downloads models, and never selects a model for execution; capability mapping is conservative — explicit runtime metadata is the only source of `verified`, model names are never proof, and no evidence ⇒ `unknown` (never a fabricated capability)
- Capability validation (`src/app/localIntelligence/capabilityValidation.ts`) is a pure, deterministic trust boundary between discovery and the future `LocalModelProvider`: it never runs a model, `safeForInference` is `true` only for `validated` capabilities, `unsupported` (negative evidence) is distinct from `unknown` (missing evidence), and a model name is never proof — no inference is used to prove a capability
- The local-model provider (`src/app/localIntelligence/localModelProvider.ts`, `kind: "local-model"`) is strictly advisory and never a file-mutation path: it never deletes/moves/renames/copies/writes, never calls `deleteItems`, and never alters DuplicateGroup or Keep/Delete; it selects only models with a validated capability (never name-inferred), never selects a model automatically beyond deterministic rules, and inference happens only through the main process (`ollama:infer`/`ollama:infer:cancel`) — the renderer never reaches Ollama directly and the deterministic provider remains the fallback
- Inference safety (`src/app/localIntelligence/inferenceSafety.ts`, `InferenceSafetyGate`) is mandatory on the local-model inference path: input/output are validated by rejection (never silent truncation), a deterministic timeout is distinct from cancellation, concurrency is bounded (`maxConcurrent`), there is no retry loop, and model output is untrusted advisory content that never maps to filesystem/decision mutations
- Model-backed file analysis (`model-file-analysis`, `src/app/localIntelligence/modelFileAnalysis.ts`) is the first user-facing local-model capability: deterministic File Analysis remains authoritative for measurable facts, the model supplies only an advisory interpretation of the deterministic `FileAnalysisResult`, unavailable evidence fields are omitted (never fabricated), `confidence` stays `null`, and the deterministic analysis remains fully usable when no validated model is available
- Model-backed duplicate analysis (`model-duplicate-analysis`, `src/app/localIntelligence/modelDuplicateAnalysis.ts`) keeps Duplicate Detection authoritative: the model never decides whether files are duplicates, never recalculates similarity, never mutates `DuplicateGroup`/`recommendedIdx`/`recommendedPath`, never produces Keep/Delete decisions (`recommendation` is always `null`), and only explains the existing deterministic duplicate evidence — deterministic duplicate analysis remains available when the model is unavailable
- Model-backed comparison analysis (`model-comparison-analysis`, `src/app/localIntelligence/modelComparisonAnalysis.ts`) keeps the deterministic comparison engines authoritative: the model never recomputes the comparison, never creates a comparison score, never mutates `ComparisonEvidence`/decisions, never produces Keep/Delete decisions (`recommendation` is always `null`), and never receives raw filesystem paths or media — only the deterministic comparison evidence projection; deterministic comparison remains available when the model is unavailable
- Local-model hardening (10.9.9): the full 10.9.x chain is acyclic (no production `localIntelligence`/`fileAnalysis` module imports Electron/fs/http/network), every inference request passes `InferenceSafetyGate`, input/output are rejected (never truncated) including a main-process streaming response cap, `confidence` is always `null` and model-backed `recommendation` is always `null`, and the deterministic providers always remain available when the model is unavailable — the application never depends on Ollama

## 8. Major Historical Regressions

| Date | Cause | Effect |
|------|-------|--------|
| 2026-08 (pre-docs) | App.tsx restored from git during failed JSX splicing | Lost FIX 13 (Expected Result removal), FIX 13.2 (Building Archive popup removal), FilesPage, Pause/Save/Resume functions |
| 2026-08-10/11 | Recovery phase | All regressions fixed: BUILD UI restored, Files 06.1-R2 recreated, Pause/Save/Resume functions reconnected |

**Lesson:** Never `git checkout -- src/app/App.tsx` to recover from a JSX problem.
The restored file may be an old version that predates major fixes.

## 9. Document Relationship

```
PROJECT_MEMORY.md (this file) — high-level project truth
    ↓
SYSTEM_INDEX.md — where to find every subsystem
    ↓
CURRENT_STATE.md — what works right now
    ↓
DEVELOPMENT_RULES.md — how to change things safely
    ↓
Subsystem docs (BUILD_UI_ARCHITECTURE.md, etc.)
    ↓
Source code
    ↓
Tests
```

## 10. Future OpenCode Protocol

Every implementation task should begin with:
1. Read PROJECT_MEMORY.md
2. Read SYSTEM_INDEX.md — identify affected subsystems
3. Read CURRENT_STATE.md — understand what exists
4. Read DEVELOPMENT_RULES.md — respect the workflow
5. Read subsystem architecture doc
6. Audit current implementation (read source, do not trust old docs)
7. Identify invariants that must be preserved
8. Produce implementation plan
9. Implement only approved scope
10. Run tests, TypeScript, lint, build
11. Run `node scripts/check-build-ui.cjs`
12. Update documentation if architecture changed
13. Update CURRENT_STATE.md
14. Add CHANGELOG entry
15. Produce final report
