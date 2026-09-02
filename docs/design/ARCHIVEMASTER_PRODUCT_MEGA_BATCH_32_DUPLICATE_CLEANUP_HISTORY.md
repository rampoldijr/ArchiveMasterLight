# PRODUCT MEGA BATCH 32 — DUPLICATE CLEANUP — HISTORY, PERSISTENT AUDIT & RECOVERY — v1.0

**Document:** ARCHIVEMASTER_PRODUCT_MEGA_BATCH_32_DUPLICATE_CLEANUP_HISTORY.md
**Date:** 2026-08-30
**Baseline:** v2.3.0 / b496f13 / 14.10-R1
**Immediate baseline:** MB31 safe execution engine (unchanged behaviour).
**Protected subsystems:** engine, cache, concurrency, cleanup execution, Recycle Bin, Comparison Workspace (MB25–31) — unchanged.

## 1. Objective
Add a persistent, queryable layer of history / audit / operational recovery records **over** the already-validated safe cleanup engine. No change to execution behaviour: same engine, same Recycle Bin, keeper still sacred, no permanent delete, no Near/Possible execution.

## 2. Architecture
- `electron/cleanupHistory.cjs` (new): a small versioned JSON store owned by main. Pure Node (no electron import) so unit tests run anywhere.
- Storage: `cleanup-history.json` in the application data directory (`app.getPath('userData')`), outside the user's analysed folders — mirrors the existing settings.json / hashcache / thumbcache pattern. Overridable via `ARCHIVEMASTER_CLEANUP_HISTORY_PATH` (same pattern as the hash cache).
- The MB31 engine is untouched. main wraps `cleanup:execute` to record the result afterwards.

## 3. Storage (chosen / justified)
Versioned JSON (`{ schemaVersion: 1, entries }`) — the smallest mechanism compatible with the project (no database; no new architecture). Improvements over the plain settings merge-write pattern:
- **Atomic writes** — tmp file + rename (the hash-cache pattern).
- **Corruption tolerance** — an unreadable/partially-written file is renamed aside (`.corrupt-<ts>`, preserved, never auto-deleted) and reading starts clean; structurally valid entries always survive; invalid entries are ignored; the app never crashes.
- **Bounded** — simple cap of 100 operations; the most recent operation is never dropped.

## 4. Schema (CleanupHistoryEntry)
`{ id, schemaVersion, timestamp, status, classificationPolicy: 'exact', totalCandidates, movedCount, blockedCount, failedCount, recoverableBytes, groups, auditRecords }`. Each group: `{ groupId, classification, keeper{path,name,size,sha256}, candidates[{path,name,size,sha256,result,reason}] }`. Audit records are the engine's per-file records verbatim. **All values come from the real execution** — SHA-256, paths and results are never fabricated or recomputed for display.

## 5. IPC (additive)
`cleanup:history:list` (summaries, newest first), `cleanup:history:get` (validated id → full entry or null), `cleanup:history:clear` (audit records only). Preload: `listCleanupHistory` / `getCleanupHistoryEntry` / `clearCleanupHistory`. Renderer receives structured objects only — no filesystem access, no arbitrary paths. Electron type declarations updated.

## 6. Automatic recording
Every real execution that reaches the engine — completed / partial / blocked / cancelled / failed — is recorded. A no-op (e.g., a fully-blocked operation) is also recorded because it is useful for audit. Recording failures are logged and never break the execution result. Status honesty: blocked/failed → partial (never false "completed").

## 7. Cleanup History UI (Design System)
Section on Find Duplicates (always visible): status badge + formatted timestamp + classification + Moved/Blocked/Failed + recovered size + operation id per entry, with a **View** action. Clear History button (only when entries exist) with an explicit confirmation explaining that only audit records are removed.

## 8. Operation details (read-only)
Summary tiles (status, time, classification, candidates, moved/blocked/failed, recovered) + per-group breakdown: KEEPER (full path, size, SHA-256) and CANDIDATES (full path, size, SHA-256, result, reason). Opening a record never re-runs an operation, never re-analyses files, and never recomputes SHA-256. Read-only by construction (no action buttons).

## 9. Recovery / undo
No restore/copy-back/move-back/overwrite recovery implemented. The history clearly states "Moved to Windows Recycle Bin" and "Recovery is available through the Windows Recycle Bin." Opening the Recycle Bin via shell was investigated but NOT added (would be a new privileged surface); documented as deferred.

## 10. Clear History
Confirmation dialog: "Clear cleanup history?" + "This removes ArchiveMaster's audit records only. Files already moved to the Windows Recycle Bin are not affected." Cancel does nothing. Clear never empties the Recycle Bin and never touches the analysed folders.

## 11. Limits
Cap of 100 recorded operations; oldest beyond the cap are trimmed; the most recent is never silently dropped. Documented in the module and this document.

## 12. Tests
- Unit (`cleanupHistory.test.cjs`, 23): create, persist, load across instances, multiple operations, ordering, get-by-id, statuses (completed/partial/blocked/cancelled), audit fidelity, SHA-256 + full paths preserved, corruption recovery (file preserved aside, store usable), unknown schemaVersion preserved, incomplete entries ignored, clear history, clear does not touch filesystem, empty history, no duplicate records, pure builder, configured limit, DEFAULT_LIMIT exported.
- E2E (`suite-m32-history.cjs`, 35): real cleanup via UI (Recycle Bin), history created with correct status/counts, app closed and reopened, persisted operation located, details validated (paths/keeper/candidates/SHA-256/status/counts/audit), UI details panel + recovery/audit notes, partial operation recorded, blocked operation recorded, clear history with confirmation and filesystem untouched, history file emptied, no crash, **Geral 909→909**.

## 13. Filesystem verification
Real Recycle Bin used for the cleanup; keepers remain; unrelated files untouched; Clear History did not alter any file; Geral untouched (909 before = 909 after).

## 14. Regression
tsc 0 · Vitest **858/59 PASS** · vite build PASS · check-build-ui PASS · check-documentation PASS · `node -c` PASS. MB25–MB31 E2E suites all PASS.

## 15. Security
Renderer: no arbitrary filesystem access; storage controlled by main; IDs validated; no permanent delete; no empty-Recycle-Bin; history never executes operations; opening history is read-only; clear history touches only the audit file; keeper remains protected; historical paths are audit data only; no new privileged IPC beyond the three read/clear channels.

## 16. Limitations / deferred
- Opening the Recycle Bin from history (would add a shell surface) — deferred.
- Undo/restore of moved files — deliberately out of scope (Recycle Bin is the recovery mechanism).
- History export / reporting — future.
- Multi-window concurrency on the history file is not needed (single window app); atomic writes keep writes consistent.

## 17. Final classification
**A — FULLY VALIDATED** — the persistent cleanup history + audit layer (versioned, corruption-tolerant, bounded storage; automatic recording of every execution status; read-only operation details; clear-history that never touches files; recovery indication via the Windows Recycle Bin) was implemented and physically verified on the real Windows Electron app, including persistence across close/reopen; Geral untouched; no regressions. Cleanup History is an audit record of ArchiveMaster operations. It does not itself restore, delete, or modify files.