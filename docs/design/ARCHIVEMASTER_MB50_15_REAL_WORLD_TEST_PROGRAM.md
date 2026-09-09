# ArchiveMaster — MB50.15 — Real-World Test Program Implementation

**Document:** `ARCHIVEMASTER_MB50_15_REAL_WORLD_TEST_PROGRAM.md`  
**Status:** IMPLEMENTED AND VERIFIED  
**Stage:** MB50.15 — REAL-WORLD TEST PROGRAM  
**Date:** 2026-09-09  

---

## 1. Executive Summary

MB50.15 establishes the **Authoritative Real-World Test Program** for ArchiveMaster. It validates the complete operational chain across realistic, adversarial, and physically representative workloads:

$$\text{Discovery} \longrightarrow \text{Classification} \longrightarrow \text{Duplicates} \longrightarrow \text{Capacity} \longrightarrow \text{Plan} \longrightarrow \text{Pre-Build} \longrightarrow \text{Physical Build} \longrightarrow \text{Verification} \longrightarrow \text{Reconciliation} \longrightarrow \text{Final Closure}$$

The program proves end-to-end subsystem correctness, frozen invariants preservation, determinism, and data safety across both targeted unit/integration scenarios and full Playwright E2E suites running in a real Electron environment.

---

## 2. Real-World Test Coverage Matrix

The test suite [`electron/__tests__/realWorldTestProgram.test.cjs`](file:///C:/ronaldo-dev/ArchiveMaster/electron/__tests__/realWorldTestProgram.test.cjs) and E2E runner [`scripts/e2e/suite-mb50-15-real-world.cjs`](file:///C:/ronaldo-dev/ArchiveMaster/scripts/e2e/suite-mb50-15-real-world.cjs) exercise 12 primary real-world scenarios:

| Scenario Code | Scenario Description | Core Authoritative Invariants Verified |
| :--- | :--- | :--- |
| `REAL-01` | **Full Complete Lifecycle** | Discovery $\rightarrow$ Plan $\rightarrow$ Physical Build $\rightarrow$ Verify $\rightarrow$ Reconcile $\rightarrow$ Final Closure. Sealed `.archive` index generated and verified at project & disc roots. |
| `REAL-02` | **Multi-Destination Topology & Order Determinism** | Validates deterministic disc-to-destination distribution across multiple physical media based on ordered destinations. |
| `REAL-03` | **Duplicate Exclusion Invariant** | Size + SHA-256 duplicate detection correctly marks duplicate files and completely excludes them from the physical archive. |
| `REAL-04` | **Never Split a Day Stress Test** | Files sharing the same calendar date are kept together within the same disc; disc capacity accommodates date groups without cross-disc splitting. |
| `REAL-05` | **Case A & Case B Handling** | Case A (oversized individual files fitting standalone) and Case B (unfit oversized files exceeding media limit) classified correctly. |
| `REAL-06` | **Interruption, Persistence State & Deep Resume** | Interrupted builds persist atomic `.archive-state.json`; resume engine verifies fingerprint, skips completed files, and resumes seamlessly. |
| `REAL-07` | **Foreign Archive Ownership Rejection** | Foreign `.archive` indexes or mismatched project identifiers in destination folders are detected and strictly blocked. |
| `REAL-08` | **Missing Payload Post-Build Blocks Closure** | Physically deleted or missing payload files trigger verification failure and block reconciliation and final closure. |
| `REAL-09` | **Content Conflict / Hash Mismatch Blocks Overwrite** | Tampered file contents in destination are flagged as `HASH_MISMATCH` and prevent blind overwriting and final closure. |
| `REAL-10` | **Determinism & Idempotent Already-Closed Evaluation** | Attempting to re-close an already sealed archive returns `ALREADY_CLOSED` without mutating historical records or payload files. |
| `REAL-11` | **Date Hierarchy & UNKNOWN Bucket** | Validates date parsing fallback and ensures file access times (`atime`) are never read or relied upon for classification. |
| `REAL-12` | **Dynamic Destination Replanning on Interrupted Work** | Preserves completed physical discs and replans remaining unwritten files across available destinations with sequential numbering. |

---

## 3. End-to-End Electron Playwright Verification

The Playwright integration test suite [`scripts/e2e/suite-mb50-15-real-world.cjs`](file:///C:/ronaldo-dev/ArchiveMaster/scripts/e2e/suite-mb50-15-real-world.cjs) validates the real Electron preload IPC bridge with 14 automated assertions:

1. `real-world-bridge-exposure`: All MB50 bridge methods exposed to the renderer.
2. `real-world-post-build-verify-pass`: Physical post-build verification passes across multiple discs.
3. `real-world-reconcile-pass`: Three-way reconciliation confirms `RECONCILED` state.
4. `real-world-closure-eligibility-pass`: Closure eligibility evaluates to `ELIGIBLE`.
5. `real-world-close-archive-success`: `closeArchive` seals the project cleanly.
6. `real-world-project-root-index-exists`: Canonical `.archive` created at project root.
7. `real-world-disc1-root-index-exists`: Canonical `.archive` created at Disc 1 root.
8. `real-world-already-closed-idempotency`: Re-evaluating closed archive yields `ALREADY_CLOSED`.
9. `real-world-closed-excluded-from-resume`: Sealed archive is excluded from resumable build list.
10. `real-world-failure-fails-verification`: Intentionally corrupted/missing payload fails verification.
11. `real-world-failure-blocks-closure`: Incomplete or corrupted state blocks final closure.
12. `real-world-extra-file-detected`: Unexpected files (`.part`, foreign data) detected.
13. `real-world-extra-file-preserved`: Unexpected files are never destroyed or modified.
14. `geral-dataset-untouched`: Canonical source dataset `Geral` verified before and after.

---

## 4. Frozen Invariant Verification Summary

| Invariant | Verification Mechanism | Status |
| :--- | :--- | :--- |
| **English-Only UI** | Automated UI regex and lint validation (`check-build-ui.cjs`) | VERIFIED |
| **Single Safety Margin** | Single application in planner; zero re-application in downstream engines | VERIFIED |
| **Never Split a Day** | Verified in unit test `REAL-04` & E2E suite | VERIFIED |
| **Duplicate Exclusion** | SHA-256 + size duplicates excluded from physical build | VERIFIED |
| **Read-Only Source Dataset** | Verified `Geral` snapshot before/after: `{ files: 1468, dirs: 151, bytes: 2845997942 }` | VERIFIED |
| **No Blind Overwrites** | Collision detection and pre-build validation gates active | VERIFIED |
| **Completed Work Protection** | Existing discs never deleted or rewritten during resume or replan | VERIFIED |
| **Path Containment** | Rejection of directory traversal components (`..`) | VERIFIED |
| **No False Completion** | Terminal completion requires physical verification and closure | VERIFIED |
| **Final Closure Gate** | Closure allowed only when all 8 pillars are satisfied | VERIFIED |

---

## 5. Verification Results

- **Unit & Integration Suite (`realWorldTestProgram.test.cjs`)**: 12 / 12 PASS (100%)
- **Playwright E2E Suite (`suite-mb50-15-real-world.cjs`)**: 14 / 14 PASS (100%)
- **Full Vitest Regression Suite**: 108 / 108 test files passed (1620 / 1620 tests)
- **TypeScript Static Analysis (`npx tsc --noEmit`)**: 0 errors
- **Web Production Build (`npm run build:web`)**: 0 errors
- **Documentation Checks (`check-documentation.cjs`)**: ALL PASS
- **Source Integrity (`Geral`)**: 1468 files, 151 directories, 2,845,997,942 bytes (100% untouched)
