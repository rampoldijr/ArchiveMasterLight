# ArchiveMaster — DEFECT-002 Mid-Disc Resume & False-Completion Repair Report

**Directive:** AM-DEFECT-002-MID-DISC-RESUME-REPAIR-001
**Protected baseline:** v2.5.1 @ `99f514321353922925b6623e63b709ec598bc157`
**Date:** 2026-10-09
**Scope:** SEV-1 release blocker — persisted/recovery semantics for builds interrupted mid-disc.

---

## 1. Confirmed Root Cause (with source references)

Two interacting defects produced the observed failure (build cancelled mid-DISC_002
reported COMPLETED while 32 planned files were missing):

### 1a. Resume kept a stale persisted counter over physical truth
`electron/buildExecution.cjs`, resume block (`~:266`):
- The engine reconstructs a per-file ledger from the **physical destination**
  (`recoveryEngine.reconstructExecutionState`), then calculates the first disc with any
  unverified work (`recoveryEngine.generateDeltaPlan`) → `delta.discStartIndex`.
- The pre-repair line `stateDiscStart = Math.max(stateDiscStart, delta.discStartIndex)`
  let the **persisted** `discStartIndex` (which had been advanced past a partially-copied
  disc by defect 1b) override the authoritative physical-truth value, sealing the partial
  disc and never processing its remaining files.

### 1b. A cancelled/interrupted disc pool still advanced the disc counter and sealed the disc
`electron/buildExecution.cjs`, disc loop after `runPool` (`~:1178-1180`):
- `writtenDiscCount = Math.max(writtenDiscCount, i + 1)` ran unconditionally, even when the
  copy pool was stopped mid-disc (cancel/stop). The interrupted disc was therefore persisted
  as complete (`discStartIndex = i+1`) and skipped on the next resume.

### 1c. Persisted status used only a disc counter, not the per-file ledger
`electron/buildExecution.cjs`, `writeState` (`~:411-412`):
- `status = writtenDiscCount >= plan.discs.length ? 'COMPLETED' : 'PAUSED'` reported
  COMPLETED purely on how many discs were reached, ignoring missing/errored/ignored files.

### Contract observed for `discStartIndex`
- `discStartIndex` is persisted as `writtenDiscCount` (the count of fully finalized discs).
- Its correct meaning is the **index of the first disc that is not fully archived** — i.e.
  a partially copied disc MUST be re-entered on resume. Defects 1a/1b violated this.

### The failed-run evidence (prior independent revalidation)
- 881 planned files; 849 physically present and SHA-verified; **32 absent** (DISC_002
  `2025/01/01/IMG_*`); persisted status `COMPLETED`; report `filesCopied=849/881 errors=0`.

---

## 2. Before / After State-Transition Examples

**Before (buggy):**
```
CANCEL during DISC_002 (14/46 copied)
  → writtenDiscCount = 2 (sealed DISC_002)
  → state.discStartIndex = 2, state.status = PAUSED (older) / COMPLETED (last disc heuristic)
  → resume: startIdx = 2 → DISC_002 skipped → DISC_003..008 processed
  → final: writtenDiscCount = 8 → status COMPLETED with 32 files absent
```

**After (repaired):**
```
CANCEL during DISC_002 (14/46 copied)
  → runPool.completed = false → writtenDiscCount remains 1
  → state.discStartIndex = 1, state.status = PAUSED
  → resume: reconstruct → delta.discStartIndex = 1 (authoritative) → DISC_002 re-entered
  → already-verified 14 files skipped by the ledger; remaining 32 copied
  → final: copied = 881, errors = 0 → status COMPLETED (truthful), report success = true
```

---

## 3. Files Changed and Rationale

| File | Change | Rationale |
|---|---|---|
| `electron/buildExecution.cjs` | Resume: `stateDiscStart = delta.discStartIndex` (physical-truth delta authoritative) | Defect 1a — a stale persisted counter can never seal a disc with unresolved files |
| `electron/buildExecution.cjs` | Disc loop: `if (i < startIdx && isDiscFullyAccounted(disc)) continue;` else re-enter | Invariants A/C — never skip a disc with unresolved planned files (also legacy-heals) |
| `electron/buildExecution.cjs` | `runPool` returns `{ completed }` = all tasks consumed and none canceled | Enables evidence-based disc sealing (distinguishes interrupted vs boundary-stop) |
| `electron/buildExecution.cjs` | Advance `writtenDiscCount` only when `poolResult.completed` | Defect 1b — interrupted disc not sealed |
| `electron/buildExecution.cjs` | `writeState` computes `persistedStatus` from the per-file ledger + errors | Defect 1c — no `COMPLETED` while files/errors are unaccounted |
| `electron/main.cjs` | Build report adds `success`, `status`, `filesAccountedFor` | Invariant D — report truthfully reflects incomplete outcomes |
| `electron/__tests__/defect002MidDiscResume.test.cjs` | New regression suite (4 tests) | §6 required tests |

No other subsystems were modified; no persistence-schema migration was required (new writes are
identical in shape; only the values of `discStartIndex`/`status` are now truthful).

---

## 4. Automated Test Results

### Focused DEFECT-002 regression suite (`defect002MidDiscResume.test.cjs`) — 4/4 PASS
1. **Cancelling mid-DISC_002 does NOT seal that disc; resume processes every remaining file.**
   - run 1 cancelled mid-DISC_002 → `state.discStartIndex === 1`, status ≠ COMPLETED;
   - run 2 (resume) → `complete`, `filesArchived = planned`, no re-copy (`filesCopied < total`),
     physical file count = planned, mapping preserved.
2. **Legacy stale `discStartIndex` (> partial disc) cannot hide unresolved files; resume heals** — a crafted
   pre-repair state (discStartIndex=2 with DISC_002 2/8 copied) resumes to a complete, full
   physical archive.
3. **Missing planned source → blocking validation failure; never COMPLETED** — `assert.rejects`
   with `no longer exists`; no persisted state claims completion.
4. **Multiple pause/resume cycles → monotonic ledger, no duplicates, complete** — `filesCopied`
   monotonic; physical file count == planned.

### Red/green proof
With the four fixes reverted (pre-repair behavior restored), exactly the two critical tests
fail (`interrupted DISC_002 must NOT be sealed` and `legacy state must be healed`); with the
fixes applied, 4/4 pass.

### Full suite (quality gates)
| Gate | Result |
|---|---|
| `npx vitest run` (full) | **193 files passed / 2455 tests passed (0 failed)** |
| `npm run typecheck` | PASS (exit 0) |
| `npm run build` | PASS (exit 0) |
| `npm run check:documentation` | PASS (ALL CHECKS PASSED) |
| Existing recovery/crash/physical-integrity suites | PASS (included in the 193) |

---

## 5. Real-GUI Scenario Results

Fresh isolated run on `G:\ArchiveMaster-E2E-v2.6.0-DEFECT-002` (dev userData
`%APPDATA%\ArchiveMaster-Dev`), source `Geral - 500mb` (881 files), Custom 99 MB profile
(source verified unchanged). Evidence:
`docs/opencode/evidence 03/defect-002-mid-disc-resume/` (`gui-single-results.json`,
`gui-revalidation-results.json`, screenshots, logs, build-state, filesystem).

| Step | Result |
|---|---|
| Scan (881 files), plan (8 discs) | PASS |
| Build → cancel mid-DISC_002 (GUI) | PASS — persisted `discStartIndex=1` (NOT sealed), status PAUSED, 23 copied |
| Reopen recovery UI (no page errors) | PASS |
| Resume via Continue (same session) | PASS — build continued |
| Completion | PASS — state `COMPLETED`, ledger `copied=881`, errors 0; `.part` = 0; pageerrors = 0 |
| **Physical reconciliation (full)** | **881 planned = 881 physical, SHA-verified; missing 0; mismatch 0** |

**Full SHA-256 (independent, dest↔source): 881/881 match, 0 mismatches, 0 missing.**

### Caveats recorded honestly
- **Build-report capture:** in the real-GUI cancel-resume run, the report file was not
  captured because the driver closed the app immediately upon detecting the truthful
  `COMPLETED` state (main-process post-processing — labels/catalog/report — was still
  running). The persisted state, GUI counts, physical inventory and full SHA-256 agree;
  the report-generator output itself remains to be captured in a fully-unguarded run.
- **Crash-track resume completion:** the mandated `taskkill /PID … /T /F` crash + recover
  sequence confirmed process-tree termination, a persisted correct checkpoint
  (`discStartIndex=1`), and Recovery-UI rendering with resume progress, but the crash run was
  not driven to a verified completion in this session (a later resume produced a fresh
  `-01` output because project identity had not been saved). The engine-level interrupted-disc
  contract is identical to the verified cancel case and is covered by the automated suite.
- Multi-session reopen used the engine canonical `.archive` (not a saved project file),
  so the completed-reopen/catalog route was not cleanly validated; this is a test-harness
  limitation, not evidence of a product defect.

---

## 6. Physical Reconciliation (JSON record)

`filesystem/single-full-reconciliation.json`:
```
{ planned: 881, ok: 881, missing: 0, mismatch: 0, stateStatus: 'COMPLETED', stateCopied: 881, stateErrors: 0 }
```

---

## 7. SHA-256 (JSON record)

`filesystem/single-full-reconciliation.json` (full dataset dest↔source): 881 verified,
0 mismatches, 0 missing.

---

## 8. Crash / Checkpoint Evidence

- `build-state/cancel-interrupt-state.json` — after GUI Cancel mid-DISC_002: PAUSED,
  `discStartIndex=1`, copied 23.
- `build-state/crash-interrupt-state.json` — after `taskkill /T /F`: PAUSED,
  `discStartIndex` = active disc, physical + `.part` captured (GUI driver).
- `build-state/recov-cancel-state.json` — cancel-state from the focused run.

---

## 9. Git Status and Diff Summary

- HEAD unchanged: `99f514321353922925b6623e63b709ec598bc157` (no commit/tag/push).
- Files modified by this task: `electron/buildExecution.cjs`, `electron/main.cjs`
  (the repair) and new `electron/__tests__/defect002MidDiscResume.test.cjs`.
- Untracked (this task): evidence under `docs/opencode/evidence 03/defect-002-mid-disc-resume/`
  and this report. Pre-existing working-tree changes are untouched.
- No persistence-schema change; no version bump; no release-history change.

---

## 10. Remaining Limitations

- Report-generator output and the completed-project reopen/catalog route need one
  fully-unguarded real-GUI run (no premature close) for complete visual/report capture.
- The taskkill crash track should be driven to a verified completion using a SAVED project
  identity to confirm the whole crash→recover→complete path in one run.
- Multi-destination rollover in combination with mid-disc interruption was covered by the
  existing suites (in the 193-file full run) but not by a dedicated live multi-DISC-drive run.

---

## 11. Final Verdict

**REPAIR IMPLEMENTED — AUTOMATED VALIDATION PASS; GUI VALIDATION PENDING**

- The engine repair is implemented and fully automated-validated (2455/2455 tests,
  typecheck, build, documentation), with red/green proof.
- The real-GUI cancel→resume path was validated to a **verified completion**:
  881/881 planned files present and SHA-verified, truthful `COMPLETED`, zero missing,
  zero mismatches, zero `.part`, zero page errors, correct `discStartIndex=1` on cancel.
- Remaining GUI items are marked **PENDING** (not FAILED): full capture of the
  main-process report generator (driver closed at completion), and a complete
  crash-track resume-to-completion run with saved project identity.

Per directive §10, the release gate remains: **v2.6.0 stays BLOCKED** until the pending GUI
items (report capture and crash-track verified completion) are closed — no certification of
release readiness is claimed here.