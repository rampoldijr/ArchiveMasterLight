# PRODUCT MEGA BATCH 47 — WORKSPACE SCAN JOB CONTINUITY — v1.0

**Document:** ARCHIVEMASTER_PRODUCT_MEGA_BATCH_47_WORKSPACE_SCAN_JOB_CONTINUITY.md
**Date:** 2026-08-31
**Baseline:** v2.3.0 / b496f13 / 14.10-R1 · Windows · Electron real (33.2.1, Node v24.18.0). Immediate baseline: MB46-B (MB46 closed with documented technical debt; G4 = this batch).

## 1. Problem
The Workspace Scan (Files/Workspace source scan via `scan:start`) was the one remaining long-running operation not migrated to the application job registry. It ran in main (surviving navigation) and its renderer subscription was App-level (also surviving navigation), but it was **not** part of the unified `analysisJobs` job model: no `workspace-scan` job type, no rediscovery via `jobs:list`, and no scan-history record. G4.

## 2. Discovery (pre-change lifecycle)
- Renderer entry: `App.tsx` Workspace page → `startScan()` → `window.archiveMaster.startScan(sourceFolders, options)`.
- Main handler: `scan:start` (`electron/main.cjs`) — creates `scanId`, registers `{ canceled:false }` in the `activeScans` Map, runs an async IIFE (discovery → resolveDate/EXIF → hashing → duplicate groups), sends `scan:progress` events, flushes the index, stores results in the `scanDatabases` Map, and on terminal states deletes from `activeScans`.
- Progress: `scan:progress` events (started/running/discovering|metadata|hashing/complete/canceled/error) with `scanned`, `directories`, `filesCount`, `files`, `duplicateGroups`.
- Completion: `buildScanCompletionPayload`; failure: `{status:'error'}`; cancellation: `scan:cancel` sets the flag (explicit, never unmount-driven).
- Renderer state ownership: **App-level** — the `onScanProgress` subscription and scan state live in `App.tsx` (the root component, always mounted), so navigation does not unmount them. `activeScanIdRef` guards against stale events.
- Results: stored in main's `scanDatabases` Map (in-memory), paginated via `scan:loadPage`.
- Conclusion: the scan already survives navigation in main AND in the renderer (App-level). The gap was purely **job-model integration** (no `workspace-scan` job, no registry rediscovery, no scan-history persistence) plus reconnection after a renderer reload.

## 3. Implementation
- **`electron/main.cjs` (`scan:start`)**: after creating `scanId`, registers a job in the EXISTING `analysisJobs` registry: `jobRegistry.createJob({ type: 'workspace-scan', meta: { scanId, paths } })` and stores `{ jobId, startedAt, paths }` in the `activeScans` entry. The progress `send` closure now mirrors every event into the job (`status`, `phase`, `counters`) and, on terminal states (`completed`/`cancelled`/`failed`), sets `result` (for completed) and persists a `workspace-scan` record to `scanHistoryStore`, then `jobRegistry.prune()`. Returns `{ scanId, jobId }`. No second registry; one coherent job model.
- **`electron/preload.cjs`** and **`src/types/electron.d.ts`**: `startScan` return type widened to `{ scanId; jobId? }`. `getJob` correction from MB46-C is preserved.
- **`src/app/App.tsx`**: a mount reconnection effect queries `jobs:list`, filters `workspace-scan`, and:
  - a `running` job → restores `activeScanIdRef`, `lastScanId`, `scanStatus/phase/progress` from the job (the existing App-level `onScanProgress` subscription continues receiving future events) — **no second scan is started**;
  - otherwise a `completed` job → restores the completed state and reloads the first files page via `scan:loadPage(scanId, 0, 250)`.
  - `cancelled`/`failed` jobs are never resurrected (only `running`/`completed` are considered).

## 4. Job model
`workspace-scan` is a distinct job type in the shared `analysisJobs` registry, distinguishable from `duplicate-analysis`. Lifecycle: `running → completed | failed | cancelled`. Each job carries `id`, `type`, `status`, `createdAt`, `updatedAt`, `phase`, `counters` (scanned/directories/filesCount/total), `error`, `result` (completion summary with `scanId`), and `meta` (`scanId`, `paths`). Results stay in-memory (per MB46 contract); the live index remains in `scanDatabases`.

## 5. Navigation continuity
`START → (job registered) → scan runs in main → NAVIGATE AWAY → the App-level subscription + main scan continue → RETURN → Workspace shows live/completed state → (on reload) the mount effect reconnects from the registry via `meta.scanId`. Verified by E2E: exactly one `workspace-scan` job, no duplicate scan started.

## 6. Cancellation
Explicit user cancellation (`Cancel Scan` → `scan:cancel`) remains the only cancellation path; navigation/unmount never cancels. Cancelled jobs are marked `cancelled` and persisted to scan history; the reconnect effect never resurrects them. Verified by E2E (`m47-canceled`, `m47-cancelled-job`, `m47-not-resurrected`).

## 7. Event lifecycle
The `onScanProgress` subscription stays in `App.tsx` (registered once, disposed once; `activeScanIdRef` filters stale events). The MB47 reconnect effect is a single mount-time query (no polling, no listener accumulation). Reconnect reads job state directly rather than replaying events, so no duplicate progress updates.

## 8. Safety invariants — confirmed unchanged
Main-process filesystem authority; no renderer fs mutation; absolute-root/nested-root validation; Ignore List authority; SHA-256 identity; recovery metadata; no overwrite during recovery; no permanent deletion; Recycle Bin behavior; exact-only destructive cleanup; keeper protection; near/possible never enter destructive cleanup; stale-selection revalidation; single duplicate engine; single job registry. Workspace Scan continuity introduces no new filesystem authority and no path around main validation.

## 9. Tests
- **Unit (Vitest 1165/67 PASS)**: +13 — `scanHistoryJobs.test.cjs` workspace-scan registry lifecycle (4) + workspace-scan scan-history (1), and `workspaceScan.mb47.regression.test.ts` source-lock (9: job type registration, progress routing, history persistence, explicit-cancel IPC, App reconnection, no-resurrection, App-level subscription).
- **E2E `scripts/e2e/suite-m47.cjs` — 13/13 PASS** in one session: fresh launch has no jobs; scan observed running; navigate away → return → completed result restored; exactly one workspace-scan job (no duplicate); job completed with `meta.scanId`; history record; Cancel Scan visible while running; explicit cancel reflected; cancelled job + history; cancelled scan not resurrected after navigation; no crash.
- **Gates**: tsc 0, Vitest 1165, vite build, check-build-ui, check-documentation, `node -c` all PASS.
- **Regression**: required MB39–MB46 suites (m39, m40, m41, m42, m43, m44, m45, m46-b) all PASS; spot-checked m26/m29/m32 PASS; Geral 909 → 909.

## 10. Canonical dataset
`C:\ronaldo-dev\Arquivos para Teste\Geral` — 909 files / 118 dirs, unchanged before and after (verified by `countFiles` in every suite and the m47 Geral check).

## 11. Limitations / known risks
- Completed workspace-scan results are held in memory (job registry summary + `scanDatabases` index); an app restart cannot restore the result — only Scan History summaries persist (same documented MB46 contract). Reload-reconnection works because main's `scanDatabases` survives a renderer reload.
- The reconnect effect only fires on full mount/reload (App is the root); normal page navigation needs no reconnection because the scan is already App-owned.
- No new persistence architecture was introduced (per §14).

## 12. Files changed
`electron/main.cjs`, `electron/preload.cjs` (no new method — type already present), `src/types/electron.d.ts`, `src/app/App.tsx`, `electron/__tests__/scanHistoryJobs.test.cjs`, `src/app/workspaceScan.mb47.regression.test.ts` (new), `scripts/e2e/suite-m47.cjs` (new), docs.

## 13. Final classification
**IMPLEMENTATION COMPLETE — VERIFIED** (DeepSeek v4 Flash). G4 resolved: Workspace Scan is now a first-class `workspace-scan` job in the shared application job registry, survives navigation, reconnects from the registry after reload, cancels explicitly (never on unmount), and persists to scan history — with exactly one coherent job model and all safety invariants intact.