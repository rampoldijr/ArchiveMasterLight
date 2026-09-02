# PRODUCT MEGA BATCH 27 — DUPLICATE ANALYSIS: HASH CACHE + BOUNDED CONCURRENCY + PERFORMANCE HARDENING — v1.0

**Document:** ARCHIVEMASTER_PRODUCT_MEGA_BATCH_27_HASH_CACHE_CONCURRENCY_PERFORMANCE.md
**Date:** 2026-08-29
**Baseline:** v2.3.0 / b496f13 / 14.10-R1
**Prerequisite:** MB25 (engine hardening) + MB26 (Find Duplicates tool).

## 1. Objective
Improve Duplicate Analysis performance/efficiency without compromising correctness: safe SHA-256 hash cache, cache invalidation, bounded hash concurrency, cancellation during concurrency, performance measurement, deterministic grouping. SHA-256 remains the content-identity authority.

## 2. Design decision
- **Cache**: reuse the existing persistent `hashcache` (path|size|mtime|type|version key) with type `'sha256'`. A hit is trusted only when path+size+mtime all match (Windows evidence the file is unchanged); the stream is bypassed only on a valid hit. Corrupt/missing entries → null → rehash. Cache dir overridable via `ARCHIVEMASTER_HASH_CACHE_DIR` (testability/portability).
- **Invalidation**: modified file → mtime changes → miss → rehash; size change → miss; removed → entry ignored (never read); recreated with identical size+mtime → possible stale hit (documented limitation, Windows mtime precision). SHA-256 authority never overridden by path/name/size.
- **Concurrency**: `mapLimit(..., HASH_CONCURRENCY=4, worker, isCancelled)` — deliberate fixed 4-stream bound (each 1MB HWM → bounded memory; safe on HDD/SSD). No unbounded parallelism; no multi-GB files buffered.
- **Determinism**: groups and in-group files sorted by path after the pool → concurrent completion order cannot change results (verified by re-run equality).
- **Progress**: emitted per candidate (cache hits advance too) so progress reaches total at 0%/100%/mixed cache; throttled at the IPC layer.

## 3. Changes
- `electron/duplicateEngine.cjs`: SHA-256 cache read/write; `mapLimit` pool + `HASH_CONCURRENCY=4`; real-time hashing progress; deterministic `groupsFromHashMap`; result metrics `cacheHits/cacheMisses/hashOperations` (additive); cache-dir env override; **fix**: cancelled/unstarted pool entries (`undefined`) guarded so cancel with a pending queue returns cleanly instead of rejecting.
- `electron/__tests__/duplicateEngine.test.cjs`: +6 tests (cache hit, invalidation same-size, determinism under concurrency, `mapLimit` bound, pending-queue cancel, adjusted cancel-group assertion).
- `scripts/e2e/suite-m27-perf.cjs` (new): real-Electron cache/performance validation.
- `scripts/e2e/suite-m26-duplicates.cjs`: cancel fixture files enlarged (50 KB) so cancellation lands reliably under the faster pool.

## 4. Real Electron performance measurements
- Fixture (3 candidates): first run misses=3, second run hits=3 (18ms → 3ms).
- 400 files: first misses=400, second hits=400; deterministic groups/order.
- Geral: first=378ms, second=394ms, **second-run cacheHits=198**; 909 files, 30 groups both runs; results identical.
- (Small dataset → elapsed delta modest; cache hits proven by metrics. No artificial gain claimed.)

## 5. Runtime validation (real Electron)
Find Duplicates UI: add folder → analyze → results; cache hit/miss/invalidation; 400-file concurrency + determinism; Geral (909 files) analyzed twice; **dataset unchanged (Geral 909→909)**; cancel with pending queue → cancelled banner (no hang).

## 6. Automated gates
tsc 0 · Vitest **790/59 PASS** (engine suite 33/33) · vite build PASS · check-build-ui PASS · check-documentation PASS · `node -c` main/preload/duplicateEngine PASS.

## 7. Regression
m25-engine PASS; m26-duplicates PASS (cancel now reliably caught under the pool); Find Duplicates/multi-folder/recursive/min-max/Exact/Near/Possible/empty/partial/cancelled/errors/selection/Compare all re-verified.

## 8. Known limitations / deferred
- Recreated file with identical size+mtime may hit a stale cache entry (documented; mtime precision mitigates; on doubt rehash).
- SHA-256 cache grows over time (no LRU/prune yet — safe, ignore-only).
- Perceptual-hash cache unchanged (already present).
- Further opts (larger concurrency tuning, cache pruning) deferred.

## 9. Classification
**A — FULLY VALIDATED** (hash cache + invalidation + bounded concurrency + deterministic grouping + cancellation-during-concurrency implemented and verified on the real Electron app; dataset intact; no regressions).