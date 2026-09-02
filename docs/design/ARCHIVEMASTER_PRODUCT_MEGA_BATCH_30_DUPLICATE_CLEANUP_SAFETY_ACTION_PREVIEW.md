# PRODUCT MEGA BATCH 30 — DUPLICATE CLEANUP SAFETY & ACTION PREVIEW — v1.0

**Document:** ARCHIVEMASTER_PRODUCT_MEGA_BATCH_30_DUPLICATE_CLEANUP_SAFETY_ACTION_PREVIEW.md
**Date:** 2026-08-29
**Baseline:** v2.3.0 / b496f13 / 14.10-R1
**Protected subsystems:** MB25–29 (engine, cache, concurrency, Find Duplicates, Comparison Workspace, reporting) — unchanged.

## 1. Objective
Non-destructive **Cleanup Action Preview**: prepare a future duplicate-cleanup decision (keeper + candidates + safety states) with ZERO filesystem mutation. ANALYSIS → PREVIEW only; NO execution.

## 2. Architecture
New pure model `cleanupPreview.ts` consumes the existing analysis result + an explicit per-group keeper map. FindDuplicatesPage adds keeper selection (group cards + Comparison Workspace) and a **Cleanup Preview** section. Nothing executes; no cleanup IPC added.

## 3. Safety model
- `CleanupGroupPreview`: groupId, groupNumber, classification, files, keeper, candidates, totalSize, recoverableSize, warnings, blockers, status (`ready|warning|blocked`), operationType (representation only).
- `CleanupActionPreview`: totals over **prepared groups** (those with a keeper): groups, files, candidates, recoverable; aggregate status.
- Keeper: explicit user choice, **at most one per group**; keeper never among candidates; ≥1 candidate required.

## 4. Classification rules
- Exact: requires SHA-256 (missing → blocker); ready when keeper chosen.
- Near: warning "not confirmed to be identical" (never treated as exact).
- Possible: warning "automatic cleanup is unsafe; confirm explicitly".
- No fabricated percentages — uses engine data only.

## 5. Validation / blockers
Blocked when: no keeper, keeper not in group (stale), missing path, missing SHA-256 (exact), unknown classification, <2 files, no candidates. Blocked previews show `BLOCKED` and their blockers; nothing appears executable.

## 6. UI
- FindDuplicatesPage group cards: per-group **Keeper** select + KEEP badge on the chosen file.
- ComparisonWorkspace: per-file **Set as Keeper** (optional `keeperPath`/`onChooseKeeper`); the chosen keeper syncs back to the preview.
- **Cleanup Preview** section: status badge (READY/WARNING/BLOCKED) + "Preview only — no files will be changed."; summary MetricTiles (Selected groups, Files reviewed, Cleanup candidates, **Potential space to recover** — candidates only); per-group breakdown (KEEP full path / CANDIDATE full paths / classification / warnings / blockers); keeper-less groups shown as BLOCKED. **No execute control exists.**

## 7. Files changed
`cleanupPreview.ts` (new) + `cleanupPreview.test.ts` (new); `FindDuplicatesPage.tsx`; `ComparisonWorkspace.tsx`; `scripts/e2e/suite-m30-cleanup.cjs` (new).

## 8. Tests
- Unit (`cleanupPreview.test.ts`, 16): keeper/candidates, single-keeper invariant, recoverable excludes keeper, 3/4-file groups, exact-requires-SHA-256, near/possible warnings, missing/stale keeper → blocked, missing path → blocked, aggregate status, determinism, totals over prepared groups, classification derivation. **16/16 PASS.**
- E2E (`suite-m30-cleanup.cjs`, 20 checks): keeper via group select + via workspace, READY/BLOCKED, full paths, Exact classification, candidate counts (1/2/3 for 2/3/4-file groups), multi-group summary, keeper-less blocker, **no execute control (0 destructive buttons)**, no crash; **fixture snapshot identical before/after** and **Geral 909→909**. **All PASS.**

## 9. Security
Renderer gains no filesystem access; no new privileged/cleanup IPC; no destructive function reachable from the preview; paths shown in full (never shortened ambiguously); ZERO mutation proven by snapshot.

## 10. Final safety statement
**"Cleanup Preview does not modify files."** — verified: fixture file count/names/sizes identical before and after all preview interactions; Geral unchanged.

## 11. Regression
tsc 0 · Vitest **823/59 PASS** · vite build PASS · check-build-ui PASS · check-documentation PASS · `node -c` PASS. MB25–MB29 E2E suites all PASS. Engine, cache, concurrency, Find Duplicates, Comparison Workspace, reporting, Catalog, Build untouched.

## 12. Limitations / deferred
- Near/Possible runtime fixtures are not reliably producible by the engine; their safety rules are unit-verified.
- Execution engine (MB31: Move/Recycle Bin/Delete, confirmation, validation, audit, undo) intentionally NOT implemented.

## 13. Classification
**A — FULLY VALIDATED** (non-destructive cleanup preview: keeper selection, candidates, classification, READY/WARNING/BLOCKED, full paths, potential-space summary, no execute control; zero filesystem mutation verified; no regressions).