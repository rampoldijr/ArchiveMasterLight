# PRODUCT MEGA BATCH 48 — JOB PERSISTENCE & APPLICATION RESTART CONTINUITY — v1.0

**Document:** ARCHIVEMASTER_PRODUCT_MEGA_BATCH_48_JOB_PERSISTENCE.md
**Date:** 2026-08-31
**Baseline:** v2.3.0 / b496f13 / master · Windows · Electron 33.2.1 · Node v24.18.0. Immediate baseline: MB47-B (single-active workspace scan guard).

## 1. Problem
The application job registry (`analysisJobs`) was in-memory: terminal jobs and any operation running at app close were lost across an Electron restart (only Scan History summaries persisted). MB48 adds safe, bounded persistence of job METADATA so terminal jobs survive a restart and an interrupted operation is honestly represented.

## 2. Discovery
Traced both job types: `duplicate-analysis` (files:duplicates → engine → job registry) and `workspace-scan` (scan:start → engine → job registry + scanDatabases index). Results are in-memory: duplicate groups and the workspace scan index (`scanDatabases`) are NOT persisted anywhere durable; project/catalog persistence exists elsewhere but is not per-job. Terminal jobs already produce user-facing Scan History records. The safe gap to close: persist job metadata (not results), reconstruct terminal jobs at startup, and mark running-at-close jobs as `interrupted`.

## 3. Architectural decision
- **A new, small, operational store** (`electron/jobState.cjs`) separate from Scan History (which remains user-facing history). Rationale: job state is operational (needed for restart reconstruction + interrupted semantics); Scan History is historical user-facing records. Kept separate per the MB46 master plan diagram (`analysisJobs → optional persisted job state → restart → reconstruction`).
- **Results are NEVER persisted.** A reconstructed job honestly reports `resultAvailable:false`. This avoids duplicating `scanDatabases`/group data into a second JSON database and avoids persisting ephemeral renderer state (selections, thumbnails, data URLs).
- **Interrupted ≠ resumed.** A job that was `running`/`cancelling` when the app closed is reconstructed as `interrupted` (a new terminal-ish status), recorded in Scan History, and never auto-resumed.

## 4. State model
Statuses: `running | cancelling | completed | failed | cancelled | interrupted`. `interrupted` is terminal (it releases the single-active guards and is pruned like other finished jobs). The public projection adds `resultAvailable`. Reconstructed running jobs → `interrupted` with `interruptedAt`.

## 5. Persistence design
`electron/jobState.cjs`: versioned `{ schemaVersion, entries }`, atomic tmp+rename writes, corruption-aware (preserve-corrupt-aside, start clean — one bad record never crashes the app), bounded (default cap 60: active + most recent). Persist triggers: on job create and on status transitions (immediate), and throttled progress updates (≤1 write / 2s). Path override `ARCHIVEMASTER_JOB_STATE_PATH`; default `userData/job-state.json`.

## 6. Restart behaviour
`Electron starts → load job-state → validate records (quarantine corrupt) → rehydrate registry → mark previously-running as interrupted → re-save → write interrupted Scan History records → expose via jobs:list / jobs:get`. Completed/failed/cancelled jobs are reconstructed as-is (metadata only). No job is auto-restarted.

## 7. Interrupted job behaviour
A running-at-close job becomes `interrupted` with `interruptedAt`, `resultAvailable:false`, and a Scan History entry `status:'interrupted'` with reason `"Interrupted by application restart. Results were not persisted."`. It is never marked completed and never resumed. A new operation is allowed afterwards (interrupted is terminal).

## 8. Corruption / stale data handling
- Corrupt/malformed job-state file → quarantined aside (`.corrupt-<ts>`), app starts clean.
- Malformed records → filtered by validation (id/type/status/createdAt).
- Persisted completed jobs that reference results no longer available (always the case across restart) → `resultAvailable:false`; the renderer reconnect branches require a truthy `result`, so no false resurrection.
- Rehydrate never duplicates an id.

## 9. Concurrency
`single active duplicate analysis` (runtime `activeDuplicateAnalysis`), `single active workspace scan` (runtime `activeScans` guard, MB47-B) and `single application job registry` are all preserved. Persisted TERMINAL jobs (including `interrupted`) never count as active — a new scan/analysis is allowed after restart. Interrupted jobs never auto-restart.

## 10. Safety invariants — confirmed unchanged
Main-process fs authority; no renderer fs mutation; absolute-root/nested-root validation; Ignore List authority; SHA-256 identity; recovery metadata; no-overwrite recovery; Recycle Bin / no permanent delete; exact-only cleanup; keeper protection; near/possible never destructive; stale-selection revalidation; single duplicate engine; single active duplicate analysis; single active workspace scan; single job registry.

## 11. Tests
- **Unit — Vitest 1179/67 PASS** (+12 `jobState.test.cjs`): persist/load (no result body), restart reconstruction, corruption quarantine, malformed-record filtering, store cap, registry persist-callback (create/status-change immediate, progress throttled), rehydrate terminal as-is, rehydrate running→interrupted, interrupted is terminal (never blocks a new job), toPersistable excludes results, rehydrate never duplicates ids.
- **tsc 0 · vite build 0 · check-build-ui 0 · check-documentation 0 · `node -c` PASS**.

## 12. E2E
`scripts/e2e/suite-m48.cjs` — **15/15 PASS** (4 restart sessions, isolated `%TEMP%` fixtures + `ARCHIVEMASTER_JOB_STATE_PATH`):
- A) workspace scan completes → restart → reconstructed (`completed`, `resultAvailable:false`);
- B) duplicate analysis completes → restart → reconstructed;
- C) slow scan closed while running → restart → reconstructed as `interrupted` (not completed), recorded in Scan History, new scan allowed;
- D) corrupt job-state file → restart → app operational.
Canonical dataset untouched.

## 13. Regression
Required MB39–MB48 suites all PASS (m39, m40, m41, m42, m43, m44, m45, m46-b, m47, m47b, m48), no FAIL entries. E2E suites that create jobs now isolate `ARCHIVEMASTER_JOB_STATE_PATH` (m46-b, m47, m47b) to avoid cross-session persistence pollution.

## 14. Canonical dataset
`Geral` 909 files / 118 dirs / ~0.61 GB — before = after (verified in every suite; m48 Geral check PASS).

## 15. Performance / storage
Bounded persisted records (cap 60), metadata only, throttled writes (2s), atomic writes, corruption quarantine. No result bodies, thumbnails, data URLs or `scanDatabases` data are serialized.

## 16. UI
Minimal: Scan History badge shows `INTERRUPTED` (warning tone) for interrupted records; reconstructed terminal jobs appear in `jobs:list`/`jobs:get` with `resultAvailable:false` (the existing reconnect branches do not resurrect results that are unavailable). No redesign.

## 17. Files changed
`electron/jobState.cjs` (new), `electron/analysisJobs.cjs`, `electron/main.cjs`, `electron/preload.cjs` (no new method), `src/types/electron.d.ts`, `src/app/components/FindDuplicatesPage.tsx` (interrupted badge), `electron/__tests__/jobState.test.cjs` (new), `scripts/e2e/suite-m48.cjs` (new), `scripts/e2e/suite-m46-b.cjs` / `suite-m47.cjs` / `suite-m47b-scan-guard.cjs` (job-state isolation), docs.

## 18. Known limitations
- Results do not survive restart (metadata + Scan History only). A completed-then-restarted job is reconstructible as a record, but its result must be re-run — this is the documented, honest contract (no false completion/resume).
- `interrupted` jobs are never resumed; a user must re-run the operation.
- The interrupted E2E scenario relies on the running state being persisted synchronously at creation and closing the app before completion (verified).

## 19. Final classification
**IMPLEMENTATION COMPLETE — VERIFIED** (DeepSeek v4 Flash). MB48 adds bounded, atomic, corruption-aware job-metadata persistence, reconstructs terminal jobs across restart, marks running-at-close jobs as `interrupted` (never completed/resumed), keeps results in-memory and honest, preserves all safety invariants and concurrency guards, and passes unit/E2E/full MB39–48 regression with the canonical dataset intact.