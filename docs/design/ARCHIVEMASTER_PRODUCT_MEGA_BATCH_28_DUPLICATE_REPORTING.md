# PRODUCT MEGA BATCH 28 — DUPLICATE ANALYSIS: REPORTING & EXPORT — v1.0

**Document:** ARCHIVEMASTER_PRODUCT_MEGA_BATCH_28_DUPLICATE_REPORTING.md
**Date:** 2026-08-29
**Baseline:** v2.3.0 / b496f13 / 14.10-R1
**Prerequisite:** MB25–MB27 (engine hardening, Find Duplicates tool, cache/concurrency).

## 1. Objective
Non-destructive **Reporting/Export** for Find Duplicates: export the current analysis result to JSON and CSV via the native save dialog. Strictly ANALYZE → REVIEW → EXPORT; no duplicate deletion/movement.

## 2. Architecture
The report is generated **from the already-computed engine result** (renderer-side pure builders); it never re-runs analysis. Save uses the established secure pattern (mirror of project save): renderer → preload → native save dialog → main writes the chosen path.

## 3. Export formats
- **JSON** (`duplicateReport.ts` → `buildReportJson`): stable `{ reportType, version, generatedAt, status, cancelled, hasErrors, sources, options, summary, groups[], errors[] }`; summary = totalFiles, duplicate/exact/near/possible groups, totalDuplicateFiles, potentialSavings, errors, cacheHits/Misses/hashOperations; groups carry id/type/classification/similarity/mediaType/fileCount/totalSize/potentialSavings/recommendedIdx/files (path/name/size/extension/mtime/sha256 when present). Optional fields omitted — never fabricated.
- **CSV** (`buildReportCsv`): one row per duplicate file; header `Group,Classification,Filename,Full Path,Size,SHA-256,Group Savings`; proper CSV escaping (commas/quotes/newlines), UTF-8 BOM for Excel/Unicode, CRLF.

## 4. Files changed
- `electron/main.cjs`: `dialog:saveReport` (native dialog, json/csv filters) + `report:writeFile` (mkdir + write).
- `electron/preload.cjs`: `saveReportDialog`, `writeReportFile`.
- `electron/e2eBridge.cjs`: stub `dialog:saveReport` for E2E.
- `src/app/components/duplicateReport.ts` (new pure builders) + `duplicateReport.test.ts` (10 tests).
- `src/app/components/FindDuplicatesPage.tsx`: Export Report row (JSON/CSV buttons) in success and cancelled result sections; export confirmation/error line; save-dialog cancel = silent no-op.
- `scripts/e2e/suite-m28-reporting.cjs` (new).

## 5. Security model
Renderer never gains arbitrary fs access: it requests a destination through the native dialog (`dialog:saveReport`) and writes only via `report:writeFile` to the user-chosen path. No `nodeIntegration`, no elevated privileges, no source mutation.

## 6. Behaviour
- Success/Partial/Cancelled/Empty all exportable; status reflected in the report (cancelled → `status:'cancelled'`, partial → includes errors).
- Export does not re-run analysis, does not touch source folders, duplicate files, hash cache, project/build state, or an active analysis.
- Save-dialog cancel → no error; success → confirmation with path; failure → clear error without crash.

## 7. Tests
- Unit (`duplicateReport.test.ts`): JSON structure/summary/optional-fields, cancelled/partial/empty, CSV header/rows/escaping/BOM/Unicode/Windows paths/near-possible classification. **10/10 PASS.**
- E2E (`suite-m28-reporting.cjs`): UI analyze → Export JSON (physical file valid, summary matches, unicode + Windows paths) → Export CSV (rows/columns/BOM/unicode) → cancel dialog (no error, no file change) → no crash → **Geral unchanged (909→909)**. **18/18 PASS.**

## 8. Regression
tsc 0 · Vitest **800/59 PASS** (one pre-existing transient flake observed once, re-run green) · vite build PASS · check-build-ui PASS · check-documentation PASS · `node -c` main/preload/duplicateEngine/e2eBridge PASS. MB25/MB26/MB27 E2E suites all PASS.

## 9. Limitations / deferred
- PDF export not added (would require disproportionate new infrastructure) — deferred.
- Report history / saved-analysis comparisons / cleanup workflows / project integration deferred (report structure is forward-compatible: stable `reportType`/`version`/`summary`/`groups`).
- CANCELLED exports are supported and clearly marked; EMPTY exports produce a valid zero-group report.

## 10. Classification
**A — FULLY VALIDATED** (JSON + CSV export implemented and validated end-to-end on the real Electron app; physical exported files verified; dataset intact; no regressions).