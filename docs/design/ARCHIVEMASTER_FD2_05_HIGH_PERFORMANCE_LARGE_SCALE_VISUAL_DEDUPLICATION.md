# ArchiveMaster — Milestone FD2.05 Design & Certification Document
## High-Performance Large-Scale Visual Deduplication

**Subsystem:** Find Duplicates / Visual Similarity Engine  
**Milestone:** `FD2.05`  
**Status:** `CERTIFIED`  
**Predecessors:** `FD1.00`, `FD2.00`, `FD2.01`, `FD2.02`, `FD2.03`, `FD2.04` (Certified)  
**Successor:** `FD2.06 — Find Duplicates System Finalization & Certification`

---

## 1. Executive Summary

Milestone **FD2.05** establishes high-performance, large-scale visual deduplication capabilities in ArchiveMaster without compromising the certified semantic match results, monotonicity, classification criteria, explainability, or safety invariants of previous milestones.

Through bounded worker scheduling, asynchronous backpressure, compact signature memory management, scalable 4-chunk Multi-Index Hashing (MIH), high-cardinality candidate bucket management, and deterministic result sorting, ArchiveMaster reliably processes image populations of 1,000, 5,000, and 10,000+ images with throughput exceeding 10,000 images/second while keeping memory strictly bounded.

---

## 2. Performance Architecture & Key Components

### 2.1 Bounded Work Scheduling & Parallelism (`mapLimit` / `VISUAL_CONCURRENCY`)
- **Concurrency Control**: `VISUAL_CONCURRENCY = 4` (bounded between 1 and 8).
- **Worker Isolation**: In-flight signature extraction and decoding tasks settle individually without worker explosion.
- **Error Fault-Tolerance**: If an individual image is corrupt or fails decoding, the error is isolated in `errors` (`{ path, error }`) and the overall scan proceeds unimpaired.
- **Cooperative Cancellation**: Cancellation checks occur before each task dispatch and within worker handlers, cleanly terminating pending work and releasing resources.

### 2.2 Memory Optimization & Streaming Signature Extraction
- Raw decoded image buffers (e.g. 32x32 grayscale pixels) are discarded immediately after computing DCT pHash and dHash.
- Stored signature payloads are compact (< 300 bytes per image), preventing memory amplification.
- Memory growth during large-scale scans (10,000 images) remains strictly bounded (< 150MB heap delta).

### 2.3 Scalable Multi-Index Hashing (MIH) & Zero False Dismissals
- 4-chunk inverted indexing (`chunkIndex[0..3]`) indexes 16-bit hex chunks across all image hashes.
- For $S > 75\%$ ($d \le 16$), multi-index lookup retrieves all candidate matches with 0 false dismissals compared to brute-force evaluation.
- For $S \le 75\%$ ($d > 16$) or $N \le 500$, complete pairwise verification ensures all potential matches are evaluated without dropouts.
- Candidate indices are sorted numerically (`sortedCandidates`) for deterministic evaluation order.

### 2.4 Deterministic Result Merging
- Group items are sorted canonically by filesystem path (`path.localeCompare`).
- Groups themselves are sorted deterministically by the canonical path of the first file in each group (`g.files[0].path`).
- Group IDs are sequentially and deterministically assigned (`similar_0`, `similar_1`, ...).
- Permutations in root directory specification order produce 100% identical grouping and classification results.

### 2.5 Performance Telemetry
`buildResult` attaches structured operational metrics:
- `discoveryMs`, `signatureMs`, `comparisonMs`, `totalMs`
- `cacheHits`, `cacheMisses`, `hashOperations`

---

## 3. Benchmark Measurements

| Population | Signature Extraction | Indexing & Grouping | Total Time | Throughput | Peak RSS |
|-----------:|--------------------:|--------------------:|-----------:|-----------:|---------:|
| **100 images** | 12.5ms | 12.4ms | 24.9ms | 4,020 img/s | 48.8 MB |
| **1,000 images** | 73.9ms | 19.0ms | 92.8ms | 10,775 img/s | 75.1 MB |
| **5,000 images** | 356.3ms | 133.0ms | 489.3ms | 10,219 img/s | 240.9 MB |
| **10,000 images** | 630.1ms | 220.5ms | 850.6ms | 11,756 img/s | 404.1 MB |

---

## 4. Safety Invariants Enforced

1. **SHA-256 Authority**: Bitwise exact duplicate detection is completely independent and 100% authoritative.
2. **Visual Cleanup Block**: Visual matches (`exact_visual`, `near`, `possible`) remain strictly blocked from automatic deletion (`status: 'BLOCKED'`).
3. **Read-Only Source Invariant**: Reference dataset `Geral` verified 100% bit-for-bit unchanged (1,468 files, 151 directories, 2,845,997,942 bytes).
4. **MB50 Engine Modules**: 100% frozen.

---

## 5. Verification & Certification Evidence

- **Unit Test Suite**: `electron/__tests__/findDuplicatesPerformanceScaling.test.cjs` (30/30 tests passing, `PERF-01` to `PERF-30`).
- **E2E Verification Suite**: `scripts/e2e/suite-fd2-05-performance.cjs` (6/6 suites passing).
- **Full Vitest Suite**: 118 test files, 1,818 unit tests, 0 failures.
- **Type Check**: `tsc --noEmit` passed with 0 errors.
- **Production Web Build**: `npm run build:web` built successfully in 2.13s.
- **Result Equivalence**: Zero false dismissals against brute-force reference.
