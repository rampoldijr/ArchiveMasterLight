# PRODUCT MEGA BATCH 36 — RECOVERY IPC + RECOVERY HISTORY + RESTORE UI — v1.0

**Document:** ARCHIVEMASTER_PRODUCT_MEGA_BATCH_36_RECOVERY_UI.md
**Date:** 2026-08-30
**Baseline:** v2.3.0 / b496f13 / 14.10-R1 · Windows · Electron real (Electron 33.2.1, Node v24.18.0)
**Immediate baseline:** MB35 Recovery Service (validated), MB34 identity/roots, MB32 history.
**Protected subsystems:** MB31 execution engine, MB32 history, MB33 audit, MB34 recycleBin, MB35 recovery service, MB25–30 duplicate analysis, Comparison Workspace, Catalog, Build — unchanged.

## 1. Objective
Safely connect the already-validated Recovery Service to the application through production IPC and provide a controlled user-facing Restore / Recovery History workflow. No rewrite of the service; additive changes only.

## 2. Architecture read
CURRENT_STATE, CHANGELOG, BASELINE, DESIGN_SYSTEM, Duplicate Analysis audit, MB25–MB35 docs; inspected `recycleBin.cjs`, `recoveryService.cjs`, `duplicateCleanup.cjs`, `cleanupHistory.cjs`, `duplicateEngine.cjs`, `main.cjs`, `preload.cjs`, `e2eBridge.cjs`, `electron.d.ts`, `FindDuplicatesPage.tsx`, `cleanupPreview.ts`, `ComparisonWorkspace.tsx`, MB35 tests, package.json.

## 3. Architecture investigated
MB35 API contract (`createRecoveryService` → getRecoveryStatus/validateRecovery/restoreItem/restoreItems; event shape `{cleanupId, candidatePath, status, restoredPath, timestamp, sha256verified, reason, sourceCleaned, binCleanupError}`); MB32 history model (entries with immutable groups/auditRecords); the recovery→recycleBin→Windows chain.

## 4. Files changed
`electron/cleanupHistory.cjs`, `electron/recoveryFacade.cjs` (new), `electron/main.cjs`, `electron/preload.cjs`, `src/types/electron.d.ts`, `src/app/components/FindDuplicatesPage.tsx`, `electron/__tests__/recoveryFacade.test.cjs` (new), `electron/__tests__/recycleBin.test.cjs` (contract updated), `scripts/e2e/suite-m36-recovery-ui.cjs` (new), docs.

## 5. IPC
`cleanup:recovery:status`, `cleanup:recovery:validate`, `cleanup:recovery:restore`, `cleanup:recovery:restoreMany`; preload `getRecoveryStatus` / `validateRecovery` / `restoreCleanupItem` / `restoreManyCleanupItems`. Every handler goes through `recoveryFacade` which resolves the trusted entry and validates candidate identity before calling the service.

## 6. History model
Append-only `recoveryEvents[]` added to the MB32 entry. `appendRecoveryEvent` preserves the original cleanup data verbatim and appends each attempt (including failures). Old entries without the field remain valid; versioned/atomic/corruption-tolerant storage unchanged; 100-operation cap respected.

## 7. Recovery UI
Cleanup History details now show per-candidate **live** recovery status (Restorable / Restored / Already restored / Conflict / Blocked / Not available) plus a Recovery History panel (attempts, restored, blocked/failed, SHA-256 verified, reasons). All Design System components.

## 8. Restore flow
Validate (read-only) → Restore button only for eligible MOVED candidates → explicit "Restore from Recycle Bin" confirmation (file, original location, size, SHA-256, source, operation, warnings) → Cancel = no-op → Confirm → restore (main re-validates) → post-restore verification → append event → refresh. Viewing history/validation never executes.

## 9. Confirmation / safety
Only explicit confirmation restores. Opening history and running validation are read-only. ALREADY_RESTORED is a verified no-op (bin untouched). CONFLICT is never overwritten and never offers "force restore". Keeper never restorable. Missing/ambiguous → NOT_AVAILABLE/BLOCKED with reasons.

## 10. Security assessment
Renderer supplies only `{entryId, candidatePath}`. Main resolves the persisted entry and validates identity before the service; renderer cannot inject destination, SHA-256, keeper, roots, recycleBin identity or timestamps (unit-proven). No new renderer fs/shell/bin access. Events persist in main; persistence errors are logged/surfaced and never mask a real restore outcome.

## 11. Unit tests
`recoveryFacade.test.cjs` 15/15 + `cleanupHistory` append coverage + updated contract tests. Vitest **930/59**.

## 12. Automated tests
tsc 0 · vite build PASS · check-build-ui PASS · check-documentation PASS · `node -c` PASS.

## 13. Real Electron E2E
`suite-m36-recovery-ui.cjs` — **30/30 PASS**: history appears; details open; live status loads; Restore for MOVED only (keeper excluded); confirmation dialog; Cancel no-op; Confirm → restored with verified SHA-256 (keeper + unrelated intact); recovery event persisted; close/reopen → event + already-restored persist; conflict (never overwritten), blocked (parent missing), missing (NOT_AVAILABLE) states correct; no crash.

## 14. Real Windows Recycle Bin validation
Real `$Recycle.Bin` used end-to-end: candidates physically trashed ($I/$R), restored to the original path with correct size + SHA-256, `$R`/`$I` removed after verified restore; fixture bin entries scoped-cleanup after the run.

## 15. Filesystem verification
Keepers and unrelated files preserved across cleanup/restart/restore; conflicts never overwritten; **Geral 909 before = 909 after** (all suites).

## 16. Regression
MB25, MB26, MB27, MB28, MB29, MB30, MB31, MB32, MB34, MB35 E2E suites all PASS (executed, not assumed). Vitest 930/59.

## 17. Limitations
- Multi-select Restore IPC (`restoreMany`) exists and is service-validated, but the UI offers per-candidate Restore only; multi-select UI is deferred (safety first).
- Recovery events are displayed within the Cleanup History details (not a separate top-level page).
- Ambiguous/unreadable Recycle Bin states remain BLOCKED/NOT_AVAILABLE by design (never guessed).

## 18. Deferred work
Multi-select Restore UI; dedicated top-level Recovery History page; recovery-event export/reporting.

## 19. Final classification
**A — FULLY VALIDATED** — the production recovery surface (append-only recovery events, identity-validating recovery IPC, Recovery History UI, confirmation-gated Restore UI with live statuses, restart persistence, and every MB35 safety rule intact) was implemented and physically verified on the real Windows Electron app against the real Recycle Bin; keepers and unrelated files preserved; Geral untouched; no regressions.