# ARCHIVEMASTER — BH1.00 DESIGN SPECIFICATION & PRODUCTION CERTIFICATION
## BH1.00 — Build History & Archive Lifecycle

---

### 1. Executive Summary & Mission Scope

Milestone **BH1.00** establishes a persistent, reliable, accessible, and information-rich **Archive Build History** subsystem in ArchiveMaster, building on top of the certified archive engine and system foundation (`MB50.01`–`MB50.20`, `FD1.00`, `FD2.00`–`FD2.08`, `SYS1.00`, `SYS1.01`).

The core capabilities delivered and certified in BH1.00 include:
1. **Persistent Build History Storage (`BuildHistoryStore`)**: Atomic, schema-versioned JSON persistence (`build-history.json`) tracking comprehensive archive build events, creation timestamps, durations, file/byte counts, disc allocations, source folders, error details, and verification outcomes.
2. **Historical Truth Principle**: Decouples historical build records from the ephemeral physical state of the filesystem. Records are permanently retained when archive volumes are unmounted, moved, or deleted.
3. **Live Availability & Health Evaluation**: Dynamic evaluation of live archive status (`AVAILABLE`, `MISSING`, `DESTINATION_UNAVAILABLE`, `INACCESSIBLE`) with dynamic overlay of `verification - *.json` outcomes (`HEALTHY`, `ISSUES`).
4. **Non-Destructive History Removal**: Strict invariant `Remove History Record ≠ Delete Archive`. Removing or clearing metadata entries from the history index never touches, alters, or unlinks physical files or discs on disk.
5. **Multi-Disc & Multi-Destination Representation**: Full representation of spanning disc sets (`discCount`, `discLabels`) and multi-destination target directories.
6. **Modernized Dashboard UI & Localization**: Top summary metrics cards (Total Archives, Completed, Verified Healthy, Issues, Files Preserved), live in-progress build banners, instant multi-field search, status filtering, deterministic multi-attribute sorting, non-destructive delete confirmation dialog, and full 5-language translation (`en`, `pt`, `es`, `de`, `fr`).
7. **Strict Invariant Governance**:
   - Exact duplicate engine remains 100% SHA-256 bitwise authoritative.
   - Non-exact visual duplicates (`exact_visual`, `near`, `possible`, `unknown`) remain strictly `BLOCKED` from automated deletion in `duplicateCleanup.cjs`.
   - Core MB50 archive engine remains 100% frozen.
   - Reference dataset `Geral` (`C:\ronaldo-dev\Arquivos para Teste\Geral`) remains 100% read-only and bit-identical (1,468 files, 151 directories, 2,845,997,942 bytes).
   - Zero backup terminology throughout UI and code.

---

### 2. Architectural Design & Implementation

#### 2.1 Persistent Storage Engine (`electron/buildHistory.cjs`)
The persistent store manages archive history records using atomic file operations (write to temp file and rename) to guarantee zero file corruption on system failure. It automatically quarantines corrupted history files and initializes a clean state to prevent data loss.

```javascript
class BuildHistoryStore {
  constructor(options = {}) {
    this.storePath = options.storePath || path.join(process.cwd(), 'build-history.json');
    this.entries = new Map();
    this.load();
  }

  load() {
    // Reads JSON safely; quarantines corrupted JSON to .corrupt-<timestamp>
  }

  persist() {
    // Atomic write via .tmp + renameSync
  }

  recordBuildEvent(event = {}) {
    // Merges with existing records by historyId, buildId, or outputPath
  }

  remove(historyId) {
    // Deletes metadata entry only; never unlinks physical files
  }

  clear() {
    // Clears all metadata entries from store
  }
}
```

#### 2.2 Live Filesystem Reconciliation & Availability
When listing build history, the system combines persistent store records with archive directories discovered across watched root folders, evaluating live filesystem availability:
- `AVAILABLE`: Output directory exists and is accessible.
- `MISSING`: Output directory does not exist on a reachable drive.
- `DESTINATION_UNAVAILABLE`: The entire drive or root path is unmounted/inaccessible.
- `INACCESSIBLE`: Output folder exists but report file is unreadable or malformed.

#### 2.3 Non-Destructive Invariant (`Remove History Record ≠ Delete Archive`)
History removal is strictly an index management operation. The renderer triggers `window.archiveMaster.removeBuildHistoryRecord(historyId)`, which invokes IPC channel `history:remove`. The backend deletes the record from `BuildHistoryStore` and updates `build-history.json`. Physical files, discs, catalogs, and logs remain completely untouched on disk.

---

### 3. Verification & Test Certification Gate

| Test Suite | Scope | Result | Details |
|---|---|:---:|---|
| **Unit & Integration Suite** (`buildHistory.test.cjs`) | 50 tests (`BH1-01`–`BH1-50`) | **PASS** | Store persistence, corruption recovery, availability states, historical truth principle, multi-disc/multi-destination, non-destructive removal, search/filter/sort, 1k scaling, invariants. |
| **Regression Read-Model Suite** (`buildHistory.regression.test.cjs`) | 18 tests | **PASS** | Read-model derivation, verification report overlay, report parsing. |
| **Settings Contract Suite** (`settingsContract.regression.test.cjs`) | 15 tests | **PASS** | Context isolation, preload bridge surface, certified IPC channels. |
| **E2E Validation Suite** (`suite-bh1-00-history.cjs`) | 6 multi-step checkpoints | **PASS** | Store creation, live filesystem discovery, missing drive tolerance, non-destructive removal, search/filter/sort, UI contracts. |
| **Global Vitest Regression** | 126 test files (1,970 tests) | **PASS** | 0 failures across entire repository test suite. |
| **TypeScript Typecheck** (`tsc --noEmit`) | Type safety | **PASS** | 0 type errors. |
| **ESLint Linter** (`npx eslint`) | Code style & lint | **PASS** | 0 errors. |
| **Production Vite Build** (`npm run build:web`) | Bundle compilation | **PASS** | Production build completes cleanly in 2.26s. |
| **Reference Dataset Audit** (`Geral`) | Immutability | **PASS** | 1,468 files, 151 dirs, 2,845,997,942 bytes (100% bit-for-bit identical). |

---

### 4. Milestone Conclusion & Certification

Milestone **`BH1.00 — BUILD HISTORY & ARCHIVE LIFECYCLE`** has satisfied all functional, architectural, safety, and testing requirements and is hereby **CERTIFIED COMPLETE**.
