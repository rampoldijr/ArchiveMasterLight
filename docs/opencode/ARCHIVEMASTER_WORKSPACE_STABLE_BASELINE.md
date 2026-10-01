# ArchiveMaster — Workspace Stable Functional Baseline
## Official Baseline Index & Permanent Reference

**Document:** Baseline Index & Architecture Contract  
**Baseline Identifier:** ArchiveMaster — Workspace Stable Functional Baseline  
**Version:** v2.4.0  
**Git Tag:** `v2.4.0-certified-workspace-stable`  
**Git Commit:** `174d626bc8bd398c90176c6cd557fe3fe5c65ef4`  
**Date:** 2026-10-01  
**Parent Baseline:** `v2.3.0-certified-multidestination` (`07706633d8c269c17a8b9501a5685ec2b07b95f4`)  

---

## 1. Baseline Identity

| Attribute | Value |
|---|---|
| **Project** | ArchiveMaster |
| **Baseline Name** | Workspace Stable Functional Baseline |
| **Version** | v2.4.0 |
| **Git Tag** | `v2.4.0-certified-workspace-stable` |
| **Git Commit** | `174d626bc8bd398c90176c6cd557fe3fe5c65ef4` |
| **Parent Baseline Tag** | `v2.3.0-certified-multidestination` |
| **Parent Baseline Commit** | `07706633d8c269c17a8b9501a5685ec2b07b95f4` |
| **Date** | 2026-10-01 |
| **Automated Validation** | 153 test files / 2,183 tests PASS; Typecheck PASS; Build PASS |

---

## 2. Purpose

This baseline establishes a permanent, immutable code restoration point, functional reference, and architectural contract for ArchiveMaster. It captures the exact known-good state in which the Workspace lifecycle (Start, Pause, Resume, Save, Cancel, Reset, Recovery, Multi-Destination Rollover, Real Capacity Accounting) has been comprehensively audited, corrected, documented, and validated in real Electron runtime on the physical filesystem.

If a future modification introduces regressions into the Workspace, this baseline defines:
1. Exactly what the expected behaviour was;
2. Which stability invariants must be preserved;
3. How to return to this known-good state via Git restoration.

---

## 3. Functional State

The Workspace lifecycle contract is proven and operational:

```text
START
  ↓
BUILD
  ↓
PAUSE ──→ RESUME
  ↓
SAVE (non-interrupting checkpoint)
  ↓
CANCEL (bounded drain, stops new work)
  ↓
RESET (cleans active state, no stale events)
  ↓
RECOVERY (forward-only, validates fingerprints, resumes incomplete DISCs)
```

And for multi-destination workflows:

```text
BUILDING
  ↓
DESTINATION EXHAUSTED (physical capacity boundary reached)
  ↓
SAFE PAUSE & DESTINATION LOCK (exhausted drive locked as consumed)
  ↓
ADD NEW DESTINATION (append-only)
  ↓
CONTINUE (forward-only, completed DISCs preserved byte-for-byte)
```

---

## 4. Authoritative Architecture

Execution flow strictly enforces main-process and filesystem authority:

```text
Workspace UI (React 18 + TypeScript)
  ↓ (user interactions)
App.tsx (single state owner, activeBuildIdRef binding)
  ↓ (IPC calls: window.archiveMaster.*)
Preload (electron/preload.cjs - contextBridge)
  ↓ (ipcRenderer.invoke / on)
Electron Main (electron/main.cjs - activeBuilds map, build:start)
  ↓ (lifecycle hooks: shouldStop, waitIfPaused, onProgress, onLog)
Build Engine (electron/buildExecution.cjs - executeBuild)
  ├── Capacity (electron/destinationCapacity.cjs - physical fs.statfs)
  ├── Filesystem (fs/promises - physical atomic copy & verification)
  ├── Persistence (electron/buildState.cjs, buildPersistence.cjs - .archive-state.json)
  └── Recovery (electron/recoveryService.cjs, buildIdentity.cjs - evaluateResume)
```

---

## 5. Stability Invariants

The 17 baseline invariants that MUST NEVER be violated:

1. **Non-Null Build Identity:** Every active build receives and retains a non-null `buildId` upon creation.
2. **Unified Lifecycle Identity:** Renderer build identity (`activeBuildIdRef`) equals Electron `activeBuilds` key.
3. **Physical Pause Propagation:** Pause propagates through IPC into `waitIfPaused` in `buildExecution.cjs`, halting physical copy operations.
4. **Physical Cancel Authority:** Cancel sets `active.canceled`, stops task dispatching, allows only in-flight drain, and terminates execution cleanly.
5. **Clean Workspace Reset:** Resetting the workspace cancels any running build and prevents stale event delivery.
6. **Real-Mode Physical Authority:** Real-mode capacity inspection relies strictly on physical `fs.statfs` without subtracting session-written simulation ledgers.
7. **Simulation Isolation:** Simulation ledger (`_writtenBytesByDest`) is used solely in simulated tests and never alters real filesystem decisions.
8. **Completed DISC Immutability:** Fully written and sealed DISCs are never re-copied or overwritten during continuation or recovery.
9. **Exhausted Destination Locking:** Destinations marked exhausted remain locked and consumed for the remainder of the build.
10. **Forward-Only Continuation:** Continuation resumes strictly from the first incomplete DISC without rewinding completed units.
11. **Atomic State Checkpoints:** `.archive-state.json` is written atomically and serves as the authoritative recovery boundary.
12. **Renderer Non-Authority:** UI state is purely observational and never treated as execution truth.
13. **App-Level IPC Authority:** App-level event subscriptions remain the single authoritative channel for progress telemetry.
14. **Bounded In-Flight Drain:** Cancellation drains currently writing files safely without corrupting filesystem handles.
15. **Non-Interrupting Save:** Saving progress persists `.archive-state.json` without interrupting running file copies.
16. **Dynamic Physical Inspection:** Capacity inspection reflects real-time physical filesystem available space.
17. **Fingerprint Validation on Recovery:** Recovery strictly verifies `sourceFingerprint` and `planFingerprint` before allowing resumption.

---

## 6. Primary Documentation & Evidence References

### Primary Forensic Report
- [`docs/opencode/WORKSPACE_FUNCTIONAL_REGRESSION_AND_STABILITY_REPORT.md`](file:///c:/ronaldo-dev/ArchiveMaster/docs/opencode/WORKSPACE_FUNCTIONAL_REGRESSION_AND_STABILITY_REPORT.md) (AM-OPENCODE-010)

### Primary Runtime Evidence
- `C:\Users\ronal\Downloads\Teste realisado.md`
- `C:\Users\ronal\AppData\Local\Temp\opencode\am009-evidence\`
- `C:\Users\ronal\AppData\Local\Temp\opencode\AM009-backup\`

---

## 7. Known Limitations

In accordance with strict forensic evidence standards, the following items remain classified as documented in AM-OPENCODE-010:
- **Independent byte-level capture of second physical drive:** NOT PROVEN (multi-destination verified by user flow and automated tests, but raw bitstream telemetry of 2nd physical drive not independently captured in AM-009).
- **Auto-save timer firing mid-build:** NOT TESTED in real runtime.
- **Dedicated large-file intervention modal walkthrough:** NOT TESTED in real runtime.

---

## 8. Future Development Contract

Any future modification touching:
- `electron/main.cjs` (`build:start`, `build:pause`, `build:resume`, `build:cancel`, `activeBuilds`)
- `electron/buildExecution.cjs` (`executeBuild`, `runPool`, `copyOne`, `getWrittenBytesForDest`)
- `electron/destinationCapacity.cjs` (`inspectDestination`, `safeMargin`)
- `electron/buildIdentity.cjs` (`evaluateResume`, `buildFingerprint`)
- `electron/buildState.cjs` / `buildPersistence.cjs`
- `src/app/App.tsx` (lifecycle handlers, `activeBuildIdRef`)

MUST be evaluated against this baseline and verified against real Electron runtime before deployment.

---

## 9. Restoration Procedure

To restore the exact source tree represented by this baseline:

```bash
git fetch --tags
git switch -c restore-workspace-baseline v2.4.0-certified-workspace-stable
```

To compare current working tree against this baseline:

```bash
git diff v2.4.0-certified-workspace-stable
```
