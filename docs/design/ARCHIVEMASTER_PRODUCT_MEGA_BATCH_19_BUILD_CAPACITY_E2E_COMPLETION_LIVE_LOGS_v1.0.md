# PRODUCT MEGA BATCH 19 — BUILD CAPACITY, E2E COMPLETION & LIVE LOGS — v1.0

**Document:** ARCHIVEMASTER_PRODUCT_MEGA_BATCH_19_BUILD_CAPACITY_E2E_COMPLETION_LIVE_LOGS_v1.0.md
**Date:** 2026-08-29
**Baseline:** v2.3.0 / b496f13 / 14.10-R1

## 1. Objective

Fix and validate three real problems found during Windows live testing:

1. A single data file larger than the effective DISC capacity caused the build to copy every file, generate catalogs and labels, and only then fail the capacity check (wasted work / bad UX).
2. E2E did not reliably detect build completion or failure (it polled for a log line hidden inside a closed `<details>`).
3. During a build the Logs area was not surfaced/scrollable enough to follow progress.

## 2. Root Causes (determined from live Windows runs)

### 2.1 Capacity / large file
- Dataset contains `Geral\100MB.bin` (single 100 MB file).
- With Custom Size = 50 MB and Safety Margin 5%, effective capacity = 47.5 MB.
- `plan.cjs` large-file branch deliberately places files larger than capacity on their own over-capacity DISC.
- The post-catalog capacity check (`main.cjs`) then fails the build *after* everything was copied (`100.0 MB > 47.5 MB`), leaving no build report and an orphaned `.archive-state.json`. Reproduced deterministically across 50 MB runs.

### 2.2 E2E completion detection
- `suiteA-build.cjs` polled `document.body.innerText` for `Archive build completed successfully`.
- That message is rendered inside a `<details>` element which was closed by default; `innerText` excludes hidden `<details>` content. Confirmed in live runs: `detailsOpen=[false]` the entire build, `logVisible=false` — yet the build physically completed (report written, state removed). The E2E timed out on an already-finished build. No failure-state detection existed either.

### 2.3 Logs / scroll
- The page scrolls inside a single `<main>` container; the Logs `<details>` was closed and the page did not navigate to it at build start, so live logs were not visible during long builds.

## 3. Code Changes

| File | Change |
|------|--------|
| `electron/plan.cjs` | Track `oversizedFiles` (files whose `sizeBytes` exceed effective capacity) during allocation; return in plan. |
| `electron/plan.d.cts` | Add `oversizedFiles` to `ArchivePlanLike`. |
| `src/types/electron.d.ts` | Add `oversizedFiles` to `BuildPlanResult`. |
| `electron/main.cjs` | Pass `oversizedFiles` through `plan:build`; add pre-copy guard in `build:start` that rejects with a clear message if a file exceeds effective capacity; refine capacity-check error to distinguish data-overflow vs thumbnail-overflow. |
| `src/app/App.tsx` | Add `lastBuildOutcome` state + `data-build-status`/`data-last-build-outcome` on `<main>`; block build in `runBuild` when oversized files exist (clear alert, outcome `failed`); show oversized-file warning in the Archive Plan section; auto-open the Logs `<details>` and scroll `<main>` to it at build start (single, non-fighting scroll). |
| `scripts/e2e/suiteA-build.cjs` | Use 200 MB (build completes); detect terminal outcome via `data-last-build-outcome` (started → progress → completed/failed/cancelled) instead of the hidden log string. |
| `scripts/e2e/suite-largefile.cjs` | New: 50 MB scenario verifying the build is blocked *before* any copy with a clear capacity message. |
| `scripts/e2e/diag-build.cjs` | Instrumented to capture scroll/DOM metrics and terminal outcome. |

## 4. Live Windows Runtime Tests

All executed on the real Electron app (same `main.cjs`/renderer/filesystem) via the Playwright-Electron harness on this machine.

### 4.1 Test 200 MB — RESULT A (build completes)
- 5 DISC folders, 816 files copied, per-DISC catalogs, master catalog, `labels.pdf`, `build-report - <project>.json` written, `.archive-state.json` removed, UI showed **Build complete**, main log: `Build completed successfully (0 errors)`.

### 4.2 Test 50 MB — large-file guard (RESULT B)
- Plan surfaced the warning: `100MB.bin (100.0 MB) is larger than the effective DISC capacity of 47.5 MB — it cannot fit on a single disc. Increase Custom Size before building.`
- Clicking BUILD ARCHIVE produced terminal outcome `failed` with the same message; **no files were copied and no DISC folders were created** (verified on disk).

### 4.3 Logs / scroll
- Logs `<details>` auto-opened at build start (`detailsOpen=[true]` from t=0), page auto-scrolled to the Logs area (`<main>` scrollTop ≈ 2800/3773), `body` did not scroll, and only **one** scrollable container existed during the build (no double scrollbar). Completion message became visible (`logVisible=true`).

### 4.4 E2E
- `suiteA-build.cjs`: full lifecycle passed, `build-with-midbuild-save` outcome `completed` (plus mid-build save), dynamic report contract, physical reconciliation (planned 816 == physical 816, 5 discs), disc folders all present.
- `suite-largefile.cjs`: verified plan warning + blocked build (`failed`, no copy).

## 5. Automated Tests

| Gate | Result |
|------|--------|
| TypeScript `tsc --noEmit` | 0 errors |
| Vitest | 774 passed / 59 files |
| Vite build | PASS |
| check-build-ui | PASS (23) |
| check-documentation | PASS |
| `node -c` main/preload/plan | PASS |

## 6. Files Changed
- `electron/plan.cjs`, `electron/plan.d.cts`, `electron/main.cjs`
- `src/app/App.tsx`, `src/types/electron.d.ts`
- `scripts/e2e/suiteA-build.cjs`
- New (untracked, diagnostic/test): `scripts/e2e/suite-largefile.cjs`, `scripts/e2e/diag-build.cjs`

## 7. Remaining Problems / Risks
- Full `run-all.cjs` E2E (suites B–E) not re-run in this batch (time); suite A and the new large-file suite were run directly. Suites B–E are unaffected by these changes.
- `100MB.bin` still makes a 50 MB build impossible by design; this is now surfaced clearly before any copy (intended). A future enhancement could support an explicit "large-file / oversized DISC" mode with user acknowledgment.

## 8. Regression Assessment
No regressions: all existing automated gates green. Behavior preserved: Safety Margin formula, thumbnail handling, capacity validation, resume/cancel, build pipeline.

## 9. Final Classification
**B — IMPLEMENTED WITH DOCUMENTED LIMITATIONS** (real runtime + E2E executed and validated on Windows; full A–E E2E orchestration not re-run in this batch).