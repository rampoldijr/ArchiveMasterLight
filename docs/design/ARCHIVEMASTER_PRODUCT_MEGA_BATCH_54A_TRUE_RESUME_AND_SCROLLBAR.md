# PRODUCT MEGA BATCH 54-A — MB50/51 MANUAL AUDIT CORRECTIONS — TRUE BUILD RESUME & DEFINITIVE SCROLLBAR FIX — v1.0

**Document:** ARCHIVEMASTER_PRODUCT_MEGA_BATCH_54A_TRUE_RESUME_AND_SCROLLBAR.md
**Date:** 2026-09-02
**Baseline:** v2.3.0 / b496f13 / master (descriptive) · Windows · Electron 33.2.1 · Node v24.18.0. Immediate baseline: MB54 (IMPLEMENTATION COMPLETE — AWAITING MANUAL USER AUDIT). Provider: OpenCode go.

## 1. Scope
Two confirmed physical defects only. No MB55, no unrelated redesign.

## 2. DEFECT 1 — TRUE BUILD RESUME AFTER RESTART

### 2.1 Trace
The complete persisted continuation path was traced:
`build:start` → `buildState` (`serializeBuildState`/`persistBuildState`, atomic) → `buildIdentity` (`computeSourceFingerprint`/`computePlanFingerprint`/`evaluateResume`, with `allowOutputPathChange` for continuation) → `continuationStatePath` → `lastBuildOutputPath` (persisted in the project file) → project persistence (`projectSchema` v3) → `.archive` (canonical index with `index.log`) → `discStartIndex`/`writtenDiscCount` (persisted per checkpoint in the canonical state) → interrupted build state → project reload → restart recovery (`fs:buildStateProbe` + the resume prompt) → actual continuation.

### 2.2 Root cause
The previously reported false error `Source files changed since the build checkpoint (Changed: 127 files)` was traced to `copyOne` **mutating the shared plan object** (`file.sha256 = expectedHash` when `verifyAfterCopy` computed a missing hash), diverging the persisted plan from the `sourceFingerprint` it claims to represent and producing phantom "Changed: N" counts. That defect was corrected in MB54: `copyOne` no longer mutates the plan; computed hashes go to `active.computedHashes` (recorded on the archive index record) and the persisted plan stays stable, so resume diff messages are honest.

### 2.3 Correction (this batch)
- The resume layer already reuses the existing single resume engine (no second engine/registry/persistence). The full flow was **physically re-verified** end-to-end in the real Windows Electron application.
- An E2E-only diagnostic was added to `build:start`'s resume rejection to log the exact `diffSourceFiles` signature differences (path :: size / modifiedAt / sha256) so any future false "source changed" can be traced to its field. The diagnostic is log-only and does not alter resume decisions.

### 2.4 Physically verified behaviour (suite-m54a)
`Start a real Build → multiple Disc_ outputs → interrupt via the existing cancellation mechanism (discStartIndex = 10) → save the project → close/reopen → load the saved project → recover the interrupted state honestly (resume prompt) → Continue → resume from the correct Disc_ checkpoint → completion with genuine completed state.` Verified:
- No `Build failed`, no `Cannot resume previous build`, no false "source changed".
- `build-resumed` + `build-completed` recorded in `index.log` (log survives restart).
- No duplicate Build job; no duplicate Disc_ (folder names unique; index disc numbers unique); numbering continues, never restarts.
- Completed Disc_ outputs are not re-created (the resume skips discs `< discStartIndex`).
- `.archive` remains valid (schema v1); media/destination identity preserved; source-integrity/SHA-256 validation intact (genuine changes would still reject honestly).
- Continuation ends in a genuine completed state (canonical status `complete`).

## 3. DEFECT 2 — DEFINITIVE UNWANTED VERTICAL SCROLLBAR

### 3.1 Investigation
A physical DOM probe (idle vs. running) identified the exact overflow source: on `BUILD ARCHIVE`, the workspace content grows and a `sr-only` (screen-reader-only, `position: absolute`) element — e.g. a hidden Spinner label — is laid out at the bottom of the tall content. Because the application root was `overflow-hidden` but **not a positioned containing block** (`position: static`), that absolutely-positioned descendant's containing block was the initial (viewport/document) containing block, so its overflow extended the **document** (`document.documentElement.scrollHeight` grew from 1020 → 3050), producing a page-level vertical scrollbar in addition to the legitimate main-area scrollbar.

### 3.2 Fix (source of the overflow, not a workaround)
Added `relative` to the application root (`relative flex flex-col h-screen ... overflow-hidden`). The root is now the containing block for its positioned descendants, so `overflow-hidden` actually clips them and the document stays at `100vh`. Legitimate internal scrolling (the main content area, the Archive Plan disc list, the Logs, tables, dialogs) is fully preserved; no broad/global `overflow:hidden` was applied.

### 3.3 Physically verified (suite-m54a)
- Fresh launch: `document.documentElement.scrollHeight` = 1020 (no page scrollbar).
- During `BUILD ARCHIVE`: `scrollHeight` = 1020 (no page scrollbar); the main area scrolls internally; the Archive Plan disc list uses its own contained scroll; window resize remains stable.
- Regression: Catalog Viewer, Global Search, Comparison Workspace, Find Duplicates unaffected.

## 4. Tests
- **Unit — Vitest 1245/67** (unchanged, all green).
- **Physical Electron E2E `suite-m54a.cjs` 22/22 PASS** (real Windows Electron, multi-session, isolated %TEMP% fixtures): plan-ready → build → multi-disc in progress → interrupt → interrupted state present (discStartIndex=10) → save + close → reopen → load project → re-scan → resume prompt → Continue → **true resume → completed**; no duplicate disc folders; `.archive` valid; `index.log` has `build-resumed` + `build-completed`; no page-level scrollbar at idle and during build (`HTML` stays 1020); Geral unchanged (918→918).

## 5. Regression
MB42 + MB46-B + MB47 + MB48 + MB49 + MB49-C + MB49-D + MB49-E + MB50 + MB52 + MB54 all PASS. Gates: tsc 0, vite build 0, check-build-ui 0, check-documentation 0, `node -c` PASS.

## 6. Safety
All invariants preserved (main fs authority, no renderer fs mutation, controlled IPC, `.archive` authoritative, source-integrity/SHA-256 resume validation intact, Recycle Bin, no-overwrite, exact-only cleanup, single engines/guards, interrupted≠completed). No second resume engine, registry or persistence system.

## 7. Remaining limitations
- The resume prompt requires the interrupted build to have written its canonical state (written on every checkpoint and on interrupt); a build interrupted before any checkpoint still resumes as a full run (honest).
- `Save Project & Close` on a never-saved project opens the native save dialog; the project file must exist to reload.

## 8. Final status
**IMPLEMENTATION COMPLETE — AWAITING MANUAL USER AUDIT** — stop after these two corrections; no MB55.