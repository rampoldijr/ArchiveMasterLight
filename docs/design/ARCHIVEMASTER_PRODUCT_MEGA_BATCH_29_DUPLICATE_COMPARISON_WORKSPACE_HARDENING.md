# PRODUCT MEGA BATCH 29 — DUPLICATE COMPARISON WORKSPACE HARDENING — v1.0

**Document:** ARCHIVEMASTER_PRODUCT_MEGA_BATCH_29_DUPLICATE_COMPARISON_WORKSPACE_HARDENING.md
**Date:** 2026-08-29
**Baseline:** v2.3.0 / b496f13 / 14.10-R1
**Protected subsystem:** Duplicate Analysis (engine, cache, concurrency, Find Duplicates, reporting) from MB25–28 — unchanged.

## 1. Objective
Harden the Duplicate Comparison Workspace UX/robustness: group position indicator, hardened Previous/Next, keyboard navigation, multi-file groups, SHA-256 identity display, match classification clarity, ESC/close/return behaviour. Read-only — no destructive operations added.

## 2. Files investigated
`ComparisonWorkspace.tsx` (header, GenericComparison, decision footer, deletion dialog), `FindDuplicatesPage.tsx` (comparison wiring), `FilesPage.tsx` (comparison wiring), `DuplicateGroup` type (`sha256` on group files), design primitives, MB25–28 docs + audit.

## 3. Root causes / gaps found
- No group position indicator (only file count was shown).
- No keyboard navigation (no arrow/Escape handlers).
- SHA-256 identity not displayed in comparison panels (group files carry `sha256` but it was dropped at the `FileSystemEntry` boundary).
- Match label was minimal ("Exact Match"/"Similar · N%"), not classifying Near/Possible.
- Navigation could leave stale decisions visible (workspace state persisted across group changes).

## 4. Changes
- `ComparisonWorkspace.tsx`:
  - New optional props `groupCurrent`/`groupTotal` → renders **Group N / M** (1-based) in the header.
  - Honest match label: `Exact · SHA-256 content match` / `Near duplicate · N%` / `Possible duplicate · N%` (from engine classification/similarity only — never manufactured).
  - Keyboard navigation while the workspace is mounted: **← Previous, → Next, Esc Close** with input/editable/select target filtering (never hijacks normal control behaviour).
  - `sha256ByPath` map from `duplicateGroup.files` (never recalculated) → `GenericComparison` displays the **SHA-256** as technical identity.
  - Boundary correctness preserved: Previous/Next already disabled by `canPreviousGroup/canNextGroup`.
- `FindDuplicatesPage.tsx` / `FilesPage.tsx`: wire `groupCurrent`/`groupTotal` and add `key={groupIndex}` so each group remounts cleanly (no stale decisions/files from the previous group).
- New source-lock unit test `comparisonWorkspace.hardening.test.ts` (7 tests) + real-Electron E2E `suite-m29-workspace.cjs`.

## 5. Tests
- Unit (`comparisonWorkspace.hardening.test.ts`): indicator props+render, keyboard handlers with filtering, sha256-by-path + SHA-256 label, match labels, per-group remount, no new destructive controls. **7/7 PASS.**
- E2E (`suite-m29-workspace.cjs`): 24 checks — Group 1/4→2/4→3/4→4/4, files change per group, Next disabled at final, Previous works, ArrowRight/ArrowLeft/Escape, SHA-256 value matches engine result, Exact label, 2- and 3-file groups fully represented, Escape/Close returns to results (preserved, no re-scan), reopen+navigate, no crash, **Geral unchanged (909→909)**. **24/24 PASS.**

## 6. Regression
tsc 0 · Vitest **807/59 PASS** · vite build PASS · check-build-ui PASS · check-documentation PASS · `node -c` main/preload/duplicateEngine PASS. MB25/MB26/MB27/MB28 E2E suites all PASS. Engine, cache, concurrency, Find Duplicates, reporting, Catalog, Build untouched.

## 7. Limitations / deferred
- SHA-256 shown in the generic comparison panels (image/text/PDF/video renderers keep their own focused views).
- Similarity percentage only shown when the engine supplies it (near/possible); exact always shown as exact content match.
- Per-group remount (key) means comparison metadata is reloaded on navigation — correctness over animation.

## 8. Classification
**A — FULLY VALIDATED** (group position, navigation boundaries, keyboard nav, multi-file handling, SHA-256 identity, match clarity, and close/return behaviour all implemented and verified on the real Electron app; dataset intact; no regressions).