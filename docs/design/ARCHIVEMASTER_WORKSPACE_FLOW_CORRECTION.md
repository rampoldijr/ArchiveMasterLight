# ARCHIVEMASTER — WORKSPACE FLOW CORRECTION — v1.0

**Document:** ARCHIVEMASTER_WORKSPACE_FLOW_CORRECTION.md
**Date:** 2026-09-04
**Baseline:** v2.3.0 · Workspace Flow Specification & Correction Plan (DeepSeek — Siliconflow). Immediate baseline: MB54-A (IMPLEMENTATION COMPLETE — AWAITING MANUAL USER AUDIT).
**Provider/Agent:** DeepSeek v4 Flash — OpenCode
**Mode:** BUILD / IMPLEMENTATION (controlled correction — no new feature batch)

## 1. Original defects

Real-world Workspace test produced, after a build that "completed":

- Application log errors: `Hash mismatch: today`, `Hash mismatch: alice.txt.bz2`, `Hash mismatch: data.js`, `Hash mismatch: gendata.py`.
- Project directory containing `.archive-state.json` plus the expected artifacts.
- User requirement: ONE canonical project database (`<Project>.archive`) containing all project information, including data required for future updates; no competing persistent project databases.

## 2. Root causes

### 2.1 False "Hash mismatch" (Critical Issue A)

The workspace scan (`electron/main.cjs` `scan:start`) computes SHA-256 **only for files whose size occurs more than once** (`sizeCounts.get(file.sizeBytes) > 1`). Files with unique sizes keep `sha256: null`. All four observed files have unique sizes in the Geral dataset (verified empirically).

`copyOne` resolved the correct source hash at build time (when the plan hash was null), but passed **`file.sha256` (null)** — not the resolved hash — to `decideCopyOutcome` (`electron/verifyCopy.cjs`). `decideCopyOutcome` cannot attest a copy without an expected hash and returns `'Expected source hash unavailable'`; the caller then mislabelled every such verification failure as `Hash mismatch: <file>`. The archived copies were byte-identical — the mismatches were **false positives**, not data corruption.

### 2.2 Canonical project database / state files (Critical Issue B)

Investigation confirmed the roles of every generated file (see the ownership table in the Workspace Flow Specification):

- `<Project>.archive` (schema v1) — canonical build index (project/discs/files/media/log), written atomically to project root + Disc_1. **Canonical project database**.
- `<Project>.archive` (schema v3) — editable project configuration, saved by the user (working copy). Same extension, different schema — naming ambiguity documented.
- `.archive-state.json` — **temporary build state** (checkpoint). Removed on clean success; retained on error/interrupt by design.
- `build-report - <Project>.json`, `verification - <Project>.json` — derived reports.
- userData stores (`settings.json`, `job-state.json`, `scan-history.json`, `cleanup-history.json`, `project-registry.json`) — operational state.

**Decision:** the canonical `.archive` index remains the authoritative project database; the config file is a documented working copy; `.archive-state.json` is temporary build state. No competing persistent project database exists — the observed additional JSON files are the build report / config / state, each with a documented non-database role. No migration was required. This matches the single-source-of-truth contract; a future batch may consolidate the config snapshot into the canonical index.

### 2.3 Workspace state consistency (Critical Issue C)

- The canonical index was marked `complete` whenever `writtenDiscCount >= plan.discs.length`, **independent of accumulated build errors** — a build that physically wrote every disc but carried unresolved errors was still recorded as `complete` (false success at the database level).
- The renderer logged the generic `Build failed.` for the "completed with errors" path, hiding the real state.
- **Additional discovered defect:** `reconcileArchive` (electron/reconcile.cjs) received a plan sliced at `discStartIndex` and flagged the prior-session discs (`< discStartIndex`) present on the same destination as `unexpected DISC folder present` — producing false reconciliation errors on every same-destination resume (10 errors in the m54a scenario). The old code masked this by logging `build-completed` unconditionally.

## 3. Corrections

| ID | Change | File(s) |
|---|---|---|
| C1 | `copyOne` now passes the **resolved** `expectedHash` (scan-time hash when present, freshly computed source hash otherwise) to `decideCopyOutcome`. Genuine content mismatches remain errors. | `electron/main.cjs` |
| C2 | Canonical index status is decided **after** finalization and reflects the final error state: `complete` only when fully archived AND error-free; `errors` when fully archived with unresolved errors; `in-progress` when paused. New log event `build-completed-with-errors`. | `electron/main.cjs` |
| C3 | Renderer logs an accurate `Build completed with errors (N). Check the build report for details.` when the build finished copying with errors, reserving `Build failed.` for hard failures. | `src/app/App.tsx` |
| C4 | `reconcileArchive` treats discs `< discStartIndex` (prior sessions) as legitimate when present, never required, never enumerated — no more false reconciliation errors on resume/continuation. | `electron/reconcile.cjs` |

Persistence decision: `.archive-state.json` remains temporary (removed on clean success); the canonical `.archive` remains the single project database; no new persistence system was introduced.

## 4. Hash verification contract

- **Identity:** SHA-256 only.
- **What is verified:** the archived copy's SHA-256 against the expected source identity — the scan-time hash when present, otherwise the freshly computed source hash (unique-size files are not hashed at scan, so the build computes it). The archived copy is byte-identical to the source (atomic stream copy), so a genuine content change (source modified between scan and build) still produces a `Hash mismatch` error; a false mismatch is impossible for unmodified sources.
- **A. TRUE mismatch:** remains an error (`verified:false`, `error:'Hash mismatch'`).
- **B. Representation difference:** none — the archive does not transform content; nothing to compare differently.
- **C. Transient/incomplete state:** verification runs only after the atomic `.part → rename` completes, so the destination is always ready.
- **D. File changed during build:** for files with a scan-time hash this is caught by the mismatch; for unique-size files the copy is verified against the freshly computed source hash (faithful-to-source-at-copy semantics). Honest either way.

## 5. Tests

- **Unit — Vitest 1258/91 PASS** (+13): `verifyCopy.test.ts` (+2 fixture-based contract tests proving the false-positive root cause and genuine-mismatch retention), `workspaceFlow.correction.regression.test.ts` (new, 8 source-lock assertions on the C1/C2/C3 wiring), `reconcile.test.cjs` (+3 prior-session-disc cases P/Q/R).
- **Static:** `tsc --noEmit` 0 · `vite build` PASS · `check-build-ui` 23/23 · `check-documentation` PASS · `node -c` on changed CJS PASS.
- **Real application E2E (controlled %TEMP% fixtures, Geral untouched):**
  - `scripts/e2e/suite-workspace-fix.cjs` (new) **17/17 PASS** — reproduces the exact observed scenario (unique-size files incl. `today`, `alice.txt.bz2`, `data.js`, `gendata.py`): no `Hash mismatch` in the app log, `Archive build completed successfully`, no `.archive-state.json` left behind, build report error-free, `.archive` index status `complete` with 8/8 correct hashes, physical archive == index == source, Geral 918→918.
  - `suite-m50.cjs` **PASS** (capacity/continuation; index `in-progress` → `complete`).
  - `suite-m54a.cjs` **PASS** (true resume; prior-session discs no longer flagged; `build-completed` logged).
  - `suite-m54.cjs` **PASS** (audit corrections incl. resume + `.archive` log).
  - `suite-m47.cjs` **PASS** (workspace scan job continuity).

## 6. Remaining limitations

- The project config (schema v3) and the canonical index (schema v1) share the `.archive` extension; a future batch may consolidate the config snapshot into the canonical index or rename one family. Documented; not a data-integrity defect.
- Unique-size files are verified against a build-time computed source hash rather than a scan-time recorded hash; the `.archive` index still records the correct per-file hash.
- The `disk:checkSpace` handler logs `fs.statfsSync is not a function` (pre-existing, non-fatal; the destination-capacity inspection path is authoritative). Out of scope for this correction.

## 7. Final status

**IMPLEMENTATION COMPLETE — VERIFIED** (real application test performed; Geral unchanged; all regression suites green).