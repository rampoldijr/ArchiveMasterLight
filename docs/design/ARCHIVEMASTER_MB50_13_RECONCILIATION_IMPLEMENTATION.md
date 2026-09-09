# ArchiveMaster — MB50.13 — Reconciliation Engine Implementation

**Document:** `ARCHIVEMASTER_MB50_13_RECONCILIATION_IMPLEMENTATION.md`  
**Status:** IMPLEMENTED AND VERIFIED  
**Stage:** MB50.13 — RECONCILIATION ENGINE  
**Date:** 2026-09-09  

---

## 1. Executive Summary

MB50.13 establishes the authoritative **Reconciliation Engine** for ArchiveMaster. The engine performs a rigorous, deterministic, three-way comparison between:
1. **Intended Archive State** (source discovery, plan allocations, date classification, duplicate exclusions, and media boundaries).
2. **Persisted Canonical State** (`.archive-state.json` checkpoints, `.archive` catalog index, and build records).
3. **Physical Destination State** (physical disc directories, copied files, sizes, hashes, `.part` files, and foreign files).

The engine accurately identifies all categories of discrepancies, protects already completed physical work from unnecessary rewrites, safely synchronizes metadata without touching source data, and determines the authoritative reconciliation status before final archive closure (MB50.14).

---

## 2. Architecture & Components

```
                ┌────────────────────────────────┐
                │     Intended Archive State     │
                │ (Plan, Sources, Deduplication) │
                └───────────────┬────────────────┘
                                │
                                ▼
 ┌──────────────────────┐  Three-Way   ┌───────────────────────┐
 │   Persisted State    │◄────────────►│ Physical Disk Truth   │
 │ (.archive-state.json)│  Comparison  │ (Files, Sizes, Hashes)│
 └──────────────────────┘              └───────────────────────┘
                                │
                                ▼
                 ┌─────────────────────────────┐
                 │    Discrepancy Taxonomy     │
                 │ MATCH | MISSING | UNEXPECTED│
                 │ CONFLICT | PERSISTENCE_DIFF │
                 └──────────────┬──────────────┘
                                │
                                ▼
                 ┌─────────────────────────────┐
                 │ Authoritative Status Matrix │
                 │ RECONCILED | INCOMPLETE     │
                 │ REQUIRES_ACTION | UNSAFE    │
                 └─────────────────────────────┘
```

### 2.1 Authoritative Modules
- **`electron/reconciliation.cjs`**: Authoritative reconciliation engine implementation for Electron main process.
- **`electron/reconciliation.d.cts`**: Full TypeScript declarations for commonjs module.
- **`src/engine/reconciliation.ts`**: Frontend/isomorphic TypeScript interfaces, types, and enumerations.
- **`electron/main.cjs`**: IPC registration for `reconciliation:reconcile` and `reconciliation:syncPersistence`.
- **`electron/preload.cjs`**: Safe context bridge exposure for `reconcileArchiveState` and `syncPersistenceWithPhysicalState`.
- **`src/types/electron.d.ts`**: Window API declarations.

---

## 3. Discrepancy Matrix & Status Taxonomy

### 3.1 Item Discrepancy Codes
- `MATCH`: File exists on physical media, matches expected size & SHA-256 hash, and aligns with persistence and intended plan.
- `MISSING`: Planned file does not exist on physical media (`MISSING_ON_DISK` or `PARTIAL_FILE` when `.part` remains).
- `UNEXPECTED`: Unplanned file exists in physical destination folder (`EXTRA_FILE` or `FOREIGN_PROJECT_DATA`).
- `CONFLICT`: File exists on physical media but fails verification (`HASH_MISMATCH` or `SIZE_MISMATCH`).
- `DUPLICATE`: Redundant duplicate file detected across media or unexpected multiple instances.
- `STALE_ALLOCATION`: Persistence or plan references an allocation superseded by dynamic destination changes.
- `PERSISTENCE_MISMATCH`: Discrepancy between `.archive-state.json` and physical reality (`PERSISTED_INCOMPLETE_PHYSICAL_VALID` or `PERSISTED_COMPLETE_PHYSICAL_MISSING`).
- `PHYSICAL_MISMATCH`: Discrepancy in physical disc folder or layout structure.
- `DESTINATION_MISMATCH`: Configured destination missing, offline, or read-only.
- `IDENTITY_MISMATCH`: Destination volume serial/UUID or mount identity changed unexpectedly.
- `INCOMPLETE`: Disc or project has pending unwritten files.
- `UNSAFE_TO_RECONCILE`: Foreign `.archive` catalog collision, path traversal attempt, or corrupted destination identity.

### 3.2 Authoritative Reconciliation Statuses
- `RECONCILED`: 100% of planned files physically match, persistence is synchronized, and no errors or warnings exist.
- `RECONCILED_WITH_WARNINGS`: All planned files physically exist and match, but non-blocking unexpected files exist in destination.
- `INCOMPLETE`: Planned files are missing or incomplete, but no corruption or foreign conflicts are present (safe to resume/continue).
- `REQUIRES_ACTION`: Destination missing/offline, read-only permissions, or persistence out of sync requiring user intervention.
- `BLOCKED`: File corruption, hash mismatch, or size mismatch detected on disk.
- `UNSAFE`: Foreign `.archive` catalog found belonging to another project, path traversal attempt detected, or media identity collision.

---

## 4. Completed Work Preservation & Synchronization

- **Completed Work Protection**: Valid files matching size and SHA-256 on physical disk are verified and flagged as `MATCH`. Under no circumstances are valid files re-copied, truncated, or overwritten.
- **Safe Persistence Synchronization**: `syncPersistenceWithPhysicalState` validates physical disk truth and updates the `.archive-state.json` checkpoint to accurately reflect verified files without modifying disk payload.
- **Read-Only Source Guarantee**: Source directory remains 100% read-only throughout all reconciliation operations.

---

## 5. Verification & Test Evidence

### 5.1 Unit Tests (`electron/__tests__/reconciliation.test.cjs`)
24 / 24 passing unit tests covering:
- Three-way perfect match resolution
- Persistence mismatch detection (persisted incomplete but physically valid, persisted complete but physically missing)
- Missing file and partial file (`.part`) identification
- File conflict detection (hash mismatch, size mismatch)
- Unexpected files and foreign project `.archive` detection
- Destination identity mismatch and missing destination handling
- Completed work preservation and immutability
- Unsafe path traversal rejection
- Safe persistence synchronization without disk mutations

### 5.2 E2E Suite (`scripts/e2e/suite-mb50-13-reconciliation.cjs`)
16 / 16 passing real Electron integration scenarios:
- `reconciliation-perfect-match`: PASS
- `reconciliation-persistence-mismatch`: PASS
- `reconciliation-missing-file`: PASS
- `reconciliation-file-conflict`: PASS
- `reconciliation-unexpected-file`: PASS
- `reconciliation-foreign-archive`: PASS
- `reconciliation-identity-mismatch`: PASS
- `reconciliation-unavailable-destination`: PASS
- `reconciliation-completed-work-preserved`: PASS
- `reconciliation-unfinished-work-detected`: PASS
- `reconciliation-part-file`: PASS
- `reconciliation-multi-destination`: PASS
- `reconciliation-path-traversal-blocked`: PASS
- `reconciliation-no-false-completion`: PASS
- `reconciliation-source-unchanged`: PASS
- `geral-unchanged`: PASS (1468 files / 151 dirs / 2,845,997,942 bytes untouched)

---

## 6. Scope Boundary

- **MB50.13**: Authoritative Reconciliation Engine and Persistence Synchronization.
- **MB50.14**: Final `.archive` closure, sealing, and permanent closure certificates (NOT implemented in MB50.13).
