# ArchiveMaster — v2.6.0 — Final Consolidated Release Verification Report

**Directive:** AM-v2.6.0 — FINAL CONSOLIDATED RELEASE VERIFICATION — 002
**Date:** 2026-10-10
**Protected baseline:** `99f514321353922925b6623e63b709ec598bc157` (unchanged)
**Nature:** Validation only. No release authorization. No version/tag/commit/sign/publish.

---

## 1. Executive summary

One consolidated, evidence-driven verification cycle was executed against the current RC
working tree. The configured distributable artifacts were built from scratch (unpacked x64 and
NSIS installers for x64 + arm64); the configured packaged application was exercised for
startup/navigation, a small disposable archive, packaged crash-recovery with forced
process-tree termination and GUI resume, and a **full 881-file independent physical
reconciliation**. Signing and NSIS *installed-application* execution were the only phases that
could not be completed in this environment, and both are environmental/authorization
limitations, not product failures.

- All executed technical gates **PASS** with direct evidence.
- The NSIS **installed-application smoke test is BLOCKED**: the unsigned NSIS installer does not
  run silently/isolately in this environment (SmartScreen/SecurityHealth active; `/D=`
  redirection not honored) and a pre-existing production **ArchiveMaster 2.5.0** per-user
  install exists that must not be overwritten. The identical configured application payload
  (`win-unpacked`, same pruned `app.asar`) was smoke-tested instead and passed.
- **Production code signing is BLOCKED**: no authorized/trusted code-signing certificate is
  available (only a self-signed local dev certificate exists, which is not a valid production
  signature).

**Final technical-validation verdict:** `CONDITIONAL PASS — NSIS INSTALLED-APP SMOKE + SIGNING GATES OUTSTANDING (environmental/authorization)`
**Formal release status:** `NOT APPROVED` (no authorization; version not bumped; no tag/commit/publish; unsigned).

---

## 2. Initial and final Git state

| Item | Value |
|---|---|
| Repository | `C:\ronaldo-dev\ArchiveMaster` |
| HEAD (initial = final) | `99f514321353922925b6623e63b709ec598bc157` |
| Branch | `main` |
| Tracked modified (` M`) | 21 (pre-existing RC work; unchanged by this task) |
| Staged | 0 |
| Version declaration (`package.json`) | **2.5.1** (unchanged) |
| Release tag `v2.6.0` | none |
| `release/` contents | untouched (v2.5.0 installers, mtime 2026-10-04) |
| New tracked source/test/config changes by this task | **none** (only new evidence + report under `docs/opencode/`) |

No commit, tag, push, publish, reset, clean, stash, version change, or signing was performed.

---

## 3. Actual artifact version

The packaged renderer and installer identify as **2.5.1** (`app.getVersion()`, `latest.yml`
`version: 2.5.1`, and packaged `app.asar` `package.json` `version: 2.5.1`). This is a build of
the **current RC working tree**, not proof that a formally versioned `2.6.0` release artifact
has been produced. The version was deliberately not changed.

---

## 4. Artifacts generated and their hashes

Built with `build:web` (Vite 6.3.5, exit 0) and electron-builder 25.1.8 (Electron 33.2.1,
Node 24.18.0, win32; host arch = Arm64). Full hashes: `evidence 06/artifacts/artifact-hashes.json`.

| Artifact | Bytes | SHA-256 |
|---|---|---|
| B1 unpacked exe `archivemaster.exe` (build:desktop, **no `--config`**) | 188,849,152 | `9A1D928280BBD738AEE67827FA2C25E5026640AE243BC4E51B687CD19931A6F8` |
| B1 `app.asar` (unpruned) | 1,278,309,897 | `594B16251CCCCDB970D2A411587E08485FA0C02E7B039D691FF5648997DD5BD1` |
| NSIS x64 `ArchiveMaster-2.5.1-Setup-x64.exe` | 105,122,384 | `817905FD1C6316DB73D040995CE241F53E92B2A3FFEFCE9E452C1BC5E854DEA6` |
| NSIS arm64 `ArchiveMaster-2.5.1-Setup-arm64.exe` | 103,606,584 | `18B4ABC4AC13ABD795FA7D69BE220A433697F3329D28C2FD176D158510CC5231` |
| NSIS-payload `win-unpacked\ArchiveMaster.exe` (x64, configured) | 188,859,392 | `5EC37AF26F333F29D8E53F5F8DBD20A319CF223CA54CDD2184B0787447882D70` |
| NSIS-payload `resources\app.asar` (configured, pruned) | 145,162,572 | `1288E2C6E5F6B0AB6CA20272D1B4A5ECFB76BAA90B34111B273B7B80C33CCF80` |

**Packaging finding (documented, not patched):** `build:desktop` (`electron-builder --dir --x64`)
does **not** load `electron-builder.config.mjs` because it omits `--config` — its output is
named `archivemaster.exe` from package `name` and its `app.asar` is **unpruned**
(120 `electron/__tests__` files retained; 1.28 GB vs 145 MB). The NSIS path (`dist:win` passes
`--config electron-builder.config.mjs`) loads the config correctly: executable `ArchiveMaster.exe`
and pruned `app.asar` (0 test files). **The NSIS-built payload is the authoritative configured
artifact** and was used for all packaged tests in this report.
Also noted: the un-pinned `--win nsis` run produced only the **host-arch (arm64)** installer;
the x64 installer required an explicit `--x64` (both were produced).

---

## 5. Results for every phase

### Phase A — Authoritative baseline: **PASS**
HEAD/branch/version/working-tree as in §2; `release/` intact; evidence paths `evidence 01`
… `evidence 05` resolve; DEFECT-001/002 repair code confirmed present in the actual source
(`electron/buildExecution.cjs`: mid-disc `stateDiscStart`, `runPool` completion, ledger-
authoritative status; `src/app/components/workspace/WorkspaceBuildDashboard.tsx`: recovery
dashboard). Build scripts and NSIS targets confirmed
(`build:web`, `build:desktop`, `dist:win`, `sign:release`; `win.target nsis arch [x64,arm64]`;
`nsis` include `build/installer.nsh`).

### Phase B1 — Unpacked application: **PASS**
`build:web` exit 0; `electron-builder --dir --x64` exit 0 (dedicated temp output). Executable +
`app.asar` hashed; `dist/index.html` present in asar. See §4.

### Phase B2 — NSIS installer: **PASS** (unsigned)
`npm run build:web` + `electron-builder --win nsis --config electron-builder.config.mjs` exit 0,
into dedicated outputs (repo `release/` untouched). Produced
`ArchiveMaster-2.5.1-Setup-arm64.exe` (host-arch run) and `ArchiveMaster-2.5.1-Setup-x64.exe`
(explicit `--x64`), plus `latest.yml` (`version: 2.5.1`). Signing skipped
(`no signing info identified`). Installer metadata/version verified (2.5.1; `app.asar`
`package.json` version 2.5.1).

### Phase C — Installed-application smoke (NSIS): **BLOCKED**
The unsigned x64 NSIS installer could not be run silently/isolately: `/S /D=<dir>` did not
install to the dedicated directory; SmartScreen/SecurityHealth are active on the machine and the
setup process never reached the NSIS UI; a pre-existing **ArchiveMaster 2.5.0** per-user install
exists at `%LOCALAPPDATA%\Programs\ArchiveMaster` (created 2026-10-04) which the installer would
target and which policy forbids overwriting. Interactive install would require accepting an
unsigned-binary prompt and risk touching the existing production install → not performed.

**Fallback (clearly labeled, NOT an NSIS-installed pass):** the configured payload
`win-unpacked\ArchiveMaster.exe` (identical `app.asar` bytes as the NSIS bundle,
`1288E2C6…`) was smoke-tested → **PASS**:
`E-START` PASS (v2.5.1, 0 page errors), workspace rendered, navigation OK, disposable 30-file
archive built, **physical 30/30 SHA match, 0 mismatch/missing/.part**, report + state agree
(COMPLETED, copied 30), relaunch OK. Evidence: `evidence 06/smoke/`.

### Phase D — Packaged crash-recovery: **PASS**
Configured packaged exe (`win-unpacked\ArchiveMaster.exe`), isolated `ARCHIVEMASTER_USER_DATA`,
disposable 4,000-file source, custom 2 MB capacity. Mirrors the project's own recovery E2E
(`scripts/e2e/suite-m22-recovery.cjs`) but substitutes the graceful close with an **OS-level
force-kill**:
- Session 1: plan (DISC_001), saved project, build `data-build-status=running`, then
  `taskkill /PID <pid> /T /F` during active copying at **copied=1000**, status `PAUSED`.
- Session 2: relaunched same artifact + same userData, `Open Project`, re-scan, start via
  supported CTA → **resumed** (build report `resumed=true`), completed (`data-last-build-outcome=completed`).
- **Independent reconciliation: 4000/4000 files, SHA-256 4000/4000, size mismatch 0, missing 0,
  duplicate 0, `.part` 0, state COMPLETED copied 4000, report success=true filesArchived 4000.**
  No interrupted disc skipped; no verified file lost; no false completion.
Evidence: `evidence 06/crash/` (`phase-d-results.json`, `filesystem/`, screenshots, logs).
Note: a "Continue Project" dialog was not surfaced in this run (the build auto-continued); the
resume was nonetheless a genuine engine resume (report `resumed=true`, no re-copy/duplication).

### Phase E — Full 881-file packaged reconciliation: **PASS**
Canonical source `C:\ronaldo-dev\Arquivos para Teste\Geral - 500mb`: verified **881 files /
512,656,397 bytes** (matches preserved evidence). Packaged exe, isolated userData, 99 MB custom
capacity, oversized handling accepted; build completed (`data-last-build-outcome=completed`);
dest had sufficient real free space (40.1 GB free).

Independent, **content-based (SHA-256) reconciliation** (does not rely on report counters/state):

| Metric | Result |
|---|---|
| Source files / bytes | 881 / 512,656,397 |
| Destination payload files | **881** |
| Per-file SHA-256 match | **881 / 881** |
| Size mismatches | **0** |
| Missing planned files | **0** |
| Unexpected non-generated payload | **0** |
| Duplicate/ambiguous mappings | **0** (source has 107 duplicate basenames → mapped by content) |
| Residual `.part` | **0** |
| Generated metadata (classified separately) | 15 (master catalog + 8 disc catalogs + labels.pdf + build report + `.archive-state.json` + 2 canonical project-index `.archive` files) |
| Disc folders | 8 (DISC_001…DISC_008) |
| State / report agreement | COMPLETED, copied 881; report success=true filesArchived 881, status `complete` |

**`100MB.bin` (104,857,600 B):** source SHA-256
`29C1B58304C8A9064B747E3F313304A75B88FBEBFEDAFB3275006367FE202DF8`; physically at
`…- DISC_007\2026\08\16\100MB.bin` with **matching SHA-256**; ledger (`copied`) authoritative
index = **DISC_007**. The build report's `oversizedFiles` entry cites the plan-time label
**DISC_006** (configuredCapacity 94.1 MB < required 100 MB). This is a 1-disc plan-label vs
realized-index discrepancy (metadata), not a payload-integrity issue — see §8.
Evidence: `evidence 06/reconcile/` (`phase-e-results.json`, `filesystem/phase-e-reconciliation.json`,
`filesystem/phase-e-report.json`, `filesystem/phase-e-state.json`, screenshots, logs).

### Phase F — Digital-signature / distribution readiness: **BLOCKED (signing)**
- Produced artifacts are **NotSigned** (`ArchiveMaster-2.5.1-Setup-x64.exe`,
  `…-arm64.exe`, `win-unpacked\ArchiveMaster.exe`).
- No authorized code-signing certificate available. Only a **self-signed** local dev certificate
  exists (`CN=ArchiveMaster Team, O=ArchiveMaster Team, L=Local, S=Local, C=BR`, SelfSigned=True,
  NotAfter 2029) — `scripts/sign-release.ps1` itself documents this is an optional dev utility,
  **not** production Authenticode. Using it would not satisfy a signed-distribution requirement.
- The unsigned packaged app **launches and runs** normally in the test environment.
- Conclusions kept distinct: (a) technical packaging validation — PASS; (b) unsigned installer
  validation — built, but installed-app smoke BLOCKED (Phase C); (c) production code-signing
  readiness — **BLOCKED** (no trusted cert); (d) formal release approval — **not granted**.

### Phase G — Regression and release-gate review: **PASS (inherited, consistent)**
No source, test, dependency, config, or packaging change was made by this task (working tree
identical; newest modified-source mtime 2026-10-09, predating this task; nothing modified
2026-10-10 except new evidence). Historical baseline remains valid and consistent:
Vitest 193 files / 2,455 tests passed; typecheck passed; production build passed; documentation
checks passed. No new reproduced defect requires a rerun.

### Phase H — Evidence integrity and documentation: **DONE**
Evidence directory `docs/opencode/evidence 06/final-consolidated-release-verification/` (next
sequential, unused) created; artifact SHA-256 manifest at `evidence-manifest.json` (70 files).

---

## 6. Physical-reconciliation totals

- **Gate A/B (historical, dev-instance, 2026-10-09):** 881 planned / 881 present / 0 missing /
  0 mismatch (not re-run here).
- **Packaged 881 (this task, Phase E):** 881 / 881 payload, SHA 881/881, 0 mismatch/missing/
  unexpected/duplicate/`.part`; 8 discs; generated metadata 15; state + report agree.
- **Packaged crash-recovery (Phase D):** 4000 / 4000 payload, SHA 4000/4000, 0 mismatch/missing/
  duplicate/`.part`; state COMPLETED; report `resumed=true`.

---

## 7. New tests vs inherited historical evidence

**Newly executed this task (direct evidence):** B1/B2 builds; configured-payload smoke (Phase C
fallback); packaged crash-recovery with force-kill + GUI resume (Phase D); full 881-file packaged
physical reconciliation (Phase E); signing inspection (Phase F); baseline/build-config
verification (Phase A).

**Inherited historical evidence (referenced, not re-run):** dev-instance Gate A physical
reconciliation and Gate B crash-recovery (2026-10-09); Vitest 193/2,455; typecheck; dev
production build; documentation checks; DEFECT-001/002 repair reports. Their consistency with
the current tree was confirmed, not re-executed.

---

## 8. Outstanding limitations and impact

1. **NSIS installed-application smoke — BLOCKED (environmental).** Unsigned NSIS installer does
   not install silently/isolately here (SmartScreen/SecurityHealth; `/D=` not honored) and a
   pre-existing production 2.5.0 install must not be overwritten. Impact: the *installed*
   execution path is unverified; the **identical configured payload** was verified instead.
2. **Production code signing — BLOCKED.** No authorized/trusted certificate; artifacts unsigned;
   `dist:win` does not sign and `sign:release` requires a cert. Impact: not distribution-ready
   for signed-release policy.
3. **`100MB.bin` plan-label discrepancy (minor, metadata).** Report `oversizedFiles.discLabel`
   = DISC_006 vs realized ledger/physical = DISC_007. Payload integrity unaffected (SHA match).
   Impact: low; recommend confirming whether the report should record the realized disc index.
4. **Packaged resume dialog not surfaced** (Phase D auto-continued). Resume itself succeeded
   (`resumed=true`, full integrity); noted for UX confirmation only.
5. **`build:desktop` does not load the ESM electron-builder config** (uses package `name`, ships
   unpruned `app.asar`). Impact: unpacked-only convenience output differs from configured NSIS
   payload; recommend aligning the script to pass `--config`.
6. Prior task's non-reproducible claim about "DISC_006" association was **not** re-asserted; the
   realized allocation here is reported from the ledger/physical artifacts.

None of items 3–5 is a SEV-0/1/2 payload defect.

---

## 9. Gate matrix

| Gate | Result | Basis |
|---|---|---|
| A. Authoritative baseline | **PASS** | §5 Phase A |
| B1. Unpacked build | **PASS** | §5 B1 |
| B2. NSIS installer build (x64 + arm64) | **PASS** | §5 B2 |
| C. NSIS installed-application smoke | **BLOCKED** | §5 C (environmental) |
| C-fallback. Configured-payload smoke | **PASS** | §5 C (separate artifact) |
| D. Packaged crash-recovery (force-kill + GUI resume) | **PASS** | §5 D |
| E. Full 881-file packaged reconciliation | **PASS** | §5 E |
| F. Production code signing | **BLOCKED** | §5 F (no trusted cert) |
| G. Regression consistency | **PASS** | §5 G (inherited, consistent) |
| Evidence-path consistency | **PASS** | Phase A / evidence 01–06 resolve |

---

## 10. Verdicts

- **Technical-validation verdict: `CONDITIONAL PASS — NSIS INSTALLED-APP SMOKE + SIGNING GATES
  OUTSTANDING (environmental/authorization)`.** Every technical gate that could be executed
  passed with direct, independently verified evidence (including the full 881-file packaged
  reconciliation and a real packaged crash-recovery with forced termination). The NSIS
  *installed-application* smoke test and production signing could not be executed here for
  environmental/authorization reasons and are named above. No mandatory gate **failed**.
- **Formal-release status: `NOT APPROVED`.** Version bump, tag, commit, push, signing and
  publication are separate, explicitly authorized governance actions and were not performed.
  Blockers: missing release authorization and a missing trusted code-signing certificate.

---

## 11. Evidence paths verified against the filesystem

All under `C:\ronaldo-dev\ArchiveMaster\docs\opencode\`:
- `evidence 01/pre-release-gui-e2e/` … `evidence 05/packaged-release-validation/` — exist.
- `evidence 06/final-consolidated-release-verification/`
  - `artifacts/artifact-hashes.json` — produced artifact SHA-256 manifest.
  - `logs/build-web.log`, `logs/packaging-unpacked.log`, `logs/packaging-nsis.log`,
    `logs/packaging-nsis-x64.log` — build logs.
  - `smoke/` — Phase C fallback results/screenshots/logs.
  - `crash/` — Phase D results, snapshots, screenshots, logs (incl. `phase-d-results.json`).
  - `reconcile/` — Phase E results, reconciliation/report/state, source inventory, screenshots, logs.
  - `evidence-manifest.json` — SHA-256 of all 70 evidence files.
- Reports preserved: `ARCHIVEMASTER_V260_PACKAGED_RELEASE_VALIDATION_REPORT.md`,
  `ARCHIVEMASTER_V260_RELEASE_GOVERNANCE_AUDIT.md`, DEFECT-001/002 reports (unmodified;
  this report supersedes nothing and rewrites no history).
- Installers/executables live outside the repo in
  `C:\Users\ronal\AppData\Local\Temp\opencode\am-v260-final-containers\` (hashes recorded above
  and in `artifact-hashes.json`); repo `release/` untouched.

---

### Appendix — Commands executed (key)
```
npm run build:web
npx electron-builder --dir --x64 -c.directories.output=<temp>/unpacked
npx electron-builder --win nsis --config electron-builder.config.mjs -c.directories.output=<temp>/installer        # host=arm64 → arm64 installer
npx electron-builder --win nsis --x64 --config electron-builder.config.mjs -c.directories.output=<temp>/installer-x64
# packaged GUI runs (Playwright _electron.launch of configured exe) with ARCHIVEMASTER_USER_DATA + ARCHIVEMASTER_E2E=1
taskkill /PID <packaged-app-pid> /T /F     # forced termination during active copy (Phase D)
Get-AuthenticodeSignature <artifacts>      # all NotSigned
```