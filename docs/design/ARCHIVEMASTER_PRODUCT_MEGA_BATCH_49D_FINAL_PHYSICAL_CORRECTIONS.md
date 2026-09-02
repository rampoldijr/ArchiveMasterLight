# PRODUCT MEGA BATCH 49-D — FINAL PHYSICAL CORRECTIONS & BUILD STATE INTEGRITY — v1.0

**Document:** ARCHIVEMASTER_PRODUCT_MEGA_BATCH_49D_FINAL_PHYSICAL_CORRECTIONS.md
**Date:** 2026-09-02
**Baseline:** v2.3.0 / b496f13 / master · Windows · Electron 33.2.1 · Node v24.18.0. Immediate baseline: MB49-C. Provider: OpenCode.

## 1. Objective
Correct three remaining physically verified issues: (A) Build Archive false "No scan data available" error after a successful SCAN SOURCE; (B) Catalog Viewer Details UX (content too far down / poor viewport use); (C) HEIC/Preview thumbnail indicators too large. No MB50+, no broad backlog, no new architecture.

## 2. Root causes

### A. Build Archive "No scan data available"
- The workspace scan index (`scanDatabases`, main-process in-memory) **does not survive a full application restart**.
- MB48 persists job **metadata**; on restart, the reconstructed `completed` workspace-scan job has `meta.scanId`.
- The MB47 reconnect effect restored that completed job as `scanStatus='complete'` + `lastScanId` **without verifying the scan data still existed**, so Build Archive → `plan:build(lastScanId)` referenced a scanId with no index → main correctly threw "No scan data available. Scan a source folder first." — a false error from the user's perspective (the scan had succeeded, but only in-memory).
- In-session (no restart) the scan data is present and `plan:build` succeeds.

### B. Catalog Details UX
- The Details table lived in normal page flow with no contained height and a `w-full` table in `overflow-hidden`-style wrapper — content positioned low and truncated; no Explorer-like contained scroll region with a visible header.

### C. HEIC/Preview indicators
- The thumbnail card used full-size `StatusBadge` components ("preview" / "HEIC Support") that visually dominated the thumbnail.

## 3. Implementation
- **A**: added `scan:hasData` IPC (main-authoritative check that `scanDatabases` still holds the scanId). The App.tsx reconnect effect now, before restoring a completed job, verifies the scan index actually exists; if it is gone (restart), it does **not** claim `scanStatus='complete'`/`lastScanId`, logs an honest warning ("data no longer available — run SCAN SOURCE again"), and leaves the Workspace ready for a fresh scan. Build Archive then behaves honestly: succeeds when a valid in-session scan exists, cleanly errors ("No scan data available. Scan a source folder first.") only when no valid scan data exists.
- **B**: Catalog Details is now a contained scroll region (`max-h-[55vh] overflow-auto`) with a **sticky** table header (`thead sticky top-0 z-10 bg-surface`) and a `min-w-max` table with `whitespace-nowrap` cells — Name, Date, Size, Type (+ relPath) fully visible with horizontal scrolling contained in the region; vertical space used efficiently; List/Thumbnails/Compact unchanged.
- **C**: the thumbnail card's Preview/HEIC indicators are now compact inline `text-metadata` chips (`preview`, `HEIC`) instead of large StatusBadges; the thumbnail remains visually dominant.

## 4. Safety / architecture
All invariants preserved (main fs authority, no renderer fs mutation, root/nested-root validation, Ignore List, SHA-256, recovery metadata, no-overwrite, Recycle Bin, exact-only cleanup, keeper protection, near/possible never destructive, stale revalidation, single engine, single active duplicate analysis / workspace scan, single job registry, explicit cancellation, interrupted≠completed, MB48 honest persistence). No second scan engine/registry/persistence.

## 5. Tests
- **Unit — Vitest 1196/67 PASS** (+ MB49-C source-lock updated for the contained scroll region).
- **tsc 0 · vite build 0 · check-build-ui 0 · check-documentation 0 · `node -c` PASS**.
- **E2E `suite-m49d.cjs` 11/11 PASS** (3 real-Electron sessions): A) SCAN SOURCE → scan data available in-session → `plan:build` succeeds (no false error); B) after restart → `scan:hasData` honestly false → `plan:build` honestly rejects → the Workspace does NOT claim a completed scan (`Last scan:` absent; SCAN SOURCE ready) → a fresh SCAN SOURCE completes → `plan:build` succeeds; C) invalid build (no scan) → clean honest error + app stable. `suite-m49c.cjs` re-run green (Details scroll check updated).

## 6. Regression
MB26 + MB39–MB49 suites (m26, m39, m40, m41, m42, m43, m44, m45, m46-b, m47, m47b, m48, m49, m49c, m49d) all PASS, no FAIL entries.

## 7. Canonical dataset
`Geral` currently 913 files / 118 dirs (pre-existing external change). m49d verified `before == after` (913 → 913).

## 8. Files changed
`electron/main.cjs` (`scan:hasData` IPC), `electron/preload.cjs`, `src/types/electron.d.ts`, `src/app/App.tsx` (reconnect data-integrity guard), `src/app/components/CatalogViewer.tsx` (Details scroll region + sticky header; compact HEIC/preview chips), `src/app/components/findDuplicates.mb49.regression.test.ts`, `scripts/e2e/suite-m49c.cjs` (scroll assertion), `scripts/e2e/suite-m49d.cjs` (new), docs.

## 9. Remaining limitations
- Completed scan data remains in-memory (scanDatabases) and does not survive restart — now honestly surfaced (re-scan required) rather than producing a false error. Persisting scan results is a future-architecture decision.
- Catalog Details column resizing is not implemented (out of scope; contained horizontal scroll satisfies accessibility).

## 10. Final status
**IMPLEMENTATION COMPLETE — AWAITING MANUAL USER AUDIT** (per the release process; no MB50, no broader MB49 backlog).