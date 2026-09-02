# PRODUCT MEGA BATCH 49-C — FINAL PHYSICAL CORRECTIONS FROM MANUAL AUDIT — v1.0

**Document:** ARCHIVEMASTER_PRODUCT_MEGA_BATCH_49C_FINAL_PHYSICAL_CORRECTIONS.md
**Date:** 2026-09-02
**Baseline:** v2.3.0 / b496f13 / master · Windows · Electron 33.2.1 · Node v24.18.0. Immediate baseline: MB49. Provider: SiliconFlow.

## 1. Scope
Focused corrections only (manual-audit findings); no MB50+, no broader MB49 backlog, no new architecture.

## 2. Corrections

### 2.1 Find Duplicates — Re-run / Cancel Analysis
**Root cause**: the `cancelling` flag was set on cancel and never reset, so after cancelling one run, a subsequent **Re-run** started with `cancelling` still `true` → the `Cancel Analysis` button (`disabled={cancelling}`) stayed disabled and the Re-run could not be cancelled.
**Fix**: `startAnalysis` (including Re-run) resets `cancelling`/`cancelConfirm`; the completion/error paths also reset `cancelling`. Cancellation still uses the existing explicit confirmation + `cancelDuplicateAnalysis`; the single-active guard and MB48 job lifecycle are untouched. Verified: Re-run → Cancel enabled → cancel works → no duplicate running job.

### 2.2 Catalog Viewer — remove "Find Duplicates"
**Root cause**: a now-obsolete in-viewer Find Duplicates button (duplicated the dedicated page).
**Fix**: removed the toolbar button and the unused `runFindDuplicates`/`dupsRunning`/`setDupsGroups` wiring. The underlying `analyzeDuplicates` IPC and `dupsGroups` filtering (used by the catalog's duplicate display) remain intact. The dedicated Find Duplicates page is untouched. Physically verified the button is gone from the Catalog Viewer content (the sidebar nav label legitimately remains).

### 2.3 Catalog Viewer — Details view
**Root cause**: the Details table used `w-full` inside `overflow-hidden`, so columns/content exceeding the viewport were silently hidden (name truncated at 200px), with no horizontal access.
**Fix**: the Details container is now `overflow-x-auto` and the table `w-full min-w-max` with `whitespace-nowrap` cells — Name, Date, Size, Type (and the relative path) are fully visible and horizontally scrollable when the window narrows; the table reflows responsively. Details/List/Thumbnails/Compact architecture preserved (the other three views unchanged). Column resizing not introduced (no heavy grid framework).

### 2.4 Workspace — remove redundant Scan presentation
**Root cause**: the "Scan" Section (title + idle explanatory text) remained above Build Archive/Archive Plan, duplicating the SCAN SOURCE action.
**Fix**: the Section now renders **only while a scan is actually running** (operational "Scanning Source…" + Cancel Scan feedback); when idle it is fully hidden. SCAN SOURCE, Archive Plan generation, Build Archive, scan engine, job lifecycle, persistence and cancellation are untouched. Verified: idle hidden; SCAN SOURCE runs; Archive Plan + Build Archive present.

### 2.5 Comparison Workspace — Model Analysis position
**Verified (no change needed)**: Model Analysis is already positioned above the comparison grid (collapsed, `shrink-0` strip after the header). Physically confirmed Model Analysis appears above FILE A in the DOM/geometry. No redesign; 2–6 columns, horizontal scrolling, RECOMMENDED alignment, per-column actions, and the confirmed-working selection/cancel items untouched.

## 3. Safety / architecture
All invariants preserved (main fs authority, no renderer fs mutation, root/nested-root validation, Ignore List, SHA-256, recovery metadata, no-overwrite, Recycle Bin, exact-only cleanup, keeper protection, near/possible never destructive, stale revalidation, single engine, single active duplicate analysis / workspace scan, single job registry, explicit cancellation, interrupted≠completed, MB48 honest persistence). No new architecture; reuse of the existing cancellation mechanism and active-analysis guard.

## 4. Tests
- **Unit — Vitest 1196/67 PASS** (+5 MB49-C source-lock assertions in `findDuplicates.mb49.regression.test.ts`: Re-run cancelling reset, Cancel enabled unless cancelling, Catalog button removed + Details scroll container, Workspace Scan section running-only, Model Analysis above grid).
- **tsc 0 · vite build 0 · check-build-ui 0 · check-documentation 0 · `node -c` PASS**.
- **E2E `suite-m49c.cjs` 14/14 PASS** (one real-Electron session): A) first analysis cancelled via confirmation; Re-run → Cancel Analysis enabled; Re-run cancelled; no duplicate running job. C) idle Scan section hidden; SCAN SOURCE present + runs; Archive Plan generated; Build Archive present. B) Find Duplicates button gone from Catalog content; Details horizontal-scroll container; Name/Date/Size/Type headers; List/Thumbnails/Compact/Details all switch. D) Model Analysis appears above FILE A.
- **Regression**: m26 (cancel confirmation flow), m49, m42 all PASS; full Vitest green.

## 5. Canonical dataset
`Geral` currently **913 files / 118 dirs** (external pre-existing +4 since 16/08; not caused by this or prior batches). m49c verified `before == after` (913 → 913).

## 6. Files changed
`src/app/components/FindDuplicatesPage.tsx` (cancelling reset), `src/app/components/CatalogViewer.tsx` (remove button + unused wiring; Details scroll), `src/app/App.tsx` (Scan section running-only), `src/app/components/findDuplicates.mb49.regression.test.ts` (+5), `scripts/e2e/suite-m49c.cjs` (new), docs.

## 7. Remaining limitations
Details view does not implement user-resizable columns (out of scope; horizontal scroll satisfies accessibility). Catalog Viewer Details content requires an archive/disc to be loaded to show rows (headers verified; empty state otherwise). No other findings.

## 8. Final status
**IMPLEMENTATION COMPLETE — AWAITING MANUAL USER AUDIT** (per the manual-audit release process; do not proceed to the broader MB49 backlog or MB50).