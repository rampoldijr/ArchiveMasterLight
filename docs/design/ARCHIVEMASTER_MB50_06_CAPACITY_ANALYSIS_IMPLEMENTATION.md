# ARCHIVEMASTER — MB50.06 — CAPACITY ANALYSIS — FINAL ACCEPTANCE REPORT

**Document:** ARCHIVEMASTER_MB50_06_CAPACITY_ANALYSIS_IMPLEMENTATION.md
**Status:** IMPLEMENTATION COMPLETE — VERIFIED
**Baseline:** MB50.00 FREEZE — `main` @ `09aed8c`; MB50.01–MBu0.05, MBu0.02-B/C/D/E/F, MB50_04 invariant correction verified
**Contract:** MBu0.06 — Capacity Analysis (§1—§42)

---

## 1. Objective
Establish a formal, deterministic, auditable capacity-analysis layer between Source/Scan and Plan/Build:
- Reuses the existing authoritative capacity engine (`electron/destinationCapacity.cjs`), where usable capacity = max(0, min(freeBytes, planningTotal) - reservedBytes) with the configured single Safety Margin applied exactly ONCE.
- Reuses the existing Destination Manager authority (`electron/destinationManager.cjs`) without making it a complex user-facing surface.
- Reuses the existing duplicate classification authority (`electron/duplicateEngine.cjs`), ensuring excluded duplicates do not inflate planned archive bytes.
- Maintains strict distinction between:
  - **CASE A (Planning Condition):** File > Custom Size -> Project may proceed; warnings inform user.
  - **CASEB (Physical Blocker):** File > Usable Physical Destination Capacity -> Genuine single-file impossibility for that destination (single files cannot be split).
  - **CASE C (Distribution Condition):** Project > Current Destination -> Distribution across multiple destinations handled by MB50.07.
- Evaluates multi-destination capacity aggregated across all registered destinations (e.g. 1 GB + 1 GB + 14 GB) without declaring the project impossible when one destination is smaller than the total archive.
- Distinguishes "Aggregate Capacity Sufficient" from "Distribution Feasible" (feasibility is owned strictly by MBu0.07).

---

## 2. Discovery
- **Capacity Authority:** `electron/destinationCapacity.cjs` (`inspectDestination`) already implements conservative `statfs` inspection, custom size capping, and 5% default or custom safety margin calculation.
- **Safety Margin Authority:** Single user-facing Safety Margin located in Archive Configuration. No per-destination or per-disc margin overrides.
- **Duplicate Authority:** `electron/duplicateEngine.cjs` and `electron/scanResult.cjs` compute duplicate groups and eligible files/bytes.
- **Capacity Analysis Module:** `electron/capacityAnalysis.cjs` provides deterministic per-destination inspection, large-file classification (CASE A / B / C), multi-destination analysis, and aggregate capacity preview.
- **UI Integration:** Integrated seamlessly into the existing Workspace order in `src/app/App.tsx` (Thumbnails & Capacity / Archive Plan) with single message container and 100% pure English text.

---

## 3. Root Cause / Gaps Identified & Resolved
1. **Duplicate-Excluded Bytes in Capacity Aggregation:**
   - Previous capacity aggregation in `main.cjs` passed raw `stats.totalBytes` rather than `stats.eligibleBytes` (duplicate-excluded planned bytes).
   - Resolved: `aggregateCapacityPreview`, `buildCapacityPreview`, and `classifyCapacityCondition` now explicitly prioritize planned/eligible archive bytes, preventing excluded duplicates from inflating required capacity.
2. **Comprehensive Boundary Testing:**
   - Added exhaustive unit tests covering:
     - Boundary conditions for Custom Size (<, ==, >) and Usable Destination Capacity (<, ==, >).
     - Multi-destination 1 GB + 1 GB + 14 GB aggregate calculation.
     - Proof that Safety Margin is applied once and never double-reduced.
     - Inaccessible, missing, invalid, and non-directory destination path handling.
     - Deterministic outputs across repeated runs.

---

## 4. Files Modified / Created
- `electron/capacityAnalysis.cjs` — Enhanced with `plannedBytes`, `totalSourceBytes`, and duplicate exclusion support in `aggregateCapacityPreview` and `classifyCapacityCondition`.
- `electron/scanResult.cjs` — Updated `buildCapacityPreview` to accept `eligibleBytes` for accurate duplicate-excluded planning capacity.
- `electron/main.cjs` — Integrated `stats.eligibleBytes` into `capacityPreview` and `capacityAnalysis` assembly.
- `src/types/electron.d.ts` — Updated `CapacityAnalysisAggregate` interface with optional `totalSourceBytes`, `plannedBytes`, `eligibleBytes`, `duplicateExcludedBytes`.
- `electron/__tests__/capacityAnalysis.test.cjs` — Expanded unit tests from 13 to 18 tests covering all MB50.06 requirements.
- `docs/design/ARCHIVEMASTER_MB50_06_CAPACITY_ANALYSIS_IMPLEMENTATION.md` — Implementation report.

---

## 5. Capacity Model Separation
- **A. Planned Capacity:** Derived from configured Custom Size (DISC_ logical size), configured Safety Margin, and eligible archive bytes (duplicates excluded).
- **B. Current Real Capacity:** Live filesystem inspection via `statfs` returning `totalBytes`, `freeBytes`, filesystem type, and device info.
- **C. Authoritative Write Capacity:** Safe usable capacity (max(0, min(freeBytes, planningTotal) - reservedBytes)) computed by `inspectDestination` with Safety Margin applied once.

---

## 6. Critical File-Size Distinction
- **FILE > CUSTOM SIZE (CASE A):** Planning warning. The resulting disc will exceed the nominal custom size target, nut the build can proceed. Single files cannot be split.
- **FILE > USABLE DESTINATION CAPACITY (CASE
):** Physical impossibility for that specific destination. The single file cannot physically fit and cannot be written there.
- **PROJECT > CURRENT DESTINATION (CASE C):** Distribution condition. The archive spans multiple destinations; handled by MB50_07.

---

## 7. Multi-Destination Behavior
- Each configured destination is inspected independently for physical total, free, reserved, and usable capacity.
- Blank placeholder rows are skipped.
- Aggregate usable capacity is the sum of usable capacities of all valid destinations.
- If a project exceeds the first destination but fits within the aggregate capacity, aggregate status is `AGGREGATE_CAPACITY_SUFFICIENT` and the project is not blocked.

---

## 8. Verification Results

### Unit & Integration (Vitest)
- **Result:** 99 test files, 1399 tests passed (100% pass).
- 0 failures, 0 regressions.

### Static Analysis & Linters
- `npx tsc --noEmit`: 0 errors.
- `npm run build:web`: Built cleanly (dist/assets).
- nnode scripts/check-build-ui.cjs`: ALL CHECKS PASSED.
- nnode scripts/check-documentation.cjs`: ALL CHECKS PASSED.
-(���HX�[X��ۋ��\X�]P[�[\�\˘ڜ�[X��ۋ�\�[�][ې�\X�]K�ڜ�[X��ۋ���[��\�[�ڜ�[X��ۋ�XZ[��ڜ�[X��ۋ�\�[�][ۓX[�Y�\��ڜ��\��Y�B�H��\�[�[X��ۋ��\X�]P[�[\�\˘ڜ�[X��ۋ���[��\�[�ڜ�[X��ۋ�XZ[��ڜ��\��ܜ˃B�B�����X[Q[X��ۈL�H�Z]\�B�H�Z]K[X�LL�X�\X�]KX[�[\�\˘ڜ��L�LT�CB�H�Z]K[X�LL�Y\�[�][ۋ[X[�Y�\��ڜ����̌�T��B�H�Z]K[X�LL�Y\�[�][ۋY��\�˘ڜ��MK�MHT�CB�H�Z]K[X�LL�K]ZK[[��XY�KX\��]�\[��ڜ��M��M�T�CB�H�Z]K[X�LL��X\��]�K\\��\�[��K]ZK�ڜ��M��M�T��B�H�Z]K[X�LL�\��\��KY\��ݙ\�K�ڜ��L��L�T�CB�H�Z]K[X�LLY]KX�\��Y�X�][ۋ�ڜ���K̍HT��B�H�Z]K[X�LLK\�L�M�Y\X�]K�ڜ��K�HT�CB�B�KKCB�B���K�]\�][�Yܚ]CB�H�[�ۚX�[]\�]�\�[�\�Y�YY�Y�ܙH[�Y�\�[\��[�΃B�H
���Y�ܙN���M��[\�B�H
��Y�\����M��[\�
L	H[��X�Y
CB�B�KKCB�B���L����H�ۙ�\�X][ۃB�H
��P�L�����STSQS�QS��T�Q�QQ�B�H
��P�L��
[��\��X�][ۈ[��[�JN�����STSQS�Q�B�H
��P�L�
\���^H�][��N�����STSQS�Q�B�H
��P�L�H
�Z[^X�][ۊN�����STSQS�Q�B