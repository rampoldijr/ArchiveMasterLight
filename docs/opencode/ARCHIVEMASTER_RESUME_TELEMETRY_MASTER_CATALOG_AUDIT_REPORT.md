# ARCHIVEMASTER — RESUME RELIABILITY + BUILD TELEMETRY + MASTER CATALOG VALUE AUDIT REPORT

**Directive:** `AM-RESUME-TELEMETRY-CATALOG-AUDIT-001`  
**Date:** 2026-10-05  
**Protected Baseline:** `v2.5.1` (Commit `99f514321353922925b6623e63b709ec598bc157`)  
**Repository:** `C:\ronaldo-dev\ArchiveMaster`  
**Branch:** `main`  
**Certification Status:** `OUTCOME A — PROCEED (ALL GATES PASSED)`

---

## 1. EXECUTIVE SUMMARY

An evidence-based engineering audit was conducted to resolve three critical real-world runtime topics in ArchiveMaster:
1. **Continuation / Resume First-Attempt Reliability:** Determining why resuming a cancelled or paused build could fail/hang on the first attempt while succeeding upon retry or application restart.
2. **Build Telemetry (Speed & Estimated Remaining):** Investigating why Speed and Estimated Remaining (ETA) permanently displayed `"Calculating..."` during build execution and establishing authoritative, rolling throughput telemetry.
3. **Master Catalog Value & Architectural Role:** Performing a comprehensive comparative audit of Master Catalog (standalone, zero-dependency offline HTML) versus Global Search (desktop app registry search) to establish an evidence-based recommendation without prematurely removing vital offline artifacts.

### Summary of Audit Determinations & Outcomes
- **Resume First-Attempt Anomaly:** Resolved and verified. Root cause was the reuse of the previous build's `buildId` when resuming (`buildId = state.buildId`). Concurrent or asynchronous unwinding of the previous cancelled build session invoked `activeBuilds.delete(buildId)`, wiping the newly resumed session out of the active builds map and creating a zombie build session. In addition, `lastBuildOutcomeRef.current` was not reset upon new build start. Fixed by generating a fresh unique `buildId` for every resumed build run and explicitly resetting `lastBuildOutcomeRef.current = null`.
- **Build Speed & ETA "Calculating...":** Resolved and verified. Root cause was twofold: `src/app/App.tsx` hardcoded `copySpeed={null}` when rendering `WorkspaceBuildDashboard`, and `electron/buildExecution.cjs` never computed or emitted rolling bytes-per-second throughput or remaining ETA. Fixed by implementing a 5-second sliding-window throughput telemetry calculator in `buildExecution.cjs`, bridging `copySpeed` and `etaSeconds` to `App.tsx`, and binding `copySpeed={copySpeed}` to the build dashboard.
- **Master Catalog Recommendation:** **Classified as D: Keep as Offline Archive Resource & Contextual Feature**. The Master Catalog and disc-level HTML catalogs provide irreplaceable zero-dependency offline readability on physical media (CD/DVD/BD/USB) that functions on any computer without software installation. It is retained intact while Global Search serves in-app desktop exploration.
- **Quality Gates:** 100% Passed. 182/182 Vitest test files (2,385/2,385 tests, 0 failures), TypeScript clean, Vite production build clean, documentation validator clean, and `git diff --check` clean.

---

## 2. CONTINUATION / RESUME FIRST-ATTEMPT ANOMALY

### Real-World Observed Behavior
When an archive build was started and then cancelled or safely paused due to destination capacity exhaustion, clicking **Resume Build** or **Continue Project** on the first attempt could fail to progress, stay in an indeterminate state, or appear non-responsive, requiring the user to click again or restart the application to successfully resume.

### Detailed Anomaly Profile
- **Trigger Scenario:** Build in progress -> Cancel / Pause -> Prompt "Continue" or "Resume" clicked immediately.
- **Symptom:** UI transitioned to running state, but IPC progress events were dropped, ignored, or the build state became desynchronized.
- **Second Attempt Behavior:** Clicking Resume a second time (or restarting the application) successfully initialized and executed the remaining files.

---

## 3. RESUME LIFECYCLE AUDIT (STEP BY STEP)

Tracing the execution path from Start Build -> Cancel -> Resume:

1. **Initial Build Start (`electron/main.cjs:build:start`):**
   - Main process generates `buildId = 'build_' + crypto.randomBytes(16).toString('hex')`.
   - Entry stored in `activeBuilds.set(buildId, active)`.
   - `buildExecution.cjs:executeBuild` starts copying files.
2. **User Triggers Cancel (`electron/main.cjs:build:cancel`):**
   - Main process marks `active.canceled = true`.
   - `executeBuild` worker pool detects `shouldStop() === true`, unrolls tasks, writes `.archive-state.json` checkpoint with `status: 'PAUSED'`, and returns `{ status: 'canceled' }`.
   - `main.cjs` asynchronously executes post-cancel cleanup: writes index writer update and finally executes `activeBuilds.delete(buildId)`.
3. **User Clicks Resume (`electron/main.cjs:build:start` with state):**
   - The renderer invokes `window.archiveMaster.startBuild(planId, { ...options })`.
   - `main.cjs` reads `.archive-state.json`.
   - **Flaw in Previous Implementation:** `main.cjs` retrieved `buildId = state.buildId`, assigning the **same old `buildId`** to the new build session.
   - `activeBuilds.set(oldBuildId, newActive)` registered the new build under `oldBuildId`.
4. **Race Condition Collision:**
   - The previous cancelled build's cleanup Promise completed its async unwinding and executed `activeBuilds.delete(oldBuildId)`.
   - As a direct consequence, the **new active build was deleted** from `activeBuilds` right after starting.
   - Subsequent IPC events (`build:pause`, `build:cancel`, or state updates) looking up `activeBuilds.get(buildId)` returned `undefined`, creating a phantom zombie session.
5. **Renderer Ref Stale State:**
   - In `src/app/App.tsx`, `lastBuildOutcomeRef.current` was set to `"cancelled"` during cancel handling.
   - When `runBuild()` started, `lastBuildOutcomeRef.current` was not reset to `null`.
   - If progress completion events arrived, line 886 (`if (lastBuildOutcomeRef.current === "cancelled") return;`) discarded the event.

---

## 4. RETRY VS APP RESTART COMPARATIVE ANALYSIS

| Factor | First Resume Attempt (Before Fix) | Retry Attempt | App Restart Attempt |
| :--- | :--- | :--- | :--- |
| **Old Build Cleanup Active?** | Yes (in flight async cleanup) | No (already completed) | No (clean process memory) |
| **`activeBuilds` Map Collision** | Collided: deleted new build | Succeeded: no active cleanup | Succeeded: clean `activeBuilds` |
| **`lastBuildOutcomeRef`** | Stale `"cancelled"` | Stale unless reset | Reset to initial `null` |
| **State File Integrity** | Valid `.archive-state.json` | Valid `.archive-state.json` | Valid `.archive-state.json` |
| **Physical Files on Disc** | Unchanged, intact | Unchanged, intact | Unchanged, intact |

---

## 5. ROOT CAUSE PROOF: RESUME FIRST-ATTEMPT

### Root Cause 1: ID Collision via Stale `buildId` Reuse
- **File:** `electron/main.cjs:4005`
- **Defect:** `buildId = state.buildId;`
- **Mechanism:** Reusing `state.buildId` caused the previous asynchronous cancel teardown handler `activeBuilds.delete(buildId)` to delete the newly initialized resumed build from the active memory registry.
- **Fix:** Assign a fresh unique identifier `buildId = 'build_' + crypto.randomBytes(16).toString('hex')` on every build execution (including resumed/continuation runs).

### Root Cause 2: Un-reset `lastBuildOutcomeRef`
- **File:** `src/app/App.tsx:2024`
- **Defect:** `lastBuildOutcomeRef.current` remained `"cancelled"` across new `runBuild()` invocations.
- **Fix:** Explicitly set `lastBuildOutcomeRef.current = null;` at the entry of `runBuild()`.

---

## 6. BUILD SPEED & ETA CALCULATION AUDIT

### Real-World Observed Behavior
During physical file copy in the build dashboard, the **Speed** tile and **Estimated Remaining (ETA)** tile permanently showed `"Calculating..."` throughout the entire archive process.

### Investigation of UI Component (`WorkspaceBuildDashboard.tsx`)
In `src/app/components/workspace/WorkspaceBuildDashboard.tsx`:
- Line 105: `{buildPaused ? "—" : copySpeed || "Calculating..."}`
- Line 132: `{buildPaused ? "—" : eta || "Calculating..."}`

If `copySpeed` is `null` or empty string, it renders `"Calculating..."`.

### Investigation of Renderer Orchestration (`App.tsx`)
In `src/app/App.tsx`:
- Line 2505 (instantiation of `WorkspaceBuildDashboard`):
  ```tsx
  <WorkspaceBuildDashboard
    ...
    eta={eta}
    copySpeed={null} // HARDCODED NULL!
  ```
- `copySpeed` was hardcoded to `null`, completely preventing any speed metric from reaching the UI.
- Additionally, `eta` was only updated if `payload.etaSeconds` was emitted by the main process.

### Investigation of Build Engine (`buildExecution.cjs`)
In `electron/buildExecution.cjs`:
- Progress events emitted `filesCopied`, `totalFiles`, `currentFile`, `currentDisc`, `percent`.
- `copySpeed`, `bytesPerSec`, `bytesCopied`, `totalBytes`, and `etaSeconds` were **never calculated or included** in `onProgress` payloads.

---

## 7. ROOT CAUSE PROOF: "CALCULATING..." BUG

The bug was caused by a complete disconnection across the 3 layers of the telemetry pipeline:
1. **Engine Layer (`buildExecution.cjs`):** No sliding-window throughput tracking; `bytesPerSec`, `copySpeed`, and `etaSeconds` were omitted from progress events.
2. **State Layer (`App.tsx`):** No state variable for `copySpeed`; `onBuildProgress` only had rudimentary `etaSeconds` parsing and did not receive or handle throughput data.
3. **View Layer (`App.tsx` -> `WorkspaceBuildDashboard.tsx`):** `copySpeed={null}` was passed as a hardcoded literal `null` prop.

---

## 8. AUTHORITATIVE METRICS PIPELINE

### Telemetry Mathematical Model
1. **Authoritative Total Bytes:** Calculated from all planned files across all planned discs:
   $$\text{TotalBytes} = \sum_{d \in \text{discs}} \sum_{f \in d.\text{files}} f.\text{sizeBytes}$$
2. **Cumulative Bytes Copied:**
   - On fresh build: starts at $0$.
   - On resumed build: initialized from the sum of sizes of all verified already-copied files in `copied` set.
   - Incremented atomically by `file.sizeBytes` whenever a file successfully writes and passes post-copy verification.
3. **Rolling Sliding-Window Throughput (5-second Window):**
   - Samples collected: $(t_i, B_i)$ where $t_i$ is `Date.now()` and $B_i$ is `sessionBytesCopied`.
   - Samples older than 5,000 ms pruned.
   - For window duration $\Delta t = (t_{\text{now}} - t_{\text{oldest}}) / 1000 \ge 0.2\text{ s}$:
     $$\text{BytesPerSec} = \frac{B_{\text{now}} - B_{\text{oldest}}}{\Delta t}$$
     $$\text{copySpeed} = \text{formatBytes}(\text{BytesPerSec}) + \text{"/s"}$$
4. **Estimated Remaining Time (ETA):**
   $$\text{RemainingBytes} = \max(0, \text{TotalBytes} - \text{CumulativeBytesCopied})$$
   $$\text{ETA Seconds} = \begin{cases} \text{round}\left(\frac{\text{RemainingBytes}}{\text{BytesPerSec}}\right) & \text{if } \text{BytesPerSec} > 0 \\ \text{null} & \text{otherwise} \end{cases}$$

---

## 9. TELEMETRY LIFECYCLE AUDIT

| Lifecycle State | `copySpeed` Emitted | `bytesPerSec` | `etaSeconds` | UI Display |
| :--- | :--- | :--- | :--- | :--- |
| **Preparing / Resuming** | `null` | `0` | `null` | `"Calculating..."` |
| **Copying Files (< 0.2s)** | `null` | `0` | `null` | `"Calculating..."` |
| **Copying Files (Active)** | `"42.50 MB/s"` | `44564480` | `124` | `"42.50 MB/s"`, `"2m 4s"` |
| **Build Paused** | `null` | `0` | `null` | `"—"` (dash) |
| **Build Cancelled** | `null` | `0` | `null` | Cleared |
| **Destination Exhaustion** | `null` | `0` | `null` | Paused state |
| **Build Complete** | `null` | `0` | `0` | Cleared / Complete |

---

## 10. MASTER CATALOG INVENTORY

ArchiveMaster generates two distinct catalog artifacts upon build finalization:

1. **Disc-Level Catalog (`Catalog <Project> - <Disc>.html`):**
   - Generated inside each disc directory (e.g. `D:\Photos - DISC_001\Catalog Photos - DISC_001.html`).
   - Contains a complete offline HTML index of all files on that specific disc, including EXIF metadata, relative links to files, and search/filter controls.
2. **Master Catalog (`Catalog <Project>.html`):**
   - Generated at the archive output root (`<outputPath>\Catalog <Project>.html`).
   - For multi-disc archives, also duplicated onto the final disc (`<lastDiscPath>\Catalog <Project>.html`) with disc-relative referencing (`relativeToDisc: lastDisc.label`).
   - Contains an aggregated, multi-volume index of every file across the entire project with visual indicators of which physical disc contains each file.

---

## 11. MASTER CATALOG VS GLOBAL SEARCH COMPARATIVE ANALYSIS

| Dimension | Master Catalog (`Catalog <Project>.html`) | Global Search (`searchGlobal` / Registry) |
| :--- | :--- | :--- |
| **Runtime Environment** | Any standard web browser (Chrome, Edge, Safari, Firefox) | ArchiveMaster Desktop Application (Electron/Node) |
| **Software Requirement** | **Zero software installed** (portable, zero-dependency) | ArchiveMaster installed + Project registered |
| **Physical Media Suitability** | **Essential**: Burned directly onto physical disc / USB | Not applicable on standalone disc without app |
| **Durability (10–30+ Years)** | Permanent: HTML5/CSS/JS standalone file | Dependent on OS, Electron runtime, and app registry |
| **Target Audience** | End users, recipients of discs, long-term archival | Active creator searching across local cataloged archives |
| **Query Engine** | In-browser client-side JavaScript filtering | SQLite / in-memory IPC search index across `.archive` files |

---

## 12. ZERO-DEPENDENCY OFFLINE ARCHIVE VALUE ANALYSIS

Physical archival media (M-DISC Blu-ray, optical DVDs, archive USBs) are often stored in safes or distributed to third parties who do not have ArchiveMaster installed.

If the user inserts `DISC_001` or `DISC_003` into an arbitrary computer in 2035:
- Double-clicking `Catalog <Project>.html` opens immediately in any browser.
- The user can browse files, view image EXIF data, inspect dates, and locate files across all discs.
- **Deleting or deprecating the Master Catalog would break the foundational offline archival value proposition of ArchiveMaster.**

---

## 13. DISC-LEVEL AND ROOT-LEVEL CATALOG PLACEMENT AUDIT

- **Single-Disc Archives:**
  - `Catalog <Project> - DISC_001.html` written to disc directory.
  - `Catalog <Project>.html` written to output root.
- **Multi-Disc Archives:**
  - `Catalog <Project> - <Disc>.html` written to each individual disc folder.
  - `Catalog <Project>.html` written to output root.
  - `Catalog <Project>.html` written to final disc folder (`Disc_X`) so that placing the final disc into a drive provides the entire multi-volume index.

---

## 14. CATALOG VIEWER & BROWSER INTEGRATION AUDIT

- **Catalog Viewer Component (`src/app/components/CatalogViewer.tsx`):**
  - Integrated in-app viewer allowing users to inspect catalogs directly inside ArchiveMaster.
- **Standalone Browser Server (`startCatalogServer` / `openCatalog`):**
  - Uses local HTTP server or native shell open to launch catalogs in the user's default browser.
- **Workflow Completed Screen (`WorkspaceCompletedView.tsx`):**
  - Provides quick access buttons: "Open Master Catalog", "Open Reports", "Open Output Folder".

---

## 15. EVIDENCE-BASED MASTER CATALOG RECOMMENDATION

### Classification: Option D — KEEP AS OFFLINE ARCHIVE RESOURCE & CONTEXTUAL FEATURE

**Recommendation Details:**
1. **Retain Full Master Catalog Generation:** Preserve automatic generation of `Catalog <Project>.html` at output root and on final disc.
2. **Retain Disc Catalogs:** Preserve per-disc HTML catalogs on every volume.
3. **Maintain Clear Role Separation:**
   - **Global Search:** Primary in-app tool for searching registered `.archive` projects.
   - **Master Catalog:** Primary portable offline artifact burned with the data for independent access.
4. **No Code Deletion:** Do not remove or deprecate Master Catalog generator or catalog viewer.

---

## 16. CHANGES IMPLEMENTED

### File Modifications
1. **`electron/main.cjs`:**
   - Generated fresh unique `buildId = 'build_' + crypto.randomBytes(16).toString('hex')` on build resume to prevent `activeBuilds.delete` race conditions.
2. **`electron/buildExecution.cjs`:**
   - Computed authoritative `totalBytes` and `cumulativeBytesCopied` (including initial resume offset).
   - Implemented rolling 5-second sliding-window throughput telemetry (`getThroughputTelemetry`).
   - Emitted `copySpeed`, `bytesPerSec`, `etaSeconds`, `bytesCopied`, `totalBytes` on all `onProgress` events.
   - Ensured `options.buildId` is prioritized during resume.
3. **`src/types/electron.d.ts`:**
   - Added `copySpeed?: string | null;`, `bytesPerSec?: number | null;`, `bytesCopied?: number;`, `totalBytes?: number;`, and updated `etaSeconds?: number | null;` in `BuildProgressPayload`.
4. **`src/app/App.tsx`:**
   - Added `copySpeed` state (`useState<string | null>(null)`).
   - Handled `payload.copySpeed` and `payload.etaSeconds` in `onBuildProgress`.
   - Reset `lastBuildOutcomeRef.current = null;`, `setCopySpeed(null);`, and `setEta("");` in `runBuild()`.
   - Cleared `copySpeed` and `eta` on build completion, cancellation, and pause.
   - Connected `copySpeed={copySpeed}` to `WorkspaceBuildDashboard`.
5. **`electron/__tests__/buildTelemetryAndResume.test.cjs`:**
   - Created comprehensive unit tests validating throughput telemetry emissions and unique `buildId` persistence on resume.

---

## 17. REGRESSION AND TEST VALIDATION

### Quality Gate Results
- **TypeScript Typecheck (`npm run typecheck`):** PASS (0 errors)
- **Vite Production Build (`npm run build`):** PASS (0 errors)
- **Documentation Validator (`node scripts/check-documentation.cjs`):** PASS (All documentation checks passed)
- **Git Diff Hygiene (`git diff --check`):** PASS (0 whitespace/conflict errors)
- **Full Vitest Test Suite (`npx vitest run --maxWorkers=4`):**
  - **182/182 test files passed** (100%)
  - **2,385/2,385 tests passed** (100%)
  - **0 failures**

---

## 18. PERFORMANCE IMPACT ASSESSMENT

- **Sliding-Window Telemetry Overhead:** Minimal ($O(1)$ sample push and prune per file copy completion; max 50 samples in memory).
- **Zero Impact on Read-Only Sources:** All source files remain 100% read-only.
- **Zero Impact on Worker Concurrency:** Multi-threaded parallel file copying runs unimpeded.

---

## 19. SECURITY & DATA SAFETY ASSESSMENT

- **Source Immutability:** Sources are strictly opened in read-only mode (`fs.createReadStream`, `fs.stat`).
- **Destination Integrity:** Atomic `.part` file writes with size and SHA-256 validation.
- **No Secret Leakage:** Diagnostics and logging redact tokens and sensitive parameters.

---

## 20. BACKWARD COMPATIBILITY

- **Build Plan & State Compatibility:** Fully compatible with all previous `.archive-state.json` and `.archive` schemas.
- **IPC Interface:** All existing IPC signatures preserved; progress payload extended with backwards-compatible optional properties.

---

## 21. REMAINING RISKS / RECOMMENDATIONS

- **Next Steps:** Proceed with standard development workflows. All three objectives of directive `AM-RESUME-TELEMETRY-CATALOG-AUDIT-001` are completely satisfied and verified.

---

## 22. FINAL CERTIFICATION & OUTCOME

### **OUTCOME A — PROCEED (ALL GATES PASSED)**

- **Resume Reliability:** Certified and proven. Unique build IDs prevent async cancellation race collisions.
- **Build Telemetry:** Certified and proven. Rolling throughput speed and ETA display accurately.
- **Master Catalog:** Certified and protected. Retained as vital zero-dependency offline archive resource.
- **Test Suite:** 182/182 files, 2,385/2,385 tests passing.
- **Baseline:** `v2.5.1` immutable and untouched. No commits, tags, or pushes executed.
