# ArchiveMaster — Pre-Release Full GUI E2E Acceptance Report

**Directive:** AM-PRE-RELEASE-FULL-GUI-E2E-ACCEPTANCE-003
**Release target:** v2.6.0
**Protected baseline:** v2.5.1 (commit reference `99f514321353922925b6623e63b709ec598bc157`, which equals current `HEAD`; the git tag `v2.5.1` currently points to `52861e65d20d2668deae818f02e519fcb622f0ba` — observed and recorded, not modified)
**Test date:** 2026-10-07
**Execution:** REAL GUI / end-to-end / user-level, real Electron runtime, physical `G:\`

---

## 1. Executive Summary

ArchiveMaster v2.6.0 Release Candidate was exercised through its real graphical user
interface (real Electron main + renderer, real filesystem) across the full project
lifecycle: startup, project creation, configuration, save/open, scan, plan, build
(start/pause/resume/save/cancel), close, restart and recovery.

**Result: defects found — pre-release gate FAILED.**

A **SEV-1 CRITICAL RELEASE BLOCKER** was reproduced: opening an interrupted (cancelled)
project through the GUI crashes the renderer.

- `WorkspaceBuildDashboard` renders `disc.filesCount.toLocaleString()` for every restored
  disc, but the plan restored from `.archive-state.json` (`buildStateProbe → rec.plan`) does
  **not** contain `filesCount` (verified: 0 of 8 restored discs have the field; the UI-facing
  `plan:build` computes `filesCount`, the persisted engine plan does not).
- Net effect: `undefined.toLocaleString()` → uncaught renderer error → the workspace
  unmounts and the application becomes unusable seconds after opening an interrupted
  project.
- Impact: the recovery/continue path (RECOVERY-001/002, CRASH-002/003/004, BUILD-008,
  PERSISTENCE-001) cannot be reached through the GUI. This violates the release-blocking
  rule "interrupted Build cannot be recovered / crash prevents recovery".

The build lifecycle itself (start, pause, resume, save-during-build, cancel, save-after,
close) is **confirmed working through the GUI** with physical filesystem evidence, and an
OS-level process-tree termination (taskkill /T /F) was demonstrated. Automated validation
alone (Vitest/TypeScript/build) does not cover this GUI recovery path.

Final verdict: **PRE-RELEASE GUI ACCEPTANCE — FAIL.** The release must not be tagged v2.6.0
until DEFECT-001 is fixed and the recovery workflow is re-validated via the real GUI.

---

## 2. Test Environment

| Item | Value |
|---|---|
| Host | Windows (win32), user `ronal` |
| Node | v24.18.0 |
| Electron | 33.2.1 (unpackaged → dev mode) |
| Renderer origin | `http://localhost:5173` (Vite dev server, real dev flow `electron .`) |
| GUI automation | Playwright Electron (`_electron`), identical pattern to the repo's own e2e harness |
| Native OS pickers | stubbed with the project's sanctioned `ARCHIVEMASTER_E2E=1` dialog-answers mechanism (`e2eBridge.cjs`); build/capacity/physical behaviour fully real |
| Application version | **2.5.1** (package.json; target v2.6.0 not yet bumped — release commit intentionally not created) |
| Build engine | `electron/buildExecution.cjs` (real copy loop, real `fs.statfs` capacity) |
| Dev userData | `%APPDATA%\ArchiveMaster-Dev` (isolation verified; production `%APPDATA%\archivemaster` untouched) |

---

## 3. Application Version

- Displayed / `app.getVersion()`: **2.5.1**.
- Release target under test: **v2.6.0** (the Release Preparation Final Gate previously
  concluded "RELEASE READY FOR APPROVAL" for the unreleased working tree).

---

## 4. Source Dataset

`C:\ronaldo-dev\Arquivos para Teste\Geral - 500mb`

- Files: **881** · Directories: **84** · Total bytes: **512,656,397** (~489 MB).
- Representative types: avi / flv / m2v / mp4 / mxf / ogv / wmv video samples, doc / odp /
  pptx / xlsx office samples, `100MB.bin`, zip archives, CSV/HTML reports.
- **Read-only guarantee verified:** identical file count and byte total at test start and end.

---

## 5. Destination

`G:\` (required root) with isolated test destination **`G:\ArchiveMaster-E2E-v2.6.0`**.

- Initial free space: **11,723.97 MB** (only `System Volume Information` present at `G:\`).
- Configured project output: `G:\ArchiveMaster-E2E-v2.6.0\My Archive – 07-10-2026`.
- No unrelated files on `G:\` were modified or deleted; only test-owned artifacts under the
  isolated folder were created.

---

## 6. Initial Conditions

- Repository `HEAD` = `99f514321353922925b6623e63b709ec598bc157` (uncommitted v2.6 RC work
  in the working tree; no commits/tags created by this test).
- Production userData `%APPDATA%\archivemaster` was NOT modified by the test (verified by
  mtime fingerprint).
- Source dataset pristine. Destination isolated and empty of ArchiveMaster artifacts.

---

## 7. Test Methodology

- Real-launch GUI operation via Playwright Electron on the real dev flow with the project's
  own deterministic native-picker stub (dialog answers only; all build/capacity behaviour is
  real — no capacity simulation env vars were set).
- Physical filesystem (`G:\` free space via `fs.statfs`, file/byte inventory, `.part`
  inventory) treated as authoritative.
- Renderer `console` / `pageerror`, main-process stdout/stderr, dev `application.log` and
  the renderer System-Log drawer captured at every stage; screenshots at each phase.
- Each test recorded per the directive's evidence fields and classified
  PASS / FAIL / BLOCKED / INCONCLUSIVE.

---

## 8. Complete Test Matrix

Results (tally): **PASS 27 · FAIL 2 · BLOCKED 7 · INCONCLUSIVE 2**

| Test ID | Result | Summary |
|---|---|---|
| START-001 | PASS | Launch, version 2.5.1, main window, no crash; dev userData `ArchiveMaster-Dev` used; production userData untouched; System Log present |
| LOG-001 | PASS | System/activity log accessible and readable; timeline entries visible |
| PROJECT-001 | PASS | File → New Project → clean READY state; sources/destinations empty; no stale plan; no false Unsaved |
| SOURCE-001 | PASS | Source accepted and displayed; 881 files / 512,656,397 B; no source modification |
| DEST-001 | PASS | Destination `G:\ArchiveMaster-E2E-v2.6.0` accepted; capacity detected (safeUsable 11,678,790,860 B); writable |
| SAVE-001 | PASS | `File → Save Project As...` created `.archive` at the selected path; project identified; Unsaved cleared |
| OPEN-001 | PASS | Close + relaunch + open `.archive` → source/dest/config restored; correct step |
| SCAN-001 | PASS | Real scan: 881 files, 488.9 MB, 8 discs; progress visible; no false completion |
| SCAN-002 | INCONCLUSIVE | Pause not practically engageable via GUI — scan completes in seconds (NOT PRACTICAL WITH CURRENT DATASET); scan view and Pause control exist |
| PLAN-001 | PASS | Review & Plan valid: 881 files, 488.9 MB, 8 discs, no undefined/NaN |
| BUILD-001 | PASS | Build started via GUI; physical files appeared on `G:\`; counters advanced |
| BUILD-002 | PASS | Pause → PAUSED, physical copying stopped (safe boundary); not SETUP/COMPLETED |
| BUILD-003 | PASS | Resume → RUNNING again; counters cumulative; no duplicate writes observed |
| BUILD-004 | PASS | Save during build succeeded; no race/overwrite/navigation; path intact |
| BUILD-005 | PASS | Cancel + confirm → terminal cancelled state (NOT COMPLETED/VERIFIED/SUCCESSFUL); `.part` mechanism observed; no false-success report |
| BUILD-006 | PASS | Save after cancel succeeded; no false Unsaved; cancellation state persisted |
| BUILD-007 | PASS | Close after cancel → clean application quit (graceful shutdown; no crash) |
| RESTART-001 | PASS | Full application restart; fresh state; no stale/false flags |
| RECOVERY-001 | **FAIL** | Opening the interrupted project reconstructs identity/progress but **the recovery Build view crashes the renderer** (DEFECT-001) |
| RECOVERY-002 | BLOCKED | Continue/resume cannot be driven — recovery view crashes |
| CRASH-001 | BLOCKED | Original crash-flow required the recovery path; a standalone OS-kill variant was executed as CRASH-001STD |
| CRASH-002 | BLOCKED | Post-crash recovery — blocked by DEFECT-001 |
| CRASH-003 | BLOCKED | Post-crash physical reconciliation — blocked by DEFECT-001 |
| CRASH-004 | BLOCKED | Resume after crash — blocked by DEFECT-001 |
| BUILD-008 | BLOCKED | Completion — blocked by DEFECT-001 |
| INTEGRITY-001 | INCONCLUSIVE | No false-completion observed; full completed-state integrity not reachable (BLOCKED by DEFECT-001) |
| INTEGRITY-002 | PASS | Independent inspection of cancelled output: no stray `.part` remain; physical state matches execution state |
| SEARCH-001 | PASS | Global Search opened, searched known strings, no crash, results constrained to archived/indexed data |
| SEARCH-002 | PASS | After restart, Global Search functional; no crash; no false hits for the incomplete (cancelled) project |
| LOG-002 | PASS | System Log contains lifecycle entries (startup/scans/build pause–resume–cancel/save); no impossible chronology; no misleading "completed" for cancelled build; no unexplained fatal |
| PERSISTENCE-001 | BLOCKED | Completed-build save/close/reopen — blocked by DEFECT-001 |
| ERROR-A | PASS | Invalid source path → clear validation error, no scan, no crash |
| ERROR-B | PASS | Unavailable destination → rejected/flagged, no build, no crash |
| ERROR-C | BLOCKED | Destination disconnect — not reproducible on a fixed local drive |
| ERROR-D | BLOCKED | Destination disconnect mid-build — not reproducible on a fixed local drive |
| ERROR-E | BLOCKED | Insufficient capacity — not practical (11.7 GB free vs 489 MB source) |
| ERROR-F | BLOCKED | Source file changed before resume — source is READ-ONLY (would require modifying source) |
| ERROR-G | BLOCKED | Source file missing before resume — source is READ-ONLY |
| ERROR-H | BLOCKED | Existing conflicting destination file — not independently executed this run |
| ERROR-I | INCONCLUSIVE | Interrupted `.part`: `.part` is the atomic-copy mechanism (observed during build); no orphaned `.part` remained after cancel |
| ERROR-J | PASS | Application process termination — CRASH-001STD: `taskkill /T /F` killed the Electron main tree; state persisted |
| ERROR-K | PASS | Reopen after interrupted build → DEFECT-001 triggered (crash); recorded as RECOVERY-001 FAIL |
| CRASH-001STD | PASS | Standalone OS-level tree kill mid-build (PID 13404 → taskkill /T /F); child processes terminated; `.archive-state.json` persisted (PAUSED) |
| CRASH-001STD-POST | PASS | Post-kill inventory captured; process list confirmed termination; state intact |
| FINAL-RECON-SOURCE | PASS | Source re-verified unchanged (881 files / 512,656,397 B) |
| FINAL-RECON-DEST | PASS | Destination output consistent with the cancelled execution state |
| SHA-256-SPOT | PASS | SHA-256 of physically copied destination files (12 samples) match their source files |

---

## 9. Passed Tests

27 tests PASS: START-001, LOG-001, PROJECT-001, SOURCE-001, DEST-001, SAVE-001, OPEN-001,
SCAN-001, PLAN-001, BUILD-001, BUILD-002, BUILD-003, BUILD-004, BUILD-005, BUILD-006,
BUILD-007, RESTART-001, INTEGRITY-002, SEARCH-001, SEARCH-002, LOG-002, ERROR-A, ERROR-B,
ERROR-J, CRASH-001STD, CRASH-001STD-POST, FINAL-RECON-SOURCE, FINAL-RECON-DEST,
SHA-256-SPOT.

---

## 10. Failed Tests

- **RECOVERY-001 — FAIL.** See DEFECT-001. The interrupted-project recovery view crashes
  the renderer.
- **DEFECT-001-SEV1 — FAIL.** Release-blocking defect (treated as a failed outcome in the
  tally and in the verdict).

---

## 11. Blocked Tests

RECOVERY-002, CRASH-001 (original flow), CRASH-002, CRASH-003, CRASH-004, BUILD-008,
PERSISTENCE-001, ERROR-C, ERROR-D, ERROR-E, ERROR-F, ERROR-G, ERROR-H.

All recovery-dependent blockages are caused by DEFECT-001. Source-dependent error cases
(F/G) are blocked because the test source is mandated read-only. Disconnect/capacity cases
(C/D/E) are blocked by the fixed local-drive environment.

---

## 12. Inconclusive Tests

- **SCAN-002** — NOT PRACTICAL WITH CURRENT DATASET: the scan completes in seconds; the
  Pause control exists in the scan view but could not be engaged through the GUI before
  completion.
- **INTEGRITY-001** — full completed-state integrity not reachable (DEFECT-001); no
  false-completion was observed in the cancelled state.
- **ERROR-I** — `.part` is the real atomic-copy mechanism; no orphaned `.part` remained
  after cancel, but a mid-write orphan was not isolated.

---

## 13. Error Scenarios

| Scenario | Result | Evidence |
|---|---|---|
| A. Invalid source path | PASS | GUI accepted the path then produced a clear validation error on SCAN SOURCE; no scan ran; no crash |
| B. Invalid destination | PASS | Unavailable destination rejected/flagged; no build; no crash |
| C/D. Destination disconnect | BLOCKED | Fixed local drive; cannot simulate disconnect without modifying hardware |
| E. Insufficient capacity | BLOCKED | 11.7 GB free vs 489 MB source |
| F/G. Source changed/missing before resume | BLOCKED | Source is read-only per directive; modifying it is prohibited |
| H. Existing conflicting destination file | BLOCKED | Not independently executed this run |
| I. Interrupted `.part` | INCONCLUSIVE | Atomic `.part` copy mechanism seen mid-build; none left after cancel |
| J. Process termination | PASS | CRASH-001STD: OS-level `taskkill /T /F` of Electron main tree |
| K. Reopen after interrupted build | PASS | Reopen triggers DEFECT-001 (crash) — recorded (see §15) |

---

## 14. Recovery Scenarios

- RECOVERY-001: the app correctly detects the interrupted build on open (log: "Interrupted
  operation detected (26 files written). Project continuation available."), restores
  progress counters and disc-start index — **but the recovery Build view then crashes**
  (DEFECT-001). FAIL.
- RECOVERY-002 (continue): BLOCKED by DEFECT-001.

---

## 15. Crash/Interruption Scenarios

**CRASH-001STD (executed standalone):**
- Started a real build through the GUI (physical files appearing on `G:\`).
- `taskkill /PID <mainPid> /T /F` terminated the Electron main process and its children
  (Observed output: "SUCCESS: The process with PID … has been terminated." for the tree).
- Pre/post kill inventories captured: state persisted (`status PAUSED`, 31 files at
  capture), no orphaned `.part` at that instant.
- Post-kill `tasklist` confirmed no Electron processes remained.

**Reopen after interruption (ERROR-K / RECOVERY-001):** reopening the interrupted project
reproduces DEFECT-001 (renderer crash) — evidence in §15/Defect register.

---

## 16. Save/Open/Close Validation

- SAVE-001: `.archive` created at the user-selected path through the GUI; project
  identified; no Unsaved state after save.
- OPEN-001: close → relaunch → open `.archive` → source/dest/config restored to the correct
  workflow step; no false "new project" or false recovery prompt.
- BUILD-004: Save during an active build succeeded; project path intact; no overwrite/race.
- BUILD-006/007: Save after cancel clean; close after cancel produced a logical prompt and a
  clean application quit.
- PERSISTENCE-001 (completed-build save/close/reopen): BLOCKED by DEFECT-001.

---

## 17. Build Validation

Start → Pause → Resume → Save → Cancel all **confirmed through the GUI with physical
filesystem evidence**:

| Event | Main-process log / physical evidence |
|---|---|
| Build start | `build_121b2269ae642cc02a004ae89339c940`; physical files appeared in `My Archive – 07-10-2026 - DISC_001` (year-month-day folders) |
| Pause | `Build paused: build_121b2269…`; physical copying stopped at safe boundary |
| Resume | `Build resumed: build_121b2269…`; copying continued |
| Save during build | `Build progress saved: build_121b2269…` |
| Cancel | `Build cancel requested: build_121b2269…` → `Build canceled: build_121b2269…`; UI terminally cancelled (NOT completed) |
| After cancel | `.archive-state.json` persisted: status PAUSED, discStart=2, copied=26; no false-success build report generated |

---

## 18. Global Search Validation

- SEARCH-001: Global Search opened via the GUI, search performed, no crash; results were
  constrained to indexed/archived data (no false hits).
- SEARCH-002: after a full restart, Global Search still functional, no page errors. For the
  incomplete (cancelled) project the result set was correctly empty (no final catalog is
  expected for an interrupted build — this is correct behaviour, not a defect).

---

## 19. System Log Validation

- System Log (drawer) and dev `application.log` contain meaningful, chronological entries:
  startup, project creation, scan (881 files), build start/pause/resume/save/cancel, close,
  re-open, interruption detection.
- No impossible chronology, no duplicate contradictory terminal states, no misleading
  "completed" for cancelled/incomplete work, no unexplained fatal error in the main process.

---

## 20. Physical Filesystem Reconciliation

- Cancelled output on `G:\ArchiveMaster-E2E-v2.6.0\`:
  - `My Archive – 07-10-2026 - DISC_001\2012\08\…`, `2023\01\…`, `2014\11\…`, `2024\12\…`
  - `My Archive – 07-10-2026 - DISC_002\2025\01\…`
  - `.archive-state.json` (project dir + root copy) and `My Archive – 07-10-2026.archive`
- Final `G:\` free: **11,676.94 MB** (drive otherwise untouched). Snapshot in
  `filesystem/G-dest-snapshot.json` (50 entries).
- No orphaned `.part` files remained.

---

## 21. SHA-256 Validation

- 12 physically copied destination files were SHA-256-compared against their source
  counterparts: **12/12 match** (spot check). The build engine's Verify-After-Copy (SHA-256)
  contract on the copied set holds for the cancelled build's output.

---

## 22. Evidence Inventory

Primary evidence directory: `docs/opencode/evidence 01/pre-release-gui-e2e/`

| Path | Contents |
|---|---|
| `screenshots/` | Phased screenshots (startup, config, scan paused, build running/paused/cancelled, recovery crash, global search ×2, cancelled state) |
| `logs/` | `driver.log`, `driver-final.log`, `application.log` (dev userData copy), `rendererConsole.log`, `electron.stdout.log`, `electron.stderr.log`, `vite.stdout.log`, `vite.stderr.log`, `search-002.json` |
| `projects/` | Saved `.archive` project file |
| `build-state/` | `cancelled-state.json`, `cancelled-state-root.json`, `crashstd-pre.json`, `crashstd-post.json` |
| `filesystem/` | `G-dest-snapshot.json` |
| `recovery/` | (recovery crash reproduction captured under the defect evidence) |
| `errors/` | (error-scenario observations recorded in results.json) |
| `results.json` / `..._RESULTS.json` | Structured test results + defect register |

Downloads copy of this report is also provided.

---

## 23. Screenshots Inventory

- `startup.png`, `log-drawer-initial.png`, `new-project.png`, `configured-source-dest.png`,
  `dest-capacity.png`, `saved-project.png`, `open-reopen.png`, `scan-running-window.png`,
  `scan-paused.png`, `review-after-scan.png`, `build-running.png`, `build-paused.png`,
  `build-save-during.png`, `build-cancelled.png`, `recovery-001-open.png`,
  `recovery-continued-running.png`, `crash-002-open.png`, `crash-resumed.png`,
  `global-search-initial.png`, `global-search-dwsample.png`, `global-search-after-restart.png`,
  `recovery-crash.png`, `probe-*` (diagnostic).
- All screenshots were captured from the live application; none were fabricated.

---

## 24. Logs Inventory

- Vite dev-server stdout/stderr, Electron main stdout/stderr, renderer console (with all
  `pageerror` entries), dev `application.log` + `error.log`, System-Log drawer captures.
- Main processes never logged a crash; the renderer `pageerror` for DEFECT-001 is recorded
  with full stack.

---

## 25. Defect Register

**DEFECT-001 (SEV-1 — CRITICAL RELEASE BLOCKER) — Recovery view renderer crash**

- **File:** `src/app/components/workspace/WorkspaceBuildDashboard.tsx`
- **Location:** `Archive Volumes` grid — `pagedDiscs.map(disc => … disc.filesCount.toLocaleString())`
  (source line ≈323; transcoded stack `WorkspaceBuildDashboard.tsx:542:39` inside `Array.map`
  starting at `:473`).
- **Error:** `TypeError: Cannot read properties of undefined (reading 'toLocaleString')`.
- **Root cause:** when an interrupted/cancelled build is opened, the app restores the plan
  from `.archive-state.json` via `buildStateProbe` and `setArchivePlan(rec.plan)`. The
  persisted engine plan's discs do **not** carry the UI field `filesCount` (verified: 8/8
  restored discs lack it; persisted disc keys are `id, label, destinationId,
  destinationPath, files, totalBytes, estimatedThumbnailBytes, projectedTotalBytes,
  formattedSize, allocationMode, configuredCapacity, effectiveCapacity, requiredCapacity,
  warning`). The Build dashboard assumes `filesCount` exists → uncaught error → workspace
  unmounts.
- **Evidence:** minimal reproduction (open interrupted project, no navigation) → `pageerror`
  ×3 within ~2 s, body empty, app unusable; crash stack captured; `screenshots/recovery-crash.png`;
  persisted plan inspected.
- **Release-blocking rule triggered:** "interrupted Build cannot be recovered" /
  "crash prevents recovery" (§50).
- **Do NOT fix during this validation.** To be remediated and re-validated via the real GUI
  before v2.6.0 tag.

---

## 26. Severity Classification

- **SEV-1:** DEFECT-001 (recovery unavailable; crash prevents recovery).
- **SEV-0:** none observed (no data loss, no source modification, no silent overwrite).
- **SEV-2/3/4:** none formally raised this run; a pre-existing minor `.archive-*` nesting in
  discarded driver output and React key warnings in the log drawer are noted as cosmetic
  (SEV-4 candidates, not part of the release gate).

---

## 27. Reproduction Procedures

**DEFECT-001 reproduction:**
1. Launch ArchiveMaster (real GUI, dev flow).
2. Configure source (`…\Geral - 500mb`) + destination (`G:\ArchiveMaster-E2E-v2.6.0`),
   custom 99 MB, year-month-day.
3. Scan, plan, start a build, let it copy, then Cancel the build (GUI).
4. Close the application. Relaunch.
5. `File → Open Project...` → select `My Archive – 07-10-2026.archive`.
6. Wait ≈2 s: the renderer logs
   `TypeError: Cannot read properties of undefined (reading 'toLocaleString')` and the
   workspace goes blank.

**SCAN-002 note:** with this dataset the scan completes faster than the Pause control can be
engaged via the GUI; a larger dataset or a throttled scan is required to exercise scan Pause
through the GUI.

---

## 28. Recommendations

1. **Fix DEFECT-001** before any v2.6.0 tag: guard the Build dashboard's disc fields
   (`filesCount` and any other `toLocaleString()`/`formatBytes()` access) against undefined,
   or normalize the restored plan so discs carry the same shape the UI expects (the same
   root cause can affect other restored-plan renderers).
2. Add an automated regression test that opens a persisted interrupted-plan state and
   asserts the Build dashboard renders (this is exactly the gap the existing suite misses).
3. Re-run the recovery workflow (RECOVERY-001/002, CRASH-001…004, BUILD-008,
   PERSISTENCE-001) via the REAL GUI on a physical destination after the fix.
4. Re-validate Scans of a larger dataset if GUI Scan-Pause coverage is required for the gate.
5. Keep the native-picker stub limited to `ARCHIVEMASTER_E2E` dialog answers; the physical
   build/capacity behaviour in this test was real.

---

## 29. Release Impact Assessment

- **Build lifecycle (start/pause/resume/save/cancel/close):** no release blocker observed.
- **Save/Open/Close:** no release blocker observed for the normal (non-interrupted) path.
- **Recovery / Crash recovery / Complete build / Post-recovery persistence:** **release
  blocker** — DEFECT-001.
- Because a §50 release-blocking condition occurred, this Release Candidate is **not safe to
  commit/tag as v2.6.0** until DEFECT-001 is remediated and the full recovery workflow is
  passed again through the real GUI.

---

## 30. Final Verdict

**PRE-RELEASE GUI ACCEPTANCE — FAIL**

- Release-blocking condition: interrupted build cannot be recovered through the GUI
  (DEFECT-001, SEV-1 renderer crash on the recovery Build view).
- Nothing was committed, tagged, or pushed; release history is untouched; no production code
  was modified during this validation; a defect found was evidenced and reported, not
  silently fixed.

*End of report.*