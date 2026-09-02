# PRODUCT MEGA BATCH 39 — FIND DUPLICATES — FOLDERS TO ANALYSE — v1.0

**Document:** ARCHIVEMASTER_PRODUCT_MEGA_BATCH_39_FOLDERS_TO_ANALYSE.md
**Date:** 2026-08-30
**Baseline:** v2.3.0 / b496f13 / 14.10-R1 · Windows · Electron real (Electron 33.2.1, Node v24.18.0). Immediate validated baseline: MB38 — A (read-only audit).

## 1. Baseline
See above. MB39 is the first implementation batch after the MB38 discovery/architecture contract.

## 2. Documents read
Master plan (`docs/ARCHIVEMASTER_DUPLICATE_ANALYSIS_IMPLEMENTATION_MASTER_PLAN.md`), MB38 UI architecture audit, CURRENT_STATE, CHANGELOG, BASELINE, DESIGN_SYSTEM.

## 3. Architecture inspected
`electron/fileSystem.cjs` (`getVolumes`), `electron/main.cjs` (`files:locations`, `files:duplicates`), `electron/duplicateEngine.cjs` (`analyzeDuplicates`/`analyzeImageSimilarity` root handling), `electron/preload.cjs` (`getLocations`), `FindDuplicatesPage.tsx` (folders state, analysis, cleanup), MB38 §8 contract.

## 4. Existing functionality reused
- `getLocations()` IPC / `fileSystem.getVolumes()` for drive discovery (no new IPC, no renderer fs, no PowerShell).
- Existing `dialog:openDirectories` "Add folder" picker — preserved unchanged.
- Existing analysis-root model (`folders: string[]`) — drives and folders share the SAME roots array, so analysis/cleanup/preview/execution/recovery semantics are unchanged.
- Existing `duplicateEngine` — authoritative; only an additive root-pruning helper was added (results identical).
- Design System components + the page's existing checkbox styling.

## 5. Files changed
- `electron/duplicateEngine.cjs`: added pure `pruneRoots(roots)` + `isInsidePath(child,parent)` (normalize → case-insensitive exact dedupe → drop roots nested inside another selected root, via `path.relative`, no separator-concatenation bugs, deterministic ancestor-first order). Applied in `analyzeDuplicates` and `analyzeImageSimilarity` entry points (so `analyzeAll` inherits it). Exported.
- `electron/main.cjs`: `files:duplicates` handler now rejects non-absolute roots (`Analysis roots must be absolute paths.`) — main-authoritative guard (additive).
- `src/app/components/FindDuplicatesPage.tsx`: "Folders to analyse" section now has a "This PC → Devices and drives" block (volumes from `getLocations`, per-drive checkbox, drive root added to the same `folders` roots), a "Selected locations" list (drives + folders, each removable), updated empty state, and the existing Add folder button. `getLocations` added to the page's api surface. Drive selection/deselection uses the same roots array.
- `src/app/components/findDuplicates.folders.regression.test.ts` (new, source-lock).
- `electron/__tests__/duplicateEngine.test.cjs` (pruneRoots + nested-parity tests).
- `scripts/e2e/suite-m39-folders.cjs` (new).
- `scripts/e2e/suite-m26-duplicates.cjs`: TEST 14 selector narrowed to `:not([aria-label^="Select drive"])` so the new drive checkboxes don't collide.

## 6. UI changes
Folders to Analyse →
- **This PC** (uppercase label) → **Devices and drives**: one accessible checkbox per volume (label `Select drive Local Disk (C:)`), drive icon, `Local Disk (X:)` name (from `getVolumes`; no fabricated labels) and root `X:\`.
- **Selected locations**: the consolidated list of analysis roots (drives + folders), each with a remove button (unchanged `title="Remove folder"`/aria-label so existing suites remain green).
- Empty state: "No locations selected — add a folder or select a drive to start."
- Add folder button unchanged.

## 7. Drive discovery implementation
Reuses `getLocations()` (main `fileSystem.getVolumes()`, Windows A–Z `statSync`). No new IPC, no renderer fs/shell/PowerShell. Volumes render with the existing `Local Disk (X:)` label and root path — no invented labels, no free-space.

## 8. Selection model
One authoritative `folders: string[]` roots array. Drive checkbox checked ⇔ normalized drive root present; toggling adds/removes the root. Folder picker appends paths (deduplicated case-insensitively via the same `sameRoot` helper). Analysis, Cleanup Preview, and Cleanup Execution all consume this same array — unchanged.

## 9. Root normalization/deduplication
Renderer: `sameRoot` (normalize `\\`/`/` → `\`, ensure trailing `\`, lowercase) for drive/folder comparison and case-insensitive add-dedupe. Engine (`pruneRoots`): `path.normalize` → exact dedupe (case-insensitive on win32) → nested pruning.

## 10. Nested-root handling
Rule (documented): when one selected root contains another, the engine scans the ancestor only and prunes the descendant — a tree is never scanned twice. `path.relative` is used (handles drive roots and sibling-prefix false positives correctly). Visible selections are preserved in the UI; only the scan avoids redundancy. Results are identical to scanning the ancestor (proven by the unit parity test).

## 11. Main-side validation
`files:duplicates` rejects non-absolute roots. Unreadable roots continue to surface through the engine's per-root error collection (status `partial`). No allowed-root/security bypass introduced.

## 12. Security assessment
No renderer fs/shell/PowerShell access added; drive data comes from the existing structured `files:locations` IPC; roots still validated in main; duplicate engine, cleanup, and recovery semantics untouched.

## 13. Tests
- Unit (`duplicateEngine.test.cjs`): `isInsidePath` (nesting, drive root, equal, ancestor-not-inside, sibling-prefix, cross-drive), exact dedupe (case-insensitive), nested pruning, siblings/different drives, drive+folder-under-drive, determinism/empty entries, and **analysis parity** (`analyze([root, sub])` ≡ `analyze([root])` — same `totalFiles` and groups).
- Source-lock (`findDuplicates.folders.regression.test.ts`, 5): This PC/Devices rendered, getLocations used, no fs/ipcRenderer in the page, drive roots reuse `setFolders`, accessible drive checkboxes, Add folder preserved.
- Vitest **955/59 PASS**.

## 14. Real Windows validation
`suite-m39-folders.cjs` — **15/15 PASS** on real Electron: This PC/Devices rendered; C: drive checkbox present; drive select → root appears in selected locations; drive deselect → removed; Add folder works; drive + folder coexist; folder remains after drive deselection; removal → empty state; analysis runs and exact grouping renders; fixture untouched; Geral 909→909; no crash. (Analysing a real system drive (C:\) is not run in E2E — nested pruning is unit/parity verified.)

## 15. Regression results
All gates PASS: tsc 0, Vitest 955/59, vite build, check-build-ui, check-documentation, `node -c`. MB25–MB38 E2E suites all PASS (executed, not assumed): m25, m26, m27, m28, m29, m30, m31, m32, m34, m35, m36, m37 (+ m39). m26's TEST 14 selector was narrowed for the new drive checkboxes.

## 16. Known limitations
- Drive labels/free space are the existing `Local Disk (X:)` values (no enhancement; optional, deferred).
- Analysing an entire system drive is supported by the engine but not exercised in E2E (avoided to keep suites fast and non-destructive).

## 17. Deferred items
MB40 (analysis options + file types), MB41+ (results toolbar/selection), MB42+, MB43+, MB44, MB45 — per the master plan; drive-label/free-space enhancement remains optional.

## 18. Final classification
**A — FULLY VALIDATED** — the This PC / Devices and drives source-selection UX (reusing the existing `getLocations` IPC and the single analysis-roots model), drive checkbox selection/deselection, drive+folder coexistence, additive engine nested-root pruning (identical results, no double scan), and main-authoritative absolute-root validation were implemented and physically verified on the real Windows Electron app; duplicate engine, cleanup/recovery, keepers, and all MB25–MB38 behaviour preserved; Geral 909→909; no regressions.