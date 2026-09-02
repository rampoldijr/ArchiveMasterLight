# PRODUCT MEGA BATCH 26 — DUPLICATE ANALYSIS PHASE 2 / FIND DUPLICATES TOOL — v1.0

**Document:** ARCHIVEMASTER_PRODUCT_MEGA_BATCH_26_FIND_DUPLICATES_TOOL.md
**Date:** 2026-08-29
**Baseline:** v2.3.0 / b496f13 / 14.10-R1
**Prerequisite:** Phase 1 (MB25) hardened engine, cancellation, streaming SHA-256, result status.

## 1. Objective
Turn the hardened Duplicate Engine into a real user-facing **Find Duplicates** workflow: folder selection, pre-analysis options, progress/cancel, results with duplicate groups, selection, and Comparison Workspace integration. Analysis-only — no destructive actions.

## 2. Engine/API changes (additive, Phase 1 preserved)
- `electron/duplicateEngine.cjs`: `analyzeDuplicates` / `analyzeImageSimilarity` / `analyzeAll` now accept `string | string[]` roots (multi-folder, merged into one list so groups span folders) and an optional `options` `{ recursive, minSize, maxSize }`. Backward-compatible (single-path calls unchanged).
- `electron/main.cjs`: `files:duplicates` accepts `paths: string[]` + `options`; forwards them to the engine.
- `electron/preload.cjs`: `analyzeDuplicates(paths, type, options)` forwards arrays/options.

## 3. UI (new)
- `src/app/components/FindDuplicatesPage.tsx`: folders to analyse (add via secure `dialog:openDirectories`, multi, remove, empty state); options (Include subfolders ON, min/max size); method note (size → SHA-256 → confirmed; perceptual = possible/near); progress (phase label + counts + ProgressBar) with visible **Cancel analysis** (Phase 1 IPC); results (Files analysed, groups, potential savings, errors, MetricTiles); duplicate groups (number, type badge Exact/Near/Possible, file count, size, savings, file list with sizes); selection (Select group / Select all groups / Clear / per-file checkboxes); **Compare** → existing `ComparisonWorkspace` (with Previous/Next group navigation); states: success / partial ("completed with errors") / cancelled ("Analysis cancelled") / empty ("No duplicate files found").
- `src/app/App.tsx`: new nav entry **Find Duplicates** (Browse group) + page render.

## 4. E2E (`scripts/e2e/suite-m26-duplicates.cjs`) — all PASS on real Electron
Open page · add one folder · add multiple · remove · complete analysis · groups (2) · file count (5) · exact grouping · savings · select group · select individual · select all · clear · open Comparison Workspace · observe scanning/hashing (phase=hashing on a slow 2500-file fixture) · cancel (cancelled banner) · partial/error (nonexistent folder → "completed with errors" + results) · empty state · real dataset (Geral 909 files, groups rendered) · no crash · **dataset unchanged (Geral 909→909)**.

## 5. Automated gates
tsc 0 · Vitest **785/59 PASS** (engine suite 28/28, incl. new multi-root/recursive/min/max tests; one pre-existing transient flake observed once, suite re-ran green) · vite build PASS · check-build-ui PASS · check-documentation PASS · `node -c` main/preload/duplicateEngine PASS.

## 6. Security
No new privileged surface: renderer → preload → IPC → main → filesystem; folder selection uses the existing `dialog:openDirectories`; no `nodeIntegration`; no destructive duplicate actions added.

## 7. Deferred (documented, per scope)
- Reporting/export of results (clean path exists but out of scope — Phase 2.x/3).
- Delete/move duplicates (future workflow with a separate safety design).
- Project integration ("send to project"), SHA-256 cache reuse, bounded hashing concurrency, multi-root further optimisation.

## 8. Regression
All Phase 1 behavior and MB20–25 features preserved; consumers (`FilesPage`, `CatalogViewer`) unchanged; gates green.

## 9. Classification
**A — FULLY VALIDATED** for Phase 2 scope (real Electron workflow + filesystem integrity verified; no regressions).