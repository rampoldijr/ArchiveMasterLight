# PRODUCT MEGA BATCH 41 — DUPLICATE ANALYSIS RESULTS — SELECTION & PRIMARY ACTIONS — v1.0

**Document:** ARCHIVEMASTER_PRODUCT_MEGA_BATCH_41_DUPLICATE_ANALYSIS_RESULTS_SELECTION.md
**Date:** 2026-08-30
**Baseline:** v2.3.0 / b496f13 / 14.10-R1 · Windows · Electron real (Electron 33.2.1, Node v24.18.0). Immediate validated baseline: MB40 — A.

## 1. Baseline
See above. MB41 is the results-selection step (per the master plan §9) over the MB39/MB40 foundations.

## 2. Documentation read
Master plan (§9, §21 safety matrix, §22 security, §31–32), MB38 UI architecture audit (§10–11), CURRENT_STATE, CHANGELOG, DESIGN_SYSTEM, MB30–MB40 docs.

## 3. Architecture investigated
`FindDuplicatesPage.tsx` (selection `Set<string>`, `selectAll`/`clearSelection`/`selectGroup`, keeper map, `runCleanup` → `executeCleanup`, MB31 confirmation dialog, results toolbar, Cleanup Preview), `duplicateCleanup.cjs` (executeCleanup contract), `cleanupHistory.cjs`, `recoveryService/recoveryFacade`, `electron.d.ts`.

## 4. Root causes / problems
Only "Select all groups / Clear selection" existed; no keeper-aware "Select possible duplicates", no selection-aware destructive action, no mandated toolbar/button-state model, and no shared command surface for future actions.

## 5. Design decisions
Keep the `Set<string>` path-based model (deterministic, real-file-based). Add a pure `selectionModel.ts`. "Delete Marked Files" is a thin integration that reuses the existing cleanup confirmation + `executeCleanup` (no new delete, no new IPC, no renderer authority). Toolbar follows the mandated order with correct button states; "File Actions" is a disabled placeholder (MB43). No new command abstraction yet (inline handlers; MB43 extracts the shared layer).

## 6. Selection architecture
`selectedPaths: Set<string>` preserved. Pure helpers in `selectionModel.ts`: `selectPossibleDuplicates` (keeper-aware; keeper-less groups → nothing) and `cleanableCandidates` (from a raw selection, the cleanable paths). Selection is UI intent, never permission.

## 7. Select all groups
Selects all files in all result groups (existing semantics); disabled when there are no groups. Deleting later still routes through cleanup (keepers filtered).

## 8. Select possible duplicates
Per group with a chosen keeper, selects every file except the keeper. Groups without a keeper contribute nothing (conservative — no protected file, nothing auto-marked). Never selects keeper; never re-runs analysis; uses only existing classifications.

## 9. Keeper protection
Keepers are excluded in the pure selection helpers, in `cleanableCandidates`, and finally enforced by the main cleanup engine (`duplicateCleanup.validateCandidate` blocks keeper paths; only candidate sets reach Recycle Bin). UI + main both enforce.

## 10. Clear selection
Empty `Set`; no filesystem/IPC side effects.

## 11. Delete Marked Files
`deleteMarkedFiles` → `cleanableCandidates` (selected non-keeper candidates in keeper-chosen groups) → builds payload groups (keeper + candidates with real engine metadata) → `requestCleanup` opens the EXISTING MB31 confirmation dialog → `runCleanup` → `executeCleanup` → `fileOperations.deleteItems` → Recycle Bin → `cleanupHistory.add` → Recovery metadata. Disabled when there are no cleanable selected files.

## 12. Cleanup integration
Reuses `executeCleanup` (the authoritative pipeline). The confirmation is the MB31 dialog (now driven by `pendingCleanup` groups for both the Cleanup Preview "Move to Recycle Bin" and "Delete Marked Files"). No copy of cleanup logic.

## 13. Confirmation
MB31 dialog reused: count, KEEP paths, CAND paths, recoverable size, operation text, warning. Cancel → no mutation, no history, selection unchanged. Confirm → cleanup → history → recovery.

## 14. Security
Renderer gains no fs/PowerShell/Recycle Bin/delete authority. Destructive execution stays `renderer → preload → main → duplicateCleanup → Recycle Bin`. Stale/keeper selections are excluded at the UI and re-validated by main.

## 15. Files changed
`src/app/components/selectionModel.ts` (+ test), `src/app/components/FindDuplicatesPage.tsx`, `src/app/components/findDuplicates.selection.regression.test.ts` (new), `scripts/e2e/suite-m41-selection.cjs` (new), `scripts/e2e/suite-m30-cleanup.cjs` (assertion excludes the gated Delete Marked Files), docs.

## 16. Unit tests
`selectionModel.test.ts` 11/11 + source-lock 5/5. **Vitest 1012/59 PASS.**

## 17. Integration tests
E2E `suite-m41-selection.cjs` — **20/20 PASS** on real Electron.

## 18. E2E tests (real Electron)
Results appear; multiple groups; Select all (6 selected); Clear (0); Select possible duplicates (4 selected, both keepers unchecked); Delete Marked Files disabled empty → enabled with selection; confirmation shows 4 files; Cancel → no mutation + no history; Confirm → 4 candidates moved to the real Recycle Bin; keepers + unrelated intact; Cleanup History recorded (moved=4); recovery metadata present; no crash; Geral 909→909.

## 19. Real Electron validation
Full flow exercised in the real app with the real Windows Recycle Bin and real Cleanup History/Recovery metadata.

## 20. Filesystem verification
Fixture before/after verified; keepers + unrelated preserved; candidates physically removed (Recycle Bin); **Geral 909 before = 909 after**.

## 21. Recycle Bin verification
4 candidates physically entered the Recycle Bin (removed from folders); keepers untouched; recovery identity captured.

## 22. Regression
tsc 0 · Vitest 1012/59 · vite build · check-build-ui · check-documentation · `node -c` all PASS. MB25–MB40 E2E suites all PASS (executed). m30's "no unconfirmed destructive control" assertion was updated to exclude the confirmation-gated "Delete Marked Files" button (safety intent preserved).

## 23. Remaining problems
None.

## 24. Known limitations
- Delete Marked Files cleans only candidates in groups with a chosen keeper; keeper-less group selections are skipped (user must pick a keeper first) — conservative.
- "File Actions" is a disabled placeholder (full actions are MB43).

## 25. Deferred items
MB43 File Actions (Move/Copy/Open/Rename/Remove-from-results/Ignore, shortcuts, shared command map, context menu); MB42 quick filters/view/sort/group.

## 26. Final classification
**A — FULLY VALIDATED** — the selection architecture (keeper-aware Select possible duplicates, Select all groups, Clear selection, selection count/size, button states, mandated toolbar order) and Delete Marked Files as a thin integration over the existing cleanup pipeline were implemented and physically verified on the real Windows Electron app against the real Recycle Bin and Cleanup History/Recovery metadata; keepers and unrelated files preserved; Geral 909→909; no regressions. "Selection is intent, not authority. The existing cleanup pipeline remains the only authority for destructive file operations."