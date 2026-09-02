# PRODUCT MEGA BATCH 31 — DUPLICATE CLEANUP — SAFE EXECUTION ENGINE — v1.0

**Document:** ARCHIVEMASTER_PRODUCT_MEGA_BATCH_31_DUPLICATE_CLEANUP_EXECUTION.md
**Date:** 2026-08-29
**Baseline:** v2.3.0 / b496f13 / 14.10-R1
**Immediate baseline:** MB30 non-destructive Cleanup Preview.
**Protected subsystems:** engine, cache, concurrency, Find Duplicates, Comparison Workspace, reporting (MB25–30) — unchanged.

## 1. Objective
Implement the **safe execution engine** for duplicate cleanup: take a validated CleanupActionPreview, revalidate everything, require explicit confirmation, move EXACT candidates to the Windows Recycle Bin, protect the keeper, return structured per-file results + audit log. Reversible (Recycle Bin). No permanent delete.

## 2. Architecture
- `electron/duplicateCleanup.cjs` — dedicated execution engine (validates, revalidates, executes).
- Reuses the existing safe Recycle Bin (`fileOperations.deleteItems` → `shell.trashItem`) and the validated streaming SHA-256 (`duplicateEngine.hashFileStream`).
- IPC: `cleanup:validate` (read-only pre-flight) + `cleanup:execute`. Preload: `validateCleanup` / `executeCleanup`.
- FindDuplicatesPage: final confirmation dialog + execution result, driven from the Cleanup Preview.

## 3. Validation / safety model
Per candidate, immediately before any action:
- path exists and is a file; not the keeper; size matches; mtime matches; SHA-256 matches (Exact); path inside the analysed roots; still marked a candidate by the preview. Any failure → `BLOCKED`, file untouched. No "best-effort" execution.
- Only **EXACT** groups execute; **Near/Possible** are BLOCKED (default policy); keeper-less groups are BLOCKED.
- The keeper is never a candidate and is never sent to the Recycle Bin.

## 4. IPC (additive)
- `cleanup:validate` → per-candidate READY/BLOCKED (no mutation).
- `cleanup:execute` → `{ status, groupsProcessed, groupsBlocked, filesMoved, filesFailed, filesBlocked, bytesRecovered, results, audit }`; status ∈ completed/partial/blocked/failed/cancelled; per-file MOVED/BLOCKED/FAILED + reason. No false "completed" (any blocked/failed → partial).

## 5. Confirmation UI
Final dialog: group count, candidate count, full keeper/candidate paths, recoverable space, operation, warning. `[Cancel] [Move to Recycle Bin]`. Nothing executes on opening the preview; execution only after explicit confirmation. Result shown honestly ("Cleanup completed / partially completed / blocked") + "Moved files can be restored using the Windows Recycle Bin."

## 6. Audit log
Structured per-file records (timestamp, operation, classification, keeper, candidate, originalPath, size, sha256, result, reason) with real values only — returned in the execute result.

## 7. Cancellation
Cancel is checked between groups/candidates; a current Recycle Bin operation completes atomically, then stops. (Full renderer cancel wiring deferred.)

## 8. Tests
- Unit (`duplicateCleanup.test.cjs`, 12): valid exact cleanup (injected delete stub), keeper protection, multiple candidates, no keeper, missing candidate, changed mtime, size mismatch, SHA-256 mismatch, Near/Possible blocked, outside-roots blocked, partial failure, no delete call when blocked, audit MOVED records.
- E2E (`suite-m31-execution.cjs`, 20): clean execution via UI confirmation (keeper remains, candidates moved to Recycle Bin, unrelated file untouched), modified candidate → partial + file remains, unmodified candidate moved, keeper-less not executable, deleted candidate → blocked, audit via real IPC (MOVED + keeper + classification), no crash, **Geral 909→909**.

## 9. Filesystem verification
Real Windows Recycle Bin used: candidates removed from fixture folders, keepers remain, unrelated files untouched; audit execution confirmed keeper preserved. Geral untouched.

## 10. Regression
tsc 0 · Vitest **835/59 PASS** · vite build PASS · check-build-ui PASS · check-documentation PASS · `node -c` PASS. MB25–MB30 E2E suites all PASS (MB30 assertion updated: the preview now has the confirmation-gated "Move to Recycle Bin" control; no unconfirmed destructive control exists).

## 11. Limitations / deferred
- Cancellation in the renderer between candidates (engine checks exist; UI cancel not yet exposed).
- Integrated cleanup history / undo (Recycle Bin is the recovery mechanism).
- Near/Possible execution workflows (intentionally blocked).
- Audit log not yet persisted to disk (returned in result; a report/history phase is future).

## 12. Final classification
**A — FULLY VALIDATED** — the safe cleanup execution engine (explicit confirmation, revalidation, keeper protection, Recycle Bin, structured results + audit, no false success) implemented and physically verified on the real Windows Electron app; keeper always preserved; no regressions.