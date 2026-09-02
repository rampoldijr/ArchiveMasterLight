# PRODUCT MEGA BATCH 37 — RECOVERY HISTORY & MULTI-RESTORE WORKFLOW — v1.0

**Document:** ARCHIVEMASTER_PRODUCT_MEGA_BATCH_37_RECOVERY_HISTORY_MULTI_RESTORE.md
**Date:** 2026-08-30
**Baseline:** v2.3.0 / b496f13 / 14.10-R1 · Windows · Electron real (Electron 33.2.1, Node v24.18.0)
**Immediate baseline:** MB36 production recovery IPC + Restore UI (A — fully validated).
**Protected subsystems:** MB31 execution, MB32 history, MB33 audit, MB34 recycleBin, MB35 recovery service, MB36 recovery IPC/UI, MB25–30 duplicate analysis, Comparison Workspace, Catalog, Build — unchanged.

## 1. Objective
Evolve the validated MB36 recovery functionality into a complete user workflow: (1) a dedicated top-level Recovery History page and (2) a safe multi-select Restore workflow reusing the existing `restoreMany`. Strictly additive; the authoritative execution layer remains the MB35 Recovery Service via the MB36 facade.

## 2. Architecture / data flow
```
renderer (RecoveryHistoryPage)
  → listCleanupHistory (summaries incl. derived recovery)   [1 call]
  → getCleanupHistoryEntry (operation details)              [1 call]
  → getRecoveryStatus (per-candidate live status, read-only)
  → restoreManyCleanupItems({ entryId, candidatePaths })
  → preload → main → recoveryFacade → recoveryService → recycleBin → Windows Recycle Bin
```
Recovery History is a presentation/query layer over the SINGLE authoritative `cleanup-history.json`; no second database, no history mutation beyond the existing append-only `recoveryEvents[]`.

## 3. Files changed
`electron/cleanupHistory.cjs` (deriveRecoverySummary + list summaries), `electron/recoveryFacade.cjs` (restoreMany dedupe), `src/types/electron.d.ts`, `src/app/components/RecoveryHistoryPage.tsx` (new), `src/app/App.tsx` (nav + render), `electron/__tests__/cleanupHistory.test.cjs`, `electron/__tests__/recoveryFacade.test.cjs`, `scripts/e2e/suite-m37-recovery-history.cjs` (new), docs.

## 4. Recovery History architecture
- Summary: Cleanup Operations, Moved, Restored, Remaining (recoverable pool), Blocked/Failed — computed from `deriveRecoverySummary` over persisted events.
- Filters: All / Recoverable / Restored / Partial / Blocked-Failed (derived operation state, no query engine).
- Operation cards: id, timestamp, classification policy, moved/restored/remaining/blocked-failed, recoverable bytes, overall state.
- Details (read-only): operation info (id, time, policy, roots, recoverable size) + per-candidate rows (KEEPER/CANDIDATE, path, filename, size, SHA-256, cleanup result, live recovery state, last attempt, reason) + append-only Recovery Events panel.
- Live state comes from `getRecoveryStatus` (current fs + persisted history); historical record and current recoverability are distinguished. No re-analysis, no rescan.

## 5. Multi-select Restore
- Checkboxes only for currently-eligible candidates (MOVED + live `AVAILABLE`); keeper, non-MOVED, already-restored, conflict, blocked, missing/ambiguous are excluded in the UI — but UI eligibility is only a hint; main revalidates every candidate at execution (E2E proves a stale selection is handled honestly).
- Controls: Select eligible / Clear selection / selected count + total size.
- Confirmation dialog: "Restore selected files?" with file count, total size, original destinations, source (Windows Recycle Bin), operation id, SHA-256/no-overwrite/keeper/conflict notes, and the warning "Existing files will never be overwritten. Files that cannot be verified safely will remain untouched." Cancel is a complete no-op.
- Execution goes through `cleanup:recovery:restoreMany` → facade (dedupe + trusted-history identity validation) → service (independent per-file pipeline). `restoreMany` deduplicates candidate paths deterministically.

## 6. Partial results
Not globally atomic. Per-item results reported honestly; aggregate completed/partial/blocked/failed. Never "Restore complete" when any selected item was not restored. UI shows "Restore finished with partial results" with per-file statuses.

## 7. Recovery events
Every selected candidate produces its own append-only event (RESTORED / ALREADY_RESTORED / CONFLICT / BLOCKED / FAILED / VERIFY_FAILED / NOT_AVAILABLE) preserving cleanupId, candidatePath, status, restoredPath, timestamp, sha256verified, reason, sourceCleaned, binCleanupError. RESTORED vs ALREADY_RESTORED are distinguished (verified restore vs verified no-op).

## 8. Security
Renderer sends only `{ entryId, candidatePaths }`; main resolves trusted history, validates identity, and the service enforces MOVED-only, keeper, roots, recycle-bin identity, source/destination/parent validation, no-overwrite, SHA-256, and exact `$R`/`$I` cleanup. No renderer fs/shell/bin access; no overwrite; no force restore; no permanent delete.

## 9. Tests
- Unit (Vitest **943/59**): `deriveRecoverySummary` (all-restored, partial, blocked, latest-event-wins, legacy no-events, malformed events ignored, non-MOVED excluded, list() exposes recovery) and `recoveryFacade` multi-restore (per-item events, dedupe, entry/candidate rejection, no-candidates, honest partial aggregate).
- E2E `suite-m37-recovery-history.cjs` — **35/35 PASS** on real Electron + real Recycle Bin (see below).

## 10. Real Electron E2E
App opens; Recovery History navigation; history appears; operation opens; candidate details correct; eligible selectable; keeper not selectable; multi-select + counts + size; confirmation; cancel = zero mutation; multi-restore via production IPC (B+C RESTORED, SHA-256 verified); 2 independent events; history refresh (restored=2, remaining=0); no duplicate restore (ALREADY_RESTORED, file unchanged); partial restore honest (stale Y selection → NOT_AVAILABLE, X RESTORED); conflict never overwritten; restart persistence; Clear History (records only, filesystem + Recycle Bin untouched); no crash; **Geral 909 → 909**.

## 11. Filesystem verification
Expected files restored with matching SHA-256; keepers + unrelated remain; conflicts never overwritten; blocked/missing stay in Recycle Bin; verified restores clean the exact `$R`/`$I`; no unexpected changes; Geral unchanged.

## 12. Rollback considerations
Recovery remains reversible-through-the-Recycle-Bin semantics of MB31; ALREADY_RESTORED and CONFLICT never mutate; every action is an append-only audit event.

## 13. Limitations / deferred
- Multi-restore progress is not streamed (per-item results returned at completion); "Processing selected files…" shown during execution — no fabricated percentages.
- Search by filename/path on the page is deferred (filters only).
- The MB36 Cleanup History (inside Find Duplicates) remains; the dedicated page is the primary recovery surface.

## 14. Final classification
**A — FULLY VALIDATED** — the dedicated Recovery History page (derived from the single authoritative store) and the safe multi-select Restore workflow (per-file independent validation, deduplicated selections, explicit confirmation, honest partial results, per-item append-only events, restart persistence, no overwrite/keeper/force) were implemented and physically verified on the real Windows Electron app against the real Recycle Bin; Geral untouched; no regressions. "Never treat multi-select as permission to weaken per-file validation."