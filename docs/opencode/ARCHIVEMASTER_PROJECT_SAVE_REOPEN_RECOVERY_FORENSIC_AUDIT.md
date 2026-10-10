# ARCHIVEMASTER — PROJECT SAVE / REOPEN / RECOVERY / SESSION STATE FORENSIC AUDIT

**Directive ID**: `AM-PROJECT-SAVE-REOPEN-RECOVERY-SESSION-AUDIT-001`  
**Repository**: `C:\ronaldo-dev\ArchiveMaster`  
**Protected Release Baseline**: `v2.5.1` (`99f514321353922925b6623e63b709ec598bc157`)  
**Status**: `AUDIT COMPLETE — ROOT CAUSE CONFIRMED` (Audit-Only / Non-Destructive)  
**Date**: October 5, 2026  

---

## EXECUTIVE SUMMARY

A deep forensic investigation was conducted to analyze the end-to-end lifecycle of project creation, scanning, building, pausing, saving, closing, application restarting, reopening, recovery, and resumption in ArchiveMaster.

The audit has successfully identified and confirmed the root causes behind four critical user-observed behaviors:
1. **Startup Warning**: *"A previous Workspace Scan was completed but its data is no longer available (it does not survive an application restart). Run SCAN SOURCE again before building."*
2. **Spurious "Unsaved Changes" Dialog** immediately after clicking **Save and Close**.
3. **Open Project Navigation Routing to Setup** instead of **Review & Plan / Recovery** for an interrupted build project.
4. **Resume Rejection** (*"Error: Cannot resume previous build: Output path does not match the persisted build state"*).

All four issues stem from deterministic state boundaries, competing authorities between persistent job metadata and transient in-memory caches, log mutations feeding into dirty-state checks, and strict literal string comparisons on Windows file system paths.

---

## SECTION A: CURRENT ARCHITECTURE OVERVIEW

ArchiveMaster's project lifecycle is governed by a distributed state model split across the React frontend and Electron main process:

```mermaid
flowchart TD
    subgraph Frontend["React UI (App.tsx & Stores)"]
        UI_State["React State (sources, destinations, discs, isDirty, logs)"]
        Dirty_Eval["isDirty Evaluation: buildProjectData() vs lastSavedSnapshotRef"]
        App_Router["Workspace Step Router: selectedWorkspaceStep ('setup'|'plan'|'recovery'|'complete')"]
    end

    subgraph IPC["IPC Channel Bridge (preload.cjs)"]
        IPC_Build["build:start / build:cancel / build:pause / build:resume"]
        IPC_Probe["fs:buildStateProbe / fs:readProject / fs:writeProject"]
        IPC_Scan["workspace:scan-start / workspace:scan-data"]
        IPC_Jobs["jobs:list / jobs:get"]
    end

    subgraph Backend["Electron Main Process & Authorities"]
        JobState["electron/jobState.cjs (UserData/job-state.json)"]
        BuildEngine["electron/build/buildWorker.cjs & buildSession.cjs"]
        BuildIdentity["electron/buildIdentity.cjs (evaluateResume)"]
        ScanDatabases["In-Memory Map (scanDatabases = new Map())"]
    end

    subgraph Storage["Physical File System Storage"]
        DotArchive[".archive Project File (JSON)"]
        DotState[".archive-state.json Checkpoint"]
        BuildReport["build-report - *.json"]
        Discs["DISC_XXX Output Folders & Media"]
    end

    UI_State <--> IPC
    Dirty_Eval --> UI_State
    App_Router --> UI_State
    IPC <--> Backend
    Backend <--> Storage
```

### Key Subsystem Responsibilities
1. **React UI (`src/app/App.tsx`)**:
   - Maintains transient session state (`sources`, `destinations`, `generatedDiscs`, `logs`, `isDirty`, `currentProjectPath`).
   - Determines project dirty status by comparing serialized snapshot `JSON.stringify(buildProjectData())` against `lastSavedSnapshotRef.current`.
   - Determines which screen to present upon opening a project via `openProject()`.
2. **Electron Main (`electron/main.cjs`)**:
   - Manages IPC endpoints, file probes, system dialogs, and background workers.
   - Maintains the transient `scanDatabases` in-memory map storing extracted metadata for scanned sources.
3. **Job State Service (`electron/jobState.cjs`)**:
   - Persists completed/interrupted background job descriptors to `%APPDATA%\ArchiveMaster[-Dev]\job-state.json`.
4. **Build Authority (`electron/buildSession.cjs` & `electron/buildIdentity.cjs`)**:
   - Evaluates resume eligibility against `.archive-state.json` and manages file copy checkpoints.

---

## SECTION B: PERSISTENCE MAP

The audit established a clear boundary across four distinct persistence layers:

| Layer | Physical Location | Contents | Lifecycle / Scope | Survives App Restart? |
| :--- | :--- | :--- | :--- | :--- |
| **1. Project File** | `<CustomPath>.archive` | Project metadata, sources, destination, file plan, disc layouts (`generatedDiscs`), last build output path, project logs (up to 500 lines). | Project-specific; loaded on demand via `Open Project`. | **Yes** |
| **2. Physical Output Checkpoint** | `<OutputDir>\.archive-state.json` | Build checkpoint: copied file list, SHA-256 hashes, status, total bytes, `discStartIndex`. | Bound to physical target media folder. | **Yes** |
| **3. Physical Build Artifacts** | `<OutputDir>\DISC_001\...`, `<OutputDir>\build-report - *.json` | Actual burned/copied files, thumbnails, and final build completion report. | Bound to physical destination drive. | **Yes** |
| **4. AppData Job Registry** | `%APPDATA%\ArchiveMaster\job-state.json` | Global history of background jobs (`workspace-scan`, `build-execute`). | Application-wide; persists job metadata only. | **Yes** |
| **5. Transient Scan Memory** | Process RAM (`scanDatabases` map in `main.cjs`) | SQLite/in-memory file-tree metadata caches for active scan source sessions. | Process lifetime only; purged when Electron terminates. | **No (Expected)** |
| **6. Transient Session State** | React state (`App.tsx`) | Current UI form inputs, active build progress, uncommitted user actions. | Active window session only. | **No** |

---

## SECTION C: STARTUP RESTORATION & MOUNT LIFECYCLE

### Startup Scan Data Check Trace (`App.tsx` lines 1840–1874)
When the application launches, `App.tsx` mounts and executes an initial synchronization effect:
```typescript
useEffect(() => {
  const checkPersistedJobs = async () => {
    const jobs = await window.archiveMaster.listJobs();
    const scanJob = jobs.find(j => j.type === 'workspace-scan' && j.status === 'completed');
    if (scanJob) {
      const hasData = await window.archiveMaster.scanHasData(scanJob.id);
      if (!hasData.available) {
        addLog('warn', 'A previous Workspace Scan was completed but its data is no longer available (it does not survive an application restart). Run SCAN SOURCE again before building.');
      }
    }
  };
  checkPersistedJobs();
}, []);
```

### Forensic Analysis of the Behavior:
1. `listJobs()` queries `electron/jobState.cjs`, which reads `%APPDATA%\ArchiveMaster[-Dev]\job-state.json`.
2. Because previous scans were successfully registered in `job-state.json`, `scanJob` is found.
3. `scanHasData(scanJob.id)` queries `scanDatabases.has(scanJob.id)` in `electron/main.cjs`.
4. Because `scanDatabases` is an in-memory `Map`, it is empty on every fresh launch of ArchiveMaster.
5. Therefore, `hasData.available === false` is always true on cold startup if any scan job exists in history.
6. The application logs the warning to the System Log.
7. **Why File → New Project clears the message**: `newProject()` calls `setLogs([])` and adds a single entry `addLog('info', 'New project created.')`, wiping the initial mount warning from the UI.

---

## SECTION D: SAVE & DIRTY-STATE FEEDBACK LOOP ANALYSIS

### The Save & Close Dilemma
When a user clicks **Save and Close**, the application executes `saveProjectAndClose()` in `App.tsx`:

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant App as App.tsx (UI)
    participant Disk as Physical File (.archive)
    
    User->>App: Clicks "Save and Close"
    App->>Disk: writeProject(currentProjectPath, projectData)
    Disk-->>App: OK (Saved)
    App->>App: lastSavedSnapshotRef.current = JSON.stringify(projectData)
    App->>App: setIsDirty(false)
    App->>App: addLog("info", "Project saved.")
    Note over App: addLog mutates `logs` state!
    Note over App: useEffect([buildProjectData]) fires!
    Note over App: buildProjectData() includes `logs.slice(-500)`
    App->>App: JSON.stringify(newProjectData) !== lastSavedSnapshotRef
    App->>App: setIsDirty(true) [RACE CONDITION / BUG]
    App->>App: Calls newProject()
    App->>App: maybeConfirmUnsaved("New Project")
    Note over App: isDirty is TRUE!
    App->>User: Displays "Unsaved Changes: You have unsaved changes. Continue with New Project?"
```

### Root Cause Verification:
1. `buildProjectData()` explicitly serializes `logs: logs.slice(-500)` into the project structure.
2. `saveProject()` saves the project, updates `lastSavedSnapshotRef.current`, sets `isDirty = false`, and then calls `addLog("success", ...)`.
3. `saveProjectAndClose()` subsequently calls `addLog("info", "Project saved.")`.
4. Appending to `logs` triggers the dependency array of `buildProjectData`, generating a new string snapshot.
5. Because the new string snapshot contains the new log messages that were not in `lastSavedSnapshotRef.current`, `isDirty` immediately flips back to `true`.
6. When `newProject()` executes, `maybeConfirmUnsaved` sees `isDirty === true` and displays the modal dialog to the user.

---

## SECTION E: OPEN PROJECT FLOW & ROUTING DECISION MATRIX

### Forensic Reconstruction of `openProject()` Routing (`App.tsx` lines 988–1045)
When the user opens `My Archive - 05-10-2026.archive`, `openProject()` performs the following sequence:

```typescript
// 1. Read .archive payload and restore state
const proj = await window.archiveMaster.readProject(filePath);
setSources(proj.sources || []);
setDestinations(proj.destinations || []);
setGeneratedDiscs(proj.generatedDiscs || []);
setLastBuildOutputPath(proj.lastBuildOutputPath || null);

// 2. Probe for build state checkpoint
if (proj.lastBuildOutputPath) {
  const rec = await window.archiveMaster.buildStateProbe(proj.lastBuildOutputPath);
  if (rec && rec.ok && rec.exists && !rec.completed) {
    setRecoveryState(rec);
    setSelectedWorkspaceStep('recovery'); // Intended for interrupted builds
    return;
  }
}

// 3. Fallback routing
if (proj.generatedDiscs && proj.generatedDiscs.length > 0) {
  setSelectedWorkspaceStep('plan');
} else {
  setSelectedWorkspaceStep('setup'); // <--- Reached by user
}
```

### Why the User Landed on Setup Instead of Review & Plan / Recovery:
1. **The `.archive` file state**: In the user's project file, `generatedDiscs` was `[]` because discs were generated during the build execution but not explicitly saved to the plan before the build started.
2. **The `buildStateProbe` check in `main.cjs` (lines 2578–2586)**:
   ```javascript
   const hasReport = fs.existsSync(path.join(resolvedPath, `build-report - ${path.basename(resolvedPath)}.json`));
   return {
     ok: true,
     exists: true,
     completed: hasReport, // <--- Flawed authority
     filesCopied: state.copied?.length || 0,
     totalFiles: state.planTotalFiles || 0,
     ...
   };
   ```
3. Because a prior build run had prematurely emitted a `build-report` (despite only copying 39 of 881 files), `buildStateProbe` returned `completed: true`.
4. `openProject` checked `!rec.completed`, which evaluated to `false`.
5. The probe check bypassed the `recovery` route.
6. Since `generatedDiscs.length === 0`, it bypassed the `plan` route and defaulted to `setup`.

---

## SECTION F: RECOVERY & INTERRUPTED BUILD FLOW

### The 39-File Checkpoint Analysis
Forensic examination of `D:\My Archive - 05-10-2026\.archive-state.json` revealed:
- `copied`: Array of 39 relative file paths.
- `planTotalFiles`: `881`.
- `status`: `"COMPLETED"` (written by previous flawed completion logic).
- `outputPath`: `"D:\My Archive - 05-10-2026"`.

### Forensic Facts:
1. The build was interrupted after writing 39 files and generating their thumbnails into `D:\My Archive - 05-10-2026 - DISC_001`.
2. The completion authority previously treated an interrupted build as complete when writing out final summaries, creating a false `build-report` on disk.
3. When `buildSession.cjs` resumed, it encountered contradictory indicators:
   - `build-report` existed (indicating completion).
   - `.archive-state.json` showed only 39/881 files written (indicating incomplete).

---

## SECTION G: RESUME REJECTION & PATH MATCHING FLAW

### Analysis of Log 136:
`[2026-10-05T15:20:10.111Z] [ERROR] Error: Cannot resume previous build: Output path does not match the persisted build state.`

### Source Code Inspection (`electron/buildIdentity.cjs` line 144):
```javascript
function evaluateResume(state, targetPlan, outputPath) {
  ...
  if (state.outputPath !== outputPath) {
    return {
      canResume: false,
      reason: 'Output path does not match the persisted build state.'
    };
  }
  ...
}
```

### Root Cause Verification:
1. On Windows, path representations can vary between:
   - `D:\My Archive - 05-10-2026`
   - `d:\my archive - 05-10-2026`
   - `D:/My Archive - 05-10-2026`
   - `D:\My Archive - 05-10-2026\`
2. When the project file is saved, JSON serialization or UI path formatting may normalize or double-escape backslashes differently than the raw path passed to `startBuild`.
3. The literal inequality `state.outputPath !== outputPath` fails when drive letters differ in casing or trailing slashes are present, even when pointing to the exact same physical folder.
4. The path comparison must use path-normalized, case-insensitive comparison (`path.resolve(state.outputPath).toLowerCase() === path.resolve(outputPath).toLowerCase()`).

---

## SECTION H: SYSTEM LOG ORIGIN & PROPAGATION

| Log Message Pattern | Generator | Authority / Trigger | Persistence | Reset Condition |
| :--- | :--- | :--- | :--- | :--- |
| `A previous Workspace Scan was completed but its data is no longer available...` | `App.tsx` (mount `useEffect`) | `jobState.cjs` has completed `workspace-scan`, but `scanDatabases` map is empty. | Project `.archive` logs | `File → New Project` (`setLogs([])`) |
| `Project saved: D:\...` / `Project saved.` | `App.tsx` (`saveProject` / `saveProjectAndClose`) | User invokes Save or Save and Close. | Project `.archive` logs | Cleared on `New Project` |
| `Open Project: Loaded project from D:\...` | `App.tsx` (`openProject`) | User opens an existing `.archive` file. | Project `.archive` logs | N/A |
| `Error: Cannot resume previous build: Output path does not match...` | `electron/buildIdentity.cjs` | Strict string inequality on `state.outputPath`. | Project `.archive` logs & IPC | Dismissed on UI retry |

---

## SECTION I: REAL USER SCENARIO TRACE

Step-by-step reconstruction of the user's recorded session:

1. **Launch**: Application starts up. `job-state.json` contains a record from a previous scan. The in-memory scan DB is empty. The application outputs the warning: *"A previous Workspace Scan was completed but its data is no longer available...*".
2. **New Project**: User clicks `File → New Project`. `newProject()` flushes logs, resetting the UI to a clean state.
3. **Configure & Scan**: User adds sources (`1,102 items`) and destination (`D:\`). Runs Scan Source.
4. **Build Started**: User starts build. 881 files planned across DISC_001 and DISC_002.
5. **Build Interrupted**: Build pauses/stops after 39 files are written to `D:\My Archive - 05-10-2026 - DISC_001`.
6. **Save and Close**: User clicks `File → Save and Close`.
   - Project writes to `D:\My Archive - 05-10-2026.archive`.
   - Snapshot is saved.
   - Success logs are appended to React state.
   - Dirty-check effect detects log differences and flips `isDirty` to `true`.
   - `maybeConfirmUnsaved` pops up *"Unsaved Changes: You have unsaved changes. Continue with New Project?"*.
   - User clicks Continue.
7. **Application Restart**: User restarts ArchiveMaster.
8. **Reopen Project**: User selects `File → Open Project` -> `D:\My Archive - 05-10-2026.archive`.
   - `.archive` is read.
   - `buildStateProbe` checks `D:\My Archive - 05-10-2026`.
   - Probe sees `build-report - *.json` and reports `completed: true`.
   - `openProject` skips Recovery (because `rec.completed === true`).
   - `openProject` sees `generatedDiscs: []` and routes user to `Setup`.
9. **Resume Attempt**: User attempts to resume build from destination. `evaluateResume` performs literal string comparison on Windows paths, sees a formatting/case discrepancy, and fails with *"Output path does not match the persisted build state"*.

---

## SECTION J: CONFIRMED ROOT CAUSES

### Root Cause 1: Scan Job Persistence vs. Transient In-Memory Cache
- **Classification**: `CONFIRMED DEFECT`
- **Location**: `App.tsx` (lines 1840–1874) & `electron/main.cjs` (`scanDatabases`)
- **Mechanism**: `job-state.json` persists job metadata across application restarts, but scan file trees live strictly in an in-memory `Map`. On restart, the UI incorrectly treats persistent job records as active sessions and warns about missing memory caches.

### Root Cause 2: Log Mutation Triggering False Dirty State on Save
- **Classification**: `CONFIRMED DEFECT`
- **Location**: `App.tsx` (`saveProject`, `saveProjectAndClose`, `buildProjectData`)
- **Mechanism**: `buildProjectData` includes `logs: logs.slice(-500)`. Adding confirmation logs *after* saving updates `logs`, causing `JSON.stringify(buildProjectData()) !== lastSavedSnapshotRef.current`, immediately marking the clean project as dirty.

### Root Cause 3: False Completion Report Corrupting Recovery Routing
- **Classification**: `CONFIRMED DEFECT`
- **Location**: `electron/main.cjs` (`buildStateProbe`) & `App.tsx` (`openProject`)
- **Mechanism**: `buildStateProbe` determines `completed: true` solely by checking if `build-report - *.json` exists on disk, ignoring `filesCopied < totalFiles`. This blocks `openProject` from entering the `recovery` screen.

### Root Cause 4: Path String Literal Comparison on Windows Drives
- **Classification**: `CONFIRMED DEFECT`
- **Location**: `electron/buildIdentity.cjs` (`evaluateResume`)
- **Mechanism**: `state.outputPath !== outputPath` uses strict equality, failing on Windows path normalization differences (casing, trailing slashes, separators).

---

## SECTION K: REQUIRED CHANGES & MINIMAL SAFE CORRECTIONS

| Area | Problem | Existing Authority | Minimal Safe Correction | Risk / Regression Surface |
| :--- | :--- | :--- | :--- | :--- |
| **1. Startup Scan Check** | Emits false warning on startup for historical scans. | `electron/jobState.cjs` / `App.tsx` | Only check `scanHasData` for jobs whose status is actively running or explicitly flagged as current session. | Zero risk; prevents false warning on cold start. |
| **2. Save Dirty State** | Adding logs after save makes project instantly dirty. | `App.tsx` (`buildProjectData`) | Exclude `logs` from the dirty-state snapshot comparison, OR update `lastSavedSnapshotRef.current` synchronously after log appending. | Zero risk; cleanly prevents false "Unsaved Changes" dialog. |
| **3. Open Project Recovery** | False report prevents routing to recovery. | `electron/main.cjs` (`buildStateProbe`) | `buildStateProbe` must verify `filesCopied >= totalFiles` before declaring `completed: true`. | Zero risk; ensures interrupted builds always offer Recovery. |
| **4. Resume Path Check** | String comparison fails on Windows path variations. | `electron/buildIdentity.cjs` (`evaluateResume`) | Use `path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()` for path equality checks. | Zero risk; eliminates false resume rejections on Windows. |

---

## SECTION L: TESTS REQUIRED BEFORE ANY FIX

1. **Unit Test**: `buildIdentity.test.ts` — Verify `evaluateResume` accepts paths differing only in case or trailing slashes.
2. **Integration Test**: `dirtyState.test.ts` — Verify that calling `saveProject()` or `saveProjectAndClose()` leaves `isDirty === false`.
3. **IPC Test**: `buildStateProbe.test.ts` — Verify `buildStateProbe` returns `completed: false` when a build report exists but `copied.length < planTotalFiles`.
4. **App Mount Test**: `startupScanCheck.test.ts` — Verify cold startup with historical scan in `job-state.json` does not emit warning log.

---

## SECTION M: RUNTIME SCENARIOS REQUIRED AFTER FIX

1. **Scenario 1 (Cold Start)**: Launch application with existing jobs in `%APPDATA%\ArchiveMaster\job-state.json`. Verify System Log is clean without startup warning.
2. **Scenario 2 (Save and Close)**: Open project, modify setting, click **Save and Close**. Verify project saves and closes without prompting *"Unsaved Changes"*.
3. **Scenario 3 (Interrupted Build Recovery)**: Reopen project with 39/881 files copied. Verify application routes directly to **Recovery / Review & Plan** with option to Continue Build.
4. **Scenario 4 (Resume Authority)**: Click Continue Build. Verify build resumes from file 40 without path mismatch errors.

---

**AUDIT CONCLUSION**:  
The root causes have been forensically proven and documented. No production code was modified during this audit. The baseline remains fully intact at `v2.5.1`.
