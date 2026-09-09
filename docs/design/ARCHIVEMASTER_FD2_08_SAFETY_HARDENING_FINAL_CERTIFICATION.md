# ARCHIVEMASTER — SPECIFICATION & ARCHITECTURE DESIGN

## `FD2.08 — SAFETY HARDENING, DELETION AUTHORITY & FINAL CERTIFICATION`

> **Status:** CERTIFIED COMPLETE  
> **Subsystem:** Find Duplicates — Safety, Cleanup & Certification  
> **Date:** September 2026  
> **Repository:** `C:\ronaldo-dev\ArchiveMaster`  
> **Predecessors:** `FD1.00`, `FD2.00`, `FD2.01`, `FD2.02`, `FD2.03`, `FD2.04`, `FD2.05`, `FD2.06`, `FD2.07` — **ALL CERTIFIED**

---

## 1. EXECUTIVE SUMMARY & MISSION

Milestone **FD2.08** is the final safety-hardening and formal certification milestone for the Find Duplicates and Visual Duplicate Subsystem in **ArchiveMaster**.

The overarching mandate is:
> **No perceptual similarity result, UI state, renderer payload, classification, confidence score, or visual match can independently authorize a destructive filesystem operation.**

The system enforces an absolute, unbreakable separation between:
```text
DETECTION → CLASSIFICATION → PRESENTATION → USER SELECTION → SAFETY VALIDATION → DELETION AUTHORITY → RECYCLE BIN
```

The only authoritative basis for automatic duplicate cleanup is:
```text
SHA-256 BITWISE IDENTITY + VALIDATED KEEPER RELATIONSHIP + SERVER-SIDE SAFETY CHECKS
```

Visual similarity remains **evidence for human review**, never deletion authority.

---

## 2. CORE SAFETY INVARIANTS ENFORCED

1. **SAFETY-01 — Exact SHA-256 Bitwise Authority**:
   - The deletion engine independently computes the live SHA-256 checksums of candidate and keeper files immediately before trashing.
   - Exact bitwise identity (`liveCandidateHash === liveKeeperHash`) is required.
   - Perceptual hashes (`pHash`, `dHash`), similarity percentages, quality scores, confidence scores, and orientations NEVER authorize deletion.

2. **SAFETY-02 — Visual Matches Always Blocked**:
   - Classifications `exact_visual`, `near`, `possible`, and any unknown or custom classifications are strictly blocked (`status: 'BLOCKED'`).
   - They cannot be converted into automated deletion candidates.

3. **SAFETY-03 — Renderer Untrusted Client Boundary**:
   - The backend validates all inputs. It never trusts renderer-provided classification, similarity, quality scores, SHA-256, or status flags.

4. **SAFETY-04 — Absolute Keeper Protection**:
   - Candidate path is compared against keeper path using normalized, case-insensitive path comparison. If candidate equals keeper, it is strictly blocked (`Candidate equals the keeper.`).
   - The keeper file must exist, be a regular file, and reside within analysed source folders.

5. **SAFETY-05 — Stale Results & TOCTOU Detection**:
   - If a file is modified, truncated, replaced, or swapped between scan and delete, live stat (size, mtime) and live SHA-256 hash checks detect the anomaly and block cleanup.

6. **SAFETY-06 — Double-Delete & Race Protection**:
   - An in-memory global `activeCleanupPaths` lock set prevents concurrent cleanup operations on the same file path.
   - Per-batch `processedInBatch` tracking ensures duplicate candidate paths within a single request batch are executed at most once.

7. **SAFETY-07 — Reversible Recycle Bin Boundary**:
   - All duplicate cleanup operations exclusively delegate to `fileOperations.deleteItems` which calls Electron's native `shell.trashItem`.
   - Permanent destructive calls (`fs.unlink`, `fs.rm`, `rimraf`) are strictly forbidden in duplicate cleanup workflows.

8. **SAFETY-08 — Cancellation Safety**:
   - Cancellation token `isCancelled()` is checked before and after each critical step.
   - Cancellation halts execution cleanly, returning `status: 'cancelled'` with an accurate accounting of files moved prior to cancellation.

9. **SAFETY-09 — Comprehensive Structured Audit Trail**:
   - Every execution emits a complete audit array recording timestamp, operation, classification, keeper path, candidate path, size, SHA-256, result (`MOVED`, `BLOCKED`, `FAILED`, `CANCELLED`), and explicit reason.

---

## 3. VERIFICATION & CERTIFICATION MATRIX

| Gate / Suite | Verification Scope | Status |
| :--- | :--- | :--- |
| **Unit & Adversarial Safety Suite** (`findDuplicatesSafetyCertification.test.cjs`) | 30 exhaustive safety properties covering exact SHA-256 authority, visual blocking, keeper protection, mutation detection, concurrency locks, cancellation, and determinism (`SAFETY-01` to `SAFETY-30`) | **30 / 30 PASSED** |
| **End-to-End Safety Suite** (`suite-fd2-08-safety.cjs`) | 13 live scenarios through IPC/bridge exercising exact cleanup, visual blocking (`exact_visual`, `near`, `possible`), keeper attacks, stale files, race conditions, cancellation, and Recycle Bin delegation | **13 / 13 PASSED** |
| **Full Regression Suite** (`npx vitest run`) | Entire test suite across all 122 test files (FD1.00, FD2.00–FD2.08, MB50) | **122 / 122 PASSED (1,870 tests, 0 failures)** |
| **Full E2E Regression** (`scripts/e2e/`) | All 10 FD2 E2E test suites (`suite-fd2-01` through `suite-fd2-08`, `visual-engine`, `mb50-05`) | **10 / 10 PASSED (100%)** |
| **Static Analysis** (`npx tsc --noEmit`) | TypeScript strict type checking | **0 Errors** |
| **Production Build** (`npm run build:web`) | Vite production frontend compilation | **0 Errors (2.20s)** |
| **Reference Dataset Geral** | Immutability verification of `C:\ronaldo-dev\Arquivos para Teste\Geral` (1,468 files, 151 dirs, 2,845,997,942 bytes) | **100% BIT-FOR-BIT UNTOUCHED** |
| **MB50 Core Archive Engine** | Verification that core archive planning, writing, and verification modules remain untouched | **100% FROZEN** |
| **Git Safety** | Verification that 0 unauthorized git commits were made | **VERIFIED (0 commits)** |

---

## 4. FINAL STATUS DECLARATION

All mandatory safety gates, adversarial tests, regression suites, type checks, build steps, and dataset integrity checks have completed with **100% success and 0 failures**.

# `FD2.08 — CERTIFIED COMPLETE`
