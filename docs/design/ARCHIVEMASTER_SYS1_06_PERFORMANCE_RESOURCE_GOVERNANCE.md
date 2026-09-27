# ARCHIVEMASTER — SYS1.06: PERFORMANCE & RESOURCE GOVERNANCE DESIGN DOCUMENT

**Status**: Certified Complete  
**Milestone**: SYS1.06 — Performance & Resource Governance  
**Domain**: System Foundation & Operational Reliability  
**Authority**: Main Process Resource Governance & Lifecycle Authority  

---

## 1. Executive Summary

Milestone **`SYS1.06 — PERFORMANCE & RESOURCE GOVERNANCE`** establishes bounded, predictable, observable, cancellable, and safe resource consumption across ArchiveMaster.

The mission of SYS1.06 is to ensure that CPU, memory, disk I/O, worker concurrency, IPC bandwidth, and background operations remain strictly bounded and resilient under heavy or concurrent workloads without altering certified core functionality (MB50 core archive engine, FD2.08 duplicate detection & deletion safety, SYS1.00–SYS1.05 system foundations).

---

## 2. Performance & Resource Inventory

| Domain / Operation | CPU Profile | Memory Profile | Disk I/O Profile | Concurrency Model | Cancellation Model | Progress / IPC Reporting | Governance Strategy |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Workspace Scan (`scan:start`)** | Moderate (metadata classification, format detection) | Bounded in-memory list flushed to temp DB | Sequential directory traversal + metadata `stat` | Single active scan per application (`activeScans`) | Cooperative check at directory/file loops (`scan:cancel`) | Throttled (every 500 files during discovery, phase events) | Single active workspace scan enforced on Main process; bounded temp DB flush |
| **Hashing (`computeSha256`, `sha256File`)** | Intensive (SHA-256 digest calculation) | 1MB streaming buffer (`highWaterMark: 1 << 20`) | Sequential stream reads from disk | Bounded worker pool (`runPool`, max 8 concurrent) | Cooperative cancellation flag per stream chunk | Emitted per batch/phase transition | Size pre-filtering: only files with duplicate sizes are hashed |
| **Duplicate Analysis (`files:duplicates`)** | Intensive (DCT pHash/dHash + SHA-256) | Bounded visual signature cache | Multi-root traversal with duplicate pruning | `HASH_CONCURRENCY = 4`, `VISUAL_CONCURRENCY = 4` | Idempotent cancellation (`ctx.aborted`) | Throttled progress (100ms minimum interval) | Single active analysis; `mapLimit` bounded workers; size pre-filter; ignore list pre-filter |
| **Archive Building (`build:start`)** | Moderate (copy coordination, index generation) | Streaming stream-to-stream pipes (`copyFileWithStreams`) | Intensive write throughput to physical destinations | Clamped `parallelCopies` (`[1, 16]`, default 4) | Cooperative cancellation at file/disc boundaries | Sampled 500ms progress timer + batch checkpoints (every 25 files / 3s) | Destination capacity reservation (5% margin checked continuously); atomic `.part` copy |
| **Archive Verification (`archive:verify`)** | Intensive (Full SHA-256 verification) | 1MB streaming buffer per file | High sequential read bandwidth | Bounded concurrency (`CONCURRENCY = 4`) | Cooperative cancellation check per file | Emitted on phase and percent intervals | Read-only guarantees; bounded worker pool |
| **Catalog Server (`server:start`)** | Minimal (Node HTTP server) | Ephemeral request buffers | Direct stream pipe to response | Bounded to `127.0.0.1:0` dynamic loopback | Server `.close()` on demand and shutdown | N/A | `safeResolve` directory traversal protection; protected catalog file exclusion |
| **AI Inference (`ollama:infer`)** | Heavy (Local LLM inference via Ollama) | Bounded max request (16KB) / max response (8KB) | None (HTTP loopback) | `MAX_CONCURRENT_INFERENCES = 2` | `AbortController` signal per request | Per-request promise | Request queue/limit rejection (`concurrency-limit-exceeded`); 30s timeout cap |
| **Persistence (`writeJsonAtomic`)** | Minimal (JSON serialization) | Ephemeral payload buffer | Atomic rename with `fsync` (`handle.sync()`) | Mutex serialized per destination file path (`writeChains`) | N/A | Logged on warning/quarantine | Non-destructive corruption quarantine; `fsync` before rename; unique temp filenames |
| **Filesystem Search (`files:search`)** | Minimal (String matching) | Bounded result array | Directory tree traversal | Single asynchronous traversal | Halts traversal when max limit reached | Synchronous return | Early break at `maxResults = 500` (prevents walking unbounded deep trees) |
| **Lifecycle & Telemetry (`app:getLifecycleState`)** | Negligible (Process info) | Snapshot process memory info | None | Synchronous inspection | N/A | On-demand IPC query | Exposes RSS, heapTotal, heapUsed, external memory, active operation counters |
| **Shutdown (`appLifecycle.shutdown`)** | Minimal (Resource teardown) | Buffer release | Synchronous flush of interrupted state | Sequential shutdown hooks with 5s timeout | Aborts all active operations | Logged to application log | Safe job reconciliation to `interrupted`; servers closed; timers cleared |

---

## 3. Resource Governance Principles & Architecture

### Hierarchy of System Priorities:
```
CORRECTNESS
    ↓
SECURITY
    ↓
DATA INTEGRITY
    ↓
RESOURCE SAFETY
    ↓
PERFORMANCE
    ↓
OPTIMIZATION
```

1. **CPU & Worker Governance**:
   - Parallel workers are bounded across all subsystems (`runPool` clamped to `[1, 16]`, `duplicateEngine` clamped to 4, `archiveVerifier` clamped to 4).
   - Local AI inference is strictly capped to `MAX_CONCURRENT_INFERENCES = 2` to prevent starving system CPU/RAM.

2. **Memory & Streaming Governance**:
   - Large files are never buffered in full memory: all copies, hashes, and downloads use streaming pipes (`createReadStream` / `createWriteStream`).
   - Scan page queries (`scan:loadPage`) enforce strict bounds (`offset >= 0`, `limit in [1, 1000]`).
   - Error history retains a maximum of 1,000 entries in memory.

3. **Disk I/O Governance**:
   - Duplicate analysis uses root pruning (`pruneRoots`) to eliminate redundant disk scans of nested directories.
   - Size pre-filtering avoids hashing files with unique byte sizes.
   - `searchDirectory` breaks traversal immediately when the maximum result count (500) is reached.
   - `stats.atime` is permanently prohibited across all modules.

4. **IPC & Renderer Backpressure Governance**:
   - Duplicate analysis progress is throttled to at most one IPC event every 100ms.
   - Archive build progress uses a 500ms sampling timer rather than per-file event spamming.
   - Checkpoints are batched (every 25 files copied or every 3 seconds).

5. **Lifecycle Accounting & Clean Teardown**:
   - `lifecycleManager` tracks all active scans, builds, verifications, duplicate analyses, inferences, and catalog servers.
   - Graceful shutdown runs registered hooks with 5-second timeouts, halts background servers and workers, and reconciles running jobs to `interrupted`.
   - Stale temporary files (`.tmp-*` older than 24h) are unlinked on startup.

---

## 4. Verification & Certification Evidence

- **Unit Test Suite (`electron/__tests__/performanceResourceGovernance.test.cjs`)**: 12/12 tests PASS (100%).
- **E2E Suite (`scripts/e2e/suite-sys1-06-performance-resource-governance.cjs`)**: 8/8 checkpoints PASS (100%).
- **Full Vitest Suite**: 131 test files, 2,050 tests PASS (100% GREEN).
- **All E2E Milestone Suites**: SYS1.06, SYS1.05, SYS1.04, SYS1.03, SYS1.02, BH1.00, SYS1.01 all PASS (100%).
- **Static Analysis & Build**: TypeScript (`tsc --noEmit`) 0 errors, Vite build (`npm run build:web`) 0 errors.
- **Reference Dataset (`Geral`)**: Exactly 1,468 files, 151 dirs, 2,845,997,942 bytes (100% pristine).
- **Git Commit Discipline**: 0 unauthorized git commits.

---

## 5. Certification Status

**SYS1.06 — PERFORMANCE & RESOURCE GOVERNANCE IS OFFICIALLY CERTIFIED COMPLETE.**
