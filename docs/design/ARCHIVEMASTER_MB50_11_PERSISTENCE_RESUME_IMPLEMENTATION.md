# ARCHIVEMASTER — MB50.11 — BUILD PERSISTENCE / RESUME REDESIGN — FINAL ACCEPTANCE REPORT

**Document:** ARCHIVEMASTER_MB50_11_PERSISTENCE_RESUME_IMPLEMENTATION.md  
**Status:** IMPLEMENTATION COMPLETE — VERIFIED  
**Baseline:** MB50.00 FREEZE — `main` @ `09aed8c`; MB50.01–MB50.10 verified  
**Contract:** MB50.11 — Persistence / Resume Redesign Architecture

---

## 1. Objective & Scope

Implement the authoritative **Build Persistence & Resume Architecture** for ArchiveMaster:
- Implement a deterministic, crash-safe, restart-safe persistence and resume architecture for ArchiveMaster.
- Clear separation between transient runtime state and persisted authoritative build state without creating a competing second database.
- Provide durable build state, build identity, source identity, plan identity, and destination identity validation.
- Atomic checkpoint persistence with checksum integrity verification (`computeChecksum`).
- Interrupted build detection, resume eligibility evaluation (`evaluateResumeEligibility`), and safe resume.
- Protect completed physical work: never re-write already completed files/discs.
- Physical reality vs persisted truth verification: check disk existence, size, and SHA-256 for idempotency, detecting `FILE_COLLISION`.
- Strict `.part` file policy: never treat `.part` files as completed.
- Integration with MB50.10 dynamic destinations when destinations change after interruption (`RESUME_REQUIRES_REPLAN`).
- Mandatory MB50.08 Pre-Build Validation gating before any subsequent physical writing.
- Honor all frozen invariants: single Safety Margin, Never Split a Day, duplicate exclusion, read-only source dataset (`Geral` dataset must remain 100% untouched: 1468 files), English-only messages.

---

## 2. Architecture & Authority Boundaries

- **Core Engine:** `electron/buildPersistence.cjs`
  - `serializeCanonicalState(args)`: Serializes build state into the canonical versioned persistence format (`schemaVersion: 1`) with SHA-256 checksum, lifecycle statuses, completed files map, destination snapshots, and unwritten counts.
  - `deserializeCanonicalState(content)`: Deserializes, validates schema version, and verifies checksum integrity.
  - `persistState(statePath, stateObject)`: Atomically writes state via temporary file and rename with write chaining to prevent race conditions.
  - `loadState(statePath)`: Safely loads state, automatically preserving corrupt files aside as `.corrupt-<timestamp>` to protect application uptime.
  - `removeState(statePath)`: Deletes state file when build is discarded or cleaned up.
  - `evaluateResumeEligibility(params)`: Deep resume evaluation testing completion status, project ownership, plan identity, destination availability, physical file reality vs checkpoint truth, and pre-build validation.
  - `listResumableBuilds(searchRoots)`: Discovers uncompleted/interrupted build states in specified directories.
- **Type Parity:** `electron/buildPersistence.d.cts` & `src/engine/buildPersistence.ts` & `src/types/electron.d.ts`.
- **IPC Handlers:** `electron/main.cjs`
  - `persistence:getState`
  - `persistence:evaluateResume`
  - `persistence:listResumable`
  - `persistence:discardState`
- **Preload Bridge:** `electron/preload.cjs` exposing `window.archiveMaster.getPersistedBuildState`, `evaluateResumeEligibility`, `listResumableBuilds`, and `discardPersistedBuildState`.

---

## 3. Resume Evaluation Flow

```
INTERRUPTED BUILD DETECTED (.archive-state.json)
         ↓
LOAD & VERIFY CHECKSUM (deserializeCanonicalState)
         ↓
LIFECYCLE & PROJECT OWNERSHIP CHECK (expectedProjectId)
         ↓
BUILD & PLAN IDENTITY VERIFICATION (evaluateResume / fingerprints)
         ↓
DESTINATION AVAILABILITY & USABLE CAPACITY
         ↓
PHYSICAL REALITY VS CHECKPOINT TRUTH CHECK (File existence, size, SHA-256)
         ↓
[If destination changed/missing] → RESUME_REQUIRES_REPLAN (MB50.10)
         ↓
MANDATORY PRE-BUILD VALIDATION GATE (MB50.08)
         ↓
RESUME_READY → CONTINUE PHYSICAL ARCHIVE WRITING (MB50.09)
```

---

## 4. Verification Results

| Test Category | Test File / Command | Result |
| :--- | :--- | :--- |
| **MB50.11 Unit Tests** | `electron/__tests__/buildPersistence.test.cjs` | **40 / 40 PASS** (100%) |
| **MB50.11 E2E Suite** | `scripts/e2e/suite-mb50-11-persistence-resume.cjs` | **8 / 8 PASS** (100%) |
| **Full Vitest Suite** | `npx vitest run` | **104 test files / 1520 tests PASS** |
| **Web Build** | `npm run build:web` | **PASS (0 errors)** |
| **TypeScript Typecheck** | `npx tsc --noEmit` | **PASS (0 errors)** |
| **UI Invariants** | `node scripts/check-build-ui.cjs` | **PASS (23 checks)** |
| **Documentation Check**| `node scripts/check-documentation.cjs` | **PASS (21 checks)** |
| **Source Dataset Integrity** | File count on `Geral` | **1468 files untouched (100% read-only)** |
