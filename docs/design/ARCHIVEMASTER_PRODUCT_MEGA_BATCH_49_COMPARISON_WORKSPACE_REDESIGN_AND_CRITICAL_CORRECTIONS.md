# PRODUCT MEGA BATCH 49 — COMPARISON WORKSPACE REDESIGN & CRITICAL PHYSICAL CORRECTIONS — v1.0

**Document:** ARCHIVEMASTER_PRODUCT_MEGA_BATCH_49_COMPARISON_WORKSPACE_REDESIGN_AND_CRITICAL_CORRECTIONS.md
**Date:** 2026-09-02
**Baseline:** v2.3.0 / b496f13 / master · Windows · Electron 33.2.1 · Node v24.18.0. Immediate baseline: MB48. Authoritative correction backlog: `docs/ARCHIVEMASTER_PRODUCT_MEGA_BATCH_49_POST_MB48_PHYSICAL_AUDIT.mb`.

## 1. Objective
Correct and stabilize the physically-verified defects from the post-MB48 audit, primarily the Comparison Workspace, without weakening any safety/continuity contract. No MB50+ future work.

## 2. Discovery (per defect)
- **Workspace duplicated Scan text**: `App.tsx` Section "Scan" idle branch showed explanatory text duplicated by Build Archive. Operational scan state is conveyed by the running "Scanning Source…" + Cancel Scan; the idle text had no independent operational purpose.
- **Progress**: `ProgressBar` indeterminate branch rendered the fill with `style=undefined` → the fill div stretched to full width → visually looked 100% complete during active work.
- **Cancellation**: `Cancel analysis` cancelled immediately with no confirmation; audit required an explicit dialog.
- **Selection**: rows were checkbox-only; click/Ctrl/Shift range selection absent.
- **Comparison Workspace**: Model Analysis lived in the (tall, non-scrolling) footer with the decision cards; on short windows it could crowd/overlap the grid. Six-column columns could shrink to unusable widths; Recommended label could wrap, misaligning headers.
- **Catalog Viewer View**: a Radix dropdown with a different taxonomy (Large/Medium/Small Icons); the audit requires a working Details/List/Thumbnails/Compact selector.
- **Sensitivity / semantic classification**: engine supports exact (SHA-256) + image-similarity (perceptual) only. The threshold path (`applySensitivityFilter`) is correct and unit-tested; the physical "value doesn't change results" is because re-analysis is required and qualifying image-similarity data must exist. Honest semantic bands beyond a similarity threshold are NOT supported by the existing model → documented limitation (no fabricated scores/classes).

## 3. Root causes
- ProgressBar indeterminate → full-width fill.
- No cancel confirmation path.
- No row-click selection model.
- Workspace footer non-scrolling + Model Analysis in footer.
- CatalogViewer used a Radios-style dropdown; taxonomy mismatch.
- Dataset note: the canonical `Geral` set now contains **913** files (3 zero-byte) — files were added externally on 16/08 (pre-existing; not caused by MB49; every MB49 suite verified `before == after`, i.e., no mutation by this batch). The documented 909 baseline is stale; affected suite assertions (m26 UI count, m27 direct-engine count) were updated to the real current dataset.

## 4. Implementation
- **`ProgressBar.tsx`**: indeterminate renders a 35%-width pulsing segment (never 100%); bar height increased (h-2.5). Determinate uses the real value.
- **`FindDuplicatesPage.tsx`**: Cancel Analysis now opens an explicit confirmation dialog ("Cancel Analysis?" / Continue / Cancel Analysis); confirming issues the existing cancel and shows "Cancelling…"; Continue leaves the run unchanged. Added row-click selection: click selects one, Ctrl/Cmd-click toggles, Shift-click selects the range from the anchor (wired to table rows and thumbnail tiles). Sensitivity hint now states "re-run analysis to apply".
- **`ComparisonWorkspace.tsx`**: Model Analysis moved ABOVE the grid (collapsed by default) in a `shrink-0` strip — it can never cover images. The decision-card footer was replaced with a compact persistent bottom action bar (Keep All / Skip / Delete Marked Files / Close + marked count + potential savings + deletion summary). Per-column Keep/Delete/Set-as-Keeper actions wired through to ImageComparison columns.
- **`ImageComparison.tsx`**: per-column actions (Open File, Open Folder, Set as Keeper, DecisionControls Keep/Delete); grid scrolls horizontally at narrow widths (`minWidth: columns*280px`); Recommended label non-wrapping (`whitespace-nowrap`, fixed header height).
- **`CatalogViewer.tsx`**: replaced the Radix View dropdown with a native `select[aria-label="Catalog view"]` offering Details / List / Thumbnails / Compact (mapped to the existing details/list/large/small render modes). Selection/presentation data unchanged.
- **`App.tsx`**: removed the duplicated Scan explanatory text (SCAN SOURCE + Build Archive + scan lifecycle untouched).

## 5. Safety
All invariants preserved: main fs authority, no renderer fs mutation, root/nested-root validation, Ignore List authority, SHA-256 identity, recovery metadata, no-overwrite recovery, Recycle Bin only, exact-only cleanup, keeper protection, near/possible never destructive, stale revalidation, single engine, single active duplicate analysis / workspace scan, single job registry, explicit cancellation only, interrupted never presented as completed, MB48 metadata-only persistence honest.

## 6. Tests
- **Unit — Vitest 1191/67 PASS** (+12 MB49 source-lock: indeterminate bar, cancel dialog, selection model, workspace layout, bottom bar, horizontal-scroll grid, recommended alignment, per-column actions, Workspace text removed + SCAN SOURCE retained, Catalog Viewer select, no renderer fs, exact-only cleanup). Updated MB46 source-lock ("Open Folder" per the authoritative column contract).
- **tsc 0 · vite build 0 · check-build-ui 0 · check-documentation 0 · `node -c` PASS**.
- **E2E `suite-m49.cjs` 17/17 PASS** (one session, real Electron): Workspace text removed + SCAN SOURCE works; click/Ctrl selection; Cancel confirmation dialog + Continue keeps running; Comparison Workspace opens, Model Analysis above grid, persistent bottom bar, 3 columns, per-column actions, window-resize reflow; Catalog Viewer View select + switching; no crash. Also m26 cancellation flow updated to the new confirmation step.

## 7. Regression
MB27/MB39–MB49 suites all PASS (m26, m27-perf, m39, m40, m41, m42, m43, m44, m45, m46-b, m47, m47b, m48, m49) — no FAIL entries.

## 8. Canonical dataset
`Geral` currently **913 files / 118 dirs** (external pre-existing change of +4 image/svg files, 16/08). MB49 verified `before == after` (913 → 913) in every suite; no mutation by this batch. Suite assertions (m26 → 910 UI-analysed; m27 → 913 engine) reflect the real dataset.

## 9. Performance / storage
No new IPC/job/persistence; progress stays engine-driven and throttled; comparison rendering unchanged (columns use existing math); Catalog Viewer view switches reuse existing render branches (no re-load).

## 10. Limitations / deferred
- **Sensitivity semantic bands**: honest classification beyond a similarity threshold is not supported by the existing engine (exact + perceptual similarity only); the threshold filter is authoritative and the limitation is documented rather than fabricating scores. Changing sensitivity requires re-running the analysis (hint added).
- **Rename popup** (P2): the design-system Dialog is standard and layered; no functional defect found in this session — noted as P2 with no code change beyond existing design.
- **Delete Marked Files**: behavior was already correct (exact-only, keeper-protected, confirmation + Recycle Bin, MB44); re-verified by m44/m46 regression; the workspace now also exposes it via the bottom action bar.
- **Future MB50–MB55**: not implemented (capacity management, .archive index, global search, settings DB manager, multi-tab).

## 11. Files changed
`src/app/components/ui/design/ProgressBar.tsx`, `src/app/components/FindDuplicatesPage.tsx`, `src/app/components/ComparisonWorkspace.tsx`, `src/app/components/ImageComparison.tsx`, `src/app/components/CatalogViewer.tsx`, `src/app/App.tsx`, `src/app/components/findDuplicates.mb49.regression.test.ts` (new), `src/app/components/findDuplicates.mb46.regression.test.ts` (label update), `scripts/e2e/suite-m49.cjs` (new), `scripts/e2e/suite-m26-duplicates.cjs` (cancel confirmation + dataset count), `scripts/e2e/suite-m27-perf.cjs` (dataset count), docs.

## 12. Final classification
**B — IMPLEMENTED, LIMITED VALIDATION** (DeepSeek v4 Flash): all P0–P3 corrections implemented and physically verified in the real Electron application (17/17 E2E + regression + gates), but — per the audit's release principle — full closure requires the independent audit to validate the physical corrections before "A". Duplicate Sensitivity semantics and the Rename popup remain documented P2 items; future MB50+ deferred.