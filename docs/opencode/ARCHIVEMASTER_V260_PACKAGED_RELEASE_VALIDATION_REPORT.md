# ArchiveMaster — v2.6.0 Packaged Release Validation Report

**Directive:** AM-v2.6.0 — PACKAGED RELEASE VALIDATION — 001
**Execution mode:** Controlled validation with minimal, explicitly scoped documentation changes
**Date:** 2026-10-09
**Protected baseline:** `99f514321353922925b6623e63b709ec598bc157`
**Release status entering this task:** CONDITIONAL PASS — NOT APPROVED FOR RELEASE

---

## 1. Initial / final Git state (unchanged)

- **HEAD:** `99f514321353922925b6623e63b709ec598bc157` (unchanged, verified)
- **Branch:** `main`
- **Version:** `package.json` = **2.5.1** (release bump not authorized and not performed)
- **Working tree:** identical before and after this task for all tracked source: 21 tracked
  files ` M` (pre-existing RC work), 0 staged, 49 untracked (validation/docs, pre-existing).
  No commit, tag, push, reset, stash, clean, or version change. No production code/config/
  test/dependency/script modified.

## 2. Phase A — Evidence reconciliation (completed)

Re-verified the on-disk evidence layout. The OpenCode evidence tree is numbered on disk:
`docs/opencode/evidence 01|02|03|04/<topic>/`. Reports that referenced the un-numbered
`docs/opencode/evidence/` path were corrected (documentation-only; no evidence relocated,
regenerated, deleted or overwritten):

| Report | Correction applied |
|---|---|
| `ARCHIVEMASTER_DEFECT_002_FINAL_INDEPENDENT_VALIDATION_REPORT.md` | evidence → `docs/opencode/evidence 03/defect-002-final-validation/` (+ physical under `evidence 04/…/physical/`) |
| `ARCHIVEMASTER_DEFECT_002_FINAL_PHYSICAL_RECONCILIATION_REPORT.md` | methodology + evidence → `docs/opencode/evidence 04/defect-002-final-validation/physical/`; supporting → `evidence 03/…` |
| `ARCHIVEMASTER_DEFECT_002_MID_DISC_RESUME_REPAIR_REPORT.md` | → `docs/opencode/evidence 03/defect-002-mid-disc-resume/` |
| `ARCHIVEMASTER_INDEPENDENT_DEFECT_001_GUI_REVALIDATION_REPORT.md` | → `docs/opencode/evidence 02/defect-001-revalidation/` |
| `ARCHIVEMASTER_PRE_RELEASE_FULL_GUI_E2E_ACCEPTANCE_REPORT.md` | → `docs/opencode/evidence 01/pre-release-gui-e2e/` |
| `ARCHIVEMASTER_V260_RELEASE_GOVERNANCE_AUDIT.md` | **addendum appended** (historical body/verdict preserved): evidence-path item RESOLVED; packaged validation supersedes the packaging item only |

All corrected references verified to match real files on disk. No unresolved/ambiguous
reference was guessed; every mapping was confirmed against an existing directory listing.

Files modified by Phase A (documentation only): the six `.md` files above.

## 3. Phase B/C — Distribution build (real packaged application)

**Supported packaging command used** (from `package.json scripts`, with a safe output override):
`npm run build:web` then
`npx electron-builder --dir --x64 -c.directories.output=C:\Users\ronal\AppData\Local\Temp\opencode\am-v260-pkg`

- Exit code: **0** (Vite build exit 0; electron-builder exit 0).
- Time: 2026-10-09 23:16:36 → 23:21:39 (≈ 5 min).
- Environment: Node v24.18.0, npm 11.16.0, Electron 33.2.1, electron-builder 25.1.8,
  platform win32, arch x64 (`--dir` unpacked directory target — the project's supported
  `build:desktop` distribution form).
- Config: `electron-builder.config.mjs` (appId com.archivemaster.app, productName
  ArchiveMaster, output dedicated temp dir, win `--dir`/NSIS targets, `signAndEditExecutable:false`,
  `afterPack` prunes `__tests__` + `.node` from `app.asar`).
- `@electron/rebuild` ran (no native rebuild required); **signing skipped** (no certificate —
  `signing with signtool.exe … no signing info identified, signing is skipped`).
- **Existing `release/` (prior v2.5.0 NSIS installers + unpacked) was NOT touched** — dedicated
  output directory used.
- Output artefacts (recorded in `evidence 05/…/package-manifest.json`):
  - `win-unpacked\archivemaster.exe` — 188,849,152 B — SHA-256
    `E43D4317993467A2FA48E28E398897A2E78C239EA174F7353015092442857DF0`
  - `resources\app.asar` — 1,277,535,726 B — SHA-256
    `C0AB7BE724E0C72A52F0BD8FE93D1C7753DD18BBD5BCCC2DBBBBACCEAA4665FE`
- Warnings: only Vite's pre-existing chunk-size advisory.

## 4. Phase D — Packaged-application smoke tests (real binary, observed directly)

Launched `win-unpacked\archivemaster.exe` with isolated
`ARCHIVEMASTER_USER_DATA` + `ARCHIVEMASTER_E2E` dialog stubs; disposable source (30 small
files, temp) and disposable destination (temp). Results (`smoke-results.json`):

| Check | Result | Evidence |
|---|---|---|
| Packaged version | **PASS** — 2.5.1 | `app.getVersion()` |
| Window opens / renderer loads (file://) | **PASS** — 0 page errors; workspace rendered | screenshot `launch1.png` |
| Core navigation + workspace | **PASS** | PKG-SETUP |
| Small archive created in disposable destination | **PASS** — scan 30 files, build completed | `complete.png` |
| Physical payload vs source (inventory, size, SHA-256) | **PASS** — srcFiles 30, destData 30, hashOk 30, hashMismatch 0, missing 0 | `filesystem/smoke-inventory.json` |
| Build report + persisted state agree with physical | **PASS** — state COMPLETED/copied 30; report success=true, complete, filesArchived 30, errors [] | `filesystem/smoke-report.json` |
| No incomplete `.part` | **PASS** — part 0 | smoke-inventory |
| Application exits and relaunches | **PASS** — second launch opened and rendered (0 page errors) | `relaunch.png` |
| Packaged recovery behaviour | **NOT TESTED** (documented): would require interrupting a disposable build and crashing the packaged binary; recovery was validated on the identical engine in the Gate A/B dev runs (DEFECT-002 closure). |

No OS/Smart App Control blocking was observed; the unsigned binary launched normally in this
environment. `pkg-stderr.log` contains only Node devtools “Debugger ending …” messages from
the Playwright inspection channel — not application errors.

**Scope note (honest):** packaged physical verification used a 30-file disposable dataset. The
full 881-file physical + crash-recovery reconciliation was performed on the identical engine
via the dev-instance Gate A/B runs; it was not repeated inside the packaged binary.

## 5. Phase E — Regression confidence (inherited, not re-run)

Historical 2026-10-09 governance-audit evidence (referenced, not presented as newly
executed here): Vitest 193 files / 2,455 tests passed; typecheck passed; dev production build
passed; documentation checks passed. No additional test infrastructure runs were needed for
packaging.

## 6. Evidence and logs

- `docs/opencode/evidence 05/packaged-release-validation/`:
  `package-manifest.json`, `smoke-results.json`, `smoke-report.json`, `smoke-inventory.json`,
  screenshots (`launch1.png`, `plan.png`, `complete.png`, `relaunch.png`),
  logs (`smoke.log`, `pkg-stdout.log`, `pkg-stderr.log`).
- Package binary (non-repo, dedicated temp): `C:\Users\ronal\AppData\Local\Temp\opencode\am-v260-pkg\`.

## 7. Unresolved risks and release blockers

- **None** of the executed packaged checks failed.
- **Outstanding (non-failing) items:**
  1. NSIS installer (`dist:win`) not built in this validation — only the supported `--dir`
     unpacked distribution was built; installer artefacts + hashes pending.
  2. Code signing not performed (no certificate); a signed installer is required for
     production distribution.
  3. Packaged crash-recovery smoke NOT TESTED (justified; engine-recovery validated on dev).
  4. Full 881-file physical/SHA scope was not repeated inside the packaged binary (scope note
     above).
- These are **specific packaged checks outstanding**, not detected product defects.

## 8. Final verdict

**`CONDITIONAL PASS — SPECIFIC PACKAGED CHECKS OUTSTANDING`**

The real packaged application was built successfully (exit 0) and every smoke check that was
executed passed — launch, renderer load, navigation, building a small archive in a disposable
destination, physical inventory + size + SHA-256 agreement, report/state agreement, zero
`.part`, and clean relaunch. Packaged validation is therefore not failed. It is conditional
because the NSIS installer hasn't been produced, the binary is unsigned (no certificate), and
packaged crash-recovery was intentionally NOT TESTED (documented).

Evidence-path reconciliation (Phase A) is complete. A pass here does **not** authorize version
changes, signing, tagging, publishing, or release; the governance audit's historical verdict
and this report's conditions must be closed before final release review.