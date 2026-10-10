# ArchiveMaster — DEFECT-003 — GUI Recovery Failure + System Log Time Discrepancy — Investigation Report

**Directive:** `AM-DEFECT-003-REAL-GUI-RECOVERY-AND-TIMEZONE-INVESTIGATION-001`
**Date:** 2026-10-10
**Protected baseline:** `99f514321353922925b6623e63b709ec598bc157` (unchanged)
**Mode:** Investigation, reproduction and solution proposal. **No fixes implemented.**

---

## 1. Executive summary

Two independent tracks were investigated against the real, packaged ArchiveMaster application
(configured x64 `win-unpacked\ArchiveMaster.exe`, isolated `ARCHIVEMASTER_USER_DATA`, disposable
source/destination/project).

**Track A — GUI recovery failure: REPRODUCED (outcomes C + D).**
Following the exact user lifecycle — create project → scan (60-fixture; later 3,000-file fixture)
→ start build → partial writes → **Cancel Build** → save → **New Project** → **Open Project** —
the reopened project **does** restore the interrupted build (Build dashboard shows
`buildStatus=paused`, `lastBuildOutcome=interrupted`, drawer message
*“Interrupted operation detected (981 files written). Project continuation available.”*), and a
**Resume Build** control is reachable (via the Pause→Resume toggle), but clicking it is a
**no-op**: `buildStatus` stays `paused`, no files are written, and the persisted state is
unchanged. The workspace step navigation (`Setup / Scan / Review & Plan`) is forcibly disabled in
this state, so the only continuation path that provably works (Review → START BUILD →
`evaluateResume` → resume, `resumed=true`; demonstrated previously in the packaged 4,000-file
crash-recovery run of the consolidated release verification) is **unreachable** from the restored
Build screen.

Code-confirmed mechanism (independent of cancel vs crash): the dashboard’s Resume control calls
`resumeBuild()` → IPC `build:resume`, which only acts on the **in-memory** `activeBuilds` map
(`electron/main.cjs`); after a reopen the map is empty, `build:resume` returns `{ok:false}`, and
the renderer swallows the failure and only toggles `buildPaused`. A second, contract-level
inconsistency was confirmed: the Cancel dialog states *“the current build operation cannot be
continued later”*, yet after a cancel the persisted `.archive-state.json` still reports
`status:"PAUSED"` and the reopen advertises “continuation available”.

**Track B — one-hour log discrepancy: CONFIRMED (UTC written to main-process log).**
The on-disk `application.log` (main-process logging service) stores
`new Date().toISOString()` — **UTC** (`…T05:15:10Z`). At the same real moment the Windows local
time was `06:15` (`+01:00`, BST). The in-app System Logs drawer was verified to use **local** time
(`nowTime()` → `06:15:20`), so the one-hour gap appears specifically in the **main log file** (and
any surface derived from it), where UTC is shown without conversion. The offset equals the current
UTC offset (+01:00); under +02:00 conventions it would be two hours. Multiple timestamp
conventions coexist (see §8).

**No fix was implemented.** Neither issue is declared resolved — see §13 (next actions).

---

## 2. Protected repository state / exact HEAD

- HEAD: `99f514321353922925b6623e63b709ec598bc157` (unchanged, verified before and after).
- Branch `main`; version declaration `2.5.1` (unchanged); 0 staged; 21 tracked ` M`
  (pre-existing RC work, unchanged); untracked additions this task: only the DEFECT-003 evidence
  directory + this report. No commit/tag/push/version/sign/publish. `release/` untouched.
- Evidence dirs `evidence 01` … `evidence 06` all resolve; the chosen evidence path
  `evidence 06/defect-003-gui-recovery-and-time-discrepancy/` did not exist before and was created.

## 3. Reproduction procedure and environment

Configured packaged app (the actual distributed binary), Playwright Electron GUI automation, E2E
answers file (`%TEMP%\archivemaster-e2e\dialog-answers.json`) used only to script the native
Save/Open-project pickers.

1. New Project → name `My Archive - 10-10-2026`; source = `d3-src`
   (fixture: 12 dirs × 5 files, then rerun with 60 dirs × 50 files = 3,000 files, 1.5–3.5 KB each,
   deterministic content); destination = `d3-dest` (both disposable, isolated).
2. Clear analysis minimum-size field; SCAN SOURCE (plan `DISC_001`, "60 files" / "3,000 files").
3. Save project (scripted dialog → `d3-project\My Archive - 10-10-2026.archive`).
4. START BUILD; verified `data-build-status=running`; waited for partial progress.
5. **Cancel Build** (dashboard) → confirmation dialog **Cancel Build Archive?** → clicked **Cancel Build**.
6. File → Save Project; File → New Project; File → Open Project (original `.archive`).
7. Observed UI, button states, progress attrs, drawer logs, persisted `.archive-state.json`,
   physical destination inventory, at every step; then attempted every visible continuation control.

Environment: Windows 11 (host Arm64, x64 app), Node 24.18.0, Electron 33.2.1;
timezone read-only: local `2026-10-10 06:12` = UTC `05:12`, offset **+01:00** (BST).

## 4. Reproduction outcome and evidence

### Session (Match of user lifecycle)
| Step | Observed |
|---|---|
| Plan | `DISC_001` visible; "3,000 files" discovered (drawer + main log) |
| Build running | `data-build-status=running`; progress persisted |
| Partial (pre-cancel) | `.archive-state.json`: `status="PAUSED", paused=true, build=_071b…, copied=969, planTotal=3000`; dest payload 975 |
| After Cancel Build | same `PAUSED` build id, `copied=981`, dest payload 985; drawer `Build cancelled by user.`; main log `Build canceled: build_071b…` |
| After Save | `.archive` = 3,830 B; `lastBuildOutputPath` present, `schemaVersion 3`, `projectId` present |
| New Project | workspace reset; default suggested name |
| Open Project | drawer: `Project loaded: …archive` + `Interrupted operation detected (981 files written). Project continuation available.`; Build dashboard restored (`buildStatus=paused`, `lastBuildOutcome=interrupted`) |
| Resume attempt | Pause→Resume toggle reachable; clicking **Resume Build** → `buildStatus` **still** `paused`, drawer `Build resumed.`, **dest payload 985 → 985 (no write)**, state unchanged |
| Steps after reopen | `Setup=false`, `Scan=false`, `Review & Plan=false` (all disabled) — manual re-plan/continue path unreachable |
| Final | no report, state `PAUSED`/3000 incomplete, dest 985/3000; 0 page errors |

Evidence files: `evidence 06/defect-003-gui-recovery-and-time-discrepancy/`:
`repro-results.json`, `filesystem/snap-{pre-cancel,post-cancel,reopened,final}.json`,
`filesystem/ui-{r1-post-cancel,r2-reopened,r2-after-pause-toggle,r2-after-resume-click}.json`,
`filesystem/logs-{while-building,after-cancel,after-reopen,final}.txt`,
`logs/application.log` (main), `screenshots/r1-*.png`, `r2-*.png`, timestamps recorded in
`filesystem/time-reference.json` and `snap-*.atLocal/atUtc`.

Initial 60-file fixture run confirmed the same cancel/contract mechanics but the build completed
too quickly for a partial-cancel; the 3,000-file deterministic fixture was the definitive run.

## 5. Expected versus observed behaviour

- **Expected (per product docs/help: “open project, navigate to Recovery, click Resume Build”):**
  a functional continuation control on the restored Build screen that actually resumes processing.
- **Observed:** the restored Build screen offers at most a Pause→Resume toggle that only flips UI
  state and writes nothing; the working continuation (re-plan → START BUILD → `Continue Project`)
  exists but is unreachable because workspace steps are disabled in the restored state.
- **Contract conflict (cancel):** Cancel dialog says the build “cannot be continued later”, but
  the persisted state still reads `PAUSED` and the reopen advertises “continuation available”.

## 6. Root-cause analysis — confirmed facts vs hypotheses

**Track A — confirmed**
1. `build:resume` (main.cjs) only mutates the in-memory `activeBuilds` map; after any reopen it is
   empty → returns `{ok:false}` → renderer `resumeBuild()` swallows it (`App.tsx` 2407–2417) and
   only calls `setBuildPaused(false)`. The dashboard Resume is therefore structurally incapable of
   resuming a reopened, persisted build.
2. Reopen restoration (`openProject`) sets `lastBuildOutcome="interrupted"`,
   `buildStatus="paused"` and restores the plan, but does **not** set `buildPaused=true` (so the
   Resume banner is absent until the user toggles Pause once) and does not restore any active build
   handle.
3. Workspace step navigation (`Setup/Scan/Review & Plan`) is disabled while a build state exists
   (verified `isEnabled() = false`), blocking the only path that actually resumes
   (`startBuild` → `buildTargetStatus` → `evaluateResume` → resume).
4. Cancel does not persist a terminal status: `.archive-state.json` remains `PAUSED`/`paused:true`
   after cancel, so `buildStateProbe` classifies it as an interrupted, continuable build — while
   the Cancel dialog asserts it cannot be continued.

**Track A — hypotheses (need the implementation’s decision)**
- Whether a cancelled build is *intended* to be resumable. The dialog says no; the persisted state
  and reopen say yes. The product must pick one consistent contract.

**Track B — confirmed**
1. `electron/loggingService.cjs` writes `new Date().toISOString()` (UTC `Z`) into `application.log`;
   build-report `generatedAt`, `timestamp.cjs`, and main `logInfo/Log e2e` also use UTC ISO.
2. The in-app drawer uses renderer `nowTime()` (local `HH:MM:SS`). So the file is UTC; the drawer
   is local; the one-hour gap is the current `+01:00` UTC offset shown without conversion.
3. Mixed conventions: main log UTC-ISO; report UTC-ISO; state `updatedAt` epoch-ms + per-file
   `completedAt` UTC-ISO; persisted project `logs[]` local `HH:MM:SS` (no timezone). Sorting by
   epoch/ISO is safe; display and persisted-local-string ambiguity are not.

## 7. Recovery lifecycle and execution call-chain findings

- GUI: `WorkspaceBuildDashboard` (`buildPaused ? Resume : Pause`, lines 378–398) → `onResume` →
  `App.resumeBuild()` → IPC `build:resume(buildId)`.
- Main: `ipcMain.handle('build:resume')` only `activeBuilds.get(buildId)` — restart/empty → no-op.
- Reopened-restore probe: `openProject` → `buildStateProbe(dest)` →
  `fs:buildStateProbe` (main.cjs 2569) → returns `exists, plan, progress, completed=false` →
  renderer sets interrupted/paused + step "build" (App.tsx 1588–1614). No active build is created.
- Working continuation path (verified in prior packaged crash-recovery run, `resumed=true`):
  `startBuild` → `fs:buildTargetStatus` → “Continue Project” dialog → `build:start` (forceFresh
  false) → reads `.archive-state.json` → `evaluateResume` (buildIdentity.cjs: fingerprint +
  projectId + build identity) → resumes from `copied` ledger.
- Defect is therefore **not** in `evaluateResume`/`buildExecution` (these work when reached); it is
  in the reopened **UI/orchestration glue**: no active build handle, Resume routed to the wrong
  IPC, steps locked, and the interrupted/cancelled classification inconsistent with the contract.

## 8. Timestamp-generation, storage and display findings

| Surface | Source | Representation | Example (real event) |
|---|---|---|---|
| System clock (Windows) | OS | local +01:00 | `06:15:10` |
| UTC ref | — | `Z` | `05:15:10Z` |
| In-app drawer (System Logs) | `App.tsx nowTime()` (`getHours/getMinutes/getSeconds`) | local `HH:MM:SS` | `06:15:11 Build cancelled by user.` ✔ matches clock |
| On-disk `application.log` | `loggingService.cjs` `new Date().toISOString()` | **UTC ISO `Z`** | `[2026-10-10T05:15:12.773Z] Build canceled: build_…` ✖ −1:00 |
| Saved project `logs[]` | `App.tsx addLog`/`project.logs` | local `HH:MM:SS` (no TZ) | ambiguous on replay |
| Build report `generatedAt` | main `toISOString()` | UTC ISO | — |
| State `updatedAt` | `Date.now()` | epoch ms | `179160…` |
| State per-file `completedAt` / build-identity mtime | `timestamp.cjs` | UTC ISO | — |

**Difference driver:** the main-process log file persists UTC and is consumed/dispensed as-is; no
display conversion occurs. The offset observed (+01:00 = BST) reproduces the user’s
“exactly one hour behind”. Because the drawer is local, a user reading the drawer sees no gap —
the reported surface is the main log file (or anything exercising it). Under the current
timezone/DST (BST) the offset is +1 h; it is not a fixed hard-coded hour by design — it is the
UTC↔local delta of the machine.

This affects **display only** for the main log. Persisted `logs[]` local-time strings and the
absence of timezone markers are additional ordering/interpretation risks.

## 9. Test commands, exit codes, counts, results

- Reproduction driver: `node defect-003-repro.cjs` (Playwright Electron, packaged exe) — run to
  completion without exit-code failure; all harness assertions under investigation recorded to
  `repro-results.json`. 0 renderer page errors across the session.
- Source inspection (read-only): targeted reads of `App.tsx`, `WorkspaceBuildDashboard.tsx`,
  `electron/main.cjs`, `electron/buildIdentity.cjs`, `electron/buildExecution.cjs`,
  `electron/loggingService.cjs`, `electron/timestamp.cjs`.
- No repository test suites were re-run (no code changed; this is an audit). Existing evidence for
  DEFECT-001/002 and the 2455-test baseline is referenced, not re-executed.

## 10. Physical file reconciliation (execution did not complete)

No final report exists (build cancelled mid-way). Physical + state snapshots per step are in
`filesystem/snap-*.json` (pre-cancel payload 975, post-cancel 985, reopen 985, final 985; state
`copied` 969 → 981 → 981). No `.part` files were observed; no false `COMPLETED` occurred — the
defect is the absence of continuation, not data corruption.

## 11. Missing coverage and regression-test proposal

Existing automated coverage: `suite-m22-cancel` (cancel physically stops copy, in-session),
`suite-m22-recovery` (pause→save→close→reopen→resume via “Continue Project”, non-cancel),
`suite-m49e`/`m54` (cancel controls), `suiteC-resume` (engine resume). **None** executes the
exact lifecycle *cancel-after-partial → save → New Project → reopen → attempt GUI continuation
→ assert actual physical/ledger/report progress*.

Proposed deterministic GUI regression test (`scripts/e2e/suite-…-defect003-reopen-resume.cjs`)
and/or a vitest state-machine test:
1. Fixture ≥2,000 files (>1 KB each). Create → scan → save → build → cancel after physical writes.
2. Assert cancellation stops writes; capture `.archive-state.json` + drawer.
3. Save → New Project → Open Project.
4. Assert restore: plan/project identity restored; interrupted classification; **previously
   written files intact** (SHA compare against source).
5. Exercise the intended continuation control; assert **actual new writes** (dest count/SHA grow),
   and that already-completed files are not duplicated/overwritten.
6. Assert completion reaches ledger/report/state consistency (all files accounted for, 0 `.part`,
   no false COMPLETED), across a repeatable small run and, if safe, a representative larger run.
7. Also assert the classification decision: cancelled builds are EITHER terminal (no
   “continuation available”, state marked terminal) OR resumable (working Resume), never both.

## 12. Minimal, targeted solution proposals (NOT implemented)

**Track A — restore a working continuation on the reopened Build screen**
1. When `openProject`’s probe detects an interrupted build, restore a *resumable handle* for the
   dashboard: route the Resume action through the same engine continuation used by
   `startBuild` (`buildTargetStatus` → `evaluateResume` → resume from ledger) instead of the
   in-memory `build:resume`, OR set `buildPaused(true)` + create an active-build binding so the
   existing Resume control drives the real engine.
2. Enable workspace steps (at least `Review & Plan`) for a restored interrupted project so the
   verified re-plan → “Continue Project” path is reachable.
3. Make the cancelled-vs-interrupted contract consistent: persist a terminal status on cancel and
   have `buildStateProbe`/`openProject` classify it non-resumable (remove the misleading
   “continuation available” for cancelled builds), or — if cancellation is intended resumable —
   remove the dialog’s “cannot be continued later” wording and implement it as above. Choose one
   contract and encode it in unit + GUI tests.

**Track B — consistent time semantics**
1. Keep a single storage convention (epoch-ms or UTC ISO) for all events (already mostly true).
2. Convert to **local** at every user-facing render: the `application.log` writer (and any file
   reader/viewer) should format the stored instant with the local timezone (e.g., local ISO with
   offset, or `toLocaleString`); do not show raw UTC `Z` strings.
3. Store timezone markers on persisted surface strings (project `logs[]`) so replay is
   unambiguous. Never rewrite existing historical records during the transition.

## 13. Risks, dependencies, unresolved questions

- The reopen-continuation defect also affects non-cancel interruptions (crash/force-close):
  identical no-op `build:resume` path. Needs a decision on whether the Recovery UX is the Build
  dashboard or the Review→Continue flow; the report’s Phase-D packaged crash-recovery run follows
  the latter and passes.
- The “continuation available” wording is produced by `buildStateProbe` regardless of cancelled vs
  crashed provenance; a definitive answer requires the product owner’s cancellation contract.
- Timestamp: confirming which surface the user viewed (file vs drawer) would remove the last
  ambiguity, but the file is unambiguously UTC and reproduces the −1 h report.
- Implementation is out of scope for this audit; a follow-up implementation directive must
  re-validate with the regression tests above and the packaged GUI.
- No secrets or production data are present in the evidence (paths under a temp sandbox; the
  `d3-*` trees were disposable).

## 14. Gate matrix

| Gate | Result | Basis |
|---|---|---|
| A1 Reproduce user GUI recovery failure | **PASS (reproduced)** | §4/§6 |
| A2 App can actually continue after reopen | **FAIL (cannot)** | Resume no-op; steps locked; dest 985→985 |
| A3 Cancel contract consistency | **FAIL (contradictory)** | dialog “cannot continue” vs state `PAUSED` + “continuation available” |
| A4 Working engine continuation path | **PASS (exists, unreachable)** | Review→START→Continue (resumed=true) previously demonstrated |
| B1 One-hour timestamp discrepancy | **PASS (confirmed)** | file UTC vs local −1:00 (+01:00) |
| B2 Renderer drawer timestamp | **PASS (local, correct)** | §8 |
| B3 Automated coverage of exact lifecycle | **FAIL (missing)** | §11 |
| Repository/integrity constraints | **PASS** | HEAD `99f5143…` unchanged, version 2.5.1, release/ untouched, no commit/tag/push |

## 15. What was and was not tested

**Tested:** the exact GUI lifecycle on the real packaged app (3,000-file deterministic fixture);
cancel → save → New Project → Open Project → restore → every visible continuation control;
persisted state + physical inventory before/after; main log + drawer timestamps against local/UTC
references; relevant source call chains (read-only).

**Not tested:** implementation of any fix (out of scope); full re-run of the 2455-test baseline
(no code changed); cancellation of a genuinely multi-disc build at the disc boundary via this
exact flow (single-disc fixture used); the user’s original environment/log beyond the described
symptom.

## 16. Evidence and report paths

- Report: `docs/opencode/ARCHIVEMASTER_DEFECT_003_GUI_RECOVERY_AND_TIME_DISCREPANCY_REPORT.md`
- Evidence: `docs/opencode/evidence 06/defect-003-gui-recovery-and-time-discrepancy/`
  (30 files, SHA-256 manifest `evidence-manifest.json`) — results, UI/state snapshots,
  captured logs, screenshots, time reference, and the main `application.log`.
- Reproduction driver kept in the temp sandbox
  (`…/opencode/am-v260-final-containers/defect-003-repro.cjs`) for traceability.

**Next action for the implementation agent:** implement Track A proposals 1–3 with the §11
regression suite and re-validate on the packaged GUI; implement Track B’s local-time rendering
proposal; then re-run this repro (pressing Resume must physically advance the build and complete
correctly). Do not declare either issue resolved until that demonstration passes.