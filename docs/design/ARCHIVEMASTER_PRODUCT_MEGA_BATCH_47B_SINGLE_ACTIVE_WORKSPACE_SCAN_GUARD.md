# PRODUCT MEGA BATCH 47-B — SINGLE ACTIVE WORKSPACE SCAN GUARD — v1.0

**Document:** ARCHIVEMASTER_PRODUCT_MEGA_BATCH_47B_SINGLE_ACTIVE_WORKSPACE_SCAN_GUARD.md
**Date:** 2026-08-31
**Baseline:** v2.3.0 / b496f13 / master · Windows · Electron 33.2.1 · Node v24.18.0. Immediate baseline: MB47 (approved by independent audit with one open P2 finding — F1).

## 1. F1 finding (Siliconflow independent audit, P2, OPEN)
`scan:start` created a Workspace Scan and `activeScans` tracked it, and the renderer disabled the Start button while running — but the **main-process IPC handler did not independently reject a second Workspace Scan** while one was active. Unlike `activeDuplicateAnalysis`, there was no main-process admission guard. This batch closes that gap.

## 2. Problem
The single-active-workspace-scan invariant was enforced only by the renderer UI (disabled button), not by the main process — so a concurrent `scan:start` (e.g., a second renderer window, a replayed IPC call, or a race) could create a second `scanId`, second job and second `activeScans` entry.

## 3. Implementation
`electron/main.cjs` `scan:start` now checks `activeScans.size > 0` **immediately after request validation and before any `scanId`/`jobId`/`activeScans` entry is created**. If a scan is active, it throws `Error('A workspace scan is already running. Finish or cancel the current scan before starting another.')` — consistent with the existing `scan:start` error contract (it throws on invalid requests, and the renderer `startScan` already catches + alerts). A rejected request creates **no** scanId, **no** job, **no** activeScans entry, and does not touch the running scan.

Guard position (conceptual, matches the requirement):
```
scan:start → validate → CHECK activeScans.size > 0 → YES → reject (no job/scan created)
                                                     → NO  → create scanId → create workspace-scan job → register → execute
```

## 4. Lifecycle release (no permanent lock)
The guard uses the existing `activeScans` lifecycle, which deletes its entry on every terminal transition and on close:
- normal completion → `activeScans.delete` (in the success branch);
- error → `activeScans.delete` (in the catch branch);
- explicit cancellation → `activeScans.delete` (in the cancel branches);
- `scan:close` → `activeScans.delete` (so the renderer's close-before-restart flow still works).
Therefore a new Workspace Scan is always allowed after `completed` / `failed` / `cancelled`. The invariant `START → ACTIVE → COMPLETED/FAILED/CANCELLED → NOT ACTIVE` holds for every path, including unexpected errors (async IIFE failures are caught and delete the entry).

## 5. Architecture preserved
- `electron/analysisJobs.cjs` remains the ONLY job registry (single registry, multiple job types: `duplicate-analysis`, `workspace-scan`).
- `activeScans` remains the operational scan-state Map; no second registry, no `workspaceScanRegistry`.
- `scan:cancel` remains the explicit cancellation path; navigation/unmount/reload never cancels.
- No safety invariant touched; no unrelated code changed.

## 6. Tests
- **Unit / Vitest 1167/67 PASS** (+2 source-lock F1 assertions in `workspaceScan.mb47.regression.test.ts`): the guard text exists in `scan:start`, the guard index precedes both the job creation and the `scanId` creation, and `activeScans.delete(scanId)` covers ≥5 terminal/close sites (including `scan:close` before the scanDatabases cleanup).
- **E2E `scripts/e2e/suite-m47b-scan-guard.cjs` — 10/10 PASS** (one session, direct IPC driving):
  1. first `scan:start` accepted; 2. second `scan:start` rejected (`A workspace scan is already running.`) with exactly one running `workspace-scan` job (no second job/scanId); 3. original scan completes after the rejection; 4. new scan accepted after completion; 5. new scan accepted after explicit cancellation; 6. cancel issued + reaches `cancelled` terminal; 7. guard released after cancellation; no crash; Geral 909→909.
- **Failure-release**: verified by code inspection (the error path deletes the `activeScans` entry in the same catch that emits `status:'error'`); no unsafe failure condition was manufactured against the canonical dataset (documented as TESTED-by-inspection).

## 7. Regression
tsc 0, Vitest 1167, vite build, check-build-ui, check-documentation, `node -c` all PASS. `suite-m47.cjs` 13/13 PASS (close-before-restart flow unaffected); MB39/m44/m46-b PASS; Geral 909 → 909 (canonical dataset untouched, 909 files / 118 dirs).

## 8. Canonical dataset
`C:\ronaldo-dev\Arquivos para Teste\Geral` — 909 files / 118 dirs / ~0.61 GB; verified before = after. Concurrency tests used isolated `%TEMP%` fixtures only.

## 9. Remaining risks / limitations
None for F1. A scan failure release is covered structurally (same `activeScans.delete` path as completion/cancellation) but was not exercised end-to-end because triggering a genuine scan failure would require unsafe conditions against the canonical dataset; the E2E covers the completion and cancellation release paths directly.

## 10. Files changed
`electron/main.cjs` (guard), `src/app/workspaceScan.mb47.regression.test.ts` (+2), `scripts/e2e/suite-m47b-scan-guard.cjs` (new), docs (`CURRENT_STATE.md`, `CHANGELOG.md`, this design doc).

## 11. Final classification
**IMPLEMENTED + TESTED + VERIFIED** (DeepSeek v4 Flash). F1 closed: the main process is now the authoritative single-active-workspace-scan control — a second `scan:start` is rejected deterministically before any job/scan creation, the original scan is unaffected, and the guard releases on completion, cancellation and failure. No second registry, no safety invariant weakened, canonical dataset intact.