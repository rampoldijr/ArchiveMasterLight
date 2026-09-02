# PRODUCT MEGA BATCH 44 — DELETE MARKED FILES / CLEANUP INTEGRATION — v1.0

**Document:** ARCHIVEMASTER_PRODUCT_MEGA_BATCH_44_DELETE_MARKED_FILES_CLEANUP_INTEGRATION.md
**Date:** 2026-08-31
**Baseline:** v2.3.0 / b496f13 / 14.10-R1 · Windows · Electron real (Electron 33.2.1, Node v24.18.0). Immediate validated baseline: MB43 — A.

## 1. Baseline
See above. MB44 is the Delete Marked Files / Cleanup Integration hardening batch (master plan §12; MB38 audit §13; MB43 preserved "Move Marked to Trash via Ctrl+D + keeper protection; Delete Marked Files still works").

## 2. Documentation read
Master plan (§12 Delete Confirmation + Integration, §21 safety matrix), MB38 audit (§13 MB44 contract), CURRENT_STATE, CHANGELOG, MB31–MB43 design docs, DESIGN_SYSTEM.

## 3. Architecture investigated
`electron/duplicateCleanup.cjs` (executeCleanup authority: only EXACT groups, keeper required, per-candidate revalidation of existence/size/mtime/SHA-256/allowed-roots, best-effort Recycle Bin identity capture), `main.cjs` `cleanup:validate`/`cleanup:execute` (+ automatic history), `electron/cleanupHistory.cjs` (buildEntry fields, atomic store, recovery summary), `electron/recoveryFacade.cjs`/`recoveryService.cjs` (recovery links), `src/app/components/cleanupPreview.ts` (preview model + executableGroups exact-only), `src/app/components/selectionModel.ts` (`cleanableCandidates`), `FindDuplicatesPage.tsx` (`deleteMarkedFiles`, `runCleanup`, MB31 confirmation dialog), `fileActionCommands.ts` (Move Marked to Trash state).

## 4. Problems found
- **Candidate-eligibility divergence (MB44 #11, #6)**: `cleanableCandidates` (selectionModel.ts) did NOT filter by classification, so a selection in a Near/Possible group could enable "Delete Marked Files" / "Move Marked to Trash"; the confirmation would show candidates that main then BLOCKs (non-exact). The Cleanup Preview's `executableGroups` (exact-only) and the engine agreed; the destructive UI did not. This is a real UI/authority inconsistency.
- Confirmation dialog lacked the master plan §12 preferred permanent-delete distinction ("ArchiveMaster will not permanently delete them").

## 5. Design decisions
- **One eligibility model**: `cleanableCandidates` is now EXACT-only (mirrors `executableGroups` + engine gate) via a shared classifier (`groupClassificationOf`). Near/Possible and keeper-less groups contribute zero cleanable candidates — the UI never offers a destructive command the authority would reject; the confirmation never lists candidates that are all blocked. Everything else (keepers, missing files, stale state) remains main-revalidated.
- **Confirmation wording**: added the permanent-delete distinction to the existing MB31 confirmation dialog (reused; no second dialog). Cancel remains a true no-op.
- No new delete/trash/history/recovery authority; no renderer filesystem access; no permanent delete; no overwrite/force; no Empty Recycle Bin.

## 6. Implementation
- `selectionModel.ts`: added `groupClassificationOf` (exact/near/possible resolution consistent with preview/engine) and made `cleanableCandidates` skip non-exact groups.
- `FindDuplicatesPage.tsx`: confirmation dialog description now states "ArchiveMaster will not permanently delete them."
- All destructive actions (Delete Marked Files toolbar, Move Marked to Trash command, Ctrl+D) converge on the same `executeCleanup` → `fileOperations.deleteItems` → Windows Recycle Bin → Cleanup History → Recovery Metadata pipeline with the same confirmation gate.

## 7. Security assessment
Selection is intent, not authority. Main revalidates every candidate immediately before the Recycle Bin operation (existence, is-file, size, mtime, SHA-256, inside analysed roots) and BLOCKs stale/non-exact/keeper/keeper-less/outside-root cases. The renderer cannot inject arbitrary paths/keeper/sha256/roots/Recycle Bin identity/timestamps — each is either engine-derived or re-proven by main. History and recovery metadata are produced by main from the real execution only; a failed metadata capture never turns a successful move into a failure (MB34 semantics).

## 8. Exact files changed
`src/app/components/selectionModel.ts`, `src/app/components/selectionModel.test.ts` (+4 MB44 tests), `src/app/components/FindDuplicatesPage.tsx` (confirmation wording), `scripts/e2e/suite-m44-cleanup-integration.cjs` (new), docs.

## 9. Unit tests
Vitest **1097/63 PASS**: `selectionModel.test.ts` (15, incl. new exact-only classification cases + classifier parity), full suite unaffected (1097 vs 1093 baseline, +4). tsc 0.

## 10. E2E tests
`scripts/e2e/suite-m44-cleanup-integration.cjs` — **33/33 PASS** on real Windows Electron with isolated `ARCHIVEMASTER_SETTINGS_PATH` + `ARCHIVEMASTER_CLEANUP_HISTORY_PATH` (%TEMP% fixtures).

## 11. Real Electron validation
Analysis of 4 exact groups; keeper-only selection disables Delete Marked Files and Move Marked to Trash; keeper-less group candidate not cleanable; confirmation dialog shows file count, Recycle Bin destination, permanent-delete distinction, keeper warning, operation label, accurate recoverable size (3 B), destructive warning, Cancel + Move to Recycle Bin buttons; Cancel → zero filesystem/history mutation; stale candidate (externally deleted after selection) → honest BLOCKED with nothing moved and keeper intact; mixed stale + valid → honest PARTIAL (1 moved, 1 blocked) with keepers intact; Move Marked to Trash via Ctrl+D shows the same confirmation and moves via the pipeline; history entry carries id/timestamp/roots/keeper/candidate/size/sha256/recycleBin identity; Recovery History → Operation Details → candidate selectable → restore verified (file back with original content); no crash.

## 12. Recycle Bin validation
Real Windows Recycle Bin used only for controlled %TEMP% fixtures (b2 externally deleted; c2 externally deleted; d2 and a2 moved via the pipeline; a2 restored). Keepers (a1/b1/c1/d1) never touched.

## 13. Filesystem verification
Every destructive outcome verified on disk (moved/blocked/external/keeper/restored). **Geral 909 before = 909 after** (discovered via the suite's countFiles(SOURCE) mechanism; not hard-coded). No user files touched; fixtures cleaned up.

## 14. Regression assessment
tsc 0, Vitest 1097/63, vite build, check-build-ui, check-documentation, `node -c` all PASS. MB25–MB43 E2E suites (m25, m26, m27-perf, m28, m29, m30, m31, m32, m34, m35, m36, m37, m39, m40, m41, m42, m43) all PASS with no FAIL entries; Geral preserved.

## 15. Remaining problems
None.

## 16. Known limitations
- Near/Possible groups are never cleanable from the UI (matches the engine); "Select possible duplicates" may still select their files, but destructive commands stay disabled (selection ≠ permission) — intended.
- The confirmation size/counts reflect the state at request time; post-request external changes are surfaced by main as per-file BLOCKED at execution.
- `suite-m27-performance` is named `suite-m27-perf.cjs` in the repo (regression runner uses the real name).

## 17. Deferred items
A live "stale" warning refresh inside the open confirmation dialog (currently handled honestly at execution time by main); a dedicated Ignore-List management UI (from MB43); MB45 Comparison Workspace Zoom.

## 18. Definition of Done verification
Delete Marked Files uses the authoritative pipeline ✓ · Move Marked to Trash safely integrated (same gate/pipeline) ✓ · confirmation explicit ✓ · Cancel true no-op (filesystem + history + recovery) ✓ · keeper protection intact ✓ · stale selections revalidated by main (honest BLOCKED) ✓ · near/possible cannot bypass eligibility (exact-only cleanable) ✓ · Cleanup History authoritative (fields verified) ✓ · Recovery metadata intact + restore works ✓ · failure/partial results honest ✓ · no overwrite/permanent-delete/force ✓ · renderer has no filesystem authority ✓ · unit tests pass ✓ · MB44 E2E passes ✓ · full regression passes ✓ · filesystem invariant passes ✓ · documentation updated ✓ · no unrelated changes ✓.

## 19. Final classification
**A — FULLY VALIDATED** — MB44 verified and hardened the complete destructive duplicate-cleanup path on the real Windows Electron app: every Delete Marked Files / Move Marked to Trash / Ctrl+D action converges on the existing authoritative pipeline (duplicateCleanup → Recycle Bin → Cleanup History → Recovery), confirmation is explicit with a true no-op Cancel, keeper protection, keeper-less handling and near/possible ineligibility are proven end-to-end, stale selections are honestly revalidated by main, history/recovery links and SHA-256 contracts are intact, results are honest (BLOCKED/PARTIAL never inflated to success), Geral 909→909, and MB25–43 regression is clean.