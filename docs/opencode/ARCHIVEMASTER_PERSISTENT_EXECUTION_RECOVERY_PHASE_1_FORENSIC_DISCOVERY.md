# ARCHIVEMASTER — PERSISTENT EXECUTION & RECOVERY SYSTEM
## PHASE 1: DISCOVERY & FORENSIC ARCHITECTURE REPORT

**Document ID**: `ARCHIVEMASTER_PERSISTENT_EXECUTION_RECOVERY_PHASE_1_FORENSIC_DISCOVERY`  
**Directive**: `AM-PERSISTENT-RECOVERY-PHASE-1-FORENSIC-DISCOVERY-001`  
**Target Repository**: `C:\ronaldo-dev\ArchiveMaster`  
**Protected Release Baseline**: `v2.5.1` (`99f514321353922925b6623e63b709ec598bc157` — **IMMUTABLE**)  
**Audit Date**: October 7, 2026  
**Status**: `PHASE 1 FORENSIC DISCOVERY COMPLETED — CODE & RUNTIME GROUNDED`  

---

## 1. EXECUTIVE SUMMARY

This Phase 1 Forensic Discovery Report establishes the factual baseline of how ArchiveMaster currently manages project persistence, build execution, file-level tracking, checkpoints, interruption handling, recovery, and resumption.

### Core Discoveries:
1. **Three Distinct On-Disk Formats**: ArchiveMaster writes three different file types during project life:
   - **Project Configuration (`.archive`)**: Saved explicitly by the user or auto-save via `src/app/App.tsx` and `src/app/projectSchema.ts` (JSON carrying `schemaVersion: 3`, `sourceFolders`, `destinations`, rules, and UI configuration).
   - **Canonical Project Index (`.archive`)**: Written by `electron/archiveIndex.cjs` inside the build output directory and Disc 1 (JSON carrying `kind: "ArchiveMaster Project Index"`, `schemaVersion: 1`, `discs`, `files`, `media`, and event logs).
   - **Canonical Build State (`.archive-state.json`)**: Written by `electron/buildState.cjs` and `electron/buildExecution.cjs` inside the build output folder (atomic checkpoint carrying `buildId`, `plan`, `copied` paths array, `discStartIndex`, fingerprints, and errors).
2. **In-Memory vs. Persisted File Tracking**: File copy status is tracked in RAM during execution via `Set<string> copied` in `electron/buildExecution.cjs`. Checkpoint flushes to `.archive-state.json` occur at disc boundaries, on pause/cancel, on destination exhaustion, and on explicit auto-save timers—**not** per-individual file write. However, physical file existence and integrity (`size` + optional SHA-256) are checked before copying, providing safe idempotency upon resumption.
3. **Atomic File Writes with `.part` Files**: `copyFileAtomically()` streams files to `${destFile}.part` before renaming to `${destFile}`, preventing partially written files from masquerading as completed files.
4. **Resume Authority**: `electron/buildIdentity.cjs` enforces strict cryptographic binding between `sourceFingerprint` (SHA-256 over source paths, sizes, mtimes, and pre-scan hashes) and `planFingerprint` (profile, capacity, layout, and destination paths). Resumption requires matching fingerprints, preventing silent corruption if source files change mid-build.

---

## 2. CURRENT ARCHITECTURE OVERVIEW

ArchiveMaster operates across three main architectural tiers:

```
┌─────────────────────────────────────────────────────────────────────────┐
│                          RENDERER (React 18 / TypeScript)               │
│  - App.tsx (Workspace state, routing, dirty tracking, IPC orchestration)│
│  - projectSchema.ts (Validation, V1/V2->V3 migration, Index conversion) │
│  - Workspace Views: Setup, Scan, Review, Build, Recovery, Catalog       │
└────────────────────────────────────┬────────────────────────────────────┘
                                     │ IPC Bridge (electron/preload.cjs)
┌────────────────────────────────────▼────────────────────────────────────┐
│                       MAIN PROCESS (Node.js / Electron)                 │
│  - main.cjs (IPC Handlers, activeScans, activeBuilds, planDatabases)   │
│  - destinationManager.cjs (Physical media & drive capacity inspection) │
│  - preBuildValidation.cjs (Pre-build validation gate & conflict check) │
└────────────────────────────────────┬────────────────────────────────────┘
                                     │ Authoritative Execution
┌────────────────────────────────────▼────────────────────────────────────┐
│                    PERSISTENCE & EXECUTION ENGINE                       │
│  - plan.cjs (Bin-packing, Custom Size, Never Split Day, Disc routing)  │
│  - buildExecution.cjs (Parallel pool, .part atomic copy, verification)  │
│  - buildState.cjs (Atomic .archive-state.json serialize/persist)        │
│  - buildIdentity.cjs (Cryptographic source/plan fingerprint binding)   │
│  - archiveIndex.cjs (Canonical .archive index creation & log appending) │
│  - reconciliation.cjs (Physical filesystem state vs. plan verification) │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## 3. PROJECT PERSISTENCE MODEL

### 3.1. What is Persisted in Project Configuration (`.archive`)
`ArchiveProjectV3` (`src/app/projectSchema.ts`):
- `schemaVersion`: 3
- `version`: Application version (e.g. `"2.5.1"`)
- `projectId`: Unique UUID/ID (e.g. `"proj_1728123456_abcdef"`)
- `createdAt` / `updatedAt`: ISO 8601 timestamps
- `projectName`: User-facing project title
- `sourceFolders`: String array of absolute directory paths
- `destFolder`: Primary destination directory string
- `destinations`: `DestinationConfig[]` (`id`, `path`, `order`, `status`, `mediaId`, `usableBytes`, `totalBytes`, `freeBytes`)
- `archiveProfile`: `"dvd-4.7"` | `"bluray-25"` | `"custom"` | etc.
- `customSize`: Numeric value (e.g. `25`)
- `customSizeUnit`: `"GB"` | `"MB"` | `"TB"`
- `safetyMargin`: Integer percentage (0–30%)
- `organizeBy`: `"original"` | `"year"` | `"year-month"` | `"year-month-day"` | `"extension"` | `"category"` | etc.
- `dateSource` / `dateSources`: Priority array (`["exif", "creation", "modified"]`)
- `customExtensions`: Filter array when `useCustomExtensions: true`
- `useCustomExtensions`: Boolean
- `rules`: `{ neverSplitDay, detectDuplicates, includeExifInCatalog, generateCatalog, generateLabels, verifyAfterCopy }`
- `duplicateSettings`: `{ enabled, methods, similarityThreshold, action }`
- `generatedDiscs`: String array of disc labels (`["DISC_001", "DISC_002"]`)
- `duplicateDecisions` / `duplicateExceptions` / `duplicateKeepers`: User duplicate resolution records
- `buildHistory`: History event array
- `lastBuildOutputPath`: Absolute path to last build directory
- `exhaustedDestinations`: List of drives marked full

### 3.2. What is NOT Persisted in Project Configuration
- In-memory scan databases (raw scanned file list).
- Active execution worker handles.
- Transient UI filter/pagination states.
- Raw file binary hashes (unless stored in duplicate analysis or checkpoint state).

### 3.3. Canonical Index (`kind: "ArchiveMaster Project Index"`)
Stored by `electron/archiveIndex.cjs`:
- `kind`: `"ArchiveMaster Project Index"`
- `schemaVersion`: 1
- `project`: `{ projectId, projectName, projectBaseName, createdAt, updatedAt, status, lastStatePath }`
- `discs`: Array of `{ number, label, destinationPath, mediaId, fileCount, totalBytes }`
- `files`: Array of `{ sha256, name, ext, type, sizeBytes, sourcePath, sourceRelPath, discNumber, discLabel, archivedRelPath, destinationPath, mediaId, archivedAt, status }`
- `media`: Destination hardware telemetry
- `destinations`: Snapshot of destination capacity
- `log`: Bounded 1,000-entry structured project audit log

### 3.4. Dirty State Determination
- **Snapshot Comparison**: `getProjectConfigSnapshot(project)` in `App.tsx` strips volatile runtime logging and compare serializations.
- **Synchronous Ref Protection**: `isDirtyRef.current` and `projectPathRef.current` eliminate React closure batching race conditions.

---

## 4. BUILD EXECUTION MODEL

### 4.1. Lifecycle State Machine

```
[ IDLE ] ──► [ START BUILD ] ──► [ VALIDATE PRE-BUILD ] ──► [ RESUME EVALUATION ]
                                                                   │
    ┌──────────────────────────────────────────────────────────────┘
    ▼
[ EXECUTE BUILD ] ──► [ FOR EACH DISC ] ──► [ CHECK CAPACITY / ROLLOVER ]
                             │                      │
                             │                      ▼
                             │            [ ENOSPC / EXHAUSTION ] ──► [ PAUSE & MODAL ]
                             ▼
                     [ COPY FILE POOL ] ──► [ .part STREAM ] ──► [ ATOMIC RENAME ]
                             │                                           │
                             ▼                                           ▼
                     [ POST-COPY VERIFY ] ◄──────────────────────────────┘
                             │
                             ▼
                     [ UPDATE COPIED SET (RAM) ]
                             │
                             ▼ (On Disc End / Stop / Interval)
                     [ PERSIST CHECKPOINT (.archive-state.json) ]
                             │
                             ▼
[ POST-BUILD FINALIZATION ] ──► [ MASTER CATALOG ] ──► [ LABELS PDF ] ──► [ REPORT & INDEX ]
```

### 4.2. State Variables & Authorities
- **`totalFiles`**: Authoritatively derived from plan: `(plan.discs || []).reduce((acc, d) => acc + (d.files ? d.files.length : d.filesCount || 0), 0)`.
- **`copied`**: In-memory `Set<string>` containing full normalized destination paths of successfully copied and verified files.
- **`discStartIndex`**: 0-based index of the disc currently being processed; discs prior to this index are skipped during multi-destination or interrupted resumption.
- **`buildId`**: Unique string assigned per execution session (`"build_" + randomBytes(16).hex`).
- **`outputPath`**: Base directory for project build outputs (`${destFolder}\\${projectName}`).

---

## 5. FILE-LEVEL STATE MODEL

### 5.1. File Verification & Identity Table

| Property | Recorded in Plan? | Checked Before Copy? | Checked Post-Copy? | Persisted in State? | Persisted in Index? |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Source Path** | YES (`f.path`) | YES (`fs.stat`) | NO | YES (`plan.discs[].files[]`) | YES (`sourcePath`) |
| **Dest Rel Path** | YES (`f.destPath`) | YES | YES | YES | YES (`archivedRelPath`) |
| **File Size** | YES (`f.sizeBytes`) | YES (`st.size === f.sizeBytes`) | YES (`destStat.size === f.sizeBytes`) | YES | YES (`sizeBytes`) |
| **Source Mtime** | YES (`f.modifiedAt`) | YES (Pre-build gate) | NO | YES | YES (`modifiedAt`) |
| **SHA-256 Hash** | OPTIONAL (`f.sha256`) | YES (if checkHashes enabled) | YES (if `verifyAfterCopy: true`) | YES | YES (`sha256`) |
| **Dest Path** | DERIVED | YES (`existsSync`) | YES (`destFile`) | YES (`copied` Set) | YES (`destinationPath`) |
| **Timestamps** | DERIVED | NO | YES (`utimes`) | NO | YES (`archivedAt`) |

### 5.2. File Copy Lifecycle & Failure Points
1. **Termination Before Copy**: File is not present at destination. Upon restart/resume, `existsSync(destFile)` is false; file is queued and copied.
2. **Termination During Copy**: Stream was writing to `${destFile}.part`. Destination file `${destFile}` does not exist. The incomplete `.part` file is unlinked or detected as transient. Upon resumption, the file is copied cleanly.
3. **Termination Immediately After Copy (Before Atomic Rename)**: `.part` file exists on disk. Final destination file does not exist. Resumption will overwrite or recreate `.part` and rename cleanly.
4. **Termination After Atomic Rename (Before Checkpoint Persistence)**: Final destination file exists on disk. `destStat.size === file.sizeBytes` and content hash match. `copyOne()` detects `existingMatch: true`, adds the file to `copied` Set without re-copying, and advances progress safely.

---

## 6. SAVE / CLOSE / OPEN FLOW

### 6.1. Save Project (`App.tsx` $\rightarrow$ `saveProject`)
- Synchronously updates `lastSavedSnapshotRef`.
- Clears `isDirtyRef.current = false`.
- Serializes `ArchiveProjectV3` JSON and writes to `projectPath`.
- Emits success log and registers recent project.

### 6.2. Save Project and Close (`saveProjectAndClose`)
- Strict sequential transaction:
  1. `await saveProject()`
  2. Confirm valid canonical file path.
  3. `markProjectSaved()`
  4. `newProject(force: true)`: Resets workspace state without emitting false "Unsaved Changes" dialogs.

### 6.3. Open Project (`openProject`)
- Accepts `.archive` files (both Project Configuration and Canonical Build Index).
- When Canonical Index is opened, `convertCanonicalIndexToProject()` automatically reconstructs `ArchiveProjectV3`.
- Probes `lastBuildOutputPath` via `fs:buildStateProbe`:
  * If `.archive-state.json` exists with `completed: false`: restores `archivePlan`, sets `lastBuildOutcome = "interrupted"`, `buildStatus = "paused"`, `discStartIndex`, and routes to **BUILD ARCHIVE** (Recovery).
  * If `completed: true`: routes to **CATALOG VIEWER**.
  * If unbuilt: routes to **REVIEW & PLAN** or **PROJECT SETUP**.

---

## 7. INTERRUPTION ANALYSIS

| Interruption Scenario | Disk State | RAM State | Detection Mechanism | Recovery & Resume Capability |
| :--- | :--- | :--- | :--- | :--- |
| **A. Power Loss** | Last atomic `.archive-state.json` + fully renamed files + `.part` partials | Completely lost | `fs:buildStateProbe` detects `completed: false` and `copied` count < `totalFiles` | **RESUMABLE**: Resumes from last disc checkpoint; skips existing verified files |
| **B. OS Crash** | Same as Power Loss | Completely lost | Same as Power Loss | **RESUMABLE**: Clean state loaded from checkpoint |
| **C. App Crash** | Same as Power Loss | Completely lost | Same as Power Loss | **RESUMABLE**: Reopen project routes to Recovery |
| **D. Forced Termination** | Same as Power Loss | Completely lost | Same as Power Loss | **RESUMABLE**: Checkpoint intact |
| **E. Normal App Close** | Checkpoint written if paused or during periodic auto-save | Safely cleared | Clean detection on reopen | **RESUMABLE**: State loaded on Open Project |
| **F. User Pause** | `writeState({ paused: true })` called immediately | Preserved in active process | UI transitions to paused state | **IMMEDIATE RESUME**: In-memory worker pool resumes or reloads from checkpoint |
| **G. User Cancel** | `writeState({ status: 'INTERRUPTED' })` called immediately | Marked canceled | State recorded as canceled/interrupted | **RESUMABLE**: User can resume or start fresh with incremented suffix |
| **H. Build Failure (I/O)** | Error recorded in `state.errors`; checkpoint flushed | Preserved until restart | Error history store + probe | **RECOVERABLE**: Displays error; allows retry |
| **I. Destination Exhaustion** | Destination marked `exhausted`; state saved | Updated with exhaustion flags | `needs-new-destination` triggered | **CONTINUATION**: Prompts for next destination; rollover resumes seamlessly |
| **J. Source Inaccessible** | Blocked in `preBuildValidation` or logged during copy | Logged in errors | `validateDirectory` / `fs.stat` check | **BLOCKED SAFELY**: Prevents silent failure; warns user |

---

## 8. RECOVERY & RESUME ARCHITECTURE

### 8.1. `buildStateProbe` Authority (`electron/main.cjs`)
`fs:buildStateProbe(dirPath)` reads `dirPath/.archive-state.json`:
- Computes `copiedCount = s.copied.length`.
- Computes `totalFiles = s.plan.totalFiles`.
- Evaluates `isStatusCompleted = s.status === 'COMPLETED'`.
- Evaluates `isCountCompleted = copiedCount >= totalFiles && totalFiles > 0`.
- Evaluates `hasReport = existsSync('build-report - *.json')`.
- Returns `completed: isCompleted && hasReport && isCountCompleted`.

### 8.2. Cryptographic Resume Binding (`electron/buildIdentity.cjs`)
`evaluateResume()` ensures:
1. `arePathsEqual(state.outputPath, outputPath)` (with case-insensitive Windows drive normalization).
2. `state.projectId === expectedProjectId` (cannot resume into foreign project).
3. `state.sourceFingerprint === computeSourceFingerprint(requestedPlan)` (verifies source files, sizes, mtimes, hashes have not changed).
4. `state.planFingerprint === computePlanFingerprint(requestedPlan)` (verifies destination profile, capacity, and disc layout have not changed).

---

## 9. DESTINATION & MULTI-DISC ROLLOVER MODEL

### 9.1. Multi-Destination Allocation (`electron/plan.cjs`)
- Normalizes destination registry sorted by `order` and `path`.
- Bin-packs files into discs based on `effectiveCapacityBytes`.
- Allocates discs to destinations based on `usableCapacity`.
- When a destination's safe usable capacity is reached, advances to the next destination in order (`destIdx + 1`).

### 9.2. Runtime Destination Rollover & Continuation
- If a destination fills up unexpectedly during copy (`ENOSPC` or capacity threshold), `exhaustedDestinations` locks the drive.
- State is saved with `status = "needs-new-destination"`.
- User adds or selects a new destination volume.
- Continuation resumes with `continuationStatePath` pointing to prior destination's `.archive-state.json` and `discStartIndex` skipping already finalized discs.

---

## 10. COMPLETION AUTHORITY

A build is declared **COMPLETED** if and only if all of the following conditions are simultaneously satisfied:
1. Physical copy worker pool completes all discs: `writtenDiscCount >= plan.discs.length`.
2. Total accounted files satisfy the plan: `(cumulativeCopied + ignoredFiles.length) >= totalFiles`.
3. Post-build master catalog (`Catalog [Project].html`) and report (`build-report - [Project].json`) are physically written.
4. Canonical index status is set to `'complete'` via `archiveIndex.setProjectStatus()`.
5. Checkpoint `.archive-state.json` reflects `status: 'COMPLETED'` and `completed: true`.

---

## 11. CURRENT BUILD START FAILURE FORENSIC TRACE

### 11.1. Symptom & Error
```
Starting build: My Archive – 05-10-2026
Profile: Custom → Effective: 23.75 GB
Organize by: year-month-day
Cannot read properties of undefined (reading 'length')
```

### 11.2. Root Cause Identified & Confirmed
1. **IPC Plan Precedence Inversion (`electron/main.cjs`)**:
   - `window.archiveMaster.buildPlan()` registered the full authoritative plan in `planDatabases.set(planId, plan)` (where each disc had `files: [...]`) and returned a lightweight summary to the React frontend (where discs contained `filesCount`, omitting `files` for IPC size optimization).
   - In `build:start`, the code previously evaluated:
     `let plan = options.plan || (planId ? planDatabases.get(planId) : null);`
   - Because `options.plan` was sent from the frontend, it took precedence over `planDatabases.get(planId)`, passing a plan without `disc.files` to the build execution engine.
2. **Direct `.length` Access in Logging (`electron/buildExecution.cjs`)**:
   - Lines 1097 and 1136 accessed `disc.files.length` directly without defensive guarding (`Array.isArray(disc.files)`), throwing the TypeError when `disc.files` was undefined.

---

## 12. TRANSIENT VS. PERSISTENT STATE MATRIX

| State Component | Location | Transient / Persistent | Survives App Restart? | Survives Save & Reopen? |
| :--- | :--- | :---: | :---: | :---: |
| **Project Configuration** | `.archive` JSON file | **PERSISTENT** | YES | YES |
| **Scan Database Cache** | `scanDatabases` Map in RAM | **TRANSIENT** | NO | NO |
| **Active Scan Job State** | `activeScans` Map in RAM | **TRANSIENT** | NO | NO |
| **Active Plan Cache** | `planDatabases` Map in RAM | **TRANSIENT** | NO | NO (Restored from state) |
| **Build Checkpoint** | `.archive-state.json` | **PERSISTENT** | YES | YES |
| **Copied Files Set** | RAM (`copied` Set) $\rightarrow$ flushed to state | **HYBRID** | YES (from state/disk) | YES |
| **Canonical Project Index** | `[Project].archive` in output | **PERSISTENT** | YES | YES |
| **Master HTML Catalog** | `Catalog [Project].html` | **PERSISTENT** | YES | YES |
| **Build JSON Report** | `build-report - [Project].json` | **PERSISTENT** | YES | YES |
| **Physical Copied Files** | Destination files on disk | **PERSISTENT** | YES | YES |
| **Temporary Files** | `*.part` files on disk | **TRANSIENT** | Cleaned up on resume | Cleaned up on resume |

---

## 13. DEPENDENCY & COUPLING MAP

```
[ Project Configuration (.archive) ]
   │
   ├──► [ Source Folders ] ──► [ Scan Pipeline ] ──► [ scanDatabases (RAM) ]
   │                                                         │
   ├──► [ Destinations ] ──┐                                 ▼
   │                       ├──► [ planEngine.buildArchivePlan ] ──► [ planDatabases (RAM) ]
   ├──► [ Rules / Profile ]┘                                                │
   │                                                                         ▼
   └──► [ lastBuildOutputPath ] ─────────────────────────────► [ buildExecution.executeBuild ]
                                                                       │
             ┌─────────────────────────────────────────────────────────┴──────────────────────────────┐
             ▼                                                         ▼                              ▼
     [ File Copy Pool ]                                    [ .archive-state.json ]           [ Canonical .archive ]
     - .part atomic write                                  - buildId                         - index schema v1
     - size & hash verification                            - plan & options                  - discs & files
     - timestamp restore                                   - copied paths array              - destination metadata
     - copied Set (RAM)                                    - fingerprints                    - bounded project log
```

---

## 14. ARCHITECTURAL WEAKNESSES IDENTIFIED

1. **Scan Cache Evaporation on Restart**: `scanDatabases` resides exclusively in RAM (`Map<string, ScanEntry>`). After an application restart, the in-memory scan DB is gone. Resuming requires relying on the persisted `archivePlan` inside `.archive-state.json`.
2. **Periodic Checkpoint Granularity**: Checkpoints (`writeState()`) occur at disc completion, pause, stop, or periodic intervals (e.g. 5 minutes). If power is lost mid-disc, the in-memory `copied` array since the last checkpoint is lost, requiring disk existence inspection (`existsSync` + size/hash check) on resume.
3. **Dual `.archive` Concept**: The system historically distinguished between "Project Configuration" and "Canonical Project Index". Unifying these so that opening any `.archive` file reconstructs project configuration and routes directly to Recovery/Resume eliminates user confusion.

---

## 15. RISK ANALYSIS

| Risk Category | Severity | Likelihood | Description | Mitigation Strategy |
| :--- | :---: | :---: | :--- | :--- |
| **Massive File Counts (1M+ files)** | HIGH | MEDIUM | In-memory `copied` Set and large JSON `.archive-state.json` may cause high memory usage or slow serialization. | Streamed JSON / SQLite indexed state for Phase 2. |
| **Source Modification Mid-Build** | HIGH | LOW | User modifies source files while build is paused/interrupted. | Cryptographic `sourceFingerprint` detects changes and safely rejects corrupted resume. |
| **Destination Drive Letter Shift** | MEDIUM | MEDIUM | Removable USB drives may re-mount with different drive letters after restart. | `mediaId` volume label tracking allows re-binding destination paths. |
| **Mid-Write Power Cut** | HIGH | LOW | Partial write could leave corrupted files on destination. | `.part` atomic rename ensures incomplete files never overwrite final destination files. |
| **Stale Reports Classifying Incomplete as Complete** | HIGH | LOW | A report file generated prematurely could mislead state detection. | Authoritative `buildStateProbe` requires physical count satisfaction (`copiedCount >= totalFiles`). |

---

## 16. EXISTING BEHAVIOR THAT MUST BE PRESERVED

During all future phases, the following certified capabilities must remain strictly protected:
1. **Read-Only Source Guarantee**: Source folders are never modified, moved, or deleted during scan or build.
2. **Deterministic Bin-Packing**: Discs are packed identically given identical profile, size, and sorting rules.
3. **Never Split a Day Rule**: Files from the same calendar day are kept together on the same disc volume when configured.
4. **Oversized File Handling (Case A)**: Files exceeding single-disc capacity are allocated to dedicated standalone disc folders without corruption or truncation.
5. **Multi-Destination Rollover**: Automatic and manual rollover across multiple destination drives with destination locking.
6. **Atomic File Writes**: `.part` temporary file streaming and atomic renaming.
7. **Safe Physical Reconciliation**: Verification of physical file size and hashes before skipping or writing.
8. **Master HTML Catalog & Labels Generation**: Self-contained offline navigation catalogs placed on root and final disc volumes.

---

## 17. PHASE 1 EXIT CRITERIA VALIDATION

1. **What exactly is stored in the `.archive`?**
   - In Project Configuration `.archive`: `schemaVersion: 3`, `projectId`, `projectName`, `sourceFolders`, `destinations`, `archiveProfile`, `customSize`, `safetyMargin`, `organizeBy`, `rules`, `generatedDiscs`, `lastBuildOutputPath`.
   - In Canonical Index `.archive`: `kind: "ArchiveMaster Project Index"`, `schemaVersion: 1`, `discs`, `files` (with hashes and paths), `media`, `destinations`, structured audit `log`.
2. **What exactly is stored in `.archive-state.json`?**
   - `buildId`, `outputPath`, `projectId`, `projectName`, full `plan` (with `options` and `discs`), `copied` paths array, `discStartIndex`, `status`, `sourceFingerprint`, `planFingerprint`, `destinations`, `destinationMapping`, `errors`.
3. **What execution information exists only in memory?**
   - Active worker pool threads, transient file copy speed smoothing samples, and in-memory `scanDatabases` Map.
4. **How does ArchiveMaster currently know a file was copied?**
   - In RAM: file destination path is added to `copied` Set.
   - On Disk: checkpoint records `s.copied` array; physical check verifies `existsSync(destFile)` and `destStat.size === file.sizeBytes`.
5. **How does ArchiveMaster currently know a file was verified?**
   - Immediately after copy, `destStat.size === file.sizeBytes` is verified. If `verifyAfterCopy: true`, SHA-256 hash of destination file is computed and compared with source hash.
6. **What happens if the application dies during a file copy?**
   - Stream was writing to `${destFile}.part`. Destination `${destFile}` does not exist. On resume, the file is re-copied cleanly.
7. **What happens if the application dies immediately after a file copy?**
   - Final file `${destFile}` exists on disk with correct size. On resume, `copyOne` detects `existingMatch: true` and skips re-copying.
8. **What happens after restart?**
   - In-memory cache is empty. Opening the project reads `.archive`, probes `.archive-state.json`, detects incomplete status, and routes to **BUILD ARCHIVE** (Recovery).
9. **What happens after File $\rightarrow$ Open Project?**
   - Project configuration is loaded and validated; build output directory is probed; if an unfinished build exists, it routes directly to Recovery/Build screen with progress preserved.
10. **How is Resume currently calculated?**
    - `evaluateResume()` verifies path equality, project ID match, `sourceFingerprint` match, and `planFingerprint` match. `getStartDiscIndex()` resumes at `discStartIndex`.
11. **How are destinations reconstructed?**
    - From `state.destinations`, `index.destinations`, or project `destinations` array, revalidated via `destinationCapacity.inspectDestination()`.
12. **How is multi-destination state reconstructed?**
    - `destinationMapping` in state maps each disc label to its destination root; `discStartIndex` skips already completed discs.
13. **What currently prevents reliable file-level recovery?**
    - Conflation of `.archive` index with project configuration (now resolved by automatic index conversion) and periodic rather than immediate checkpoint flushing (mitigated by physical file existence/hash verification).
14. **Which current behaviors are safe?**
    - Atomic `.part` file writing, post-copy size/hash verification, read-only source preservation, and cryptographic fingerprint binding.
15. **Which behaviors are unsafe?**
    - Relying on report file existence alone for completion (now hardened by count verification) and unhandled TypeErrors on undefined plan properties.
16. **Which dependencies are dangerous?**
    - Direct coupling between UI state and backend plan objects without defensive validation.
17. **What must Phase 2 formally define?**
    - Unified persistent storage schema for projects with 1M+ files, transaction-safe file manifest logging, and automated recovery self-healing.

---

## 18. FINAL ASSESSMENT

The ArchiveMaster architecture already contains robust foundational primitives for persistent execution:
- Atomic file copying via `.part` streams.
- Atomic checkpoint persistence via `.archive-state.json`.
- Strict cryptographic fingerprinting via `buildIdentity.cjs`.
- Complete physical state reconciliation and destination capacity management.

With the forensic discoveries documented in this report, the factual baseline is established. The codebase is ready to proceed to **Phase 2 (Architecture & Specification Design)** without risk of regressions or architectural destabilization.
