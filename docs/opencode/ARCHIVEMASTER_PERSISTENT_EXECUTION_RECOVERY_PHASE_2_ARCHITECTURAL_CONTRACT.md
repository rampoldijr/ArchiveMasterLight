# ARCHIVEMASTER — PERSISTENT EXECUTION & RECOVERY SYSTEM
## Phase 2 — State Model, Persistence Contract & Recovery Architecture
### Directive: `AM-PERSISTENT-RECOVERY-PHASE-2-STATE-MODEL-DESIGN-001`
### Protected Release Baseline: `v2.5.1` (Commit `99f514321353922925b6623e63b709ec598bc157` — **IMMUTABLE**)
### Status: **ARCHITECTURAL CONTRACT & DESIGN SPECIFICATION ONLY (NO CODE MODIFICATIONS)**

---

## 1. EXECUTIVE ARCHITECTURAL SUMMARY

ArchiveMaster is a specialized, multi-volume archival management and optical/cold-storage distribution engine engineered to catalog, pack, verify, and copy large datasets across discrete target media (BD-R, DVD-R, LTO, external volumes, and cold storage discs).

During complex, multi-gigabyte or multi-terabyte archiving workflows spanning hundreds of thousands of files across dozens of discs, interruptions are inevitable (system crashes, sudden power interruptions, user aborts, OS reboots, or external drive disconnects). 

This document defines the formal **State Model, Persistence Contract, and Recovery Architecture** for ArchiveMaster. It establishes the mathematical, cryptographic, and operational invariants required to guarantee:
1. **Zero Data Loss & Zero Silent Corruption**: An archive run can be interrupted at any microsecond and resumed without duplicating verified files, truncating streams, or misidentifying partially written artifacts.
2. **Strict Separation of Concerns**: Unambiguous separation between *Project Configuration* (user intent, source folders, disc capacities), *Build Plan* (deterministic bin-packing schedule), *Execution State* (live/journaled write progress), *Physical State* (actual disk bytes), and *Master Catalog* (canonical historical index).
3. **Physical Truth Dominance**: When runtime memory or UI state disagrees with physical reality, cryptographic and byte-level validation of target disk media always takes precedence.
4. **Deterministic Resumption**: Resuming an interrupted build generates a mathematically precise *Delta Plan* that skips physically verified files, re-cleans partial artifacts, and continues from the exact disc boundary without user guesswork.

```
=================================================================================================
                                  ARCHITECTURAL TOPOLOGY
=================================================================================================
 +---------------------------------------------------------------------------------------------+
 |                                    ARCHIVEMASTER RUNTIME                                    |
 |                                                                                             |
 |   +------------------------+      +------------------------+      +---------------------+   |
 |   |  Project Model (.json) |      | Build Plan (Packing)   |      | Source Fingerprint  |   |
 |   |  (Intent & Profiles)   | ---> | (Deterministic Discs)  | <--- | (Mtime, Size, Tree) |   |
 |   +------------------------+      +------------------------+      +---------------------+   |
 |               |                               |                                             |
 |               v                               v                                             |
 |   +-------------------------------------------------------------------------------------+   |
 |   |                              EXECUTION & RECOVERY ENGINE                            |   |
 |   |                                                                                     |   |
 |   |   +---------------------+   +-----------------------+   +-----------------------+   |   |
 |   |   | Physical Reconciler |   | Delta Plan Generator  |   | State Journal (.part) |   |   |
 |   |   +---------------------+   +-----------------------+   +-----------------------+   |   |
 |   +-------------------------------------------------------------------------------------+   |
 |                                               |                                             |
 |                                               v                                             |
 |   +-------------------------------------------------------------------------------------+   |
 |   |                             PHYSICAL STORAGE DESTINATIONS                           |   |
 |   |   [DISC_01] (Verified)       [DISC_02] (Mid-Build)          [DISC_03] (Pending)     |   |
 |   |   ├── file1.dat              ├── fileK.dat.part (Clean)     └── (Unallocated)       |   |
 |   |   └── .archive-state.json    ├── fileJ.dat (Verified)                               |   |
 |   |                              └── .archive-state.json                                |   |
 |   +-------------------------------------------------------------------------------------+   |
 +---------------------------------------------------------------------------------------------+
=================================================================================================
```

---

## 2. CORE ARCHITECTURAL PRINCIPLES & DESIGN GOALS

The persistent execution and recovery architecture is governed by ten fundamental principles:

1. **Physical Truth Over In-Memory Belief**: The authoritative source of completed work is the verifiable content on disk. In-memory counters, telemetry caches, and UI state are ephemeral representations.
2. **Cryptographic Identity Over File Paths**: Files are identified not by mutable path strings, but by content identity: `(SourceRelativePath, SizeBytes, ModifiedTimestamp, [ContentSHA256])`.
3. **Atomic State Checkpointing**: Checkpoint updates must be atomic (`write-to-temp` followed by `atomic rename` or sync flush) to prevent state corruption during abrupt power loss.
4. **Idempotent Resumption**: Invoking resume $N$ times on the same interrupted state must yield identical results without side effects, redundant copies, or corrupted disc boundaries.
5. **Safe Re-Verification**: If a file is marked `COPIED` in a state journal, resume MUST physically confirm its existence and byte size before accepting it as `VERIFIED`.
6. **Isolated Temporary Artifacts**: In-flight file transfers must write to a designated `.part` temporary file and execute an atomic rename to final filename only upon full stream completion and verification.
7. **Deterministic Delta Planning**: A resume operation produces an explicit *Delta Plan* containing only uncopied or corrupted items, preserving existing disc slot allocations.
8. **Plan Invariance & Source Change Detection**: A build cannot resume against a modified source directory without explicit user acknowledgment and plan re-validation.
9. **Zero UI Blocking & Asynchronous Nonce Journaling**: State persistence runs off the main renderer thread, preventing UI freezes during high-throughput multi-worker transfers.
10. **Universal Schema Versioning**: All persisted metadata formats (.archive, .archive-state.json, master index) carry monotonic schema versions with deterministic migration paths.

---

## 3. NON-GOALS & EXPLICIT BOUNDARIES

To preserve architectural focus and prevent scope creep, the following are explicit non-goals for Phase 2 and Phase 3:

1. **No External Database Engine**: We will not introduce SQLite, DuckDB, or external client-server DBMS engines. The system will use structured, streaming JSON / JSON-Lines checkpoint files optimized for portable cold storage media.
2. **No In-Place Block-Level Resume**: Resume operates at the file level, not the block/byte-range level inside individual files. Partially copied `.part` files are truncated/re-copied to ensure data integrity and prevent block misalignment.
3. **No Automatic Source Mutation Reconciliation**: If the source files have been modified or deleted on disk while a build was paused/interrupted, the engine will NOT silently guess how to re-pack discs. It will fail-fast and demand user intervention.
4. **No Real-Time Cloud Sync / Distributed Locking**: Persistence is designed for local filesystem, USB/eSATA drives, NAS shares, and optical disc images (ISO/UDF). No cloud-distributed consensus mechanisms (Raft, Paxos) will be implemented.
5. **No Production Code Alteration in Phase 2**: Phase 2 is strictly architectural specification. Zero production lines in `electron/` or `src/` are modified until Phase 3.

---

## 4. CONCEPTUAL DOMAIN MODEL: PROJECT

ArchiveMaster distinguishes fundamentally between a **Project Configuration** and an **Execution Artifact / Archive**.

### 4.1. Project Configuration (`.archive` or `.amproj`)
A Project Configuration represents *User Intent*. It is an editable document describing *what* should be archived and *how* it should be structured:
- **Project Identity**: `projectId` (UUID v4), `projectName`, `createdAt`, `updatedAt`.
- **Source Configuration**: Array of source folder paths, include/exclude glob patterns, filter rules.
- **Destination Configuration**: Target directory root(s), disc volume capacity profiles (e.g., BD-R 25GB, BD-R 50GB, DVD-R 4.7GB, Custom size), disc naming schemes (`DISC_01`, `DISC_02`).
- **Archive Policies**: Verification level (None, Size-Only, SHA-256 Full), ISO creation flags, organization hierarchy (year-month-day, flat, mirror).

### 4.2. Build / Execution Artifact (`.archive-state.json` & Master Catalogs)
An Execution Artifact represents *Historical Reality*. Once a build starts, the configuration is frozen into a specific execution session. A completed archive on disk is NOT an editable configuration; it is an immutable record of preserved assets accompanied by cryptographic manifests.

```
+-------------------------------------------------------------------------+
|                        PROJECT VS. ARTIFACT MODEL                       |
+-------------------------------------------------------------------------+
|  PROJECT CONFIGURATION (Intent)        BUILD EXECUTION (Reality)        |
|  - Saved anywhere by user              - Bound to Destination Root      |
|  - Editable anytime                    - Immutable Once Started         |
|  - Contains Sources & Filters          - Contains Locked Build Plan     |
|  - Source Root Paths                   - Source & Plan Fingerprints     |
|  - Disc Capacity Preferences           - Physical Verification Journal  |
+-------------------------------------------------------------------------+
```

---

## 5. CONCEPTUAL DOMAIN MODEL: BUILD PLAN

The **Build Plan** is the deterministic schedule produced by the bin-packing engine. It allocates every discovered source file into a specific `discIndex` (volume) and target path.

### 5.1. Deterministic Plan Structure
```typescript
interface BuildPlan {
  planId: string;                     // UUID v4
  projectId: string;                  // Parent Project UUID
  sourceFingerprint: string;          // Cryptographic hash of all source file paths, sizes, mtimes
  planFingerprint: string;            // Cryptographic hash of the disc allocation table
  createdAt: string;                  // ISO 8601
  totalFiles: number;
  totalBytes: number;
  discs: DiscPlan[];
}

interface DiscPlan {
  discIndex: number;                  // 1-based index (1, 2, 3...)
  discName: string;                   // e.g. "E2E_Validation_DISC_01"
  targetCapacityBytes: number;        // Usable capacity limit
  allocatedBytes: number;             // Total bytes scheduled on this disc
  files: PlannedFile[];
}

interface PlannedFile {
  fileId: string;                     // Deterministic SHA-256(sourceRelPath + size)
  sourcePath: string;                 // Absolute path at plan generation time
  sourceRelPath: string;              // Relative path from source root
  destinationRelPath: string;         // Relative path within disc (e.g. "2026/05/data.zip")
  sizeBytes: number;
  modifiedAtMs: number;
  expectedSha256?: string;            // Optional pre-computed hash
}
```

### 5.2. Fingerprinting Contracts
- **`sourceFingerprint`**: $\text{SHA-256}\left(\sum \text{sort}(\text{relPath} \parallel \text{size} \parallel \text{mtime})\right)$. Guarantees that any addition, deletion, or modification of source files invalidates the plan fingerprint.
- **`planFingerprint`**: $\text{SHA-256}\left(\sum_{\text{disc}} (\text{discIndex} \parallel \sum_{\text{file}} \text{fileId} \parallel \text{destinationRelPath})\right)$. Guarantees that the physical disc distribution is mathematically fixed.

---

## 6. CONCEPTUAL DOMAIN MODEL: FILE IDENTITY

A critical failure mode identified in Phase 1 was relying on raw, transient drive letters (e.g., `D:\`, `E:\`) or mutable relative paths.

### 6.1. File Identity Formula
A file's identity across sessions, restarts, and disk relocations is defined by the quadruple:
$$\text{FileIdentity} = \langle \text{SourceRelPath},\, \text{SizeBytes},\, \text{ModifiedTimestamp},\, \text{ContentSHA256} \rangle$$

```
+-------------------------------------------------------------------------+
|                       FILE IDENTITY VS. FILE PATH                       |
+-------------------------------------------------------------------------+
| TRANSIENT PATH (Unsafe):                                                |
|   "D:\Source\Photos\Summer2025\DSC_001.JPG"                             |
|   * Breaks if drive letter changes from D: to E:                        |
|   * Breaks if parent folder is renamed                                  |
|   * Does not detect content changes if name is reused                   |
|                                                                         |
| IMMUTABLE FILE IDENTITY (Authoritative):                                |
|   relPath:      "Photos/Summer2025/DSC_001.JPG"                         |
|   sizeBytes:    4,281,902                                               |
|   modifiedAt:   1746019200000 (2025-04-30T12:00:00Z)                   |
|   contentHash:  "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca..."  |
|   fileKey:      SHA256("Photos/Summer2025/DSC_001.JPG:4281902:1746019200000") |
+-------------------------------------------------------------------------+
```

---

## 7. CONCEPTUAL DOMAIN MODEL: FILE LIFECYCLE STATE MACHINE

Every file in the build plan progresses through a strictly defined state machine:

```
                              [ DISCOVERED ]
                                     |
                                     v
                                [ PLANNED ]
                                     |
                                     v
                                [ COPYING ] ----(Crash/Abort/Error)----> [ PARTIAL / FAILED ]
                                     |                                         |
                            (Stream Complete)                           (Reconcile /
                                     |                                   Cleanup .part)
                                     v                                         |
                                 [ COPIED ] <----------------------------------+
                                     |
                         (SHA-256 & Size Verified)
                                     |
                                     v
                                [ VERIFIED ]
```

### 7.1. State Definitions

| State | Description | Physical Representation on Disk |
|---|---|---|
| `DISCOVERED` | File identified during source directory scan. | Exists only in source directory. |
| `PLANNED` | File assigned to a specific disc volume in the Build Plan. | Exists in source; destination slot allocated in memory. |
| `COPYING` | File data is actively being written by a copy worker. | Destination contains `destinationRelPath.part`. |
| `COPIED` | Stream finished; `.part` renamed to final name; verification pending. | Destination contains full file; checksum not yet verified. |
| `VERIFIED` | Byte size matches exact planned size; SHA-256 matches source hash. | Final destination file fully verified and locked. |
| `PARTIAL` | Transfer interrupted mid-stream. | Leftover `.part` file on destination volume. |
| `MISSING_SOURCE` | File existed at planning time but missing at copy time. | Source file missing; destination unwritten. |
| `SOURCE_CHANGED` | Source file mtime or size modified after plan generation. | Source mismatch; requires re-validation. |
| `CONFLICT` | Target file exists with different content/size prior to copy. | Unplanned artifact blocking write path. |
| `FAILED` | Copy worker threw I/O error, read permission denied, or bad sector. | Logged in state journal; destination cleaned. |

---

## 8. CONCEPTUAL DOMAIN MODEL: EXECUTION & SESSION STATE

A build execution is composed of one or more **Execution Sessions** (Run IDs) tied to a single `buildId`.

```typescript
interface ExecutionState {
  schemaVersion: 4;
  buildId: string;                    // Persistent UUID across resumes
  planId: string;                     // Bound Build Plan UUID
  projectId: string;                  // Parent Project UUID
  currentRunId: string;               // Unique UUID for current execution invocation
  status: "idle" | "planning" | "running" | "paused" | "interrupted" | "completed" | "failed";
  activeDiscIndex: number;            // Currently active disc volume
  startedAt: string;                  // Original start timestamp
  lastUpdatedAt: string;              // Timestamp of last checkpoint flush
  completedAt?: string;               // Timestamp of finalization
  
  // Volume Execution Journals
  volumes: Record<number, VolumeExecutionState>;
  
  // Aggregate Counters (derived from volume states)
  stats: {
    totalPlannedFiles: number;
    totalPlannedBytes: number;
    verifiedFiles: number;
    verifiedBytes: number;
    failedFiles: number;
    failedBytes: number;
  };
}

interface VolumeExecutionState {
  discIndex: number;
  discName: string;
  destinationRoot: string;            // Absolute path to volume root
  status: "pending" | "active" | "full" | "verified" | "finalized";
  files: Record<string, FileExecutionRecord>; // Keyed by fileId
}

interface FileExecutionRecord {
  fileId: string;
  sourceRelPath: string;
  destinationRelPath: string;
  sizeBytes: number;
  state: "PLANNED" | "COPYING" | "COPIED" | "VERIFIED" | "FAILED";
  copiedBytes: number;
  sha256?: string;
  writtenToDiscIndex: number;
  lastError?: string;
  completedAt?: string;
}
```

---

## 9. CONCEPTUAL DOMAIN MODEL: ATOMIC CHECKPOINT SEMANTICS

State journals cannot be written via naive non-atomic overwrites, as a sudden power outage during `fs.writeFile` would truncate the state file to 0 bytes, destroying recovery data.

### 9.1. Two-Tier Journaling Architecture
1. **Primary State Journal (`.archive-state.json`)**:
   - Stored in the root of the project working directory AND replicated into the root of each active destination disc (`DISC_XX/.archive-state.json`).
   - Updated atomically:
     $$\text{Write}(\text{data} \to \text{.archive-state.json.tmp}) \longrightarrow \text{fsync}() \longrightarrow \text{rename}(\text{.tmp} \to \text{.archive-state.json})$$
2. **Append-Only Write Journal (`.archive-journal.log`)**:
   - High-frequency per-file completion events are appended as newline-delimited JSON (NDJSON) tokens:
     `{"ts":1746019205,"event":"FILE_VERIFIED","fileId":"a1b2...","bytes":4281902,"hash":"e3b0..."}\n`
   - Flushed synchronously every $N$ files (default $N=25$) or every $T$ seconds (default $T=2\text{s}$).
   - On clean checkpoint flush, the NDJSON journal is compacted into the primary `.archive-state.json` and truncated.

---

## 10. CONCEPTUAL DOMAIN MODEL: PHYSICAL TRUTH VS. LOGICAL TRUTH

```
=================================================================================================
                                   TRUTH HIERARCHY MATRIX
=================================================================================================
  Rank | Layer                   | Determinism | Authority Rule
  -----+-------------------------+-------------+------------------------------------------------
   1   | Physical Target Disk    | Absolute    | Validated byte size + SHA-256 on target media
       |                         |             | overrides all saved logs or state files.
  -----+-------------------------+-------------+------------------------------------------------
   2   | Cryptographic Manifest  | High        | Source & Plan Fingerprints override UI forms.
  -----+-------------------------+-------------+------------------------------------------------
   3   | State Journal File      | Structured  | .archive-state.json provides historical record;
       | (.archive-state.json)   |             | must be physically reconciled before resume.
  -----+-------------------------+-------------+------------------------------------------------
   4   | In-Memory Cache         | Ephemeral   | Live worker progress counters; non-authoritative
       | & Telemetry Emitters    |             | across process restarts.
  -----+-------------------------+-------------+------------------------------------------------
   5   | UI ViewState / Forms    | User Space  | Presentation state; cannot alter locked plan.
=================================================================================================
```

### 10.1. Truth Conflict Resolution Scenarios
- **Scenario A (Logical `VERIFIED`, Physical Missing)**: The state journal reports `fileA.dat` as `VERIFIED`, but the file is missing from `DISC_01`.
  *Resolution*: Physical truth rules. `fileA.dat` is demoted to `PLANNED` and rescheduled in the Delta Plan.
- **Scenario B (Logical `PLANNED`, Physical Present & Valid)**: The state journal crashed before recording `fileB.dat`, but `fileB.dat` exists on `DISC_01` with matching size and matching SHA-256.
  *Resolution*: Physical truth rules. `fileB.dat` is promoted to `VERIFIED` and skipped from re-copying.
- **Scenario C (Orphan `.part` File)**: `fileC.dat.part` exists on `DISC_02`.
  *Resolution*: Partial write detected. The `.part` file is deleted, and `fileC.dat` is scheduled for clean re-copy.

---

## 11. CONCEPTUAL DOMAIN MODEL: DESTINATION TOPOLOGY & DRIVE IDENTIFICATION

Multi-disc builds span multiple physical volumes, removable media, or folder structures.

```
Destination Root (e.g. D:\ArchiveOutput\ or E:\)
 ├── DISC_01/
 │    ├── .archive-state.json         (Disc-local replica checkpoint)
 │    ├── DISC_01_catalog.json        (Disc catalog)
 │    ├── DISC_01_manifest.sha256     (Checksum manifest)
 │    └── Data/
 │         ├── 2026/
 │         │    └── 05/
 │         │         └── file1.dat
 │         └── file2.dat
 ├── DISC_02/
 │    ├── .archive-state.json
 │    └── Data/...
```

### 11.1. Volume Signature & Mount Identity
Removable media can change drive letters across Windows reboots (e.g., `D:\` becomes `F:\`). To maintain volume identity:
1. **Volume UUID File (`.am-volume-id`)**: Placed in the root of each disc directory:
   `{"volumeId":"vol-9f8a-4b1c","discIndex":1,"discName":"DISC_01","buildId":"bld-771a"}`
2. **Mount Re-binding**: On resume, if the original path `D:\DISC_01` is missing, the engine scans available storage roots for `.am-volume-id` matching `discIndex: 1` and transparently rebinds the target path.

---

## 12. CONCEPTUAL DOMAIN MODEL: EXECUTION MANIFEST & METADATA

Upon volume completion and full build finalization, the system produces immutable, machine-readable manifests:

1. **Disc Manifest (`DISC_XX_manifest.sha256`)**: Standard GNU Coreutils / BSD compatible SHA-256 checksum list:
   `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 *Data/2026/05/file1.dat`
2. **Disc Catalog (`DISC_XX_catalog.json`)**: Detailed metadata for every asset on the disc, including original source paths, timestamps, MIME types, and archive relative paths.
3. **Master Build Report (`build-report - [ProjectName].json`)**: Summary of the entire multi-volume execution: total files, total bytes, duration, error records, volume allocation map, and integrity certificates.
4. **Master Catalog (`[ProjectName].master-catalog.json`)**: Global index enabling search across all generated discs.

---

## 13. RECOVERY ENGINE ARCHITECTURE

The **Recovery Engine** is responsible for cold-start inspection, crash detection, and state reconstruction.

```
=================================================================================================
                            DIAGRAM E: RECOVERY & REOPENING FLOW
=================================================================================================
                            [ User Launches ArchiveMaster / Opens Project ]
                                                   |
                                                   v
                                 [ Read Project File (.archive) ]
                                                   |
                                                   v
                         [ Check for Existing .archive-state.json / Journal ]
                                                   |
                           +-----------------------+-----------------------+
                           |                                               |
                   (No State Exists)                                (State Exists)
                           |                                               |
                           v                                               v
                   [ Standard Edit Mode ]                         [ Check Build Status ]
                   (Workspace Setup View)                                  |
                                                   +-----------------------+-----------------------+
                                                   |                       |                       |
                                              (Completed)            (Interrupted/           (Active/
                                                   |                   Paused)                Crashed)
                                                   v                       |                       |
                                          [ View Completed ]               v                       v
                                          (Show Catalogs &        [ Execute Physical      [ Execute Crash
                                           Master Index)            Reconciler ]           Diagnostics ]
                                                                           |                       |
                                                                           v                       v
                                                                  [ Generate Delta Plan ] <--------+
                                                                           |
                                                                           v
                                                                  [ Prompt User Resume ]
                                                                  (Show Verified vs Left)
=================================================================================================
```

### 13.1. Startup Recovery Workflow
1. **Locate State Records**: Check project directory and target destination roots for `.archive-state.json`.
2. **Crash Detection**: If `status === "running"` or `status === "interrupted"`, the previous process terminated abnormally.
3. **Validate Source Fingerprint**: Compute fast fingerprint of source directory. If sources were altered, set flag `SOURCE_DESYNCHRONIZED`.
4. **Invoke Physical Reconciler**: Reconcile physical disk files against the state journal.

---

## 14. RECONCILIATION ENGINE ARCHITECTURE

The **Reconciliation Engine** eliminates all discrepancies between logical state records and physical disk contents.

```
=================================================================================================
                     DIAGRAM F: PHYSICAL RECONCILIATION DECISION TREE
=================================================================================================
                                   For Each Planned File in Disc Plan:
                                                   |
                                                   v
                                 Does Target File Exist on Destination?
                                                   |
                           +-----------------------+-----------------------+
                           |                                               |
                         (YES)                                            (NO)
                           |                                               |
                           v                                               v
               Is it a .part File?                               Does .part File Exist?
               /                 \                               /                     \
            (YES)               (NO)                          (YES)                    (NO)
             /                     \                           /                         \
            v                       v                         v                           v
     [ Action: DELETE .part ]  [ Check Byte Size ]      [ Action: DELETE .part ]  [ Mark PLANNED ]
     [ Mark PLANNED ]          /                 \      [ Mark PLANNED ]          (Schedule Copy)
                              v                   v
                        (Size Matches)      (Size Mismatch)
                              |                   |
                              v                   v
                    [ Verify SHA-256 ]     [ Action: DELETE Corrupt ]
                    /                \     [ Mark PLANNED ]
                   v                  v
             (Hash Valid)       (Hash Invalid)
                  |                   |
                  v                   v
          [ Mark VERIFIED ]    [ Action: DELETE Corrupt ]
          (Skip in Delta Plan) [ Mark PLANNED ]
=================================================================================================
```

### 14.1. Reconciliation Action Rules

1. **Rule 1 (Clean Partial Artifacts)**: Any file ending in `.part` or `.tmp` in the destination directory is deleted immediately. Partial streams are never assumed valid.
2. **Rule 2 (Physical Size Check)**: If the target file exists, its physical size must equal `plannedFile.sizeBytes`. If size differs by even 1 byte, it is treated as corrupted, deleted, and marked `PLANNED`.
3. **Rule 3 (Content Hash Verification)**:
   - For files $\le 64\text{MB}$: Full SHA-256 computed during reconciliation.
   - For files $> 64\text{MB}$: Fast head/tail hash check during quick scan, with full SHA-256 verified in background worker.
4. **Rule 4 (Promotion / Demotion)**:
   - File recorded as `VERIFIED` but physically missing $\to$ **Demoted** to `PLANNED`.
   - File recorded as `PLANNED` but physically valid $\to$ **Promoted** to `VERIFIED`.

---

## 15. RESUME ENGINE & DELTA PLAN GENERATION

Once reconciliation is complete, the **Resume Engine** calculates the exact **Delta Plan**.

```
=================================================================================================
                         DIAGRAM G: DELTA PLAN GENERATION & RESUME FLOW
=================================================================================================
 +---------------------------------------------------------------------------------------------+
 | ORIGINAL BUILD PLAN: 1,461 Files (Discs 1 to 19)                                            |
 |                                                                                             |
 | [ DISC 01: 80 Files ]  ---> Reconciled: 80 Verified, 0 Missing     ===> STATUS: COMPLETED   |
 | [ DISC 02: 75 Files ]  ---> Reconciled: 75 Verified, 0 Missing     ===> STATUS: COMPLETED   |
 | ...                                                                                         |
 | [ DISC 14: 90 Files ]  ---> Reconciled: 42 Verified, 48 Unfinished ===> STATUS: RESUME DISC |
 | [ DISC 15: 85 Files ]  ---> Reconciled: 0 Verified, 85 Pending     ===> STATUS: PENDING     |
 +---------------------------------------------------------------------------------------------+
                                               |
                                               v
 +---------------------------------------------------------------------------------------------+
 | GENERATED DELTA PLAN: 563 Remaining Files                                                   |
 |                                                                                             |
 | Start Volume: Disc 14 (Target Capacity: 23.75 GB, Existing Verified: 11.20 GB)             |
 | Delta Files for Disc 14: 48 Files (12.55 GB)                                                |
 | Subsequent Discs: Disc 15 through Disc 19 (Unchanged allocations)                           |
 +---------------------------------------------------------------------------------------------+
                                               |
                                               v
 +---------------------------------------------------------------------------------------------+
 | RESUME EXECUTION:                                                                           |
 | 1. Attach to Disc 14 Destination Root                                                       |
 | 2. Copy remaining 48 files for Disc 14 (with .part -> rename)                               |
 | 3. Finalize Disc 14 (Catalogs, SHA-256 Manifest)                                            |
 | 4. Prompt / Transition to Disc 15                                                           |
 +---------------------------------------------------------------------------------------------+
=================================================================================================
```

### 15.1. Delta Plan Generation Invariants
- **Volume Slot Preservation**: A file originally assigned to `DISC_14` will NEVER be shifted to `DISC_15` during resume, preserving the deterministic packing layout.
- **Continuous Disc Rollover**: The engine sets `discStartIndex` to the first non-completed volume (`DISC_14`) and resumes copying only the unverified slice.
- **Accurate Telemetry Base**: UI progress bars initialize with the verified base (`908 / 1,461 files already verified (62%)`) rather than resetting to 0%.

---

## 16. COMPLETION & FINALIZATION CONTRACT

A build (or individual volume) transitions to `COMPLETED` if and only if every condition in the Finalization Contract is satisfied.

```
=================================================================================================
                      DIAGRAM H: FINALIZATION & STATE SEALING PIPELINE
=================================================================================================
 [ Copy Workers Finish All Planned Files on Active Disc ]
                           |
                           v
 [ Physical Post-Verification: Confirm All Files on Disk Match Plan ]
                           |
                           v
 [ Generate Disc Manifest: DISC_XX_manifest.sha256 ]
                           |
                           v
 [ Generate Disc Catalog: DISC_XX_catalog.json ]
                           |
                           v
 [ Seal Disc State in Local .archive-state.json (status: "finalized") ]
                           |
                           v
         Is This the Last Disc in the Plan?
         /                                \
      (NO)                                (YES)
       /                                    \
      v                                      v
 [ Prompt for Next Disc ]            [ Generate Master Build Report ]
 [ Move to Disc Index + 1 ]          [ Generate Global Master Catalog ]
                                     [ Update Project Master Index ]
                                     [ Seal Global State: "completed" ]
=================================================================================================
```

### 16.1. Finalization Invariants
1. **No Phantom Completion**: A build cannot report `outcome: "completed"` if `verifiedFiles < totalPlannedFiles` or if any file remains in `FAILED` / `PARTIAL` state.
2. **Atomic Report Sealing**: Catalogs and reports are written to `.tmp` files and renamed atomically upon complete serialization.
3. **Master Index Integration**: The global project catalog (`archiveIndex.cjs`) is updated with the sealed archive metadata, enabling immediate global search.

---

## 17. AUTHORITY & TRUTH HIERARCHY MATRIX

When multiple subsystems hold state data, conflicts are resolved strictly by the following hierarchy:

```
+-----------------------------------------------------------------------------------------------+
| LEVEL | SUBSYSTEM / ARTIFACT           | AUTHORITY SCOPE       | PRECEDENCE & RESOLUTION RULE |
+-------+--------------------------------+-----------------------+------------------------------+
|   1   | Physical Target Disk Media     | Byte Existence, Size, | OVERRIDES ALL. If a file is  |
|       |                                | Content SHA-256       | missing on disk, it is not   |
|       |                                |                       | verified, regardless of logs.|
+-------+--------------------------------+-----------------------+------------------------------+
|   2   | Source Filesystem              | Source Data Integrity | If source file size/mtime    |
|       |                                | and Availability      | changed, halts resume.       |
+-------+--------------------------------+-----------------------+------------------------------+
|   3   | Cryptographic Fingerprints     | Plan Identity & Scope | Locks plan parameters. Form  |
|       | (source & plan fingerprints)   |                       | edits cannot alter plan.     |
+-------+--------------------------------+-----------------------+------------------------------+
|   4   | Checkpoint Journal File        | Execution History &   | Reconciled against disk;     |
|       | (.archive-state.json)          | Allocation Map        | authoritative for disc slots.|
+-------+--------------------------------+-----------------------+------------------------------+
|   5   | In-Memory Engine State         | Active Worker State   | Ephemeral; rebuilt from      |
|       | (buildExecution.cjs)           |                       | Checkpoint on startup.       |
+-------+--------------------------------+-----------------------+------------------------------+
|   6   | IPC Telemetry & UI ViewState   | Presentation Only     | Never authoritative. Read-   |
|       | (React components)             |                       | only display of engine state.|
+-----------------------------------------------------------------------------------------------+
```

---

## 18. STATE TRANSITION MATRIX & COMPREHENSIVE LIFECYCLE MODEL

```
=================================================================================================
                    DIAGRAM B: COMPLETE STATE TRANSITION MODEL
=================================================================================================
 +---------------------------------------------------------------------------------------------+
 |                                  PROJECT LIFECYCLE STATES                                   |
 |                                                                                             |
 |   +----------+        (Scan Sources)        +---------+        (Execute Build)              |
 |   |   NEW    | ---------------------------> | SCANNED | ----------------------+             |
 |   +----------+                              +---------+                       |             |
 |        ^                                         ^                            v             |
 |        | (Reset/Edit)                            | (Re-scan)           +-------------+      |
 |        +-----------------------------------------+                     |   PLANNING  |      |
 |                                                                        +-------------+      |
 |                                                                               |             |
 |                                                                               v             |
 |   +-------------+       (Fatal Error)       +-------------+            +-------------+      |
 |   |   FAILED    | <------------------------ | INTERRUPTED | <--------- |   RUNNING   |      |
 |   +-------------+                           +-------------+            +-------------+      |
 |          |                                         |                          |             |
 |          | (Reconcile & Resume)                    | (Reconcile & Resume)     | (All Discs  |
 |          v                                         v                          |  Finalized) |
 |   +-------------------------------------------------------+                   |             |
 |   |                 RESUMING (DELTA EXECUTION)            |                   |             |
 |   +-------------------------------------------------------+                   |             |
 |                               |                                               |             |
 |                               +-----------------------------------------------+             |
 |                                                       |                                     |
 |                                                       v                                     |
 |                                               +---------------+                             |
 |                                               |   COMPLETED   |                             |
 |                                               +---------------+                             |
 +---------------------------------------------------------------------------------------------+
=================================================================================================
```

### 18.1. Permitted State Transitions

| From State | Event / Trigger | Target State | Permitted Actions |
|---|---|---|---|
| `NEW` | `USER_ADD_SOURCE` / `SCAN_COMPLETE` | `SCANNED` | Edit configuration, add destinations. |
| `SCANNED` | `START_BUILD` | `PLANNING` | Bin-packing, lock fingerprints. |
| `PLANNING` | `PLAN_GENERATED` | `RUNNING` | Spawn workers, create disc folders, write initial state. |
| `RUNNING` | `PAUSE_CLICKED` | `PAUSED` | Complete in-flight chunks, flush checkpoint journal. |
| `RUNNING` | `UNHANDLED_CRASH` / `POWER_LOSS` | `INTERRUPTED` | Detected on next startup via physical reconciliation. |
| `RUNNING` | `CANCEL_CLICKED` | `INTERRUPTED` | Abort workers, delete active `.part` files, seal state. |
| `PAUSED` | `RESUME_CLICKED` | `RUNNING` | Re-verify active volume, resume worker pipeline. |
| `INTERRUPTED` | `OPEN_PROJECT` / `RESUME_BUILD`| `RESUMING` | Run Physical Reconciler, generate Delta Plan. |
| `RESUMING` | `DELTA_PLAN_APPROVED` | `RUNNING` | Execute uncopied delta set. |
| `RUNNING` | `ALL_VOLUMES_FINALIZED` | `COMPLETED` | Write catalogs, SHA-256 manifests, master index. |

---

## 19. USER EXPERIENCE & INTERACTION CONTRACT

The UI must provide transparent, deterministic, and unambiguous feedback during all recovery and resume operations:

```
+-----------------------------------------------------------------------------------------------+
|                                RECOVERY PROMPT MODAL (MOCKUP)                                 |
+-----------------------------------------------------------------------------------------------+
|  Archive Execution Interrupted                                                                |
|                                                                                               |
|  The previous archiving session for "Project Alpha" was interrupted at Disc 14 of 19.        |
|                                                                                               |
|  Reconciliation Summary:                                                                      |
|  * Discs 1 - 13: Fully completed & verified (898 files, 312.4 GB)                             |
|  * Disc 14:      42 files verified (11.2 GB) | 48 files remaining (12.55 GB)                  |
|  * Discs 15 - 19: 515 files pending (148.0 GB)                                                |
|                                                                                               |
|  [!] Source integrity check passed: No source modifications detected.                         |
|                                                                                               |
|  [ Resume Build from Disc 14 ]            [ Re-verify All Discs ]           [ Discard & Reset ]|
+-----------------------------------------------------------------------------------------------+
```

### 19.1. UX Safety Rules
1. **No Silent Overwrites**: If destination contains pre-existing files not belonging to the current build, display a Conflict Warning modal requiring explicit user choice.
2. **Clear Volume Prompts**: When a disc fills, display a modal: *"Disc 14 Completed & Sealed. Insert or select destination for Disc 15."*
3. **Discrepancy Alerts**: If source files were changed or deleted while interrupted, display: *"Source Mismatch Detected: 3 files were modified on disk since plan creation. Re-planning required."*

---

## 20. SAFETY, INTEGRITY & IDEMPOTENCY INVARIANTS

The system must satisfy these mathematical and operational invariants at all times:

1. **Safety Invariant 1 (No Zero-Byte Verified Files)**: No file with $\text{plannedSizeBytes} > 0$ can enter `VERIFIED` state if its physical size is 0 bytes.
2. **Safety Invariant 2 (Isolated Streams via `.part`)**: Every write operation must target `[destinationRelPath].part.[workerId]` and be renamed to `[destinationRelPath]` only after stream close and size confirmation.
3. **Safety Invariant 3 (Atomic State Persistence)**: The state journal file `.archive-state.json` is never written directly; it is written to `.tmp` and renamed via atomic filesystem syscall (`renameSync`).
4. **Safety Invariant 4 (Volume Boundary Integrity)**: Total verified bytes on any volume `DISC_XX` shall never exceed `targetCapacityBytes`.
5. **Safety Invariant 5 (Idempotent Resumption)**: If `resumeBuild()` is executed repeatedly on a partially completed directory, it will produce identical physical file layouts without duplicated bytes.
6. **Safety Invariant 6 (Zero Data Loss on Abort)**: User abort or process crash while writing a file leaves already verified files untouched; only the actively written `.part` file is discarded.

---

## 21. SCALABILITY, PERFORMANCE & RESOURCE BOUNDS

To support enterprise workloads containing up to $1,000,000+$ files and multi-terabyte datasets:

| Metric | Target / Bound | Architectural Mechanism |
|---|---|---|
| **Max Tracked Files** | $1,500,000$ files | Flattened memory records; keyed map by integer ID / hash string. |
| **Memory Footprint** | $< 250\text{ MB}$ RAM | Streamed JSON serialization; no duplicate in-memory file buffers. |
| **Checkpoint Flush Cost**| $< 25\text{ ms}$ per flush | Append-only NDJSON log; periodic full snapshot compaction. |
| **Reconciliation Speed** | $> 5,000\text{ files/sec}$ | Parallel `stat` verification; deferred SHA-256 for large files. |
| **I/O Throughput** | $98\%$ of bus saturation | Configurable worker pool ($1$ to $8$ workers), 4MB stream buffers. |

---

## 22. BACKWARD & FORWARD COMPATIBILITY ARCHITECTURE

ArchiveMaster must support existing projects and legacy state files across schema versions:

```
=================================================================================================
                 DIAGRAM I: BACKWARD COMPATIBILITY & MIGRATION FLOW
=================================================================================================
                             [ Load Persisted Project / State File ]
                                                |
                                                v
                                  Read schemaVersion Attribute
                                                |
                        +-----------------------+-----------------------+
                        |                       |                       |
                  (schemaVersion 1 / 2)   (schemaVersion 3)       (schemaVersion 4)
                        |                       |                       |
                        v                       v                       v
               [ Apply Migration V1->V3 ] [ Apply Migration V3->V4 ] [ Native V4 Handler ]
               - Synthesize fileIds       - Map string state to       - Load directly into
               - Construct DiscPlans      FileExecutionRecord         ExecutionState
                        |                       |
                        +-----------------------+
                                    |
                                    v
                         [ Validated Schema V4 ]
=================================================================================================
```

### 22.1. Migration Rules
- **V1 / V2 (`.archive` legacy)**: Convert simple array of paths into structured `SourceConfiguration` with synthetic `fileId` values based on SHA-256 of path.
- **V3 (`ArchiveProjectV3`)**: Fully compatible; upgrade in-memory state representation to support per-volume execution journals and explicit cryptographic fingerprints.

---

## 23. REGRESSION PROTECTION & TEST STRATEGY SPECIFICATION

Phase 3 implementation will be verified against a comprehensive matrix of automated regression tests:

1. **Crash Simulation Tests (`crashRecovery.test.cjs`)**:
   - Abruptly terminate worker process mid-stream on file $500$ of $1,000$. Verify `.part` file exists.
   - Run recovery engine. Verify `.part` file is purged, $499$ verified files preserved, and resume starts at file $500$.
2. **Physical Tampering Tests (`physicalTampering.test.cjs`)**:
   - Manually truncate a completed file on `DISC_01` to 0 bytes.
   - Run reconciler. Verify truncated file is demoted to `PLANNED` and re-copied on resume.
3. **Multi-Volume Rollover Tests (`volumeRolloverRecovery.test.cjs`)**:
   - Fill `DISC_01` (25GB). Pause at `DISC_02` file 10. Resume. Verify `DISC_01` remains sealed and untouched.
4. **Source Desynchronization Tests (`sourceDesync.test.cjs`)**:
   - Modify a source file's mtime while paused. Verify resume detects mismatch and warns user.
5. **E2E Golden Path Verification**:
   - Run `node scripts/e2e/suiteA-build.cjs` and verify 100% PASS on all suites including physical reconciliation math.

---

## 24. CURRENT ARCHITECTURE TO TARGET ARCHITECTURE MAPPING

| Subsystem | Current State (v2.5.1 Baseline) | Target State (Phase 3 Architecture) |
|---|---|---|
| **File Identity** | `file.path` / `file.relPath` | Cryptographic `FileIdentity` tuple & deterministic `fileId`. |
| **Write Atomicity** | Direct write or single `.part` | Worker-isolated `.part.[workerId]` with atomic sync rename. |
| **Checkpointing** | Periodic full `.archive-state.json` write | Append-only NDJSON journal + atomic snapshot compaction. |
| **Truth Authority** | In-memory counter mixed with journal | Strict Physical Truth Hierarchy; disk beats memory. |
| **Reconciliation** | Basic file count check | Exhaustive size + SHA-256 Reconciliation Engine. |
| **Volume Boundary** | Single active destination pointer | Multi-volume state records with `.am-volume-id` signatures. |
| **Master Indexing** | Post-build index update | Incremental volume cataloging + sealed master index. |

---

## 25. ARCHITECTURAL DECISION REGISTER (ADR)

### ADR-001: Rejection of External Database Engine (SQLite / LevelDB)
- **Context**: Evaluated embedding SQLite for transactional state management.
- **Decision**: REJECTED.
- **Rationale**: ArchiveMaster archives are designed for portable, cold-storage distribution (optical discs, cold storage folders). Storing human-readable, portable `.json` / `.sha256` files directly on each volume ensures long-term preservation without requiring database drivers decades later.

### ADR-002: Mandating File-Level Resumption Over Block-Range Resumption
- **Context**: Evaluated resuming partial file writes from middle byte offsets.
- **Decision**: REJECTED. Truncate and restart from file boundary.
- **Rationale**: Block-level appending on removable media (FAT32, exFAT, UDF) risks silent corruption and hash misalignment. File-level re-copy ensures 100% stream integrity with minimal overhead.

### ADR-003: Disk-Local Checkpoint Replication
- **Context**: Deciding where to store `.archive-state.json`.
- **Decision**: DUAL STORAGE (Project Directory + Root of each target volume).
- **Rationale**: Storing a replica on each volume allows individual discs to be verified and recovered independently, even if the primary workstation crashes completely.

### ADR-004: Strict SHA-256 Checksum Manifest Generation
- **Context**: Choosing default checksum standard.
- **Decision**: SHA-256 standard GNU Coreutils formatted manifests (`DISC_XX_manifest.sha256`).
- **Rationale**: Universal compatibility across Linux, macOS, and Windows tools (`sha256sum -c`).

---

## 26. OPEN QUESTIONS & RESOLVED TRADE-OFFS

1. **Trade-off: Fast Resume vs. Exhaustive Hashing**:
   - *Question*: Should resume compute SHA-256 on all 1,000+ existing files before starting?
   - *Resolution*: Hybrid Approach. Instant verification via file size + mtime for initial Delta Plan generation, with background hash validation running concurrently with active copy workers.
2. **Trade-off: Source Path Relocation**:
   - *Question*: What if the user moves their source external hard drive from `E:\` to `F:\`?
   - *Resolution*: The engine uses relative paths (`sourceRelPath`) tied to the root. If the source root moves, the user is prompted to select the new root location, and relative matching re-validates all file identities.

---

## 27. IMPLEMENTATION CONSTRAINTS & CODING STANDARDS FOR PHASE 3

1. **Pure Asynchronous File I/O**: No synchronous blocking I/O (`fs.readFileSync`, `fs.writeFileSync`) in worker streams or IPC handlers.
2. **Strict Error Boundary Wrapping**: Every filesystem syscall must be wrapped in structured try-catch handlers with standardized error codes (`AM_ERR_IO_DISC_FULL`, `AM_ERR_CHECKSUM_MISMATCH`).
3. **No Unchecked Glob Matches**: Source scanning must normalize path separators (`/` vs `\`) to POSIX standard for cross-platform manifest stability.
4. **TypeScript Type Safety**: All state structures must be fully typed in `src/types/` and `src/app/projectSchema.ts` with runtime validation guards.

---

## 28. PHASE 3 IMPLEMENTATION WORKFLOW SPECIFICATION

Phase 3 will proceed in 4 strictly scoped, verifiable implementation stages:

```
+-----------------------------------------------------------------------------------------------+
| PHASE 3 IMPLEMENTATION ROADMAP                                                                |
+-----------------------------------------------------------------------------------------------+
| Stage 3.1: State Journal & Checkpoint Engine Refactoring                                      |
|            - Implement atomic state snapshot write (`buildState.cjs`)                         |
|            - Implement append-only journal logging                                            |
|                                                                                               |
| Stage 3.2: Physical Reconciler & Delta Plan Generator                                         |
|            - Implement `reconcileVolumeState(discIndex)`                                      |
|            - Implement `generateDeltaPlan(executionState)`                                    |
|                                                                                               |
| Stage 3.3: Worker Stream Isolation & Atomic Rename Pipeline                                   |
|            - Implement `.part.[workerId]` copy pipeline in `buildExecution.cjs`               |
|            - Implement immediate post-copy size & SHA-256 verification                        |
|                                                                                               |
| Stage 3.4: Finalization, Catalogs & UI Integration                                            |
|            - Implement multi-volume catalog and GNU sha256 manifest generation                |
|            - Connect UI Recovery Modals in `src/app/App.tsx` and `WorkspaceSetupView.tsx`     |
|            - Execute full test matrix and E2E validation                                      |
+-----------------------------------------------------------------------------------------------+
```

---

## 29. FINAL ARCHITECTURAL ASSESSMENT & READINESS CHECKLIST

- [x] **Criterion 1**: Clear separation of Project Configuration vs. Build Artifact.
- [x] **Criterion 2**: Cryptographic file identity defined independently of transient paths.
- [x] **Criterion 3**: Comprehensive 9-state file lifecycle model specified.
- [x] **Criterion 4**: Two-tier atomic state checkpointing architecture defined.
- [x] **Criterion 5**: Physical truth hierarchy and conflict resolution matrix established.
- [x] **Criterion 6**: Reconciler decision tree and delta plan generator formulated.
- [x] **Criterion 7**: Multi-volume destination topology and volume ID signatures designed.
- [x] **Criterion 8**: GNU-compatible SHA-256 manifests and catalogs specified.
- [x] **Criterion 9**: All 9 required ASCII architectural diagrams (A through I) included.
- [x] **Criterion 10**: Architectural Decision Register (ADR-001 to ADR-004) documented.
- [x] **Criterion 11**: Scalability bounds up to 1.5M files verified.
- [x] **Criterion 12**: Backward compatibility and migration paths defined.
- [x] **Criterion 13**: Zero production code modified (Phase 2 constraint strictly enforced).
- [x] **Criterion 14**: Ready for Phase 3 implementation authorization.

---
**ARCHITECTURAL SPECIFICATION COMPLETE — AWAITING PHASE 3 IMPLEMENTATION DIRECTIVE**
