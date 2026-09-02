# PRODUCT MEGA BATCH 25 — DUPLICATE ANALYSIS PHASE 1 (ENGINE HARDENING) — v1.0

**Document:** ARCHIVEMASTER_PRODUCT_MEGA_BATCH_25_DUPLICATE_ANALYSIS_PHASE_1.md
**Date:** 2026-08-29
**Baseline:** v2.3.0 / b496f13 / 14.10-R1
**Audit:** `docs/audit/ARCHIVEMASTER_DUPLICATE_ANALYSIS_AUDIT.md` (read in full)

## 1. Objective
Harden the existing Duplicate Analysis **engine** (correctness/stability/memory/IPC) before any UI expansion. No visual/UI changes. Engine, IPC and integrity only.

## 2. Engine analysed
`electron/duplicateEngine.cjs` (`analyzeDuplicates`, `analyzeImageSimilarity`, `analyzeAll`, `collectDuplicateExclusions`, `hammingSimilarity`), IPC `files:duplicates` + `files:duplicate:progress`, preload `analyzeDuplicates`/`onDuplicateProgress`, consumers `FilesPage`/`CatalogViewer`.

## 3. Root causes found
1. **No cancellation** anywhere in the engine (scan/hash could not be aborted; UI would wait indefinitely).
2. **Full-file buffered SHA-256** via `fs.readFile` → unbounded memory for large files (vs the streaming `computeSha256` already used by Build).
3. **Unthrottled progress IPC** (one send per file).
4. **No result-status distinction** (could not tell SUCCESS/PARTIAL/CANCELLED).
5. **Symlink/reparse points unclassified** (symlinked dirs fell into the file branch).
6. Zero-byte files grouped as exact duplicates (content-correct, now explicitly tested/documented).

## 4. Changes
- `electron/duplicateEngine.cjs`:
  - New `hashFileStream` (streaming SHA-256, 1 MB high-water mark; resolves `null` on mid-stream cancel) + `buildResult` envelope + `groupsFromHashMap` shared builder.
  - `analyzeDuplicates` / `analyzeImageSimilarity` / `analyzeAll` accept optional `isCancelled`; checks during enumeration, per-file stat, per-hash and mid-stream; return `status:'cancelled'` with partial groups on abort.
  - Symlink/reparse classification via `fs.stat` (dir → traverse; file → hash).
  - Results now carry `{ ok, status:'success'|'partial'|'cancelled', cancelled, hasErrors, groups, totalFiles, errors }` — backward-compatible (all old fields preserved).
  - Exports `hashFileStream`, `buildResult` for tests.
- `electron/main.cjs`:
  - `activeDuplicateAnalysis` registry; `files:duplicates` throttles progress (≤1 IPC/100ms, final always sent) and passes `() => ctx.aborted`; **new** `files:duplicates:cancel` handler.
- `electron/preload.cjs`: new `cancelDuplicateAnalysis()`.

## 5. Tests
Extended `electron/__tests__/duplicateEngine.test.cjs` (+8): cancel during hashing (deterministic), cancel mid-stream on large candidates, streaming-vs-buffered SHA-256 parity, hashFileStream null on cancel, >1 MB duplicate detection, zero-byte grouping, directory-junction traversal, `buildResult` status mapping. **30/30 PASS.**

## 6. Gates
tsc 0 · Vitest **782/59 PASS** · vite build PASS · check-build-ui PASS · check-documentation PASS · `node -c` duplicateEngine/main/preload PASS.

## 7. Real Electron runtime (Windows)
`scripts/e2e/suite-m25-engine.cjs`:
- Full `analyzeDuplicates(Geral,'all')`: **totalFiles=909, status=success, errors=0, groups=30** (the dataset contains ~30 duplicate groups). Progress phases `scanning → scanned → hashing → complete` observed.
- Cancellation on a 5×25 MB fixture: cancel IPC landed mid-analysis → **status=cancelled, cancelled=true, ok=true, partial groups=1, resolved (no hang)**.
- Source integrity: `Geral` file count **909 before = 909 after** (read-only analysis; dataset untouched).

## 8. IPC contract changes
- **OLD** `files:duplicates` → `{ ok, groups, totalFiles, errors }`; no cancel; per-file progress.
- **NEW** → adds `status`, `cancelled`, `hasErrors` (old fields preserved); progress throttled; adds `files:duplicates:cancel` (preload `cancelDuplicateAnalysis`). **Impact:** additive; existing consumers (`FilesPage`, `CatalogViewer`) unchanged and safe.

## 9. Limitations / Phase 2
- SHA-256 not cached for the standalone engine (scan-time hashes not reused) — Phase 2 performance.
- No concurrency in hashing (sequential) — Phase 2.
- Cancel-before-start returns `status:'cancelled'`; UI affordances for Pause/Resume/Checkpoint are Phase 2 (UI).
- Multi-root, pre-analysis filters, report UI, Comparison improvements — later phases.

## 10. Next steps
Phase 2: independent Find Duplicates UI (folder picker, filters, progress bar, report), hash cache reuse, bounded concurrency; then Comparison Workspace UX (audit §31–§40).

## 11. Classification
**A — FULLY VALIDATED for Phase 1 scope** (engine correctness, cancellation, memory safety, IPC integrity; unit + real-Electron + filesystem verified; no regressions; source untouched).