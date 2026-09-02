# ArchiveMaster — System Index

**Document:** SYSTEM_INDEX.md  
**Status:** CANONICAL  
**Canonical For:** Subsystem-to-file mapping  
**Last Verified:** 2026-08-25 (14.9-R0)  

This is the authoritative map of where every subsystem lives. Before modifying anything, consult this index.  
Reading order: for CURRENT behavior always check the topmost implementation block in `CURRENT_STATE.md` (currently 14.6-R1/14.7); older blocks and `TECNICAL.md` historical sections describe earlier versions.
Authoritative development baseline: **docs/opencode/BASELINE_14.10-R1.md** (verified 14.10-R1 state — read first before planning changes).
Visual/design: **docs/design/ARCHIVEMASTER_UI_AUDIT_v1.0.md** (discovery) + **docs/design/ARCHIVEMASTER_DESIGN_SYSTEM_v1.0.md** (tokens & primitives). Design System is presentation-only and must never import engines/IPC/schema/security.
Design shell: **docs/design/ARCHIVEMASTER_DESIGN_PHASE_03_SHELL_v1.0.md** (application shell + navigation, visual-only).
Design workspace: **docs/design/ARCHIVEMASTER_DESIGN_PHASE_04_WORKSPACE_v1.0.md** (Workspace redesign, visual-only).
Design files: **docs/design/ARCHIVEMASTER_DESIGN_PHASE_05_FILES_v1.0.md** (Files page redesign, visual-only).
Design catalog: **docs/design/ARCHIVEMASTER_DESIGN_PHASE_06_CATALOG_v1.0.md** (Catalog Viewer redesign, visual-only).

---

## BUILD ARCHIVE

| Aspect | File(s) | Notes |
|--------|---------|-------|
| Renderer (UI) | `src/app/App.tsx` | startBuild(), runBuild(), stopBuild(), pauseBuild(), resumeBuild(), saveBuildProgress(), build:progress listener |
| Main process | `electron/main.cjs` | build:start, build:cancel, build:pause, build:resume, build:saveProgress handlers + copy loop |
| State persistence | `electron/buildState.cjs` | serializeBuildState(), persistBuildState() — atomic temp+rename |
| Identity validation | `electron/buildIdentity.cjs` | computeSourceFingerprint(), computePlanFingerprint(), evaluateResume() |
| State on disk | `{outputPath}\.archive-state.json` | Auto-saved every 3s, deleted on success, survives app restart |
| Preload | `electron/preload.cjs` | pauseBuild(), resumeBuild(), saveBuildProgress(), startBuild(), cancelBuild() |
| Type defs | `src/types/electron.d.ts` | BuildProgressPayload, BuildStartOptions, BuildPlanResult |
| Canonical doc | `docs/BUILD_UI_ARCHITECTURE.md` | UI invariants, state model, verification checklist |
| Invariant check | `scripts/check-build-ui.cjs` | 19 automated checks |
| Report naming | `electron/buildReportName.cjs` | getBuildReportFilename() → dynamic `build-report - <Project>.json`; isBuildReportFilename() protection matcher |
| Finalization | `electron/buildFinalization.cjs` | finalizeBuild(): reconcile → write report → remove state → complete/error |
| Thumbnail estimation | `electron/thumbnailEstimation.cjs` | estimateThumbnailBytes(), normalizeQuality(), cache key (default quality 20) |
| Reconciliation | `electron/reconcile.cjs` | reconcileArchive(): planned vs physical per disc; knownRootArtifacts allows the DYNAMIC build-report AND `verification - *.json` names |
| Build resume identity | `electron/buildIdentity.cjs` + `electron/buildState.cjs` | state binds `projectId`; foreign state never resumable; detailed Changed/Missing/Added source diff on rejection |
| Archive verification | `electron/archiveVerifier.cjs` + IPC `archive:verify*` + `src/app/components/VerifyArchiveCard.tsx` (Reports page) | Structure Check + Full Integrity Check (streaming SHA-256, cancellable); writes protected dynamic `verification - <Project>.json`; read-only guarantee |
| Build History | `electron/buildHistory.cjs` + `src/app/components/BuildHistoryDashboard.tsx` + IPC `history:list` | READ-MODEL over dynamic build/verification reports and `.archive-state.json`; search/filter/sort; statuses derived (Completed/Interrupted/Failed/In Progress/Verified/Issues + resumed flag); strictly observational, no deletion |

**Critical invariants:** currentStepIdx starts -1, Expected Result absent, Building Archive absent, Current Operation is only progress UI, Pause/Save/Resume via existing backend. Build report is ALWAYS dynamic-named; legacy fixed `build-report.json` must not be written.

---

## CATALOG VIEWER

| Aspect | File(s) | Notes |
|--------|---------|-------|
| Viewer UI | `src/app/components/CatalogViewer.tsx` | grid/list/details, search, sort, Quick View, carousel, zoom, fullscreen |
| Lazy thumbnails | `src/app/components/CatalogViewer.tsx` | IntersectionObserver (rootMargin 320px), per-card `data-thumb-rel`, previewCache LRU(200) |
| Backend loader | `electron/catalogViewer.cjs` | listCatalogs (`<base> - DISC_00x` discovery), loadCatalogFiles, HEIC/JPG in-memory previews via WIC |
| Security | `electron/catalogSecurity.cjs` | safeResolve(), isProtectedCatalogPath() — protects `.archive-state.json`, `labels.pdf`, dynamic `build-report*.json`, `.archive`, catalog HTML |
| Windows selection | `src/app/components/CatalogViewer.tsx` | normal click clears+selects; Ctrl toggles; Shift range from anchor; Ctrl+A on filtered set (input-focused Ctrl+A untouched) |
| Rename/Move/Delete/Open | `electron/main.cjs` (`catalog:*`) + preload | protected-path enforcement before any operation |

---

## FILES

| Aspect | File(s) | Notes |
|--------|---------|-------|
| Component | `src/app/components/FilesPage.tsx` | Standalone React component, 1076 lines |
| Rendering | `src/app/App.tsx` (line 2369) | `<FilesPage />` (JSX syntax) |
| Filesystem service | `electron/fileSystem.cjs` | listDirectory(), searchDirectory(), getLocations(), getBreadcrumbs() |
| File operations | `electron/fileOperations.cjs` | deleteItems(), renameItem(), createFolder(), copyItems(), moveItems() |
| Project discovery | `electron/projectDiscovery.cjs` | discoverProjects(), identifyProject() |
| Thumbnails | `electron/thumbnailProvider.cjs` | getThumbnail(), disk cache |
| Metadata | `electron/metadataProvider.cjs` | getMetadata(), image dimensions, EXIF |
| Duplicate engine | `electron/duplicateEngine.cjs` | analyzeDuplicates(), perceptual hash + SHA-256; **excludes any `thumbs/` directory before analysis** (isThumbsPath) |
| Preload (files) | `electron/preload.cjs` | listDirectory, getBreadcrumbs, discoverProjects, deleteItems, renameItem, createFolder, copyItems, moveItems, getThumbnail, searchFiles, getFileMetadata, analyzeDuplicates |
| Canonical doc | `docs/opencode/FILES_ARCHITECTURE.md` | Current implementation architecture |
| Invariant check | (renderer) | `<FilesPage />` rendering enforced by check-build-ui.cjs |

**Critical invariants:** FilesPage is standalone, rendered as `<FilesPage />`, project-centric, no hardcoded Windows paths. Duplicate analysis NEVER sees files under `thumbs/`; generated thumbnails can never form duplicate groups against originals.

---

## PROJECT LIFECYCLE & SETTINGS

| Aspect | File(s) | Notes |
|--------|---------|-------|
| Project schema | `src/app/projectSchema.ts` | ArchiveProjectV3; defaults `generateThumbnails:true`, `thumbnailQuality:20` (new projects only; saved values always preserved on reopen) |
| Lifecycle UI | `src/app/App.tsx` | New/Open/Save/Save As/Save Current Operation (works during running build); SAVE PROJECT button between Archive Plan and BUILD ARCHIVE |
| Open Project guard | `src/app/App.tsx` + `electron/main.cjs` | dialog filter `.archive` only; basename rejects `build-report*.json`; invalid JSON / unknown schema → "This file is not an ArchiveMaster project file." |
| Settings state | `src/app/App.tsx` (`appSettings`) + `electron/main.cjs` (`settings.json`) | theme, language, defaultSourceFolder, defaultDestinationFolder (applied ONLY to new projects), parallelCopyThreads (1–16 → build `parallelCopies`), autoOpenReports (persisted, consumed post-build) |
| Hash policy | fixed SHA-256 | structural to scan/dedupe/integrity/reconciliation — intentionally locked |

---

## REGRESSION SUITE / E2E

| Aspect | File(s) | Notes |
|--------|---------|-------|
| Gate command | `npm run test:baseline` → `scripts/test-baseline.cjs` | tsc → eslint → vitest → vite build → check-build-ui → check-documentation → node -c (main+preload) → e2e |
| E2E orchestrator | `scripts/e2e/run-all.cjs` | source-integrity snapshot → suiteA (real build) → suiteB (app behaviors) → integrity compare |
| E2E helpers | `scripts/e2e/helpers.cjs` | Playwright `_electron` launch (window picked by URL), preview server on :5173, scripted-dialog answers |
| Native dialog bridge | `electron/e2eBridge.cjs` | ACTIVE only when `ARCHIVEMASTER_E2E=1`; overrides ONLY the 4 native picker IPC channels from `%TEMP%/archivemaster-e2e/dialog-answers.json`. No production bypass. |
| Disposable fixtures | `%TEMP%/archivemaster-e2e/*`, `Teste Realizado/E2E Validation *` | never mutate `Geral` |

**How to validate**
- Unit/integration only: `npx vitest run` · typecheck: `npx tsc --noEmit` · lint: `npx eslint .`
- Full regression gate (everything incl. real-Electron E2E): `npm run test:baseline`
- Electron E2E alone: `npm run test:e2e` (suiteA = full build lifecycle; suiteB = reopen/rejections/menu/settings/catalog scroll+cache+selection/duplicates/security; integrity snapshot before+after)
- The native-dialog bridge activates ONLY with `ARCHIVEMASTER_E2E=1`; answers come from `%TEMP%/archivemaster-e2e/dialog-answers.json`. Everything downstream of a picker is the real production path.
- `Open` / `Open Folder` buttons are asserted enabled but not clicked by automation (they launch external OS apps); they were validated manually during 14.4–14.6 rounds.

---

## COMPARISON WORKSPACE

| Aspect | File(s) | Notes |
|--------|---------|-------|
| Architecture doc | `docs/opencode/COMPARISON_ARCHITECTURE.md` | ARCHITECTURE DEFINED — FOUNDATION + IMAGE (09.1, 09.2) |
| Container + state | `src/app/components/ComparisonWorkspace.tsx` | Foundation implemented (09.1), type dispatch |
| Image comparison | `src/app/components/ImageComparison.tsx` | Zoom/pan/sync/fit/metadata (09.2) |
| Pure math | `src/app/components/comparisonMath.ts` | Zoom/pan/fit/sync helpers (09.2), unit-tested |
| Shared types/icons | `src/app/components/comparisonShared.tsx` | ViewState, ComparisonFile, fileTypeIcon (09.2) |
| Decision logic | `src/app/components/comparisonDecisions.ts` | Keep/Delete decision helpers (09.4), unit-tested |
| Decision UI | `src/app/components/DecisionControls.tsx` | Per-file Keep/Delete controls (09.4) |
| Text comparison | `src/app/components/TextComparison.tsx` | Side-by-side text diff view (09.3) |
| Text diff engine | `src/app/components/textComparisonDiff.ts` | Pure LCS line diff (09.3), unit-tested |
| Video comparison | `src/app/components/VideoComparison.tsx` | Native `<video>` + sync playback/seek (09.6) |
| Video math | `src/app/components/videoComparisonMath.ts` | Media-time/sync helpers (09.6), unit-tested |
| PDF comparison | `src/app/components/PDFComparison.tsx` | Native Chromium viewer + open-in-app (09.7) |
| Media protocol | `electron/main.cjs` (`media://`) | Streaming local media/PDF to sandboxed renderer |
| IPC (09.1) | `files:readText`, `files:dataUrl` | New handlers in main.cjs + preload |
| Deletion | `files:delete` → `deleteItems()` | Reused Recycle Bin (no new IPC) |
| Integration point | `src/app/components/FilesPage.tsx` | Compare from duplicates + selection + context menu (09.5) |

---

## LOCAL INTELLIGENCE

| Aspect | File(s) | Notes |
|--------|---------|-------|
| Architecture doc | `docs/opencode/LOCAL_INTELLIGENCE_ARCHITECTURE.md` | FOUNDATION IMPLEMENTED (10) |
| Types/contracts | `src/app/localIntelligence/types.ts` | AnalysisType, AnalysisResult, FileProfile, errors |
| Provider interface | `src/app/localIntelligence/provider.ts` | `LocalIntelligenceProvider` |
| Deterministic provider | `src/app/localIntelligence/deterministicProvider.ts` | `file-recommendation` + `duplicate-analysis` (10.4) |
| Duplicate ranking | `src/app/localIntelligence/ranking.ts` | Deterministic duplicate ranking + explanation (10.4) |
| Comparison analysis | `src/app/localIntelligence/comparisonAnalysis.ts` | Comparison evidence + explanation + recommendation relation (10.5/10.6) |
| Local model runtime | `docs/opencode/LOCAL_MODEL_RUNTIME_ARCHITECTURE.md` | Runtime audit + provider/adapter design (10.8, no runtime installed) |
| Runtime detection | `electron/ollamaDetection.cjs` | Non-invasive Ollama detection (`/api/version` + `/api/tags`), main-process only (10.9.1) |
| Runtime detection IPC | `electron/main.cjs` (`ollama:detect`) + `preload.cjs` (`detectOllama`) | Detection bridge; renderer never talks to the runtime directly (10.9.1) |
| Model discovery | `electron/ollamaModels.cjs` | `discoverOllamaModels()` — `LocalModelInfo` + conservative `LocalModelCapabilities` (10.9.2) |
| Model registry | `electron/ollamaModels.cjs` (`LocalModelRegistry`) | Informational, query-only (`getModels`/`getModel`/`getModelsByCapability`) (10.9.2) |
| Model discovery IPC | `electron/main.cjs` (`ollama:model-discovery`) + `preload.cjs` (`discoverOllamaModels`) | Discovery bridge; endpoint main-process controlled (10.9.2) |
| Capability validation | `src/app/localIntelligence/capabilityValidation.ts` | Pure, deterministic trust boundary (`validateCapability`/`validateLocalModel` + registry-style queries) (10.9.3) |
| Local model provider | `src/app/localIntelligence/localModelProvider.ts` | `LocalModelProvider` (`kind: "local-model"`) + availability state machine + deterministic model selection (10.9.4) |
| Runtime adapter | `src/app/localIntelligence/modelRuntimeAdapter.ts` + `ollamaAdapter.ts` | `ModelRuntimeAdapter.infer` + IPC-backed `OllamaAdapter` (10.9.4) |
| Inference safety | `src/app/localIntelligence/inferenceSafety.ts` | `InferenceSafetyGate` — input/output limits, timeout, cancellation, concurrency, error classification (10.9.5) |
| Model-backed file analysis | `src/app/localIntelligence/modelFileAnalysis.ts` | `buildFileEvidenceSummary` + `buildFileAnalysisPrompt` — pure evidence projection for `model-file-analysis` (10.9.6) |
| Model-backed duplicate analysis | `src/app/localIntelligence/modelDuplicateAnalysis.ts` | `buildDuplicateEvidenceSummary` + `buildDuplicatePrompt` — pure projection for `model-duplicate-analysis` (10.9.7) |
| Model-backed comparison analysis | `src/app/localIntelligence/modelComparisonAnalysis.ts` | `buildComparisonEvidenceSummary` + `buildModelComparisonPrompt` — pure projection for `model-comparison-analysis` (10.9.8) |
| Hardening tests | `src/app/localIntelligence/localIntelligence.hardening.test.ts` | Architecture integrity, provider/capability truthfulness, trust-boundary + fallback invariants (10.9.9) |
| Ollama inference (main) | `electron/ollamaInference.cjs` | Minimal `POST /api/generate` with validation/timeout/abort (10.9.4) |
| Inference IPC | `electron/main.cjs` (`ollama:infer`/`ollama:infer:cancel`) + `preload.cjs` (`ollamaInfer`/`cancelOllamaInfer`) | Narrow, application-controlled endpoint; renderer never talks to Ollama (10.9.4) |
| Registry | `src/app/localIntelligence/registry.ts` | `ProviderRegistry` resolver |
| Service | `src/app/localIntelligence/service.ts` | `LocalIntelligenceService` facade |
| Public exports | `src/app/localIntelligence/index.ts` | `createDefaultService()` |
| UI | `src/app/localIntelligence/LocalIntelligencePanel.tsx` | Minimal advisory panel |
| Integration | `src/app/components/ComparisonWorkspace.tsx` | Advisory hint in footer |
| File analysis types | `src/app/fileAnalysis/types.ts` | FileAnalysis contracts + errors + data source (10.3) |
| File analysis engine | `src/app/fileAnalysis/engine.ts` | `FileAnalyzer` + pure signal extraction (10.3) |
| File analysis wiring | `src/app/fileAnalysis/index.ts` | `createDefaultAnalyzer()` (10.3) |

---

## BUILD STATE (Persistence)

| Aspect | File(s) | Notes |
|--------|---------|-------|
| Serialization | `electron/buildState.cjs` | serializeBuildState() — canonical state shape |
| Atomic write | `electron/buildState.cjs` | persistBuildState() — temp + fsync + rename |
| Auto-save | `electron/main.cjs` | setInterval 3s calls writeState() |
| Manual save | `electron/main.cjs` | build:saveProgress → writeState() |
| State cleanup | `electron/main.cjs` | fs.unlink(statePath) on success |
| Tests | `src/engine/__tests__/buildState.test.ts`, `buildStateAtomic.test.ts` | 18 tests |

---

## BUILD IDENTITY (Resume Validation)

| Aspect | File(s) | Notes |
|--------|---------|-------|
| Source fingerprint | `electron/buildIdentity.cjs` | SHA-256 of path|size|mtime|sha256 per file |
| Plan fingerprint | `electron/buildIdentity.cjs` | SHA-256 of profile + path|size|destPath per file |
| Resume decision | `electron/buildIdentity.cjs` | evaluateResume() — 5 sequential checks |
| Resume execution | `electron/main.cjs` | build:start reads .archive-state.json, calls evaluateResume, restores copied Set |
| Tests | `src/engine/__tests__/buildIdentity.test.ts` | 35 tests |

---

## IPC / PRELOAD

| Aspect | File(s) | Notes |
|--------|---------|-------|
| Bridge API | `electron/preload.cjs` | 53 methods via contextBridge |
| Type contracts | `src/types/electron.d.ts` | Full TypeScript interface for window.archiveMaster |
| Handler registry | `electron/main.cjs` | ipcMain.handle for every channel |
| Canonical doc | `docs/opencode/ipc-contracts.md` | Method list + payload shapes |

---

## RENDERER

| Aspect | File(s) | Notes |
|--------|---------|-------|
| Main component | `src/app/App.tsx` | ~2400 lines, all pages, build orchestration |
| Files component | `src/app/components/FilesPage.tsx` | ~1076 lines, independent component |
| Project schema | `src/app/projectSchema.ts` | Schema v2, validation, migration |
| i18n | `src/app/i18n/index.ts` | 5 languages (en, pt, es, de, fr) |
| UI primitives | `src/app/components/ui/` | 40+ Radix-based shadcn/ui components |
| Engine (shared) | `src/engine/` | plan, classify, format, deduplicate, timestamps |
| Type defs | `src/types/electron.d.ts` | IPC type contracts |

---

## TESTS

| Area | File(s) | Tests |
|------|---------|-------|
| Baseline gate | `npm run test:baseline` → `scripts/test-baseline.cjs` | full stack incl. E2E; non-zero exit on failure |
| Build report contract | `electron/__tests__/buildReport.regression.test.cjs` | dynamic naming, finalizeBuild paths, main.cjs canary (projectName/quality) |
| Report reconciliation | `electron/__tests__/buildReportReconcile.regression.test.cjs` | dynamic report allowed artifact, rogue root file rejected, .part/.tmp flagged |
| Thumbnail defaults | `electron/__tests__/thumbnailDefaults.regression.test.cjs` | q=20 default math, HEIC/JPG factors, validation bounds |
| Project schema lifecycle | `src/app/projectSchema.lifecycle.regression.test.ts` | defaults 20/ON, persistence roundtrip, rejection paths |
| Settings/security contract | `electron/__tests__/settingsContract.regression.test.cjs` | webPreferences isolation, no sharp/libvips/.node, gate scripts present, SHA-256 locked in UI source |
| Duplicate thumbs fixture | `electron/__tests__/duplicateThumbsFixture.regression.test.cjs` | identical thumb bytes never group; real dupes still found |
| E2E suites | `scripts/e2e/suiteA-build.cjs`, `suiteB-app.cjs`, `run-all.cjs`, `sourceIntegrity.cjs` | real Electron: build/report/reconcile/thumbs + catalog scroll/cache/selection/duplicates/settings/rejections |
| Build state | `src/engine/__tests__/buildState.test.ts`, `buildStateAtomic.test.ts` | 18 |
| Build identity | `src/engine/__tests__/buildIdentity.test.ts` | 35 |
| Build lifecycle | `src/engine/__tests__/buildLifecycle.test.ts` | 11 |
| Plan engine | `src/engine/__tests__/plan.test.ts` | 10 |
| Classify | `src/engine/__tests__/classify.test.ts` | 15 |
| Format | `src/engine/__tests__/format.test.ts` | 16 |
| Timestamp | `src/engine/__tests__/timestamp.test.ts` | 8 |
| Deduplicate | `src/engine/__tests__/deduplicate.test.ts` | 5 |
| Verify copy | `src/engine/__tests__/verifyCopy.test.ts` | 7 |
| Duplicate engine | `electron/__tests__/duplicateEngine.test.cjs` | 14 |
| Comparison IPC | `electron/__tests__/comparisonIpc.test.cjs` | 12 |
| Comparison math | `src/app/components/imageComparison.test.ts` | 37 |
| Comparison decisions | `src/app/components/comparisonDecisions.test.ts` | 17 |
| Text diff engine | `src/app/components/textComparisonDiff.test.ts` | 21 |
| Video math | `src/app/components/videoComparisonMath.test.ts` | 19 |
| PDF routing | `src/app/components/pdfComparison.test.ts` | 10 |
| Local intelligence | `src/app/localIntelligence/localIntelligence.test.ts` | 14 |
| Duplicate analysis | `src/app/localIntelligence/duplicateAnalysis.test.ts` | 15 |
| Comparison analysis | `src/app/localIntelligence/comparisonAnalysis.test.ts` | 29 |
| File analysis | `src/app/fileAnalysis/fileAnalysis.test.ts` | 28 |
| Ollama detection | `electron/__tests__/ollamaDetection.test.cjs` | 15 |
| Ollama models | `electron/__tests__/ollamaModels.test.cjs` | 24 |
| Capability validation | `src/app/localIntelligence/capabilityValidation.test.ts` | 22 |
| Ollama inference | `electron/__tests__/ollamaInference.test.cjs` | 11 |
| Local model provider | `src/app/localIntelligence/localModelProvider.test.ts` | 18 |
| Ollama adapter | `src/app/localIntelligence/ollamaAdapter.test.ts` | 8 |
| Inference safety | `src/app/localIntelligence/inferenceSafety.test.ts` | 24 |
| Model-backed file analysis | `src/app/localIntelligence/modelFileAnalysis.test.ts` | 7 |
| Model-backed duplicate analysis | `src/app/localIntelligence/modelDuplicateAnalysis.test.ts` | 9 |
| Model-backed comparison analysis | `src/app/localIntelligence/modelComparisonAnalysis.test.ts` | 11 |
| Hardening | `src/app/localIntelligence/localIntelligence.hardening.test.ts` | 10 |
| **Total** | **32 files** | **517 tests** |
| Config | `vitest.config.ts` | Includes `src/` and `electron/__tests__/` |

---

## BUILD SYSTEM

| Aspect | File(s) | Notes |
|--------|---------|-------|
| Vite config | `vite.config.ts` | React plugin, Tailwind CSS, per-mode CSP meta injection (`cspPlugin`) |
| TypeScript config | `tsconfig.json`, `tsconfig.node.json` | strict mode |
| ESLint | `eslint.config.js` | flat config, max-warnings 0 |
| Test runner | `vitest.config.ts` | node environment, globals |
| electron-builder | `package.json` (build section) | NSIS, ARM64, output: release/ |
| Installer | `npm run dist:win` | build:web + electron-builder + sign |
| Signing | `scripts/sign-release.ps1` | PowerShell signing script |
| Invariant check | `scripts/check-build-ui.cjs` | 19 automated BUILD UI checks |
| Doc validator | `scripts/check-documentation.cjs` | Documentation infrastructure checks |
| Canonical docs | `docs/opencode/` | PROJECT_MEMORY, SYSTEM_INDEX, CURRENT_STATE, DEVELOPMENT_RULES, CHANGELOG, FILES_ARCHITECTURE, BUILD_UI_ARCHITECTURE |

---

## RELEASE / VERSIONING

| Aspect | File(s) | Notes |
|--------|---------|-------|
| Version source | `package.json` `version` field | Currently 2.1.0 |
| Product name | `package.json` `productName` | ArchiveMaster |
| App ID | `package.json` `build.appId` | com.archivemaster.app |
| Canonical doc | `docs/opencode/release-and-versioning.md` | Needs update for current version |
