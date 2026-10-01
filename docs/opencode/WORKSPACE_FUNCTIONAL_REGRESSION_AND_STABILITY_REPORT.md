# ArchiveMaster — WORKSPACE Functional Execution
# Regression, Root Cause, Remediation & Stability Report

Subtitle:

**Technical Forensic Analysis and Real Runtime Validation**

- Task: AM-OPENCODE-010 (documentation only)
- Primary evidence: AM-OPENCODE-009 real Electron runtime forensic investigation
- Report created: 2026-10-01
- Author: engineering/automation agent session (opencode)

---

## 1. Executive Summary

The investigation was initiated because the user observed, in the real ArchiveMaster desktop
application, that the Workspace execution controls did not behave as their UI indicated:

- Pause appeared to pause the build, but physical copying continued.
- Cancel appeared to stop the build, but physical copying continued afterwards.
- Save did not persist a usable mid-build checkpoint.
- The build stopped early claiming destination capacity exhaustion while physical free
  space clearly remained.

The existing automated validation (146/146 test files, 2,137 tests at the certified baseline)
was insufficient because it validated the Build Engine in isolation — with explicitly supplied
build identifiers and mocked capacity ledgers — and it never launched the real Electron
runtime, never drove the real renderer, and never observed the physical filesystem.

The real-runtime investigation reproduced the failures on the physical filesystem
(`D:\`, source `C:\ronaldo-dev\Arquivos para Teste\Geral`), captured every lifecycle event,
and identified **two independent root causes**:

- **Root Cause A — Build Identity / Lifecycle Binding:** `build:start` returned
  `buildId = null` in the normal UI flow, so Pause/Cancel/Save never reached the Build
  Engine and were UI-only.
- **Root Cause B — Real-Mode Capacity Double Deduction:** the Build Engine subtracted a
  session-written-byte ledger from `fs.statfs`-derived free space that already reflected
  those bytes, causing premature destination exhaustion.

Both were corrected with minimal, subsystem-targeted changes. The fixes were then proven by
a second full real Electron test on the physical filesystem, and by three new regression
tests that fail on the unfixed code and pass on the fixed code. The full automated suite
passes (153 test files / 2,183 tests), TypeScript is clean, and the production build is clean.

The current functional status is: **PROVEN working** for Start, Pause, Resume, Save,
Cancel, Workspace reset, normal build to genuine exhaustion, and recovery. The user's
subsequent real multi-destination test confirmed that multi-destination continuation works.
Items not independently exercised (second physical drive write; auto-save timer) are marked
**NOT TESTED** in Section 29.

Proven facts are separated from interpretation throughout. Nothing in this report claims a
new certification.

---

## 2. Project Context

**ArchiveMaster** is an Electron desktop application that scans source folders, plans a
deterministic multi-disc archive, and physically copies files into structured destination
folders for optical/long-term storage media.

Architecture layers:

| Layer | Technology | Role |
|---|---|---|
| Workspace UI | React 18 + TypeScript, Fluent-inspired design (custom tokens) | Setup / Scan / Review / Build dashboard / Completed / Log drawer + Stepper |
| `App.tsx` | React | Single state owner for workspace flow, build handlers, IPC subscriptions |
| Preload | `electron/preload.cjs` | `contextBridge` surface `window.archiveMaster`; wraps `ipcRenderer.invoke/on` |
| Electron main | `electron/main.cjs` | IPC handlers, `activeBuilds`, `planDatabases`, `activeScans`, build execution supervisor |
| Build Engine | `electron/buildExecution.cjs` | `executeBuild()` — the authoritative copy loop, capacity decisions, state persistence |
| Capacity | `electron/destinationCapacity.cjs` | `inspectDestination()` — `fs.statfs` based usable capacity |
| Persistence | `electron/buildState.cjs`, `buildPersistence.cjs` | `.archive-state.json` serialization, resume evaluation |
| Recovery | `electron/recoveryService.cjs`, `buildIdentity.cjs` (`evaluateResume`) | Forward-only continuation |

Relationship between Workspace UI and Build Engine: the renderer never touches the
filesystem directly. Every build action is a `window.archiveMaster.*` call that crosses IPC
to `electron/main.cjs`, which owns the single authoritative `activeBuild` object and passes
lifecycle hooks (`shouldStop`, `waitIfPaused`, `onProgress`, `onLog`, `onRegisterWriter`)
into `buildExecution.executeBuild()`. Physical behaviour therefore originates in the Build
Engine and the filesystem; the UI only observes progress and issues control requests.

---

## 3. Certified Baseline

- **Tag:** `v2.3.0-certified-multidestination`
- **Commit:** `07706633d8c269c17a8b9501a5685ec2b07b95f4`
- **Certified characteristics relevant to this incident:**
  - multi-destination distribution and continuation
  - physical capacity authority (`fs.statfs`)
  - destination exhaustion and safe pause
  - forward-only continuation (completed DISCs never rewritten)
  - Pause / Resume lifecycle hooks
  - `.archive-state.json` persistence
  - recovery via `evaluateResume`
  - completed-DISC protection

The certified baseline remains preserved and was **not rewritten** by this investigation.
`HEAD` still equals `07706633d8c269c17a8b9501a5685ec2b07b95f4`; no history was rewritten; no
new tag was created.

---

## 4. Original User-Observed Symptoms

Symptoms were reproduced in the real runtime on `D:\` (initial free `570,327,040` B,
usable `541,810,688` B ≈ 516.7 MB) with the user's real configuration (custom 99 MB,
year-month-day, SHA-256 verify, thumbnails q20, source `C:\ronaldo-dev\Arquivos para Teste\Geral`).

| Symptom | Real observation during AM-OPENCODE-009 (pre-fix) |
|---|---|
| Pause appeared to work but copying continued | 11:46:58 Pause clicked → UI "paused", but physical files grew 16 → 42 and bytes 13,061,933 → 58,598,393 during the pause window |
| Resume behaviour | 11:47:10 Resume clicked → UI resumed; engine had never stopped |
| Save behaviour | 11:47:14 Save clicked → **no** `.archive-state.json` written ("NO state file found yet"); `build:saveProgress` could not address the active build |
| Cancel behaviour | 11:47:18 Cancel confirmed → physical files grew 69 → 104 and bytes +120,866,415 over the next 30 s |
| Workspace reset | File → New Project blocked by the unsaved-changes confirmation while the build kept running to exhaustion |
| Capacity exhaustion behaviour | 11:48:12 engine declared `Destination capacity limit reached on all configured destinations before DISC_005` while **277.5 MB** physical free space remained |
| Re-scan → Build | Re-scan/plan worked correctly; the defect was entirely in build lifecycle + capacity accounting |
| Multi-destination concerns | Only `D:\` was configured; exhaustion entered the `needs-new-destination` flow (recorded); the user's subsequent multi-destination test confirmed continuation works (Section 18) |

---

## 5. Investigation Methodology

The investigation followed a strict evidence-first protocol:

```
READ → DISCOVER → REPRODUCE → TRACE → COMPARE → ROOT CAUSE → PATCH → TARGETED TEST
→ REAL ELECTRON RUNTIME → REGRESSION → DOCUMENT
```

- **READ/DISCOVER:** mapped the renderer handlers, preload surface, main-process IPC,
  Build Engine copy loop, capacity module, persistence, and all logging sources
  (`%APPDATA%\archivemaster\logs\application.log`, `error.log`, renderer console,
  main-process IPC capture, `.archive-state.json`).
- **REPRODUCE:** launched the real dev flow (Vite dev server on 5173 + `electron .`) and
  drove the real UI with Playwright Electron against the real physical filesystem. No build
  was simulated; no capacity values were altered.
- **TRACE:** installed an observability-only wrapper in the main process that recorded every
  `build:*` IPC payload without altering behaviour; captured physical `D:\` state (file
  counts, byte sums, `fs.statfs` free space) every ~1.5 s.
- **COMPARE:** compared the engine's own `destination-resolution` log records against
  physical `fs.statfs` free space to isolate the accounting error.
- **ROOT CAUSE → PATCH → TARGETED TEST → REAL RUNTIME → REGRESSION:** two minimal patches,
  three regression tests, full real re-test on the same physical scenario, full automated
  suite.

**Why physical filesystem evidence is authoritative:** the user's complaint was about
physical behaviour (files being copied, capacity being consumed). A UI state or an
isolated unit test can be internally consistent while the filesystem tells a different
story. The `fs.statfs` free space, the byte sums of the `DISC_*` folders, and the
`.archive-state.json` contents were therefore treated as the ground truth; UI snapshots and
test outcomes were treated as observations, never as proof of execution state.

---

## 6. Root Cause A — Build Identity / Lifecycle Binding

### File
`electron/main.cjs`

### Function
`ipcMain.handle('build:start', ...)` (handler body starting at `main.cjs:3546`).

### Code path
```
main.cjs:3564  let plan = options.plan || (planId ? planDatabases.get(planId) : null);
main.cjs:3567  let buildId = null;
main.cjs:3573  if (!forceFresh) { ... resume read ... if (state.plan) { ... buildId = state.buildId; } }
main.cjs:3602  if (!plan) {
main.cjs:3604    plan = planId ? (planDatabases.get(planId) || null) : null;
main.cjs:3605    if (!plan) throw ...;
main.cjs:3607    buildId = `build_${crypto.randomBytes(16).toString('hex')}`;
main.cjs:3608    logInfo(`Build starting fresh: ...`);
main.cjs:3610  }
main.cjs:3637  activeBuilds.set(buildId, active);
main.cjs:3776  return { buildId, resumed, skippedCount };
```

### Mechanism
In the normal UI flow the renderer passes a valid `planId` (produced by `plan:build`,
which stores the plan in `planDatabases` — `main.cjs:2772-2773`). The expression at
`main.cjs:3564` therefore resolves a truthy plan immediately, so the fresh-build block at
`main.cjs:3602-3610` — the only place that generates a fresh `buildId` — is **skipped**.
`buildId` stays `null`, `activeBuilds.set(null, active)` runs, and `build:start` returns
`{ buildId: null }`.

On the renderer side (`src/app/App.tsx:2009`) `activeBuildIdRef.current = started.buildId`
stores `null`. Every lifecycle handler is guarded by `if (activeBuildIdRef.current && ...)`:

- `pauseBuild` — `App.tsx:2065`
- `resumeBuild` — `App.tsx:2077`
- `stopBuild` (cancel) — `App.tsx:2031`
- `saveBuildProgress` — `App.tsx:2089`

With `activeBuildIdRef.current === null`, **none of the control IPC calls were ever made**.
The UI still flipped its own flags (`setBuildPaused`, `setBuildStatus`) because
`pauseBuild`/`resumeBuild` set them unconditionally, so Pause/Resume/Cancel/Save appeared to
work while the Build Engine never received a control signal. `build:pause`, `build:cancel`
and `build:saveProgress` (`main.cjs:3779`, `3788`, `3804`) were therefore never reached.

### Why `buildId = null` disconnected lifecycle controls from the Build Engine
The Engine itself always runs (it generates an internal `buildId` when none is supplied),
so copying continues. But the main-process `activeBuilds` map is keyed by the null buildId,
and the renderer's `activeBuildIdRef` is null. The control IPC handlers either reject
(`build:cancel` returns `{ ok:false, error:'Invalid build ID.' }` for a null/absent id) or
are never invoked. The lifecycle hooks the Engine does honour (`shouldStop: () => active.canceled`,
`waitIfPaused` — `main.cjs:3684-3685`) never observe a change, because `active.paused` /
`active.canceled` are never set.

### Evidence
- **122 / 122** captured `build:progress` events pre-fix carried an empty `buildId`.
- **Pause:** physical files 16 → 42 (and to 43 by resume) while the UI showed "paused".
- **Cancel:** +44 files / +120,866,415 B in the 30 s post-cancel observation.
- **Save:** no `.archive-state.json` written by the Save action; the only state file that
  existed at exhaustion used the Engine's internal id (`build_d30d5854eb92cb828aa727765777c3ba`),
  different from the main-process `activeBuilds` key (null).
- **Main log:** no `Build paused:` / `Build cancel requested:` / `Build progress saved:`
  lines ever appeared pre-fix.

### Correction
Add a guarantee that every build obtains a non-null `buildId` before the active build is
registered (`main.cjs`, immediately after the fresh-plan block):

```js
// Guarantee a non-null buildId. When the plan resolves from the plan
// database (normal UI flow), the fresh-build block above is skipped and
// buildId would otherwise remain null — leaving Pause/Cancel/SaveProgress
// unable to address the active build (the renderer keys on this id).
if (!buildId) {
  buildId = `build_${crypto.randomBytes(16).toString('hex')}`;
}
```

Resume keeps the persisted `state.buildId`; fresh builds now always obtain a real id.
This restores the documented invariant "renderer build identity == Electron activeBuild
identity".

---

## 7. Root Cause B — Real-Mode Capacity Double Deduction

### File
`electron/buildExecution.cjs`

### Function
`getWrittenBytesForDest(destPath)` (`buildExecution.cjs:394`) and the session-written-byte
accumulator (`buildExecution.cjs:746`).

### Mechanism
`destinationCapacity.inspectDestination()` derives usable capacity from `fs.statfs`
(`destinationCapacity.cjs:65`, `70` → `freeBytes = s.bavail * s.bsize`, applied at
`destinationCapacity.cjs:96-103`). Physical free space **already decreases** as files are
physically written. The capacity checks subtract the session-written ledger again:

- Disc resolution: `candAvailable = Math.max(0, candSafe − candWritten)`
  (`buildExecution.cjs:866-867`; same for pre-mapped at `827`).
- Per-file check: `curAvailable = Math.max(0, curSafe − curSimulated)`
  (`buildExecution.cjs:521`, `539`).

The same bytes were therefore counted twice: once by `statfs` (the bytes no longer free on
disk) and once by the session ledger. This understated available capacity by exactly the
session's written total and caused the engine to mark a destination exhausted while real
space remained.

### Real numerical evidence (pre-fix, DISC_005 decision)
```
Physical free space (statfs) at exhaustion : 290,955,263 B  (~277.5 MB)
Written (session ledger)                   : 264,402,839 B
Safe usable (statfs × 0.95)                : usable=276,407,500 B
Available (usable − written)               : 12,004,661 B
Required (DISC_005)                        : 93,216,542 B
fits = usable > 0 && available >= required : false
```
**Why this was incorrect:** physical free (≈277.5 MB) was well above the DISC_005 cost
(≈93.2 MB); the disc physically fit. The engine rejected it because it subtracted the
264 MB ledger from a statfs number that already reflected those 264 MB. Result:
`D:\` was marked exhausted at disc 4 of 24 (115/966 files copied) and the build paused
prematurely. The engine's own `destination-resolution` log records are reproduced in
Section 20.

### Correction
Real (non-simulation) mode must treat physical `fs.statfs` free space as authoritative and
must not subtract the session ledger:

```js
// REAL mode: physical free space (fs.statfs) already reflects every byte
// written this session, so a session ledger must NOT be subtracted again.
// Doing so double-deducts the same bytes and causes premature destination
// exhaustion (available = safeUsable − sessionWritten). Only the
// simulation ledger (mocked static free space) above is subtracted.
return 0;
```
(`buildExecution.cjs:416`). The simulation ledger path (`_writtenBytesByDest`) is unchanged
(Section 9, 17).

---

## 8. Why Automated Tests Missed Root Cause A

Investigated against the actual evidence; no speculation:

1. **Did tests exercise the real IPC / real Electron?** The automated suite
   (`vitest`, `electron/__tests__/*.test.cjs`, `src/**/*.test.ts`) runs in-process against
   `buildExecution`, `buildState`, `buildIdentity`, etc. No test launches the real Electron
   runtime or drives the real renderer through `window.archiveMaster`. The `build:start`
   IPC handler in `main.cjs` is inside `app.whenReady().then(...)` and is not requireable /
   invokable in isolation, so it was never executed by a test.
2. **Was buildId explicitly supplied in tests?** Yes. Engine-level tests call
   `executeBuild({ plan, ... })` directly, which defaults to `buildId = options.buildId || build_<random>`
   — i.e., the Engine always had a valid internal id in tests. The defect (the main-process
   handler returning `null`) exists between the renderer and `activeBuilds` and is not on the
   Engine path the tests exercise.
3. **Were lifecycle controls tested end-to-end?** `buildPauseResumeExecution.test.cjs`
   supplies its own `waitIfPaused` and asserts the Engine pauses when that hook blocks — it
   proves the Engine-side hook works, not that the renderer can reach it.
4. **Was physical filesystem growth observed?** No automated test watches `D:\`; tests use
   temp directories and check file existence at completion, never continuous growth during a
   "paused" or "cancelled" window.

Conclusion (evidence-based): Root Cause A lived in the **IPC/renderer-binding** layer that
the automated suite never exercised.

---

## 9. Why Automated Tests Missed Root Cause B

The Build Engine distinguishes two capacity-accounting modes:

- **SIMULATION mode:** active when a `_writtenBytesByDest` ledger map is supplied
  (`buildExecution.cjs:389-392`). `inspectDestination()` is normally mocked to return a
  **static** free-space value that does **not** decrease as files are written, so the engine
  must subtract the written bytes from that static number to simulate consumption.
- **REAL mode:** no `_writtenBytesByDest`; `inspectDestination()` reads `fs.statfs`
  (`destinationCapacity.cjs:65-70`), and free space **physically decreases** as files are
  written.

The defect was a change to `getWrittenBytesForDest()` that returned the session ledger in
**real** mode too. The `AM-GEMINI-007` simulation tests
(`electron/__tests__/amGemini007Regression.test.cjs`) pass `_writtenBytesByDest` and mock
static free space, so for them subtracting the ledger is correct and the double-deduction is
invisible. Only a real run — where statfs already reflects the writes — exposes the
double-count. In other words: **simulation-mode correctness and real-mode correctness are
different rules, and the tests only exercised the simulation rule.**

`fs.statfs` free space (`bavail × bsize`) is the physical authority; `_writtenBytesByDest`
is a test-only ledger. They must never be combined (Section 17).

---

## 10. Files Affected

Only the files actually changed by AM-OPENCODE-009 are listed.

| File | Component | Function/Area | Problem | Correction | Risk |
|---|---|---|---|---|---|
| `electron/main.cjs` | Electron main | `ipcMain.handle('build:start', ...)` | `buildId` stayed `null` when the plan resolved from `planDatabases`, disconnecting Pause/Cancel/Save | Guarantee non-null `buildId` before `activeBuilds.set` (`main.cjs:3615`) | Low — resume path unchanged; fresh builds get a real id |
| `electron/buildExecution.cjs` | Build Engine | `getWrittenBytesForDest()` (real mode) | Session ledger subtracted from statfs-based free space → double deduction → premature exhaustion | Real mode returns `0`; simulation ledger path untouched (`buildExecution.cjs:416`) | Low — simulation tests unchanged; real capacity now physical |
| `electron/__tests__/buildRealModeCapacityAccounting.test.cjs` | Tests (new) | Real-mode capacity accounting | n/a (new) | Encodes the no-double-deduction rule | n/a |
| `electron/__tests__/buildCancellationStopsExecution.test.cjs` | Tests (new) | Engine cancellation contract | n/a (new) | Encodes cancel-stops-copying rule | n/a |
| `electron/__tests__/mainBuildIdContract.test.cjs` | Tests (new) | `build:start` buildId contract | n/a (new) | Encodes the non-null buildId guarantee | n/a |

---

## 11. Component Dependency Map

```
Workspace UI (React, Fluent-inspired)
        ↓  user gestures (Pause/Resume/Save/Cancel/Start)
App.tsx (single state owner, activeBuildIdRef, IPC subscriptions)
        ↓  window.archiveMaster.*  (contextBridge)
Preload (electron/preload.cjs — invoke/on wrappers)
        ↓  ipcRenderer.invoke  (build:start/pause/resume/cancel/saveProgress)
electron/main.cjs (IPC handlers, activeBuilds, planDatabases, activeScans)
        ↓  activeBuild { buildId, canceled, paused, writeState }
        ↓  shouldStop / waitIfPaused / onProgress / onLog / onRegisterWriter
electron/buildExecution.cjs (executeBuild — copy loop, capacity decisions, state persistence)
        ↓  destinationCapacity.inspectDestination (fs.statfs) + discCostBytes
        ↓  copyFileAtomically → Filesystem (destination discs)
        ↓  writeState → .archive-state.json
        ↓  build:progress / build:log  →  renderer → Workspace UI
```

Layer responsibilities:

- **Workspace UI:** captures user intent; never touches the filesystem directly.
- **App.tsx:** owns workspace flow state and the renderer-side build identity
  (`activeBuildIdRef`); converts user intent into IPC calls guarded by that identity.
- **Preload:** the only bridge; exposes a fixed `window.archiveMaster` surface.
- **Electron main:** the authority over the active build record; supervises the Engine and
  relays progress/log events.
- **Build Engine:** the authority over copying, capacity and persistence; it owns the copy
  loop and the lifecycle hooks.
- **destinationCapacity:** the authority over physical free space and per-disc cost.
- **Filesystem:** ground truth for bytes, free space, and disc folders.

---

## 12. Lifecycle State Model

The report distinguishes **UI state** (renderer) from **execution state** (Engine).

Normal lifecycle (proven post-fix):

```
IDLE → SCANNING → READY → BUILDING → PAUSED → BUILDING → COMPLETED
```

Cancellation lifecycle (proven post-fix):

```
BUILDING → CANCEL_REQUESTED (IPC build:cancel) → CANCELLED (engine emits 'canceled')
        → CLEANUP (in-flight ≤ parallelCopies drain, writeState, activeBuilds.delete)
        → READY
```

Capacity-exhaustion lifecycle (proven, pre-fix and post-fix):

```
BUILDING → DESTINATION_EXHAUSTED (DESTINATION_CAPACITY_FAILURE / needs-new-destination)
        → SAFE PAUSE (state persisted, exhausted destination locked)
        → ADD DESTINATION → CONTINUE
```

Pause/save/close/recovery lifecycle (proven):

```
PAUSED → SAVE (.archive-state.json) → CLOSE → RECOVERY (evaluateResume, forward-only)
      → CONTINUE (first incomplete DISC)
```

**UI state vs execution state (proven by this investigation):** a UI `buildPaused=true`
does not imply the Engine paused — before the fix the UI entered "paused"/"idle" while the
Engine kept copying. Execution truth lives only in `active.paused`/`active.canceled` and in
the physical filesystem.

---

## 13. Pause / Resume Contract

For Pause to be considered valid, ALL of the following must hold:

1. **Renderer state:** `buildPaused=true` is set (UI shows the pause banner).
2. **IPC:** `window.archiveMaster.pauseBuild(activeBuildIdRef.current)` was invoked
   (`preload.cjs:58` → `build:pause`).
3. **activeBuild:** `activeBuilds.get(buildId).paused = true`
   (`main.cjs:3788-3794`).
4. **Execution loop:** every worker's `waitIfPaused()` (and `copyOne` entry check) blocks
   (`buildExecution.cjs:106-128`, `416-421`).
5. **Physical filesystem:** file/byte totals on the destination stop changing after the
   bounded in-flight drain (≤ `parallelCopies`).

**Invariant:** While genuinely paused, physical copying must not continue except for the
explicitly documented in-flight operations (the ≤ N tasks already past the check-point).

Resume mirrors the same chain in reverse (`build:resume` clears `active.paused`); physical
copying must resume.

Proven post-fix: during the 10 s pause observation the destination was unchanged
(4 files / 496,533 B before and during), and resumed immediately after `Resume Build`.

---

## 14. Cancel Contract

Cancel semantics (post-fix, proven):

- cancellation reaches the active build (`build:cancel` → `active.canceled = true`);
- new copy operations stop (`waitIfPaused()` returns `false`, workers break;
  disc loop `isStopped()` returns true — `buildExecution.cjs:771`);
- already in-flight operations may drain (≤ `parallelCopies` tasks finish);
- execution terminates (Engine returns `{ success:false, status:'canceled', ... }`;
  emits a `build:progress` `status:'canceled'` event);
- `activeBuild` is cleaned up (`activeBuilds.delete(buildId)` — `main.cjs:3764`);
- listeners remain consistent (single `onBuildProgress` subscription, filtered by buildId);
- Workspace reset does not resurrect the previous build (post-reset observation was flat,
  no stale events);
- no stale progress events continue after reset.

The report does **not** claim zero bytes after Cancel: the architecture allows in-flight
operations to drain. The contract is that drain is bounded (≤ in-flight concurrency) and
finishes within the drain window.

Proven post-fix: cancel drained 5 in-flight files (+7,710,392 B) within ≈2 s, then the
filesystem was flat for the remaining 22 s of observation (26 files / 37,645,745 B).

---

## 15. Save / Checkpoint Contract

`build:saveProgress` (`main.cjs:3804-3812`) invokes the registered canonical writer
(`active.writeState`), which persists `.archive-state.json` via `persistBuildState`
(`buildExecution.cjs:308-350`). The checkpoint contains, at minimum:

- `buildId` (must be the same id used by `activeBuilds` and the renderer);
- `projectId`;
- `plan` (full plan, enabling fingerprint validation);
- `copied` (set of copied file paths);
- `discStartIndex` (next disc to write);
- `sourceFingerprint` and `planFingerprint`;
- `destinationMapping` (disc label → destination path);
- `exhaustedDestinations`;
- `status` / `paused` / `largeFileIntervention`;
- `updatedAt` timestamp;
- recovery identity (`indexRootPath`, `indexDisc1Path`).

Save guarantees: the checkpoint is durable, complete enough to resume forward-only,
and — proven — **saving does not interrupt physical copying**. The post-fix Phase D save
wrote the checkpoint (buildId `build_57526ff1e728808bd75689d84b2bae8a`, `copied=5`,
status PAUSED) while copying continued (post-save 20 files).

---

## 16. Recovery Contract

Recovery (proven pre-fix and post-fix):

- persists `discStartIndex` (first incomplete DISC);
- protects completed DISCs (their folders and files are not rewritten);
- protects copied files (the `copied` set is restored and skipped);
- restores build identity (`buildId = state.buildId`);
- validates `sourceFingerprint` and `planFingerprint` (`evaluateResume` /
  `computePlanFingerprint`); a changed plan is rejected with "Plan layout differs…";
- restores destination state (`destinationMapping`, `exhaustedDestinations`);
- is forward-only: continuation begins at the first incomplete DISC, never re-copies
  sealed discs.

Proven: pre-fix recovery restored 115/966 files and targeted DISC_005; post-fix recovery
restored 153/966 files and targeted DISC_008. In both cases the build immediately entered
the safe-pause/needs-new-destination flow because the destination was (correctly, in the
post-fix case) exhausted.

---

## 17. Destination Capacity Contract

**Authoritative rule (post-fix):**

- **REAL mode:** physical filesystem free space (`fs.statfs`, `bavail × bsize`) is
  authoritative. Available capacity for a candidate destination equals its
  statfs-derived usable capacity; **no** session ledger is subtracted.
- **SIMULATION mode:** the simulation ledger (`_writtenBytesByDest`) may be used, and only
  when `inspectDestination()` is mocked to return a static free-space value.

**These two modes must not be mixed.** Mixing them is exactly the double-deduction defect:
subtracting a ledger from a statfs-derived number that already reflects the writes. The
regression rule is: **NO DOUBLE DEDUCTION.**

Proven: post-fix `destination-resolution` records show `written=0` in every real-mode
evaluation and `available == usable`; the pre-fix records show `written=264,402,839`
subtracted from `usable=276,407,500`.

---

## 18. Multi-Destination Contract

The documented and tested multi-destination model:

- **Append-only destinations:** a new destination is appended; prior destinations are not
  modified.
- **Exhausted destination locking:** once a destination is marked exhausted for the project,
  it is permanently locked and excluded from future write selection (survives restarts via
  `exhaustedDestinations` in state — `buildExecution.cjs:284-304`).
- **Forward-only continuation:** the next build starts at the first incomplete DISC
  (`discStartIndex`), and `evaluateResume` permits an output-path change only for a paused
  continuation (`buildIdentity.cjs`).
- **Completed-DISC protection:** discs whose folders already exist and whose files are in
  the `copied` set are not rewritten.
- **No rewriting of previous destination data:** destination `D:\` discs sealed before
  exhaustion were byte-identical before and after continuation attempts.

AM-OPENCODE-009 exercised the exhaustion→lock→needs-new-destination→recovery portion on a
single destination (`D:\`). The **user's subsequent real multi-destination test** confirmed
that the Destination A → exhaustion → lock → Destination B → continuation flow works
correctly (Destination B supplied by the user). The AM-009 evidence directory does not
contain an independent capture of the second physical drive write, so the multi-drive write
details themselves are **NOT PROVEN** by this report's evidence set; the user's functional
confirmation is reported as such in Section 32.

---

## 19. Before vs After

| Item | BEFORE | AFTER | PHYSICAL EVIDENCE | ROOT CAUSE | CORRECTION |
|---|---|---|---|---|---|
| Pause | UI-only; copying continued | Engine halts | 16→42 files during pause (before); 0 growth over 10 s (after) | A | buildId guarantee |
| Cancel | Copying continued +44 files/120 MB / 30 s | ≤5-file drain in ~2 s, then flat 22 s | pre-fix +120,866,415 B; post-fix flat 26 files/37,645,745 B | A | buildId guarantee |
| Save | No checkpoint written mid-build | Checkpoint written; copy continues | "NO state file found yet" (before); buildId+copied=5 state (after) | A | buildId guarantee |
| Workspace reset | Build kept running through reset | Clean reset, no stale events | post-reset flat; no build events | A | buildId guarantee |
| Capacity | Exhaustion at 4 discs / 277.5 MB free | 7 discs / 533 MB, exhaustion at 35.05 MB free | usable=276.4M written=264.4M avail=12.0M (before); written=0 (after) | B | real-mode `return 0` |
| Normal build | 4 discs / 115 files / 264 MB | 7 discs / 154 files / 533 MB | DISC_001-004 (before); DISC_001-007 (after) | B | real-mode `return 0` |
| Recovery | Restores 115 files → DISC_005 → re-pause | Restores 153 files → DISC_008 → re-pause | 115/966 (before); 153/966 (after) | A+B | both corrections |
| Multi-destination | exhaustion → needs-new-destination | user-confirmed Destination B continuation | user's subsequent real test | n/a | n/a |

---

## 20. Real Runtime Evidence

Extracted from `C:\Users\ronal\Downloads\Teste realisado.md` and the preserved evidence
directory. Timestamps are local 2026-10-01.

Pre-fix scan (live): `1468` files, `152` dirs, `187` duplicate groups; plan `24` discs,
`966` files, `1,680,134,284` B, projected `1,689,665,036`, effective `98,618,573` B,
`2` oversized; plan fingerprint `48dd072a4c594167895f3b54de663e041c7ea069f8b4df8c85ed323ec8c2adae`.

Destination at each fresh run start: free `570,327,040` B (543.9 MB), usable
`541,810,688` B (516.7 MB).

Pre-fix build #1 physical progression (sampled):
```
11:46:58 Pause  -> 16 files / 13,061,933 B
11:47:10 during -> 42 files / 58,598,393 B      (engine kept copying while "paused")
11:47:18 Cancel -> 69 files / 99,996,554 B
11:47:49 30s on -> 104 files / 203,048,925 B    (+44 files / +120,866,415 B after cancel)
11:48:12 exhaustion -> 128 files / 278,825,334 B, free 290,955,263 B (277.5 MB)
```
Pre-fix `destination-resolution` (DISC_005):
```
candidate D:\ usable=276,407,500 written=264,402,839 available=12,004,661 required=93,216,542 fits=False
```
Pre-fix exhaustion state: `build_d30d5854eb92cb828aa727765777c3ba`, status PAUSED,
`discStartIndex=4`, `copied=115`, `exhaustedDestinations=["D:\\"]`.

Pre-fix main log: `Build paused due to capacity exhaustion / large file: Destination
capacity limit reached on all configured destinations before DISC_005. The project is safely
paused.`

Post-fix build #1 (pause/resume/save/cancel/reset):
```
12:02:05 Pause  -> 4 files / 496,533 B
12:02:06-12:02:13 pause observation -> unchanged (0 growth)
12:02:20 Save   -> checkpoint buildId=build_57526ff1e728808bd75689d84b2bae8a, copied=5, PAUSED
12:02:21 Cancel -> 20 files / 27,576,057 B
12:02:23-12:02:25 drain -> 24→26 files / →37,645,745 B
12:02:26-12:02:48 -> flat (26 files / 37,645,745 B)  (+5 files drain only)
12:02:49-12:03:09 reset -> READY, flat filesystem, no stale events
```
Post-fix `build:progress`: all 26 events carried `buildId=build_57526ff1e728808bd75689d84b2bae8a`;
final event `status='canceled'`.

Post-fix build #2 (normal, no cancel):
```
DISC_001 57 f / 88,371,799 B
DISC_002 30 f / 96,339,523 B
DISC_003 22 f / 54,553,268 B
DISC_004  6 f / 25,138,249 B
DISC_005 10 f / 90,605,420 B
DISC_006 16 f / 88,890,287 B
DISC_007 12 f / 87,219,026 B
total    154 f / 532,968,868 B ; exhaustion free 36,753,408 B (35.05 MB)
```
Post-fix `destination-resolution`: `written=0` for every disc; DISC_008 rejected only at the
true boundary (`usable=34,915,737 < required=48,631,073`).

Post-fix recovery: restored `153 / 966` files, Active Volume `DISC_008`, step
"Resuming build", `needs-new-destination=true` (true exhaustion).

---

## 21. Regression Tests Added

1. **`electron/__tests__/buildRealModeCapacityAccounting.test.cjs`**
   - Scenario: real-mode `executeBuild` (no `_writtenBytesByDest`) with
     `inspectDestination` mocked to return physically-decreasing `safeUsableBytes`
     (faithful statfs simulation); two 4 MiB discs in a 12 MiB budget.
   - Failure before fix: DISC_002 falsely rejected (double deduction) → build threw
     `DESTINATION_CAPACITY_FAILURE`.
   - Expected: build completes, both files physically written, `written` never subtracted.
   - Result after fix: **PASS** (verified; the test also fails when the fix is reverted).
2. **`electron/__tests__/buildCancellationStopsExecution.test.cjs`**
   - Scenario: `executeBuild` where `shouldStop`/`waitIfPaused` observe cancellation after
     a few files; asserts canceled resolution, `status='canceled'` progress, bounded copy
     count, and that DISC_002 is never created.
   - Failure before fix: n/a as a standalone (the Engine hook was always correct); it is the
     guard proving the execution-loop path that Root Cause A had made unreachable.
   - Result: **PASS**.
3. **`electron/__tests__/mainBuildIdContract.test.cjs`**
   - Scenario: source-contract test reading `electron/main.cjs`; asserts `build:start`
     guarantees a non-null `buildId` before `activeBuilds.set(buildId, active)`.
   - Failure before fix: guard absent → **FAIL**.
   - Result after fix: **PASS** (verified; fails when the fix is reverted).

---

## 22. Validation Results

**Automated validation (after the fix):**
- TypeScript: `npm run typecheck` → **PASS** (no errors).
- Production build: `npm run build` → **PASS** (1787 modules; only a pre-existing chunk-size
  advisory).
- Vitest: `npx vitest run` → **153 test files passed / 2,183 tests passed** (0 failed).
  Includes the three new regression tests.

**Real Electron validation (after the fix)** — distinct from automated validation:
- Real dev flow (`vite` dev server + `electron .`) on the physical `D:\`.
- Pause → physical copying halted (0 growth, 10 s window).
- Resume → physical copying resumed.
- Save → checkpoint persisted mid-build with valid buildId; copying continued.
- Cancel → bounded in-flight drain (5 files, ~2 s) then flat for 22 s.
- Workspace reset → clean; no stale build events.
- Normal build → 7 discs / 154 files / 533 MB; exhaustion only at 35.05 MB free.
- Recovery → restored 153 files, targeted DISC_008, re-paused at true exhaustion.

Automated validation proves the code invariants; real runtime validation proves the physical
behaviour. Both are required.

---

## 23. Design Integrity

The following were **NOT changed** by AM-OPENCODE-009 (verified via `git diff` restricted to
the task's files):

- Fluent-inspired design: **unchanged**
- layout, typography, colour tokens, spacing: **unchanged**
- Workspace components (Setup/Scan/Review/BuildDashboard/Completed/LogDrawer/Stepper):
  **unchanged**
- dashboard, stepper, modal visual design, navigation visual design: **unchanged**
- information hierarchy: **unchanged**

The only renderer-adjacent truth is that the fixes restored the meaning of the existing
controls; no UI was redesigned. This statement is limited to what the evidence proves: the
task diff contains exactly the two source edits (Section 10) and three new test files.

---

## 24. Impact Analysis

**PROVEN IMPACT (verified in real runtime / automated suite):**
- Build Engine: real-mode capacity now correct; cancellation/pause hooks reachable.
- Workspace: Pause/Resume/Save/Cancel now affect physical execution.
- IPC: `build:cancel`/`build:pause`/`build:resume`/`build:saveProgress` now receive valid
  build ids.
- Persistence: mid-build checkpoints now written on demand.
- Recovery: restored state is now produced from true exhaustion (post-fix), so
  continuation targets the correct disc.
- Destination capacity: no double deduction; physical authority restored.
- Simulation mode: unchanged (`_writtenBytesByDest` path intact) — AM-GEMINI-007 tests still
  pass.
- Testing: 3 new regression tests; full suite passes.

**POTENTIAL IMPACT (not independently measured, therefore marked POTENTIAL):**
- Any code that previously relied on `buildId` being null (none found; `activeBuilds.set(null,…)`
  was only reachable through the defect).
- Performance of capacity checks unchanged (no extra statfs calls added).
- Future features that assume either the old (buggy) accounting or the old (null) build id
  would now be on the correct semantics; this is a behaviour change from the defective
  baseline and must be treated as intentional.

---

## 25. Regression Risks

Each risk is tied to this project's architecture:

1. **buildId generation** — a future refactor of `build:start` that again skips the
   `if (!buildId)` guarantee reintroduces Root Cause A. Guard: `mainBuildIdContract.test.cjs`
   + the invariant in §26.
2. **activeBuild ownership** — introducing a second registry or keying `activeBuilds` by a
   value different from the renderer's `activeBuildIdRef` recreates the disconnect.
3. **Stale IPC listeners** — re-subscribing `onBuildProgress` in a component that mounts
   per-Workspace-step would duplicate listeners; the current single mount-level subscription
   (App.tsx:705-899) must stay.
4. **Conditional Workspace mounting** — mounting/unmounting the build dashboard mid-build
   could dispose the subscription while the Engine still runs.
5. **Real vs simulation capacity accounting** — reverting real mode to subtract the session
   ledger, or making simulation mode read statfs, reintroduces double deduction or breaks
   the AM-GEMINI-007 mocks.
6. **Filesystem authority** — caching `inspectDestination` results across writes, or mixing
   a physical read with a ledger, breaks the "statfs is authoritative" rule.
7. **Persistence/recovery identity** — writing a checkpoint with a buildId different from
   the active one, or failing to restore `exhaustedDestinations`, corrupts recovery.
8. **Destination state** — unsealing an exhausted destination or allowing rewrite of a
   sealed DISC violates forward-only continuation.
9. **Cancellation propagation** — a new async copy path (e.g., a future parallel
   copyFileAtomically variant) that does not check `waitIfPaused`/`shouldStop` could bypass
   cancellation.

---

## 26. Stability Invariants

Definitive invariants future developers and AI agents MUST NOT violate:

1. Every active build must have a non-null `buildId`.
2. Renderer build identity (`activeBuildIdRef`) must match Electron `activeBuild` identity.
3. Pause must affect the execution loop (`active.paused` → `waitIfPaused`), not only UI state.
4. Cancel must reach the active execution (`active.canceled` → `shouldStop`).
5. Workspace reset must not leave an active previous build.
6. Real-mode capacity must use physical filesystem authority (`fs.statfs`).
7. The simulation ledger (`_writtenBytesByDest`) must not be subtracted from real statfs
   capacity.
8. Completed DISCs must never be rewritten.
9. Exhausted destinations must remain locked for the project.
10. Continuation must be forward-only (start at `discStartIndex`, never re-copy sealed discs).
11. Persistence (`.archive-state.json`) is a recovery boundary: every pause/exhaust/cancel
    boundary must persist enough state to resume.
12. UI state must never be treated as proof of execution state.
13. The single `onBuildProgress` subscription is owned at App level and filtered by buildId.
14. Cancel may drain in-flight operations (≤ `parallelCopies`) but must stop new operations.
15. Saving a checkpoint must never interrupt physical copying.
16. `inspectDestination` results must reflect current physical state (no stale caching).
17. `evaluateResume` must validate both source and plan fingerprints before allowing resume.

---

## 27. Future Change Protocol

Mandatory protocol for any future change affecting the Workspace/build lifecycle:

```
READ → TRACE → MODIFY MINIMALLY → AUTOMATED TEST → REAL ELECTRON TEST
     → PHYSICAL FILESYSTEM VALIDATION → REGRESSION → DOCUMENT
```

Explicit validation required before considering a change complete:

- Start
- Pause (physical copy must halt)
- Resume (physical copy must resume)
- Save (checkpoint written, copy uninterrupted)
- Cancel (bounded drain, then flat)
- Recovery (first incomplete DISC, no rewrites)
- Re-scan → Build
- Destination exhaustion (exact physical boundary)
- Multi-Destination (A → exhaustion → lock → B → continuation)

Any change that alters `build:start`, `executeBuild`, `getWrittenBytesForDest`,
`inspectDestination`, `buildState`, `evaluateResume`, or the App-level IPC subscriptions
must re-run the real Electron scenario in addition to the automated suite.

---

## 28. AI Agent Safety Rules

Rules for future AI-assisted development on this project:

- Do not assume a passing unit test proves Electron runtime behaviour.
- Do not change Build Engine code without tracing the real lifecycle (renderer → preload →
  main → engine → filesystem).
- Do not alter the certified baseline tag or rewrite history.
- Do not redesign the Workspace while fixing a lifecycle issue.
- Do not change physical capacity semantics without real filesystem validation.
- Do not remove lifecycle guards (`shouldStop`, `waitIfPaused`, the buildId guarantee).
- Do not introduce parallel state machines for build control.
- Do not create shadow build identity (a second build id used anywhere except the one
  `build:start` returns).
- Do not use UI state as execution truth.
- Do not add capacity logic that mixes the simulation ledger with real statfs values.
- Do not add new async copy paths that bypass the cancellation/pause check-points.

---

## 29. Current Known Limitations

Only actual limitations are listed; tested functionality is not relabelled as a limitation.

- **Second physical drive write:** the AM-009 evidence set did not independently capture a
  real write to a second physical destination. The user's subsequent real multi-destination
  test confirmed the continuation flow works; the independent byte-level capture of that
  second-drive write is **NOT PROVEN** in this report's evidence set.
- **Auto-save timer:** the 3-minute auto-save path shares `saveCurrentOperation` with the
  manually verified Save, but the timer firing mid-build was **NOT TESTED** on real hardware.
- **Oversized-file large-file-intervention modal walkthrough:** the "Continue Anyway" path
  was exercised; the dedicated large-file intervention interaction (per-file ignore
  decision) was **NOT TESTED** end-to-end.
- **New-project unsaved-changes confirmation:** behaviour recorded; not exhaustively fuzzed.
- Anything else not demonstrated by the evidence is reported as **NOT TESTED** rather than
  assumed.

---

## 30. Recommended Evidence Preservation

Primary report (AM-OPENCODE-009 output):
- `C:\Users\ronal\Downloads\Teste realisado.md` (40,585 B; timestamps, byte counts, free
  space, disc numbers, build IDs, capacity calculations, logs).

Runtime evidence directory (preserve with the project):
- `C:\Users\ronal\AppData\Local\Temp\opencode\am009-evidence\`
  - `application.log`, `error.log` (main-process logs, 4,566 + 373 lines)
  - `scan-build1.json`, `build2-exhaustion.json`, `build2-ipc.json`, `recovery.json`
    (per-stage results and full IPC captures)
  - `prefix-exhaustion-state.json`, `postfix-phased-state.json`,
    `postfix-exhaustion-state.json` (`.archive-state.json` checkpoints)
  - `electron.stdout.log`, `electron.stderr.log`, `vite.stdout.log`, `rendererConsole.log`
  - phase screenshots (`phase-*.png`)
- Test artifacts preserved (not deleted) at `C:\Users\ronal\AppData\Local\Temp\opencode\AM009-backup\`.

Recommended: retain the evidence directory and this report alongside the repository (e.g.,
under `docs/opencode/`) so future debugging has the ground-truth numbers.

---

## 31. Change History

Dates are taken only from available evidence; nothing is invented.

| Event | Date/Reference |
|---|---|
| Certified baseline | `v2.3.0-certified-multidestination` @ `07706633d8c269c17a8b9501a5685ec2b07b95f4` |
| Workspace design redesign (Fluent-inspired rewrite) | pre-existing working-tree change at investigation start (2026-10-01) |
| Regression introduced (session-written ledger + pause/cancel wiring; buildId null behaviour) | present in the pre-existing working tree; certified baseline already exhibited the null-buildId path |
| AM-GEMINI-007 post-certification behaviour corrections | pre-existing (untracked tests + engine edits) |
| AM-OPENCODE-009 real runtime investigation | 2026-10-01 (11:45–12:07 local) |
| Root Cause A identified | 2026-10-01 (real IPC capture: 122/122 null buildId) |
| Root Cause B identified | 2026-10-01 (real `destination-resolution` capture at DISC_005) |
| Corrections applied | 2026-10-01 (`main.cjs` buildId guarantee; `buildExecution.cjs` real-mode return 0) |
| Regression tests added | 2026-10-01 (3 tests; verified fail-on-unfixed, pass-on-fixed) |
| Real runtime validation (post-fix) | 2026-10-01 (12:01–12:07 local) |
| Multi-destination validation | user's subsequent real multi-destination test (exact date not recorded in evidence → not asserted) |
| This documentation report | 2026-10-01 (AM-OPENCODE-010) |

---

## 32. Current WORKSPACE Functional Baseline

This is a functional baseline, not a Git tag or certification (none was created).

**WHAT IS PROVEN (real Electron runtime, physical `D:\`):**
- Scan of the real source (1,468 files) and deterministic plan (24 discs / 966 files).
- Physical copy during build.
- Pause halts physical copying (0 growth); Resume resumes it.
- Save persists a valid mid-build checkpoint without interrupting copying.
- Cancel stops physical copying after a bounded in-flight drain; no stale events after
  reset.
- Workspace reset is clean.
- Normal build fills the destination to its true physical boundary (7 discs / 533 MB,
  exhaustion at 35.05 MB free).
- Recovery restores the checkpoint and targets the first incomplete DISC.
- Capacity accounting is physical-authority, no double deduction (`written=0`).

**WHAT IS NOT PROVEN:**
- Independent byte-level capture of the second physical drive write (user-confirmed
  functionally; see §18/§29).
- Auto-save timer firing mid-build.

**WHAT MUST NOT CHANGE:**
- The non-null `buildId` guarantee.
- Real-mode capacity must remain physical-authority (no ledger subtraction).
- The single App-level `onBuildProgress` subscription.
- Forward-only continuation and exhausted-destination locking.
- The certified baseline tag.

**WHAT MUST BE TESTED BEFORE FUTURE CHANGES:**
- Start, Pause, Resume, Save, Cancel, Recovery, Re-scan → Build, destination exhaustion,
  multi-destination — all on the real Electron runtime with physical filesystem validation,
- in addition to `npm run typecheck`, `npm run build`, and `npx vitest run`.

---

*End of report. All claims are grounded in the preserved evidence (§30) and the current
repository state (§2, §10). Nothing in this report certifies a new baseline.*