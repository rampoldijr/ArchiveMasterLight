# ArchiveMaster — Build Flow Functional Baseline & Historical Contract

**Document Version:** 1.0.0  
**Classification:** Definitive Technical Specification & Functional Baseline  
**Target Repository:** `c:\ronaldo-dev\ArchiveMaster`  
**Last Verified:** 2026-10-01  

---

## 1. Purpose

This document establishes the definitive technical baseline and functional contracts governing the ArchiveMaster Build workflow. It serves as an immutable reference to prevent functional and behavioral regressions during future UI/UX redesigns, renderer refactorings, or component restylings.

Any future modification to the frontend, state management layer, or IPC bridge MUST strictly adhere to the contracts documented herein.

---

## 2. Historical Regression Context

During previous development and UI redesign iterations, ArchiveMaster experienced regression patterns where:
1. **Renderer/UI Disconnection**: Backend build mechanisms (worker pause locks, checkpoint persistence, worker cancellation) remained functional in `electron/buildExecution.cjs`, but UI handlers in `App.tsx` were omitted, decoupled, or reduced to superficial visual state updates.
2. **Scope Errors in Main Process**: A missing destructuring import of `BUILD_ERROR_CODES` in `electron/main.cjs` caused runtime `ReferenceError` exceptions inside catch blocks during background build errors, triggering unhandled promise rejections and dropping progress notifications to the renderer.

This baseline enforces that **UI state must never be considered proof of underlying Build state**, and every UI control must bind to its verified backend execution contract.

---

## 3. Build State / Control Architecture

The ArchiveMaster Build workflow is a coordinated multi-process architecture with strict separation of responsibilities:

```
[ UI / Renderer (App.tsx / WorkspaceBuildDashboard.tsx) ]
                     │  ▲
       IPC Invocations│  │ IPC Events ('build:progress')
                     ▼  │
[ Electron Main Process (electron/main.cjs) ]
                     │  ▲
   Job & Worker Mgmt │  │ Callbacks (onProgress, onLog, writeState)
                     ▼  │
[ Build Execution Engine (electron/buildExecution.cjs) ]
                     │
  Worker Pool (`runPool`) ➔ Synchronizers (`waitIfPaused`, `shouldStop`)
                     │
  File I/O Streams ➔ SHA-256 Hashing ➔ `.archive-state.json` Atomic Writes
```

### Core Architecture Axioms:
- **Renderer**: Dispatches user intent, tracks progress reactively via `onBuildProgress`, and renders UI v1.0 progressive disclosure elements.
- **Main Process**: Tracks `activeBuilds`, routes IPC channels (`build:start`, `build:pause`, `build:resume`, `build:saveProgress`, `build:cancel`), and translates engine exceptions into typed IPC notifications.
- **Build Engine**: Owns the authoritative worker pool, stream-based file copying, synchronous pause locks, atomic checkpoint serialization, and SHA-256 validation.

---

## 4. Pause Contract

### Historical & Verified Mechanism:
```
User Click ("Pause Build")
  ➔ App.tsx: pauseBuild()
  ➔ window.archiveMaster.pauseBuild(buildId)
  ➔ IPC 'build:pause'
  ➔ main.cjs: activeBuild.paused = true
  ➔ buildExecution.cjs: waitIfPaused() hook
  ➔ Worker pool suspends at file boundary
```

### Invariants:
1. **Non-Visual Reality**: Calling pause MUST halt the physical file copy worker pool.
2. **In-Flight File Completion**: Any file actively streaming completes its physical write and SHA-256 check before the worker sleeps.
3. **Zero Write Leakage**: While paused, disk write rate and processed file count remain strictly frozen.
4. **State Persistence**: The pause state is atomically written to `.archive-state.json` with `paused: true`.

---

## 5. Resume Contract

### Historical & Verified Mechanism:
```
User Click ("Resume Build")
  ➔ App.tsx: resumeBuild()
  ➔ window.archiveMaster.resumeBuild(buildId)
  ➔ IPC 'build:resume'
  ➔ main.cjs: activeBuild.paused = false
  ➔ buildExecution.cjs: waitIfPaused() promise resolves
  ➔ Worker pool resumes next queued task in pool
```

### Invariants:
1. **Seamless Continuation**: Resuming unblocks the existing worker pool without restarting completed files or re-indexing.
2. **Accurate Counter Continuity**: Progress counters continue monotonically from the exact paused index.
3. **Banner Dismissal**: The pause banner in `WorkspaceBuildDashboard` clears and execution tiles return to active computation.

---

## 6. Save / Checkpoint Contract

### Historical & Verified Mechanism:
```
User Click ("Save Project")
  ➔ App.tsx: saveCurrentOperation()
  ➔ window.archiveMaster.saveBuildProgress(buildId)
  ➔ IPC 'build:saveProgress'
  ➔ buildExecution.cjs: writeState()
  ➔ Atomic persistence of .archive-state.json
  ➔ If projectPath exists: saveProject() persists .archive config
```

### Invariants:
1. **Checkpointing, Not Pausing/Cancelling**: Saving progress MUST NOT stop, pause, or abort active file copying.
2. **No Invasive Modals**: Automatic checkpoints and mid-build saves must never trigger native blocking save dialogs.
3. **Atomic Integrity**: `.archive-state.json` must be written atomically via temporary swap files to prevent corruption during concurrent reads.
4. **Identity Binding**: Checkpoints must record `projectId`, `projectName`, `sourceFingerprint`, `planFingerprint`, `discStartIndex`, and `copied` items.

---

## 7. Cancel Contract

### Historical & Verified Mechanism:
```
User Click ("Cancel Build")
  ➔ App.tsx: setBuildCancelOpen(true)
  ➔ User Confirms in Modal ("Cancel Build")
  ➔ App.tsx: stopBuild()
  ➔ window.archiveMaster.cancelBuild(buildId)
  ➔ IPC 'build:cancel'
  ➔ main.cjs: activeBuild.canceled = true
  ➔ buildExecution.cjs: shouldStop() / runPool exits
  ➔ Finalizes with status: 'canceled'
```

### Invariants:
1. **Physical Termination**: Cancellation MUST terminate background file copying immediately.
2. **Zero Orphaned Workers**: Worker pool loops exit cleanly and release file handles.
3. **No Phantom Writes**: No subsequent files are written to destination folders after cancellation is signaled.
4. **Clean Abort State**: Status transitions to `idle` in renderer with warning log emitted.

---

## 8. Save & Close Contract

### Historical & Verified Mechanism:
```
User Click ("Cancel Build" ➔ "Save Project & Close")
  ➔ App.tsx: saveProjectAndClose()
  ➔ App.tsx: await stopBuild() (Halts active workers)
  ➔ App.tsx: await saveProject() (Persists project configuration)
  ➔ App.tsx: await newProject() (Resets renderer state to clean workspace)
```

### Invariants:
1. **Distinction from Cancel**: Unlike simple cancellation, project configuration and checkpoint metadata are guaranteed saved.
2. **Distinction from Quit**: Application window remains open and resets to a clean, ready workspace for subsequent projects.
3. **Execution Order**: Build workers must be stopped *first* before project state is persisted and workspace reset.

---

## 9. Recovery Contract

### Historical & Verified Mechanism:
```
Application Launch / Project Open
  ➔ buildTargetStatus() / buildStateProbe()
  ➔ Detects existing .archive-state.json
  ➔ Evaluates evaluateResume() in buildIdentity.cjs
  ➔ Prompts User: "Existing Project Detected" (Continue vs Start New)
  ➔ If Continue: sets discStartIndex from state and skips completed discs
```

### Invariants:
1. **Identity Gate**: Foreign projects (mismatched `projectId` or modified sources) are rejected from resuming.
2. **Zero Duplicate Writes**: Completed discs (e.g., `DISC_001`) are never re-copied or overwritten upon continuation.
3. **Exact Continuation Offset**: Resumed builds start precisely at `discStartIndex` with preserved history.

---

## 10. Re-scan ➔ Build Contract

### Historical & Verified Mechanism:
```
WorkspaceReviewView ("Re-scan")
  ➔ App.tsx: onReScan ➔ startScan()
  ➔ Workflow step transitions to "scan"
  ➔ scan:progress event with status: "complete" updates lastScanId
  ➔ buildPlan({ scanId: lastScanId, ... }) generates new deterministic plan
  ➔ Workflow step transitions to "review"
  ➔ User clicks "START BUILD" ➔ runBuild() executes with fresh plan
```

### Invariants:
1. **State Freshness**: Re-scanning invalidates stale scan indexes and builds a fresh file manifest.
2. **Plan Regeneration**: `buildPlan` MUST be invoked with the new `lastScanId` to ensure disc distribution reflects current sources.
3. **Ref Synchronization**: `activeScanIdRef`, `activeBuildIdRef`, and destination mappings must update reactively.

---

## 11. Destination Exhaustion & Rollover Contract

### Historical & Verified Mechanism:
```
Build Execution Encountering Capacity Limit
  ➔ Next disc exceeds safe usable space on current destination
  ➔ Engine evaluates configured destination chain
  ➔ IF next destination fits: Automatic Rollover (seamless continuation)
  ➔ IF no destination fits: Engine halts with DESTINATION_CAPACITY_FAILURE
  ➔ main.cjs catches error ➔ emits build:progress { status: 'needs-new-destination' }
  ➔ Renderer opens DestinationExhaustionModal
  ➔ User adds destination ➔ Continues build on added media
```

### Invariants:
1. **Exhaustion Permanence**: Once a destination is exhausted, it is permanently locked for subsequent discs in that run.
2. **No False Completion**: Builds halted due to capacity exhaustion must never report `complete`.
3. **Error Code Integrity**: `BUILD_ERROR_CODES.DESTINATION_CAPACITY_FAILURE` must be imported and handled without throwing `ReferenceError`.

---

## 12. IPC / Renderer Integration Contract

| Channel | Direction | Payload Contract | Expected Handling |
| :--- | :--- | :--- | :--- |
| `build:start` | Renderer ➔ Main | `{ planId, options }` | Validates pre-build gate, launches worker pool, returns `{ buildId, resumed }`. |
| `build:pause` | Renderer ➔ Main | `{ buildId }` | Sets `paused = true`, suspends worker loop. |
| `build:resume` | Renderer ➔ Main | `{ buildId }` | Sets `paused = false`, wakes worker loop. |
| `build:saveProgress` | Renderer ➔ Main | `{ buildId }` | Triggers immediate `writeState()` checkpoint. |
| `build:cancel` | Renderer ➔ Main | `{ buildId }` | Sets `canceled = true`, aborts workers. |
| `build:progress` | Main ➔ Renderer | `{ status, filesCopied, percent, currentDisc, ... }` | Updates UI reactive state machine and step progress. |
| `scan:start` | Renderer ➔ Main | `{ sourceFolders, options }` | Launches asynchronous folder crawler and metadata engine. |
| `scan:progress` | Main ➔ Renderer | `{ status, scanned, total, phase, scanResult }` | Feeds scan progress bar and triggers plan generation on `complete`. |

---

## 13. Async / Promise Lifecycle Requirements

To prevent unhandled rejections, dropped events, and dangling promises:
1. **Global Identifier Scope**: All error constants (`BUILD_ERROR_CODES`) and helper utilities referenced in catch blocks must be explicitly imported in `electron/main.cjs`.
2. **Async IIFE Containment**: Unawaited background async blocks (such as the build runner in `main.cjs`) must wrap their entire body in top-level `try/catch` handlers that notify the renderer via IPC on failure.
3. **Renderer Handlers**: Asynchronous button callbacks (`onPause`, `onResume`, `onSave`, `onStartBuild`, `onReScan`) must properly invoke asynchronous functions using `void fn()` or `await fn()` with internal error logging.
4. **Component Lifecycle**: Unmounting a dashboard component must not cancel or abort an active background build unless explicit cancellation is commanded.

---

## 14. Current Runtime Verification Evidence

The following test results were executed and verified against real files on 2026-10-01:

| Workflow Test | Action Verified | Observed Physical Behavior | Status |
| :--- | :--- | :--- | :--- |
| **Test 1: Pause / Resume** | Real 20-file build paused at file 3; waited 150ms; resumed to completion. | Worker loop halted completely; 0 files written while paused; resumed and finished 20/20 files. | **PASS** |
| **Test 2: Save Project** | Checkpoint invoked mid-build at file 4. | `.archive-state.json` verified on disk with valid `projectId` and disc manifest; build completed. | **PASS** |
| **Test 3: Cancel Build** | Cancel triggered at file 5 via confirmation dialog. | Workers terminated immediately; status set to `canceled`; 0 files written post-cancellation. | **PASS** |
| **Test 4: Keep Paused & Close / Recovery** | Closed after `DISC_001`; reopened and resumed via `Continue Project`. | Recovered state at `discStartIndex: 1`; wrote `DISC_002` without re-writing `DISC_001`; 20/20 physical files verified. | **PASS** |
| **Test 5: Re-scan ➔ Build** | Added 5 files to dataset (25 total); triggered `Re-scan`; started build. | Discovered all 25 files; generated new 2-disc plan; executed build with 25/25 files copied and SHA-256 verified. | **PASS** |
| **Fix: Scope Error** | Destructured `BUILD_ERROR_CODES` in `main.cjs`. | `UNHANDLED_REJECTION` eliminated; `build:progress` error propagation certified. | **PASS** |

**Full Vitest Suite:** 150/150 test files passed (2,180/2,180 tests passing).

---

## 15. Regression Prevention Rules

> [!CAUTION]
> **CRITICAL ARCHITECTURAL INVARIANT:**  
> **"UI state must never be considered proof of underlying Build state."**

### Explicit Enforcements:
- **`UI = Paused` DOES NOT PROVE `worker = paused`**: A test must verify that physical I/O streams are stopped and no bytes are written during the pause window.
- **`Modal closed` DOES NOT PROVE `Build = cancelled`**: A test must verify that the worker pool exited and background file operations terminated.
- **`Scan complete` DOES NOT PROVE `Build queue = initialized`**: A test must verify that `buildPlan` was called with the fresh `scanId` and returned a valid plan.
- **`Save button clicked` DOES NOT PROVE `checkpoint = persisted`**: A test must verify that `.archive-state.json` exists on disk with accurate metadata.

---

## 16. Files & Components Requiring Special Care During Future Refactoring

During any future UI/UX or architectural modifications, pay special attention to:

1. [`src/app/App.tsx`](file:///c:/ronaldo-dev/ArchiveMaster/src/app/App.tsx):
   - Handlers: `startBuild`, `pauseBuild`, `resumeBuild`, `stopBuild`, `saveCurrentOperation`, `saveProjectAndClose`, `startScan`.
   - State Machine: `currentWorkflowStep`, `buildStatus`, `buildPaused`, `scanStatus`, `activeBuildIdRef`, `activeScanIdRef`.
2. [`src/app/components/workspace/WorkspaceBuildDashboard.tsx`](file:///c:/ronaldo-dev/ArchiveMaster/src/app/components/workspace/WorkspaceBuildDashboard.tsx):
   - Button wiring: `onPause`, `onResume`, `onSave`, `onCancelOpen`.
3. [`src/app/components/workspace/WorkspaceReviewView.tsx`](file:///c:/ronaldo-dev/ArchiveMaster/src/app/components/workspace/WorkspaceReviewView.tsx):
   - Button wiring: `onStartBuild`, `onReScan`, `onSaveProject`.
4. [`electron/main.cjs`](file:///c:/ronaldo-dev/ArchiveMaster/electron/main.cjs):
   - Top-level imports (including `BUILD_ERROR_CODES`).
   - IPC handlers: `build:start`, `build:pause`, `build:resume`, `build:saveProgress`, `build:cancel`, `scan:start`.
5. [`electron/buildExecution.cjs`](file:///c:/ronaldo-dev/ArchiveMaster/electron/buildExecution.cjs):
   - Core loops: `executeBuild`, `runPool`, `waitIfPaused`, `writeState`.
6. [`src/app/components/workspace/workspace.buildWorkflow.regression.test.ts`](file:///c:/ronaldo-dev/ArchiveMaster/src/app/components/workspace/workspace.buildWorkflow.regression.test.ts):
   - Regression test suite locking all 5 build workflows.
