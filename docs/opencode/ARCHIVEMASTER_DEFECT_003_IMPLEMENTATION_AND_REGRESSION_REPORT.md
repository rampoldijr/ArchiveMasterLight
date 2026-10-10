# ArchiveMaster — DEFECT-003 — Implementation & Regression Report

**Directive:** `AM-DEFECT-003-IMPLEMENTATION-AND-REAL-GUI-REGRESSION-001`
**Date:** 2026-10-10
**Protected baseline:** `99f514321353922925b6623e63b709ec598bc157` (unchanged)
**Authoritative defect description:** `docs/opencode/ARCHIVEMASTER_DEFECT_003_GUI_RECOVERY_AND_TIME_DISCREPANCY_REPORT.md`

---

## 1. Executive summary

Both confirmed defects were implemented and validated.

- **DEFECT-003A — RESOLVED.** The exact user lifecycle (create → scan → start → cancel after
  physical writes → save → New Project → Open Project → **Resume Build** → completion) now
  succeeds **on the packaged application**, with the real engine resuming from the persisted
  ledger and completing with a clean, independently verified physical archive.
- **DEFECT-003B — RESOLVED.** The main-process `application.log` now renders each instant in the
  machine's actual local timezone with an explicit UTC offset (millisecond ISO-8601, e.g.
  `2026-10-10T14:27:19.862+01:00`); no fixed `+1h` correction and no historical rewriting.
  Deterministic timezone-controlled tests cover `+01:00`, `+00:00` (UTC and winter/GMT), a
  non-whole-hour `+05:45`, round-trip instant preservation, ordering, and legacy UTC parsing.

All targeted, regression, full-suite, static and build gates pass. No commit/tag/version
bump/signing/publication was performed.

---

## 2. Protected repository state / exact HEAD

- HEAD `99f514321353922925b6623e63b709ec598bc157`; branch `main`; version `2.5.1` (unchanged);
  0 staged. Tracked modified count **24** (baseline 21 + 3 files this task:
  `electron/timestamp.cjs`, `electron/loggingService.cjs`,
  `src/app/components/workspace/workspace.buildWorkflow.regression.test.ts`).
  Pre-existing modifications (incl. `src/app/App.tsx`, `src/app/projectSchema.ts`,
  `src/app/projectSchema.test.ts`) were preserved, not reverted.
- No commit, tag, push, reset, clean, stash, blanket formatting, version bump, signing or
  publication. `release/` and the installed production 2.5.0 app untouched.

## 3. Confirmed root causes

- **003A:** After reopening a saved interrupted project the renderer restores the checkpoint via
  `fs:buildStateProbe`, but a `useEffect` keyed on `lastScanId` immediately nulls `archivePlan`
  (`App.tsx` plan-sync effect) because `applyProjectData` resets `lastScanId` to `null` on load.
  The dashboard's Resume then invoked `resumeBuild()` → IPC `build:resume` on the empty
  in-memory `activeBuilds` map (`{ok:false}`, previously swallowed), and with no plan supplied the
  engine's `evaluateResume` rejected the resume (`No matching plan is available to verify the
  resume`). Net effect: UI reported “running” but the engine never resumed.
- **003B:** `electron/loggingService.cjs` wrote `new Date().toISOString()` (UTC `Z`) into
  `application.log`, displayed as-is → exactly the machine's UTC offset behind local
  (`+01:00` under BST).

## 4. Implemented changes (source / tests)

| File | Change | Reason |
|---|---|---|
| `electron/timestamp.cjs` | Added `tzOffsetString`, `formatLocalIsoTimestamp`, `formatLocalIsoSeconds` (centralized, offset derived from the instant — never hard-coded). | One testable local-rendering convention. |
| `electron/loggingService.cjs` | Log lines use `formatLocalIsoTimestamp`; in-memory `entry.timestamp` stays canonical UTC ISO. | Local display + unambiguous machine instants. |
| `src/app/App.tsx` | (a) plan-sync effect no longer nulls a restored authoritative plan (`lastBuildOutcome==="interrupted"`/build running/paused); (b) `openProject` interrupted-restore sets `buildPaused(true)` so **Resume Build** shows immediately; (c) `resumeBuild()` rewritten: live build → real IPC with explicit `{ok:false}` handling (no false “resumed”); restored project → validate `buildTargetStatus.isResumable` then route through the existing `startBuild`→`evaluateResume` engine with auto-continue; duplicate-click in-flight guard; actionable errors when not resumable; (d) Cancel dialog copy now states cancellation preserves the checkpoint and the saved project can be resumed later; (e) `addLog` records canonical `ts` (epoch ms) for new entries. | 003A root cause + contract + duplicate-prevention + backward-compatible log instants. |
| `src/app/projectSchema.ts` | `ProjectLogEntry.ts?: number` and normalize round-trip. | Persist canonical instants for new logs without rewriting legacy entries. |
| `src/app/components/workspace/workspace.buildWorkflow.regression.test.ts` | Pattern accepts `archiveMaster?.resumeBuild` or `archiveMaster!.resumeBuild`. | Intent-preserving update (Resume must still reach the engine IPC). |
| **new** `src/app/recoveryRouting.ts` | Pure `decideResumePath` / `interpretResumeResult`. | Testable routing/duplicate/`{ok:false}` logic. |
| **new** `src/app/recoveryRouting.test.ts` | 9 unit tests. | 003A targeted coverage. |
| **new** `electron/__tests__/defect003Timestamp.test.cjs` | 11 unit tests. | 003B targeted coverage. |
| **new** `scripts/e2e/suite-defect003-reopen-resume.cjs` | GUI E2E exact lifecycle (packaged-exe capable), independent SHA reconciliation. | Mandatory real-GUI regression. |

Reused (unchanged): `evaluateResume`/`buildIdentity.cjs`, `buildExecution.cjs`, persisted ledger,
DEFECT-001/002 repairs, destination safety and duplicate-prevention.

## 5. Tests executed against source

| Command | Result |
|---|---|
| `npx vitest run electron/__tests__/defect003Timestamp.test.cjs src/app/recoveryRouting.test.ts` | **20 passed** |
| Targeted recovery/persistence/workspace suites (buildResume, buildPersistence, defect002MidDiscResume, projectSaveReopenRecoveryRepair, diagnosticsObservability, destinationRolloverAndCompletionAuthority, workspace.buildWorkflow, workspace.recoveryPlanShape, newProjectReset, topMenuAndHelp, projectSchema, fileActionCommands) | **141 passed** (1 fixed assertion updated) |
| `npx vitest run` (full) | **195 files / 2475 tests passed** |
| `npm run typecheck` | exit 0 |
| `npm run build:web` | exit 0 |
| `npm run check:documentation` | ALL CHECKS PASSED |
| `npm run format:check` | pre-existing repo-wide failure (213 files, incl. baseline-unformatted `App.tsx`, `projectSchema.ts`, `loggingService.cjs`). New/edited files `electron/timestamp.cjs`, `src/app/recoveryRouting.ts`, `src/app/recoveryRouting.test.ts` are Prettier-clean. |

## 6. Tests executed against the packaged GUI

Packaged with the configured `electron-builder.config.mjs` (`--dir --x64`, `afterPack` pruned):
`ArchiveMaster.exe` SHA-256 `822128D44F99540184A186C0DCBFE3232AD3409200B0D9032104642C651DB891`,
`app.asar` SHA-256 `683816A1F6FD94FAE3A5A61CAD8580FD37D764F233390357BB067E68E38D826F`.

`AM_PACKAGED_EXE=<win-unpacked/ArchiveMaster.exe> node scripts/e2e/suite-defect003-reopen-resume.cjs`
→ **exit 0, all 17 assertions PASS** (2800-file fixture):

`plan-ready, scan-count(2800), project-saved, build-running, partial-progress, cancel-stops-copy
(stable 679, <2800), cancel-contract-text, cancel-checkpoint-preserved(669/2800),
reopen-restores-interrupted, continuation-advertised, resume-build-visible, resume-build-enabled,
resume-reaches-running, resume-advances, completes(completed), reconciliation, renderer-errors([])`

- **Before/after:** pre-cancel checkpoint `state.copied=669` (payload stabilised at 679 after
  async wind-down); after **Resume Build** the engine logged
  `Build resuming from state: … 677 files already copied … fresh buildId=build_f03f0c…`, advanced
  physically, and completed to `state.copied=2800`.
- **Independent reconciliation:** source 2800 / payload **2800**, per-file **SHA-256 2800/2800**,
  size mismatch 0, missing 0, unexpected 0, duplicate/ambiguous 0, `.part` 0; state `COMPLETED`
  copied 2800; report `success=true filesArchived=2800`, **`resumed=true`**.
- Renderer errors: none; no duplicate workers (in-flight guard exercised).
- Note: the earlier failing run (before the plan-preservation fix) is retained in the suite’s log
  history/audit; it recorded the exact DEFECT-003A signature (resume “running” but no advance).

## 7. Timestamp test results (offsets)

| Case | Zone (process.env.TZ) | Input instant | Rendered |
|---|---|---|---|
| BST +01:00 | Europe/London | 2026-10-10T06:15:12.773Z | `2026-10-10T07:15:12.773+01:00` |
| UTC | UTC | 2026-10-10T06:15:12.773Z | `2026-10-10T06:15:12.773+00:00` |
| Winter/GMT +00:00 | Europe/London | 2026-01-10T12:00:00.000Z | `2026-01-10T12:00:00.000+00:00` |
| Non-whole-hour | Asia/Kathmandu | 2026-10-10T06:15:12.773Z | `2026-10-10T12:00:12.773+05:45` |
| Round-trip | America/New_York | any | `Date.parse(rendered) === instant` |

Plus: millisecond precision, chronological ordering via canonical UTC, correct parse of legacy
`…Z` lines (instant preserved; only display differs), `tzOffsetString` pure cases
(`0→+00:00`, `60→+01:00`, `-330→-05:30`, `-840→-14:00`), and packaged-live evidence:
`application.log` lines use `+01:00` and **0 raw `Z]` lines** remain. No fixed `+1h`.

## 8. Evidence and report paths

- Report: `docs/opencode/ARCHIVEMASTER_DEFECT_003_IMPLEMENTATION_AND_REGRESSION_REPORT.md`
- Evidence: `docs/opencode/evidence 07/defect-003-implementation-and-regression/`
  (`gui/` screenshots 1–9, `gui/logs/application.log` + `suite.log`, `gui/filesystem/snap-*.json`
  + `reconciliation.json`, `artifacts/package-hashes.json`, `logs/vitest-full.log`,
  `logs/typecheck.log`, `evidence-manifest.json`).
- Prior evidence (`evidence 06/defect-003-…`, the original investigation) preserved unmodified.

## 9. What was and was not tested

**Tested:** DEFECT-003A exact lifecycle on the packaged app with independent SHA reconciliation;
DEFECT-003B deterministic offset rendering + packaged live log; full unit/Vitest suite; typecheck;
production build; documentation checks; pre-existing DEFECT-001/002/recovery suites (regression).

**Blocked / not tested:** the **NSIS-installed** application path — the unsigned NSIS installer
cannot be installed silently/isolately in this environment (SmartScreen/SecurityHealth; a
pre-existing production 2.5.0 install must not be overwritten). Gate **BLOCKED**; the
configured unpacked payload was validated instead (not claimed as an NSIS-installed pass).

## 10. Gate matrix

| Gate | Result |
|---|---|
| DEFECT-003A — exact GUI lifecycle on packaged app (resume→advance→complete) | **PASS** |
| DEFECT-003A — independent physical reconciliation (2800/2800 SHA) | **PASS** |
| DEFECT-003A — `{ok:false}`/invalid-checkpoint handling, no false “resumed” | **PASS** |
| DEFECT-003A — duplicate-resume prevention | **PASS** |
| DEFECT-003A — cancel preserves checkpoint + accurate contract text | **PASS** |
| DEFECT-003B — local rendering with explicit offset (deterministic tests) | **PASS** |
| DEFECT-003B — packaged `application.log` local + no fixed +1h | **PASS** |
| Regression — full Vitest (195 files / 2475 tests) | **PASS** |
| Static — typecheck / production build / documentation checks | **PASS** |
| Formatting — repo-wide `format:check` | **INCONCLUSIVE (pre-existing)** — baseline-unformatted files; new/edited files Prettier-clean |
| NSIS **installed** application test | **BLOCKED** (environment; unsigned installer) |

## 11. Verdicts

- **DEFECT-003A: RESOLVED** (packaged GUI lifecycle + physical reconciliation demonstrated).
- **DEFECT-003B: RESOLVED** (deterministic offsets + packaged live log demonstrated).
- **Technical validation:** PASS for the changes delivered. **Formal release approval:** NOT
  GRANTED (no authorization; version/tag/commit/sign/publish not performed).

**Next action (optional, out of scope):** pass `--config electron-builder.config.mjs` in
`build:desktop` for artifact parity, and re-run the NSIS installed-app smoke on a machine where
an unsigned installer can be isolated.