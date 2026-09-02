# PRODUCT MEGA BATCH 49-E — FINAL PHYSICAL UX CORRECTIONS & SCAN/BUILD CANCELLATION — v1.0

**Document:** ARCHIVEMASTER_PRODUCT_MEGA_BATCH_49E_FINAL_PHYSICAL_UX_CORRECTIONS.md
**Date:** 2026-09-02
**Baseline:** v2.3.0 / b496f13 / master · Windows · Electron 33.2.1 · Node v24.18.0. Immediate baseline: MB49-D. Provider: SiliconFlow.

## 1. Scope
Two focused manual-audit findings only: F1 (remove duplicated Scan UI during Workspace scanning) and F2 (Build Archive cancellation confirmation). No MB50+, no broad backlog, no new architecture.

## 2. F1 — duplicated Scan UI
**Observation**: during SCAN SOURCE the user saw TWO scan-progress blocks — a standalone "Scan" section ("Scanning Source… / X files / Cancel Scan") AND the Build Archive area's identical block.
**Root cause**: MB49-C kept a standalone running-only `<Section title="Scan">` which duplicated the Build Archive area's scan representation.
**Fix**: removed the standalone Scan section entirely. The Build Archive area now provides the single scan-progress representation ("Scanning Source… (X files)" + Cancel Scan while scanning; SCAN SOURCE when idle). SCAN SOURCE, scan execution/progress/cancellation (`scan:start`/`scan:progress`/`scan:cancel`), job registration (`workspace-scan`, activeScans, analysisJobs), scan index, completion, Archive Plan generation and Build Archive are all untouched.

## 3. F2 — Build Archive cancellation confirmation
**Current**: pressing the build Cancel control immediately stopped the build.
**Root cause**: no confirmation for a consequential cancellation.
**Fix**: the build Cancel control now opens a confirmation dialog "Cancel Build Archive?" with three choices:
- **Continue** — closes the dialog, leaves the build running with progress preserved; no cancellation.
- **Save Project & Close** — reuses the existing `saveProject()` (project-save architecture) and `window.close()`; honestly stops the running build via the existing `cancelBuild` (an interrupted build cannot resume the exact byte/file operation — stated in the dialog) and logs accordingly.
- **Cancel Build** — closes the dialog and runs the existing `stopBuild()` (reuses `cancelBuild(activeBuildIdRef.current)` + `setBuildStatus("idle")`); no second build, no locked state, no false completion.

The existing Scan (`Cancel Scan`) and Duplicate Analysis (`Cancel Analysis` confirmation) cancellation flows are untouched.

## 4. Safety / architecture
All invariants preserved (main fs authority, no renderer fs mutation, root/nested-root validation, Ignore List, SHA-256, recovery metadata, no-overwrite, Recycle Bin, exact-only cleanup, keeper protection, near/possible never destructive, stale revalidation, single engine, single active duplicate analysis / workspace scan, single job registry, explicit cancellation, interrupted≠completed, MB48 honest persistence). Build cancellation reuses the existing `cancelBuild`/`activeBuildIdRef` mechanism — no parallel cancellation system, no new persistence.

## 5. Tests
- **Unit — Vitest 1196/67 PASS** (MB49-C source-lock updated: no standalone `Section title="Scan"`; single `Scanning Source` representation lives in Build Archive; SCAN SOURCE + scan lifecycle intact).
- **tsc 0 · vite build 0 · check-build-ui 0 · check-documentation 0 · `node -c` PASS**.
- **E2E `suite-m49e.cjs` 10/10 PASS** (one real-Electron session): F1 — exactly one "Scanning Source" representation while scanning, scan completes → Archive Plan + BUILD ARCHIVE, no standalone "Scan" section; F2 — build starts, Cancel → "Cancel Build Archive?" dialog with Continue / Save Project & Close / Cancel Build, Cancel Build stops the build (idle BUILD ARCHIVE returns), second build starts, Continue closes the dialog without cancelling, app stable.

## 6. Regression
MB42 + MB46-B + MB47 + MB48 + MB49 + MB49-C + MB49-D + MB49-E all PASS, no FAIL entries.

## 7. Canonical dataset
`Geral` currently 913 files / 118 dirs (pre-existing external change). m49e verified `before == after` (913 → 913); the build wrote only to the isolated %TEMP% dest fixture (cleaned up).

## 8. Files changed
`src/app/App.tsx` (removed standalone Scan section; build-cancel confirmation dialog + `buildCancelOpen` + `saveProjectAndClose`), `src/app/components/findDuplicates.mb49.regression.test.ts` (F1 source-lock), `scripts/e2e/suite-m49e.cjs` (new), docs.

## 9. Remaining limitations
- "Save Project & Close" saves the project file and stops the running build; an interrupted build cannot resume the exact byte/file operation (honestly stated in the dialog + docs). No resumability is claimed.
- The build-cancel confirmation was physically verified with an isolated build (Cancel Build and Continue paths). "Save Project & Close" reuses the existing save/close path; a full manual audit may exercise it with a real project.

## 10. Final status
**IMPLEMENTATION COMPLETE — AWAITING MANUAL USER AUDIT** (per the release process; no MB50+, no broader backlog).