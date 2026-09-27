# ArchiveMaster — SYS1.05 Data & Persistence Integrity Certification

## Milestone Overview
- **Milestone ID**: `SYS1.05`
- **Milestone Name**: Data & Persistence Integrity
- **Architecture Role**: Universal Atomic Persistence, Corruption Quarantine & Healing, Serialized Concurrent Writes, Schema Version Governance, Startup Reconciliation, Stale Temporary File Lifecycle Management, Authority Matrix.
- **Status**: Certified & Production Ready

---

## 1. Complete Persistence Inventory & Classification

| Persistent Item | Storage Location | Owner Subsystem | Format & Schema | Authority Level | Atomic? | Quarantine? | Category |
|:---|:---|:---|:---|:---|:---:|:---:|:---|
| **Application Settings** | `userData/settings.json` | Settings Subsystem | JSON (`schemaVersion: 1`) | Main Process Validation | Yes (`writeJsonAtomic`) | `.corrupt-<timestamp>` | **B. APPLICATION STATE** |
| **Build History** | `userData/build-history.json` | `BuildHistoryStore` | JSON (`schemaVersion: 1`) | Historical Truth Principle | Yes (tmp + rename) | `.corrupt-<timestamp>` | **A. AUTHORITATIVE HISTORICAL DATA** |
| **Error History** | `userData/error-history.json` | `ErrorHistoryStore` | JSON (`schemaVersion: 1`) | Diagnostics Authority | Yes (`writeJsonAtomicSync`) | `.corrupt-<timestamp>` | **E. DIAGNOSTIC DATA** |
| **Scan History** | `userData/scan-history.json` | Scan History Subsystem | JSON (`schemaVersion: 1`) | Audit Record | Yes (tmp + rename) | `.corrupt-<timestamp>` | **E. DIAGNOSTIC DATA** |
| **Cleanup History** | `userData/cleanup-history.json` | Duplicate Cleanup Subsystem | JSON (`schemaVersion: 1`) | Audit Record | Yes (tmp + rename) | `.corrupt-<timestamp>` | **E. DIAGNOSTIC DATA** |
| **Job State** | `userData/job-state.json` | Job State Subsystem | JSON (`schemaVersion: 1`) | Main Process Job State | Yes (tmp + rename) | `.corrupt-<timestamp>` | **C. OPERATION STATE** |
| **Project Registry** | `userData/project-registry.json` | Project Registry Subsystem | JSON (`schemaVersion: 1`) | Database References | Yes (tmp + rename) | `.corrupt-<timestamp>` | **B. APPLICATION STATE** |
| **Canonical Project Index** | `<ProjectName>.archive` | `archiveIndex.cjs` | Canonical JSON (`schemaVersion: 1`) | Authoritative Index | Yes (`atomicWrite` + fsync) | Dual Copy Sync | **A. AUTHORITATIVE HISTORICAL DATA** |
| **Build Execution State** | `<Output>/.archive-state.json` | `buildPersistence.cjs` | Canonical JSON (`schemaVersion: 1`) | Build Progress Authority | Yes (`persistBuildState` + writeChains) | Resumption Revalidation | **C. OPERATION STATE** |
| **Build Reports** | `build-report - <name>.json` | `buildFinalization.cjs` | Structured JSON Report | Immutable Audit Document | Yes | Preserved on disk | **A. AUTHORITATIVE HISTORICAL DATA** |
| **Verification Reports** | `verification - <name>.json` | `archiveVerifier.cjs` | Structured JSON Report | Immutable Audit Document | Yes | Preserved on disk | **A. AUTHORITATIVE HISTORICAL DATA** |
| **Visual & Hash Caches** | `userData/cache/`, `temp/` | `duplicateEngine.cjs` | JSON / text key-value | Reconstructable Cache | Yes (tmp + rename) | Discard & Recompute | **D. CACHE / RECONSTRUCTABLE DATA** |
| **Temporary Scan DB** | `temp/archivemaster-scan-*.json` | Main Process Scan Engine | Ephemeral JSON | Temporary Session | Yes | Discard on close | **F. TEMPORARY DATA** |

---

## 2. Core Integrity Principles & Implemented Controls

### A. Universal Atomic Writes & Write Chaining
- All writes use unique PID + timestamp + random temporary files (`${filePath}.tmp-${process.pid}-${Date.now()}-${random}`).
- File handles are explicitly flushed (`handle.sync()`) before atomic renaming to prevent truncation on abrupt power cut.
- Overlapping asynchronous writes to the same file are chained and serialized via in-process mutex queues (`writeChains`), preventing race-condition corruption.

### B. Universal Quarantine & Safe Recovery
- Any truncated, malformed, or unparseable JSON file is preserved non-destructively as `${filePath}.corrupt-${Date.now()}`.
- Safe default structures are returned to the calling subsystem, ensuring 0 process crashes while preserving forensics.
- Unsupported future schema versions (`schemaVersion > CURRENT`) are safely intercepted and quarantined.

### C. Prototype Pollution & Deserialization Defense
- `sanitizeHydratedData` recursively purges `__proto__`, `constructor`, and `prototype` keys from all parsed persistent state.

### D. Startup Operation Reconciliation
- Incomplete operations (jobs left in `running` or `cancelling` state from an abrupt shutdown) are rehydrated and reconciled as `interrupted` with `resultAvailable: false`.
- Never masquerades interrupted jobs as completed or auto-resumes unverified tasks.

### E. Stale Temporary File Lifecycle Management
- `cleanStaleTempFiles` identifies abandoned `.tmp-*` or `.tmp` files exceeding 24 hours and safely unlinks them without impacting active in-flight temporary operations.

### F. Strict Invariants & `stats.atime` Prohibition
- `stats.atime` is permanently prohibited across all persistence, state, classification, change detection, and cache decisions.
- Live filesystem truth is authoritative for current file existence; historical metadata is authoritative for archive provenance.

---

## 3. Verification & Test Evidence

### A. Unit Tests (`electron/__tests__/dataPersistenceIntegrity.test.cjs`)
- **16 tests across 5 integrity domains**: 100% PASS.
  1. Atomic Writes & Serialization (sync, async, concurrent 20-write serialization).
  2. Corruption Quarantine & Safe Recovery (malformed JSON, empty/truncated, non-existent).
  3. Schema Validation & Prototype Pollution Defense (version matching, future version rejection, object sanitization).
  4. Stale Temporary File Cleanup (old tmp unlinked, recent tmp preserved, authoritative preserved).
  5. Subsystem Store Persistence & Reconciliation (BuildHistory, JobState interrupted rehydration, ErrorHistory bounded FIFO & deduplication, Scan & Cleanup history bounded size, ProjectRegistry idempotent atomic writes).

### B. E2E Test Suite (`scripts/e2e/suite-sys1-05-data-persistence-integrity.cjs`)
- **8 comprehensive end-to-end integrity checks**: 100% PASS.
  1. Application Startup Persistence Hydration across all 7 stores.
  2. Atomic Writes & Schema Versioned Persistence.
  3. Startup Reconciliation of Interrupted Jobs.
  4. Universal Corrupted JSON Quarantine & Auto-Healing.
  5. Concurrent Async Write Serialization (25 parallel writes).
  6. Stale Temporary File Lifecycle Cleanup.
  7. Prototype Pollution Defense in Deserialization.
  8. Reference Test Dataset (`Geral`) Immutability Confirmation.

### C. Full Repository Regression Gate
- **130 test files, 2,038 unit/regression tests**: 100% PASS.
- **6 E2E regression suites**: 100% PASS (SYS1.05, SYS1.04, SYS1.03, SYS1.02, BH1.00, SYS1.01).
- **TypeScript & Web Build**: `tsc --noEmit` clean (0 errors), `npm run build:web` clean (0 errors).
- **Reference Dataset `Geral`**: Exactly **1,468 files**, **151 dirs**, **2,845,997,942 bytes** (100% pristine).
- **Git Commit Governance**: 0 unauthorized commits.
