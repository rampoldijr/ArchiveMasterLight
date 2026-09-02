# BUILD ARCHIVE UI — CANONICAL ARCHITECTURE

**Document:** BUILD_UI_ARCHITECTURE.md
**Status:** CANONICAL
**Canonical For:** BUILD ARCHIVE UI
**Last Verified:** 2026-08-11
**Related Source Files:**
- src/app/App.tsx
- scripts/check-build-ui.cjs

## Invariant Rules (DO NOT VIOLATE)

1. **Expected Result** is REMOVED. Must never return.
2. **Building Archive modal/popup** is REMOVED. Must never return.  
3. **Current Operation** is the ONLY build progress UI.
4. `currentStepIdx` starts at `-1`, NOT `0`.
5. `setCurrentStepIdx(-1)` on build start, NOT `setCurrentStepIdx(4)`.
6. Progress is IPC-driven (`build:progress` events), not pre-set.
7. Completion only after `buildStatus === "complete"`.
8. `suggestProjectName` must be module-level, not inside `App()`.
9. `FilesPage` rendered as `<FilesPage />`, never `FilesPage()`.
10. **Pause** must use existing backend `build:pause` IPC — no new pause mechanism.
11. **Save** must use existing `build:saveProgress` IPC — no new persistence system.
12. **Resume** must use existing `build:resume` IPC — backend auto-resume on build:start.
13. Pause model: current file finishes atomically, then next `copyOne()` waits.
14. Auto-save (3s interval) + manual save both use same `writeState()` backend.

## State Model

```
currentStepIdx: -1  (neutral, no steps active)
buildStatus: "idle" (hidden)
buildPercent: 0
filesCopied: 0
buildPaused: false
```

## Build Start State

```
setCurrentStepIdx(-1)   // NOT 4
setBuildPercent(0)
setFilesCopied(0)
setBuildStatus("running")
setBuildPaused(false)
```

## Verification Checklist

- [ ] `grep "Expected Result" src/app/App.tsx` returns 0 matches
- [ ] `grep "Building Archive" src/app/App.tsx` returns 0 matches
- [ ] `grep "setCurrentStepIdx(0)" src/app/App.tsx` returns 0 matches
- [ ] `grep "setCurrentStepIdx(4)" src/app/App.tsx` returns 0 matches
- [ ] `grep "suggestProjectName =" src/app/App.tsx` returns 0 matches (no inner const)
- [ ] `grep "FilesPage()" src/app/App.tsx` returns 0 matches (no plain function call)
- [ ] `grep "previewTree" src/app/App.tsx` returns 0 matches
- [ ] `npm run typecheck` passes
- [ ] `npm run lint` passes
- [ ] `npm test` passes
- [ ] `npm run dev:desktop` opens without white screen

## Implemented (FIX 13 / FIX 13.1 / FIX 13.2)

Updated: 2026-08-10 — REGRESSION RECOVERY applied.
Updated: 2026-08-11 — Pause / Save / Resume UI restored.

## Current Operation — Pause / Save / Resume

### UI States

**Running (not paused):**
```
[ Pause ] [ Save ] [ Cancel ]
```

**Paused:**
```
[ Resume ] [ Save ] [ Cancel ]
```

### Button Wiring

| Button | Function | Backend IPC |
|--------|----------|-------------|
| Pause | `pauseBuild()` | `build:pause` → sets `paused = true` |
| Resume | `resumeBuild()` | `build:resume` → sets `paused = false` |
| Save | `saveBuildProgress()` | `build:saveProgress` → `writeState()` |
| Cancel | `stopBuild()` | `build:cancel` → sets `canceled = true` |

### Backend (unchanged)
- `waitIfPaused()` — 250ms polling loop blocks `copyOne()`
- `shouldStop()` — checks `canceled` flag
- Auto-save — every 3s via `setInterval`
- State file — `.archive-state.json` (atomic temp + rename)
- State deleted on success, preserved on cancel/error/pause

## UI Modernization (IMPLEMENTATION 11.0.2)

Updated: 2026-08-15 — visual modernization, invariants preserved (check-build-ui 19/19 PASS).

Workspace vertical order (stacked, never side-by-side):

```
PROJECT CONFIGURATION (Project / Archive Profile / Safety Margin / Organize By / File Types / Date Source / Rules)
[ Scan Source ]   ← dedicated secondary button (busy + cancel states)
ARCHIVE PLAN       ← hidden until scan complete; internal scroll + "More Discs" dialog when > 5 discs
[ BUILD ARCHIVE ]  ← primary button; running → busy STOP BUILD
CURRENT OPERATION  ← hidden while idle; build state reset on new/open/close
LOG VIEWER
```

BUILD-before-scan (the single authorized behaviour change): `startBuild` sets
`pendingBuildRef` and invokes the existing `startScan()`; a running scan is never
duplicated (`activeScanIdRef` guard), and scan failure/cancel clears the pending
build so BUILD never proceeds on incomplete state.

New presentation helpers: `MajorSectionTitle`, `SectionTitle` (restyled),
`ActionButton` (primary/secondary/danger), `Spinner`. Radio/Checkbox remain
decorative `<span>` (no nested `<button>`).

## BUILD-before-scan continuation fix (IMPLEMENTATION 11.0.4)

Updated: 2026-08-15 — corrected the pending-build continuation (runtime verified).

The original continuation ran `setTimeout(() => runBuildRef.current(), 0)` on scan
completion. Because `runBuildRef` is refreshed in a passive effect, the timer could
fire with a stale `runBuild` closure whose `archivePlan` was still `null`, raising
"No archive plan available" after a successful auto-scan.

Fix: the continuation is now a `useEffect` keyed on `archivePlan`. When
`pendingBuildRef` is set and `archivePlan` becomes available (non-empty discs), the
pending build is invoked through the fresh `runBuildRef.current`. `pendingBuildRef`
and `runBuildRef` are retained; no second plan system or recalculation was added.
An empty scan (`total === 0`) clears the pending flag.

## Multi-disc build contract fix (IMPLEMENTATION 11.0.5)

Updated: 2026-08-15 — corrected the Archive Plan → Build Output multi-disc contract.

The build executes the server plan (`electron/plan.cjs`, via `plan:build` IPC) — NOT
the client `archivePlan` used for display. `runBuild()`'s `buildPlan` call previously
omitted `safetyMargin`, `customSize`, and `customSizeUnit` from `options`, so the server
plan computed `NaN` effective capacity (`Math.max(0, undefined)`) and collapsed every
file into `DISC_001` regardless of the displayed plan.

Invariant: the server plan must receive the SAME capacity options as the client plan.
`runBuild()` now passes `safetyMargin`, `customSize` (custom profile only), and
`customSizeUnit` (custom profile only) — mirroring the client plan effect. The physical
build must materialize every planned disc (`DISC_001`…`DISC_N`) with the assigned files;
a parity test (`src/engine/__tests__/serverPlanParity.test.ts`) locks client/server plan
equivalence for multi-disc inputs.



