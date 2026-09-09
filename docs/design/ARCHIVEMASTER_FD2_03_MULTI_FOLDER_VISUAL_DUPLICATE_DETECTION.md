# ARCHIVEMASTER — FD2.03 MULTI-FOLDER VISUAL DUPLICATE DETECTION
## Architectural Design & Certification Document

**Milestone:** `FD2.03 — MULTI-FOLDER VISUAL DUPLICATE DETECTION`  
**Subsystem:** Find Duplicates / Multi-Root Visual Similarity Engine & Presentation Layer  
**Predecessors:** `FD1.00`, `FD2.00`, `FD2.01`, `FD2.02`  
**Status:** IMPLEMENTED & CERTIFIED  
**Date:** September 2026  

---

## 1. Executive Summary

Milestone **FD2.03** evolves ArchiveMaster's Find Duplicates subsystem into a unified, multi-root duplicate detection engine. It allows users to select arbitrary combinations of directories, nested folders, and drives across the filesystem and analyzes them as a single global candidate universe, eliminating root-boundary isolation while maintaining complete provenance metadata and strict deletion safety.

### Core Accomplishments
1. **Normalized Global File Universe**:
   - Discovers and tracks files across multiple roots with stable identity metadata (`path`, `name`, `size`, `mtime`, `birthtime`, `root`, `relativePath`, `rootId`).
   - Physical deduplication (`seenPaths`) prevents identical files from being indexed twice due to nested root selections, drive overlaps, or symlinks.
2. **Global Visual Indexing & Cross-Root Candidates**:
   - Single Multi-Index Hashing (MIH) 4-chunk inverted index maps all signatures across all selected roots.
   - Candidate retrieval detects visual pairs across different roots without artificial root-boundary restrictions.
3. **Preservation of Certified Taxonomies & Calibration**:
   - Preserves 4-tier taxonomy (`exact`, `exact_visual`, `near`, `possible`) from FD2.02.
   - Preserves continuous monotonic sensitivity curve ($S \in [10, 100] \to T \in [20, 98]$) from FD2.01.
   - Preserves 4-way rotation invariance (0°, 90°, 180°, 270°) and DCT+dHash perceptual signatures from FD2.00.
4. **Root-Aware UI Presentation**:
   - `resultsPresentation.ts`: Pure helpers updated with `root`, `relativePath`, and `rootId` on rows and presentation files. Added root filtering support.
   - `FindDuplicatesPage.tsx`: Group file lists and tables render root tags and relative paths.
   - `ComparisonWorkspace.tsx`: Displays originating root and relative path in side-by-side file comparisons.
5. **Safety Invariants Maintained**:
   - Exact duplicate detection remains 100% SHA-256 bitwise authoritative.
   - All visual duplicate groups (`exact_visual`, `near`, `possible`) remain strictly blocked from automatic deletion (`status: 'BLOCKED'`).
   - Source dataset `Geral` remains 100% bit-for-bit immutable.

---

## 2. Architecture & Pipeline

```
                 FIND DUPLICATES
                       │
              ┌────────┴────────┐
              │                 │
          Exact Engine      Visual Engine
              │                 │
           SHA-256          Signature v2
                                │
                         Global Visual Index
                                │
                       Cross-Root Candidates
                                │
                       Multi-Signal Comparison
                                │
                         Sensitivity Engine
                                │
                         Classification
                                │
              ┌─────────────────┼─────────────────┐
              │                 │                 │
            EXACT         EXACT_VISUAL          NEAR
                                                │
                                            POSSIBLE
                                │
                       Explainable Results
                                │
                       Comparison Workspace
```

### Discovery & Multi-Root Normalization
- `pruneRoots(roots)`: Normalizes paths, removes exact duplicates (case-insensitive on Windows), and drops descendant directories if their ancestor root is also selected.
- `stack`: Traversal stack initializes with `{ dir: root, rootPath: root, rootId: index }` and propagates root identity to all nested subdirectories.
- `seenPaths`: Normalization lookup prevents duplicate traversal and ensures physical file uniqueness.

---

## 3. Benchmark Performance Metrics

Measured on synthetic multi-root image test datasets:

| Population Size | Multi-Root Setup | Indexing & Retrieval Time | Memory Footprint |
| :--- | :--- | :--- | :--- |
| **100 Images** | 3 Distinct Roots | **2.62 ms** | < 15 MB |
| **500 Images** | 3 Distinct Roots | **10.47 ms** | < 25 MB |
| **1,000 Images** | 3 Distinct Roots | **22.17 ms** | < 40 MB |

---

## 4. Test Suite & Verification Matrix

| Test Suite | Scope | Result |
| :--- | :--- | :--- |
| `findDuplicatesMultiFolder.test.cjs` | 25 unit tests (`MULTI-01` to `MULTI-25`) validating multi-root visual matches, cross-root formats, cross-root rotation, 3-folder grouping, error isolation, cache separation, cleanup safety, and Geral immutability | **25/25 PASSED** |
| `suite-fd2-03-multi-folder.cjs` | E2E integration script verifying cross-root exact, exact visual, near rotation, 3-root groups, overlapping root pruning, sensitivity monotonicity, cleanup safety blockage, and source dataset immutability | **9/9 PASSED** |
| `vitest run` (Full Engine & UI) | Complete regression test suite across 116 test files (1,763 tests) | **1763/1763 PASSED** |
| `tsc --noEmit` | Strict TypeScript static analysis | **0 ERRORS** |
| `npm run build:web` | Production Vite bundle build | **BUILD CLEAN (2.18s)** |
| `Geral` Reference Dataset | 1,468 files, 151 dirs, 2,845,997,942 bytes audit | **100% BIT-FOR-BIT UNCHANGED** |
