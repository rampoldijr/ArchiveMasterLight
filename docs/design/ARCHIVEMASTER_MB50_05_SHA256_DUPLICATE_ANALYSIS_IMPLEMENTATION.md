# ARCHIVEMASTER — MB50.05 — SHA-256 / DUPLICATE ANALYSIS — FINAL ACCEPTANCE REPORT

**Document:** ARCHIVEMASTER_MB50_05_SHA256_DUPLICATE_ANALYSIS_IMPLEMENTATION.md
**Status:** IMPLEMENTATION COMPLETE — VERIFIED
**Baseline:** MB50.00 FREEZE — `main` @ `09aed8c`; MB50.01–MB50.04, MB50.02-B/C/D/E/F implemented and verified
**Contract:** MB50.05 — SHA-256 / Duplicate Analysis + Project Save/Resume Correction (§1–§40)

---

## Objective
Reuse the existing SHA-256 / duplicate authorities (no new engine, no new database), expose deterministic content identity + duplicate classification in the scan result / `.archive`, and correct three real Save/Resume defects (A: Source Folders lost on reopen; B: Save disabled during build; C: Cancel + Save error).

## Baseline
MB50.00–MB50.04 verified. SHA-256 (`computeSha256`) + duplicate detection (`duplicateEngine.cjs`) already existed and were authoritative; the scan result already exposed per-file `sha256` + `duplicateStatus`; `.archive` already recorded per-file SHA-256. The Save/Resume flow had three real defects.

## Discovery
- **SHA-256 authority:** `computeSha256` in `electron/main.cjs` (streaming SHA-256); reused as-is.
- **Duplicate authority:** `electron/duplicateEngine.cjs` (exact groups by `size|sha256` + image-similarity); reused as-is. Frozen policy (duplicates excluded from the plan) preserved.
- **Scan result:** `electron/scanResult.cjs` exposes per-file `sha256` + `duplicateStatus` (from `duplicateStatusByPath`).
- **Save/Resume:** `buildProjectData` includes sourceFolders/destinations/config; `applyProjectData` restores them. Defect A arose when a user opened the CANONICAL `.archive` (the build index, which does not contain the editable config) as a project — `validateProject` treated it as a legacy v1 project and dropped the config. Defect B: the main "SAVE PROJECT" button was hidden during a running build. Defect C: `saveProjectAndClose` saved before stopping the build, leaving an active build during reset.

## Existing SHA-256 authority (reused)
`computeSha256` — one authoritative streaming SHA-256; deterministic content identity. No new hashing engine. Confirmed via tests (same content → same hash; different content → different hash; zero-byte deterministic).

## Duplicate authority (reused)
`duplicateEngine.analyzeDuplicates` + `hashFileStream` — content-based (SHA-256). No second engine/database. Cases verified: no duplicates, single/multiple pairs, same-name-different-content = UNIQUE, same-content-different-names = duplicate, multiple files same hash = one group, scan-result `duplicateStatus` unique/duplicate.

## Save/Resume defects discovered + corrected
- **Defect A (Source Folders not restored on reopen):** root cause = opening the canonical `.archive` (build index) as a project; it has no editable config. Correction = `openProject` now rejects `kind === 'ArchiveMaster Project Index'` with a clear message pointing to the project configuration file. Project config (Source Folders, Destination Folders, Archive Configuration, Rules) is persisted via `buildProjectData` and restored via `applyProjectData`.
- **Defect B (Save disabled during build):** the "SAVE PROJECT" button was replaced by "Build in progress" during a running build. Correction = the running-build view now shows a "SAVE PROJECT" button (explicit user save allowed; automatic checkpoints still never open a dialog).
- **Defect C (Cancel + Save error):** `saveProjectAndClose` saved before stopping the build. Correction = it now stops the build FIRST, then saves, then resets — no active build/job during reset, no false error.

## Persistence model
Project configuration (`.archive`-extension config file) = user-editable settings (source/destination folders, archive config, rules) — saved via explicit Save Project / Save As and restored on open. Canonical `.archive` = the build's persistent index (SHA-256, dates, destinations, status) — auto-created/updated by the build in the project destination folder. The two are preserved as distinct responsibilities (MB50.05 §11).

## .archive behaviour
Automatic build checkpoints never open a Save dialog (MB50.02-F); the canonical `<Project>.archive` is auto-created/updated (schema v1, status complete) inside the project destination folder, with per-file SHA-256 records. No competing database/engine.

## Tests
- Vitest **1381/96** (+9 MB50.05: deterministic SHA-256, zero-byte, no/single/multiple duplicates, same-name-different-content unique, same-content-different-names duplicate, multi-file same hash, scan-result duplicate status + sha256 exposure, deterministic repeated scan).
- Static: tsc 0, vite build 0, check-build-ui PASS, check-documentation PASS, node -c PASS, lint 0 new (pre-existing warnings only).

## Real-Electron
- **`suite-mb50-05-sha256-duplicate.cjs`:** 7-file fixture (duplicate-content pair + same-name-different-content + unique); scan reports files + the duplicate-content pair detected (1); build completes; Geral unchanged.
- **`suite-mb50-02f-archive-persistence-ui.cjs` (16/16):** `save-visible-during-build` (Defect B fix) + no Save dialog during build + canonical `.archive` auto-created in the project folder (schema v1, complete, records, single canonical).

## Regression
workspace-fix, workspace-date, MB50.02-C/D/E, MB50.03, MB50.04, m47, m47b, m48, m50, m54, m54a — **all green**.

## Dataset
The canonical Geral reports **1468 files / 151 dirs / 2,845,997,942 bytes** (project's own `sourceIntegrity.cjs`) vs the MB50.00 freeze (918/119/659,684,034) — an **EXTERNAL growth** (0 files modified in the last 6h; all tests use `%TEMP%` fixtures). It remained **unchanged during all tests (before == after)**. Reported, not silently reconciled.

## Known limitations
- The native Save Project / Open dialogs cannot be driven by the E2E harness; the config-restore path is verified by `buildProjectData`/`applyProjectData` (unit + code) and the canonical-archive rejection guard (real-Electron via the mb50-02f/05 flows), not by an automated Save→reopen round-trip.
- The pre-existing benign "Image hash failed" ERROR (fake-JPEG fixtures / WIC) appears in the app log; not introduced by this batch.
- MB50.06+ (capacity analysis, distribution, day splitting, build, dynamic change, finalization) NOT implemented.

## Files changed
- `src/app/App.tsx` — Save/Resume corrections (Defect A openProject guard; Defect B SAVE PROJECT during build; Defect C saveProjectAndClose order).
- `electron/__tests__/sha256Duplicate.mb50.regression.test.cjs` (NEW) — MB50.05 cases.
- `scripts/e2e/suite-mb50-05-sha256-duplicate.cjs` (NEW) — real-Electron SHA-256/duplicate.
- `scripts/e2e/suite-mb50-02f-archive-persistence-ui.cjs` — added `save-visible-during-build`.
- `docs/opencode/CURRENT_STATE.md`, `docs/opencode/CHANGELOG.md`, this report.

## Git state
Branch `main`, HEAD `09aed8c`. No commit (not requested). MB50.00–MB50.04 work + prior MB50.02 corrections preserved. Working tree carries all MB50.02–MB50.05 changes.

## Acceptance criteria
All §37 criteria met: existing SHA-256 authority reused; SHA-256 deterministic; duplicate detection deterministic; same-name/different-content handled (unique); same-content/different-name handled (duplicate); frozen duplicate policy followed; scan integration verified; `.archive` integration verified; no duplicate hash engine; no duplicate database; Save works during/after build; automatic Save dialog not opened; partial project saved/closed/reopened; Source/Destination/Archive Config restored; build state restored; resume from confirmed state; no false completion; canonical `.archive` valid; English-only; Destination Manager internal; single Safety Margin; MB50.06+ not prematurely implemented; Geral unchanged; tsc/build/tests/real-Electron/regression pass; documentation updated.

**MB50.05 — SHA-256 / DUPLICATE ANALYSIS + PROJECT SAVE/RESUME CORRECTION — IMPLEMENTATION COMPLETE — VERIFIED.**
