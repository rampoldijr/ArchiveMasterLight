# ARCHIVEMASTER — PERSISTENT BUILD CHECKPOINT & SAFE CONTINUATION

**Document:** `ARCHIVEMASTER_PERSISTENT_BUILD_CHECKPOINT_SAFE_CONTINUATION.md`  
**Subsystem:** Build Execution & Recovery Engine  
**Status:** CANONICAL / ACCEPTED  
**Baseline Commit:** `bae3e64edf63aff02d51e4e179cd385ef5449bed`  
**Date:** 2026-10-20  

---

## 1. Original Problem & Root Cause Analysis

### 1.1 Physical Media Coupling
In ArchiveMaster versions prior to this milestone, build execution state (`.archive-state.json`) was exclusively persisted inside the active destination output directory (`outputPath`).
When a removable destination drive (e.g. `D:\`) became exhausted (`ENOSPC`) or was disconnected:
1. The `.archive-state.json` file on `D:\` became physically unreachable.
2. The user configured a new destination drive (e.g. `H:\`) and requested continuation.
3. `buildStateProbe(priorOutputPath)` probed the detached drive `D:\` and reported `exists: false`.
4. As a result, the application treated the continuation as a completely new build.
5. All files already copied to `D:\` were re-copied onto `H:\`, causing 100% physical duplication of completed data.

### 1.2 Premature File Demotion in Volume Reconciliation
Even when a state file was manually supplied or partially recovered, `recoveryEngine.reconcileVolumeState` evaluated file presence solely against the currently accessible filesystem:
```javascript
// Pre-fix behavior in recoveryEngine.cjs:
const targetStat = await fs.stat(targetFile).catch(() => null);
if (!targetStat) {
  // Unconditionally demoted completed files to PLANNED:
  pendingList.push(f);
  filesRecord[fileId] = { ... state: 'PLANNED' };
}
```
Because the files completed on the offline drive were not physically present on the new target drive, they were demoted from `VERIFIED` to `PLANNED`. `generateDeltaPlan` then scheduled them for re-writing on the new volume.

---

## 2. Implemented Architecture & Technical Solution

### 2.1 Dual Atomic Persistence & Isolated Test Storage (`electron/buildState.cjs`)
1. **Primary & Secondary State Paths:**
   - Primary: Written to `{outputPath}/.archive-state.json` on the active storage medium.
   - Secondary (Independent): Atomically written to `%APPDATA%\ArchiveMaster\build-state\<sanitizedProjectId>.json`.
2. **Atomic Write Guarantee:**
   - Every state persistence operation writes to a temporary file (`.tmp-<timestamp>-<rand>`) in the target directory and executes an atomic rename, preventing torn writes on power cut or unexpected disconnect.
3. **Automatic Quarantine of Corrupted State:**
   - If a checkpoint contains truncated or corrupted JSON, it is quarantined to `<statePath>.corrupt-<timestamp>` without crashing or destroying prior recovery state.
4. **Test Environment Isolation:**
   - When running under test runners (`process.env.VITEST` or `process.env.NODE_ENV === 'test'`), checkpoints are isolated in `os.tmpdir()/archivemaster-test-build-state` (or `process.env.ARCHIVEMASTER_BUILD_STATE_DIR`), completely preventing test pollution of real user AppData.
5. **State Reconciliation (`reconcileBuildStates`):**
   - Combines active destination state with persistent state using monotonic union for completed files, while validating build identity (`buildId`), plan fingerprint, and source fingerprint to prevent cross-project or cross-build contamination.

### 2.2 Truth Hierarchy: Physical Truth vs. Detached Destinations (`electron/recoveryEngine.cjs`)
1. **Semantic Distinction:**
   - Files are categorized into:
     - `VERIFIED`: Physically present, intact, and size/hash verified on the currently accessible volume.
     - `DESTINATION_UNAVAILABLE`: Confirmed complete in the authoritative persistent ledger, but whose physical destination root is currently detached or offline.
     - `PLANNED`: Incomplete, missing from accessible destination, or corrupted.
2. **Reconciliation Invariant:**
   - In `reconcileVolumeState`: if a file does not exist on the active disc root, the engine inspects `fileDestRoot` (derived from `persistedRec.destinationRoot`). If `!isFileDestAccessible` and the file is ledger-confirmed, it is preserved as `DESTINATION_UNAVAILABLE` rather than falsely demoted to `PLANNED`.
3. **Delta Plan Filtering:**
   - `generateDeltaPlan` excludes `DESTINATION_UNAVAILABLE` files from `unverifiedFiles`, ensuring they are never scheduled for duplicate physical copying to new volumes.
4. **Completion Authority:**
   - Global completion requires `globalVerifiedFiles === globalPlannedFiles`, where `globalVerifiedFiles` accounts for both active `VERIFIED` files and verified files on offline volumes (`DESTINATION_UNAVAILABLE`).

### 2.3 Explicit Destination Tracking & Safe Continuation (`electron/buildExecution.cjs`)
1. **Per-File Destination Root:**
   - Each file record in `activeFilesState[fileId]` explicitly records `destinationRoot: targetRoot` upon successful transfer.
2. **Session vs. Cumulative Telemetry:**
   - `sessionFilesCopied`: Number of files transferred during the active continuation run.
   - `filesArchived` / `cumulativeCopied`: Total unique files preserved across all volumes in the project.
3. **Checkpoint Lifecycle:**
   - The secondary persistent checkpoint in AppData is unlinked only upon 100% successful build completion without exclusions.

### 2.4 Orchestration & UI Handshake (`electron/main.cjs`, `preload.cjs`, `src/app/App.tsx`)
1. **IPC Enrichment:**
   - `fs:buildStateProbe` and `fs:buildTargetStatus` accept `projectId` alongside path, probing persistent storage when physical media is offline.
2. **Continuation Pathing:**
   - When resuming across new destinations (`isMultiDestContinuation`), `continuationStatePath` is passed to `executeBuild` while allowing the output path to point to the newly added destination.

---

## 3. Automated Test Evidence

### 3.1 Dedicated Suite: `persistentBuildCheckpointContinuation.test.cjs`
All 10 scenarios pass deterministically (10/10 PASS):

| Test | Scenario | Result |
|---|---|---|
| **Test A** | Main defect reproduction: 4 files, ENOSPC on file 3, dest1 removed, dest2 added, only files 3 and 4 written to dest2 | **PASS** |
| **Test B** | App restart simulation: persistent checkpoint survives, original drive detached, continuation succeeds without duplication | **PASS** |
| **Test C** | Missing checkpoint: absent state does not trigger a silent duplicating build | **PASS** |
| **Test D** | Invalid/corrupted checkpoint: corrupt JSON quarantined aside, unsupported schema rejected | **PASS** |
| **Test E** | Original destination available: normal resume proceeds without altering destination paths | **PASS** |
| **Test F** | Multiple destinations & dynamic redirection: disc mapping and ledger preserved under continuation | **PASS** |
| **Test G** | Incomplete copy (.part artifact): interrupted partial file is cleaned and retained as PLANNED | **PASS** |
| **Test H** | Backward compatibility: legacy checkpoint lacking `schemaVersion` accepted and reconciled | **PASS** |
| **Test I** | Final count integrity: `filesArchived` reflects total planned, `sessionFilesCopied` counts only new transfers | **PASS** |
| **Test J** | Persistence concurrency: chained atomic writes never regress timestamps or drop entries | **PASS** |

### 3.2 Full Baseline Regression Suites
All 102 tests pass across 14 regression test suites without failures (102/102 PASS):
- `buildExecution.test.cjs` (17 tests): PASS
- `destinationAppendContinuation.test.cjs` (2 tests): PASS
- `destinationExhaustionContinuation.test.cjs` (7 tests): PASS
- `destinationPoolContinuationRepair.test.cjs` (11 tests): PASS
- `continuationAddedDestinationWrites.test.cjs` (2 tests): PASS
- `resumeBuildRedirectionSafetyConcurrency.test.cjs` (15 tests): PASS
- `destinationRolloverAndCompletionAuthority.test.cjs` (4 tests): PASS
- `buildPauseResumeExecution.test.cjs` (1 test): PASS
- `buildResume.regression.test.cjs` (12 tests): PASS
- `falseExhaustionPrevention.test.cjs` (5 tests): PASS
- `addedDestinationContinuationCapacity.test.cjs` (2 tests): PASS
- `resumeBuildDestinationRestore.test.cjs` (10 tests): PASS
- `persistentBuildCheckpointContinuation.test.cjs` (10 tests): PASS
- `defect002MidDiscResume.test.cjs` (4 tests): PASS

### 3.3 Static Typecheck
- Command: `npx tsc --noEmit`
- Result: **0 errors** (exit code 0).

---

## 4. Manual Validation Evidence (Reported by User)

### 4.1 Test Run Profile
- **Project Name:** `My Archive – 20-10-2026-01`
- **Payload:** 881 files, 488.9 MB
- **Initial Destination:** `D:\` (removable storage)
- **Secondary Destination:** `H:\` (new storage medium)

### 4.2 Sequence of Operations
1. Build initiated targeting `D:\`.
2. Media became unavailable and was physically disconnected.
3. User attached `H:\` and added it as a new destination in ArchiveMaster.
4. User selected continuation/resume of the build.
5. Build resumed and completed successfully.

### 4.3 Reported Results
- Final Message: `Archive Build Complete & Verified`
- Preserved Files: 881
- Physical Volumes: 8 Discs
- Archived Data: 488.9 MB
- Post-build cryptographic verification: All master hashes matched.
- Physical Inspection: The user manually verified directories on both `D:\` and `H:\` and confirmed that no duplicate files were written to `H:\`. Only remaining files were copied to `H:\`.

---

## 5. Technical Investigation: "Active Volume" UI Presentation Discrepancy

### 5.1 The Observation
During the manual validation run on `H:\`, the build progress card displayed:
- `Overall Project Progress: 12%`
- `Active Volume: DISC_005 (D:\)`

The label `(D:\)` continued to be displayed despite `D:\` being disconnected and `H:\` being the active write destination.

### 5.2 Code Investigation & Confirmed Root Cause
An investigation of the frontend rendering pipeline was conducted:
1. In `src/app/App.tsx`:
   - `WorkspaceBuildDashboard` receives `destinations={destinations}`.
2. In `src/app/components/workspace/WorkspaceBuildDashboard.tsx` (lines 94–95 and 178–182):
   ```tsx
   // Line 95:
   const activeDestination = destinations[0]?.path || "Target Drive";

   // Line 178-182:
   <span className="font-mono text-body font-bold text-foreground">
     Active Volume: {currentDisc}
   </span>
   <span className="text-caption text-foreground-muted font-mono">
     ({activeDestination})
   </span>
   ```
3. **Root Cause Analysis:**
   - The UI dashboard statically derives `activeDestination` from index 0 of the `destinations` array (`destinations[0]?.path`).
   - If `D:\` was the initial destination in the list, `destinations[0]?.path` remains `D:\` even when subsequent discs or continuation operations write to secondary destinations (`H:\`).
   - The backend execution engine in `buildExecution.cjs` was physically and correctly writing to `H:\` (as confirmed by the user's file verification).
   - The discrepancy is purely a presentation defect in `WorkspaceBuildDashboard.tsx`, which fails to lookup the active destination from `activeDisc.destinationPath` or the active `destinationMapping`.

### 5.3 Resolution Status
Per project guidelines, this presentation discrepancy is documented as an **Open Technical Observation**. It does not compromise data integrity, physical disk writes, or checkpoint safety. No UI changes are made in this commit to preserve scope boundaries.

---

## 6. Milestone Status & Future Governance Rules

### 6.1 Status Summary
- **Deduplication on Destination Removal:** VERIFIED & ACCEPTED
- **Automated Regression Suite:** VERIFIED & ACCEPTED (102/102 PASS)
- **User Manual Validation:** VERIFIED & ACCEPTED
- **Active Volume Presentation:** OPEN ITEM (Investigated, presentation-only)

### 6.2 Mandatory Invariants for Future Changes
Any future modifications to build execution or recovery must strictly preserve:
1. **Independent State Availability:** Checkpoint state must survive unmounting or removal of any target drive.
2. **Ledger Precedence over Physical Absence:** Missing files on a newly assigned volume must never be demoted to `PLANNED` if they are confirmed on an offline volume.
3. **Atomic State Commits:** All writes to `.archive-state.json` and `%APPDATA%\ArchiveMaster\build-state` must use temporary files and atomic renames.
4. **Capacity & Safety Margin Reservations:** Safety margin calculations and in-flight byte reservations must remain active across rollover and continuation.
5. **Session vs Total Monotonicity:** Session counters (`sessionFilesCopied`) must never mask duplicates or conflate prior completed files with current session writes.
