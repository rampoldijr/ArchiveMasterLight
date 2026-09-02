# PRODUCT MEGA BATCH 35 — RECOVERY SERVICE — RESTORE ENGINE & SAFETY VALIDATION — v1.0

**Document:** ARCHIVEMASTER_PRODUCT_MEGA_BATCH_35_RECOVERY_SERVICE.md
**Date:** 2026-08-30
**Baseline:** v2.3.0 / b496f13 / 14.10-R1 · Windows · Electron real (Electron 33.2.1, Node v24.18.0)
**Immediate baseline:** MB34 recovery foundation (Recycle Bin identity + roots persistence); MB33 architecture audit.
**Protected subsystems:** MB31 execution engine, MB32 history, MB34 recycleBin metadata, MB25–30 duplicate analysis, Comparison Workspace, Catalog, Build — unchanged.

## 1. Objective
Implement and validate the **core Recovery Service** — the safe restore pipeline for files moved to the Windows Recycle Bin — consuming the MB33/MB34 structures exactly as prepared. No Restore UI, no Recovery History UI, no production recovery IPC, no native addon, no new dependency.

## 2. Architecture read
MB33 audit (`ARCHIVEMASTER_PRODUCT_MEGA_BATCH_33_RECOVERY_RESTORE_ARCHITECTURE_AUDIT.md`), MB34 foundation, MB31/MB32 docs, CURRENT_STATE/CHANGELOG/BASELINE, DESIGN_SYSTEM, Duplicate Analysis audit, package.json.

## 3. Files investigated
`electron/recycleBin.cjs`, `electron/duplicateCleanup.cjs`, `electron/cleanupHistory.cjs`, `electron/fileOperations.cjs`, `electron/duplicateEngine.cjs`, `electron/main.cjs`, `electron/preload.cjs`, `electron/e2eBridge.cjs`, `src/types/electron.d.ts`, `FindDuplicatesPage.tsx`, `cleanupPreview.ts`, existing recycleBin/duplicateCleanup/cleanupHistory tests, suite-m34 E2E.

## 4. Files changed
`electron/recoveryService.cjs` (new), `electron/e2eBridge.cjs` (guarded test bridge), `electron/preload.cjs` (guarded `e2eRecovery`), `electron/__tests__/recoveryService.test.cjs` (new), `scripts/e2e/suite-m35-recovery-service.cjs` (new), docs.

## 5. Recovery Service architecture
`createRecoveryService(io)` factory (pure Node/CommonJS, main-process only). Default IO wires the real `recycleBin.resolveRecycleBinItem` / `getRecycleBinRootsForVolume`, `duplicateEngine.hashFileStream`, `insideAllowedRoot` (from duplicateCleanup), and `fs.promises.*`. All fs/bin/hash operations are injectable for hermetic unit tests. API: `getRecoveryStatus`, `validateRecovery`, `restoreItem`, `restoreItems`.

Pipeline: eligibility → roots safety → destination inspection → parent reparse/junction safety → Recycle Bin resolution → source validation → restore → post-restore verification → exact `$R`/`$I` removal.

## 6. Eligibility model
MOVED-only gate (`candidate.result === 'MOVED'`); keeper gate; candidate present in the historical record; absolute Windows target; persisted roots (missing roots on legacy records → conservative BLOCKED; documented `requireRoots:false` opt-in). Every refusal carries a precise reason.

## 7. Keeper protection
A candidate whose path collides with a group keeper is BLOCKED ("Keeper files are never restored"). The keeper is never a source, destination, or deletion target. Dedicated unit tests + E2E prove keeper bytes are never modified.

## 8. Recycle Bin resolution
Prefers the persisted MB34 `recycleBin` identity (iPath/rPath) when the `$R` still exists. Otherwise falls back to the existing conservative `recycleBin.resolveRecycleBinItem` (persisted deletedAt as recency reference). Ambiguous → BLOCK; no match → NOT_AVAILABLE. Never guesses.

## 9. Source verification
`$R` must exist and be a file; size must match the historical candidate; SHA-256 is computed from the `$R` payload and compared to the historical SHA-256 when available. Size/SHA mismatch → VERIFY_FAILED; destination is never touched.

## 10. Destination safety
Target is derived from the trusted historical `candidate.path` (never a renderer-supplied path); normalized; must be absolute and inside the persisted analysed roots. Parent must exist and be re-validated: `lstat` (symlink check) + `realpath` comparison (junction/reparse detection) + realpath-inside-roots. Unsafe parent chain → BLOCK before any mutation.

## 11. Restore mechanism
Hardlink first (`fs.link($R, target)` — the Explorer-equivalent primitive on same-volume NTFS). If hardlinking fails, a controlled copy fallback writes to a sibling temp file, verifies, then atomically renames; temp is cleaned up on failure. Never overwrites an existing destination.

## 12. Post-restore verification
`RESTORED` is reported only after: destination exists, is a file, size matches, and SHA-256 matches the historical candidate. Failure → VERIFY_FAILED and the file created by this operation is removed (best-effort). Bin `$R`/`$I` entries are removed only after successful verification, and only the exact resolved paths are touched.

## 13. Conflict handling
Destination absent → normal restore. Destination identical (SHA-256 match) → ALREADY_RESTORED (verified no-op; bin entry kept). Destination different → CONFLICT (never overwrite). Destination uninspectable → BLOCKED.

## 14. Recovery states
Per-candidate: NOT_AVAILABLE, AVAILABLE, BLOCKED, CONFLICT, RESTORING, RESTORED, FAILED, VERIFY_FAILED, ALREADY_RESTORED (+ 'cancelled' for per-item honesty). Aggregate: completed (all restored/already), partial (some), blocked (none, non-fatal), failed (all failed), cancelled (all cancelled).

## 15. Recovery events
Each result carries the append-only event shape `{ cleanupId, candidatePath, status, restoredPath, timestamp, sha256verified, reason, sourceCleaned, binCleanupError }`. Persisting these into MB32 history is documented as the next controlled step (cleanup history is not redesigned in this batch).

## 16. Unit tests
`recoveryService.test.cjs` — **26/26 PASS** (synthetic `%TEMP%` fixtures, no real Recycle Bin): valid MOVED → RESTORED, non-MOVED → BLOCKED, keeper → BLOCKED, missing record path → BLOCKED, missing bin item → NOT_AVAILABLE, ambiguous → BLOCKED, size mismatch → VERIFY_FAILED, source SHA mismatch → VERIFY_FAILED, absent destination, ALREADY_RESTORED no-op, conflict never overwritten, inspection failure → BLOCKED, outside roots → BLOCKED, legacy missing roots → conservative BLOCKED, junction parent → BLOCKED, pre/post SHA-256 verification, post-restore mismatch → VERIFY_FAILED, multiple candidates independent, partial aggregate, all-blocked aggregate, cancellation, failed restore → FAILED, no overwrite, keeper untouched, unrelated bin item untouched, honest reasons.

## 17. E2E tests
`suite-m35-recovery-service.cjs` — **27/27 PASS** on the real Windows Electron app with the real Windows Recycle Bin.

## 18. Real Electron validation
Session 1: real UI cleanup (analyze → keeper → execute) → MOVED, MB34 identity resolved 2/2, history persisted, app closed. Session 2: reopened → restore via the guarded main-process test bridge → RESTORED (post-restore SHA-256 verified; keeper + unrelated intact; `$R`/`$I` removed), ALREADY_RESTORED, CONFLICT (never overwritten), corrupted `$R` → VERIFY_FAILED, keeper → BLOCKED (bytes untouched), missing bin item → NOT_AVAILABLE, aggregate restore → completed; no crash.

## 19. Real Windows Recycle Bin validation
Real `C:\$Recycle.Bin\<SID>` used for identity capture and restoration; hardlink restore verified end-to-end against real `$R` payloads; the exact `$R`/`$I` entries removed after verification; E2E fixture bin entries scoped-cleanup after the run.

## 20. Filesystem verification
Keepers and unrelated files preserved across cleanup, restart and restore; conflicting files never overwritten; created-but-unverified files removed on VERIFY_FAILED; **Geral 909 before = 909 after** (all suites).

## 21. Regression
tsc 0 · Vitest **915/59 PASS** · vite build PASS · check-build-ui PASS · check-documentation PASS · `node -c` PASS. MB25–MB34 E2E suites all PASS (executed, not assumed).

## 22. Security assessment
Renderer gains no filesystem/Recycle Bin/restore surface in production. Recovery is exercised only through a guarded `e2e:recovery` bridge active solely under `ARCHIVEMASTER_E2E=1` (returns structured results only). No permanent delete, no Empty Recycle Bin, no overwrite, no automatic conflict resolution, no native addon, no new dependency.

## 23. Remaining limitations
- If the OS Recycle Bin is unreadable or a repeated-path delete is ambiguous, recovery is BLOCKED/NOT_AVAILABLE (never guessed) — by design.
- Recovery events are returned by the service but not yet persisted into MB32 history (deferred).
- No Recovery UI / production IPC yet (deferred).
- `requireRoots:false` legacy opt-in exists and is unit-tested but is not reachable from the E2E bridge (default conservative `requireRoots:true`).

## 24. Deferred items
Persist recovery events into MB32 history (append-only); Recovery UI (restore buttons + Recovery History); production `cleanup:recovery:*` IPC; Recycle Bin open/recovery affordances.

## 25. Final classification
**A — FULLY VALIDATED** — the Recovery Service (safe restore engine: MOVED-only eligibility, keeper protection, conservative Recycle Bin resolution, source + destination + parent validation, hardlink/copy restore that never overwrites, post-restore SHA-256 verification, exact `$R`/`$I` cleanup, honest per-file states and aggregate statuses) was implemented and physically verified on the real Windows Electron app against the real Recycle Bin, including restart persistence; keepers and unrelated files preserved; Geral untouched; no regressions. "Never restore what ArchiveMaster cannot prove is the correct file, the correct destination, and the correct historical operation."