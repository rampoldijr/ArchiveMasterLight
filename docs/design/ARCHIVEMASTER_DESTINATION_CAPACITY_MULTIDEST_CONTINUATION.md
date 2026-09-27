# ARCHIVEMASTER — DESTINATION CAPACITY & MULTI-DESTINATION CONTINUATION

## 1. Executive Summary
This document specifies the technical design, root causes, and verification of the **Destination Capacity Bug Fix** and **Continuous Multi-Destination Build** architecture in ArchiveMaster.

When archiving large payloads across multiple smaller destinations (such as multiple flash drives, optical discs, or partitions: e.g. `W:`, `X:`, `Y:`, `Z:`, `E:`), ArchiveMaster now seamlessly distributes discs according to each destination's usable capacity, validates aggregate capacity and pre-build safety, and continuously writes discs to their designated destination folders without premature single-destination space errors.

---

## 2. Root Cause Analysis

### 2.1 UI Plan Generation Destination Omission
- **Location**: `src/app/App.tsx` (`useEffect` and `runBuild`)
- **Root Cause**: `window.archiveMaster.buildPlan()` was called without passing `destinations`. Consequently, `planEngine.buildArchivePlan()` defaulted to a single-destination model with no `destinationPath` on discs and no `destinationAllocations`.

### 2.2 Premature Single-Destination Space Check
- **Location**: `src/app/App.tsx` (`runBuild`)
- **Root Cause**: `runBuild()` checked only `space.availableBytes < planResult.projectedTotalBytes` where `space` was checked only for `destFolder = destinations[0].path`. When destination 0 had 996 MB and total payload was 1.57 GB, the UI aborted with `Not enough disk space. Needed: 1.57 GB, Available: 996.0 MB.` despite having 45.4 GB across all configured destinations.

### 2.3 Main Process & Execution Destination Resolution
- **Location**: `electron/main.cjs` & `electron/buildExecution.cjs`
- **Root Cause**: Destination capacity inspection in the disc loop (`refreshDestinationState`) only inspected `outputPath` (Destination 1). When writing discs allocated to Destination 2 or beyond, the capacity check measured the wrong drive.

---

## 3. Architecture & Implementation

### 3.1 Planner Integration (`src/engine/plan.ts` & `electron/plan.cjs`)
1. Accepts `destinations` in both `input.destinations` and `options.destinations`.
2. Assigns each disc its target destination root (`disc.destinationPath` and `disc.destinationId`).
3. Returns `destinations` and `destinationAllocations` for compatibility across legacy and modern subsystems.
4. Computes `distributionFeasible: true/false` and `conditions.aggregateStatus: 'AGGREGATE_CAPACITY_SUFFICIENT' | 'AGGREGATE_CAPACITY_INSUFFICIENT'`.

### 3.2 UI Multi-Destination Awareness (`src/app/App.tsx`)
1. Forwards `validDestsInput` to `buildPlan` in both the reactive effect and `runBuild`.
2. Evaluates aggregate capacity for multi-destination configurations (`destinations.length > 1`) and single-destination capacity for single destinations.
3. Forwards `destinations` array in `startBuild()` options.

### 3.3 Main Process Execution & Live Guard (`electron/main.cjs` & `electron/buildExecution.cjs`)
1. `refreshDestinationState(active, targetPath)` inspects each disc's designated target folder and caches per-destination capacities in `active.destinationsByPath`.
2. The per-disc capacity guard validates `writtenBytesByDest[discDestRoot] + discCost <= safeUsableBytes`.
3. Canonical `.archive` index records the accurate physical destination and media metadata for each disc (`archiveIndex.upsertDisc`).

---

## 4. Verification Evidence

- **Unit Test Suite**: `electron/__tests__/destinationCapacityMultiDest.test.cjs` (5/5 PASS).
- **Playwright Electron E2E Suite**: `scripts/e2e/suite-destination-capacity-multidest.cjs` (12/12 PASS).
- **Full Vitest Suite**: 133 test files, 2,068 tests (100% PASS).
- **TypeScript Check**: `npx tsc --noEmit` (0 errors).
- **Web Build**: `npm run build:web` (0 errors).
- **Reference Dataset Invariant**: `C:\ronaldo-dev\Arquivos para Teste\Geral` remains 100% pristine (1,468 files, 2,845,997,942 bytes).
