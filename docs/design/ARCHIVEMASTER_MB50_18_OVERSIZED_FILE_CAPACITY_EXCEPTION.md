# ArchiveMaster — MB50.18 — Oversized File / Capacity Exception Handling Specification & Certification

**Document:** `ARCHIVEMASTER_MB50_18_OVERSIZED_FILE_CAPACITY_EXCEPTION.md`  
**Status:** COMPLETE — CERTIFIED  
**Stage:** MB50.18 — OVERSIZED FILE / CAPACITY EXCEPTION HANDLING  
**Date:** 2026-09-09  
**Determination:** `MB50.18 = COMPLETE`  

---

## 1. Executive Summary & Purpose

MB50.18 introduces **Oversized File / Capacity Exception Handling** to ArchiveMaster, resolving the critical user experience and planning bottleneck where source files whose individual sizes exceed the user-configured disc capacity (e.g., a 2.5 MB or 50 GB file planned against a 1.44 MB floppy or 25 GB BD-R profile) previously caused fatal blocking errors and prevented archive generation.

Under MB50.18:
1. Oversized files are **never split** (preserving the atomic payload integrity contract).
2. The planning engine automatically creates a **dedicated single-file disc** for each oversized file with `allocationMode: "OVERSIZED_SINGLE_FILE"`.
3. Plan root metadata retains the user's chosen profile and capacity configurations without distortion.
4. Pre-build validation reports oversized files as non-blocking **WARNINGS**, allowing users to proceed.
5. The Workspace UI displays clear amber warning banners, disc badges, and an interactive confirmation modal on "Start Archive".
6. Physical build execution, post-build verification, reconciliation, and final `.archive` closure seamlessly process, verify, and seal oversized discs.
7. All frozen MB50 architectural invariants (source read-only immutability, `stats.atime` ban, English-only UI, collision safety, single safety margin) remain 100% intact.

---

## 2. Requirements & Architectural Implementation

### 2.1 Planning & Distribution Engine (`electron/plan.cjs` & `src/engine/plan.ts`)
- **Oversized File Identification**: Any individual file whose payload size (or size + safety margin) exceeds the effective capacity of the selected profile/custom size is identified as oversized.
- **Dedicated Disc Allocation**:
  - Each oversized file is allocated to its own dedicated disc (`allocationMode: "OVERSIZED_SINGLE_FILE"`).
  - Normal files are packed into standard discs according to user-selected profile capacities.
  - `distributionFeasible` is computed as `true` when all files are assigned to discs (even if some discs are oversized).
- **Disc Metadata**:
  - `allocationMode`: `"OVERSIZED_SINGLE_FILE"` | `"NORMAL"`
  - `configuredCapacity`: Effective byte capacity configured for the plan.
  - `effectiveCapacity`: Effective byte capacity for this disc (adjusted to accommodate the oversized file + safety margin).
  - `requiredCapacity`: Actual bytes required (file size + safety margin).
  - `warning`: `true` for oversized discs.
- **Plan Conditions**:
  - `caseA_oversizedFiles`: Array of oversized file items (and boolean flag for backward compatibility).
  - `caseB_unfittableFiles`: Array of unfittable files (empty when all files fit into dedicated discs).

### 2.2 Pre-Build Validation Gate (`electron/preBuildValidation.cjs`)
- Evaluates `CASE_A_OVERSIZED_FILE` as a non-blocking `WARNING` severity instead of `BLOCKING`.
- Sets `canProceed = true` (when no genuine blocking errors such as read-only destination or missing source exist).

### 2.3 Physical Build Execution & Pipeline (`electron/main.cjs` & `electron/buildExecution.cjs`)
- `build:start` pre-flight disc capacity check explicitly exempts discs where `disc.allocationMode === 'OVERSIZED_SINGLE_FILE'`.
- Post-thumbnail generation capacity guard permits oversized single-file discs to proceed.
- Build engine copies the oversized file with full SHA-256 streaming verification, atomic `.part` temp file renaming, and preserved timestamps.

### 2.4 Workspace User Interface (`src/app/App.tsx`)
- **Amber Warning Banner**: Renders when plan has oversized files (`plan.conditions.caseA_oversizedFiles.length > 0`), listing file names, file sizes, and configured capacities.
- **Disc Badge**: Renders an amber `OVERSIZED` badge on oversized discs in both the disc preview list and the "All Discs" modal.
- **Confirmation Dialog**: When the user clicks "Start Archive", if the plan contains oversized files, an interactive modal dialog presents:
  - Table showing `File Name`, `File Size`, `Configured Capacity`, and `Required Capacity`.
  - Informative explanation that oversized files will be placed on individual dedicated discs.
  - Action buttons: `[ Cancel ]` and `[ Continue Anyway ]`.

### 2.5 Verification, Reconciliation & Closure (`electron/verification.cjs`, `electron/reconciliation.cjs`, `electron/finalClosure.cjs`)
- Post-build verification checks checksums and metadata for oversized discs without capacity errors.
- Reconciliation matches plan $leftrightarrow$ state $leftrightarrow$ disk for oversized single-file discs.
- Final closure gates (8 pillars) validate manifest completeness, seal state, and generate canonical `.archive` files.

---

## 3. Verification Evidence & Test Matrix

| Test Suite | Scope | Target | Result |
| :--- | :--- | :--- | :--- |
| **`oversizedFileCapacity.test.cjs`** | Engine & Subsystem | 19 Unit Tests (Planning, Metadata, Validation, Build bypass) | **19 / 19 PASS (100%)** |
| **`suite-mb50-18-oversized-files.cjs`** | Real Electron E2E | 15 Integration Tests (Scan, Plan, UI, Build, Verify, Reconcile, Seal) | **15 / 15 PASS (100%)** |
| **Vitest Unit Suite** | Full Project | 111 Test Files / 1,661 Tests | **1,661 / 1,661 PASS (100%)** |
| **TypeScript Strict** | Static Types | `npx tsc --noEmit` | **0 Errors (PASS)** |
| **Web Production Build** | React Frontend | `npm run build:web` | **0 Errors (PASS)** |
| **MB50 Complete Suite** | Regression Audit | `mb50Complete.test.cjs` | **12 / 12 PASS (100%)** |
| **Real World Test Program** | End-to-End | `realWorldTestProgram.test.cjs` | **12 / 12 PASS (100%)** |
| **Final Audit** | Architectural Rules | `finalAudit.test.cjs` | **10 / 10 PASS (100%)** |
| **Canonical Source Dataset** | Immutability | `Geral` dataset hash & count validation | **1468 files, 151 dirs, 2,845,997,942 bytes UNCHANGED** |

---

## 4. Frozen Invariant Compliance Audit

1. **Source Immutability**: Reference source dataset (`C:\ronaldo-dev\Arquivos para Teste\Geral`) remained strictly read-only and bit-identical across all test executions.
2. **stats.atime Permanently Forbidden**: No references to access time introduced or permitted.
3. **Single Safety Margin**: Capacity calculation deducts safety margin once per disc and scales required capacity deterministically.
4. **English-Only UI**: All dialogs, warnings, badges, and tooltips are strictly in English.
5. **No Blind Overwrite & Atomic .part**: Physical build retains full streaming copy safety, `.part` staging, and collision prevention.
