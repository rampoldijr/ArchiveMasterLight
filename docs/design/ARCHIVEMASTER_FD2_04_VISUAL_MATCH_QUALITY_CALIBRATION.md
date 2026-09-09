# ArchiveMaster — Milestone FD2.04 Design & Certification Document
## Visual Match Quality, False-Positive Control & Confidence Calibration

**Subsystem:** Find Duplicates / Visual Duplicate Engine  
**Milestone:** `FD2.04`  
**Status:** `CERTIFIED`  
**Predecessors:** `FD1.00`, `FD2.00`, `FD2.01`, `FD2.02`, `FD2.03` (Certified)  
**Successor:** `FD2.05 — High-Performance Large-Scale Visual Deduplication`

---

## 1. Executive Summary

Milestone **FD2.04** elevates ArchiveMaster's Visual Duplicate Engine from raw perceptual distance matching into a robust, evidence-based visual match quality and calibrated confidence architecture. 

It addresses real-world visual ambiguity by analyzing multi-signal agreement and conflict across DCT pHash (low-frequency structural topology), dHash (high-frequency gradient luminance), aspect ratio and orientation consistency, applying bounded quality penalties and enforcing strict classification gates to eliminate false positives on flat/repetitive textures while preserving true positive transformed photographs.

---

## 2. Core Architectural Components

### 2.1 Multi-Signal Quality & Conflict Analysis (`analyzeSignalQuality`)

The visual engine computes:
1. **Signal Agreement** (`'strong'` | `'moderate'` | `'weak'`):
   - `strong`: $|\text{pHashSim} - \text{dHashSim}| \le 8$ and $\text{geometryConsistency} \ge 80\%$.
   - `moderate`: $|\text{pHashSim} - \text{dHashSim}| \le 18$ and $\text{geometryConsistency} \ge 60\%$.
   - `weak`: Discrepant perceptual signals or low geometry agreement.

2. **Signal Conflict Detection** (`signalConflict: boolean`):
   - Activated when $|\text{pHashSim} - \text{dHashSim}| \ge 22$ (e.g. flat background with different edge details).
   - Activated on extreme asymmetric confidence ($\text{pHashSim} \ge 88$ while $\text{dHashSim} < 65$).
   - Activated on severe geometry mismatch ($\text{geometryConsistency} < 40\%$).

3. **Bounded Quality Penalty** (`qualityPenalty: number` $\in [0, 20]$):
   - $\text{penalty} = \min(20, \text{round}(|\Delta| \times 0.4 + \text{geometryDeficit} \times 0.25))$.
   - Applied directly to compute calibrated `qualityScore = max(0, combinedSimilarity - qualityPenalty)`.

4. **Calibrated Confidence Scoring** (`confidenceScore` & `confidence`):
   - `high`: `qualityScore >= 88 && signalAgreement === 'strong' && !signalConflict && geometryConsistency >= 80`.
   - `medium`: `qualityScore >= 70 && !signalConflict && geometryConsistency >= 55`.
   - `low`: any signal conflict or weak quality metrics.

### 2.2 Hardened Match Classification Policies (`classifyVisualMatch`)

- **`exact_visual`**: Strictly requires:
  - `bestOrientation === 0` (0° Original orientation).
  - `minPhashDist <= 1` ($\ge 98.4\%$ DCT similarity).
  - `dhashDist <= 2` ($\ge 96.8\%$ gradient similarity).
  - `qualityScore >= 98`.
  - `signalAgreement === 'strong'`.
  - `!signalConflict` (conflict false).
  
- **`near`**:
  - `qualityScore >= 80` without signal conflict (`!signalConflict` and `qualityPenalty <= 8`).
  - Correctly captures rotated duplicates (90°/180°/270°) with high signal agreement.

- **`possible`**:
  - All matches presenting signal divergence or moderate similarity ($60\% \le \text{qualityScore} < 80\%$), requiring explicit human verification.

### 2.3 Explainability 2.0 Telemetry

The visual engine exposes comprehensive telemetry in `group.signals`:
- `qualityScore` (0–100%)
- `qualityPenalty` (0–20)
- `signalAgreement` (`'strong'` | `'moderate'` | `'weak'`)
- `signalConflict` (`boolean`)
- `geometryConsistency` (0–100%)
- `confidenceScore` (0–100%)
- `confidence` (`'high'` | `'medium'` | `'low'`)
- `dctSimilarity` & `dHashSimilarity`
- `bestOrientation` & `bestOrientationLabel`
- `aspectRatioMatch` & `aspectRatioScore`

UI drawers in `FindDuplicatesPage.tsx` and `ComparisonWorkspace.tsx` present this telemetry directly to the user, highlighting signal divergence and rotation factors.

---

## 3. Safety Invariants Enforced

1. **SHA-256 Authority**: Bitwise exact duplicate detection is completely independent and 100% authoritative.
2. **Visual Cleanup Block**: Visual matches (`exact_visual`, `near`, `possible`) remain strictly blocked from automatic deletion (`status: 'BLOCKED'`).
3. **Read-Only Source Invariant**: Reference dataset `Geral` verified 100% bit-for-bit unchanged (1468 files, 151 directories, 2,845,997,942 bytes).
4. **MB50 Engine Modules**: 100% untouched.

---

## 4. Verification & Certification Evidence

- **Unit Test Suite**: `electron/__tests__/findDuplicatesQualityCalibration.test.cjs` (25/25 tests passing, `QUALITY-01` to `QUALITY-25`).
- **E2E Verification Suite**: `scripts/e2e/suite-fd2-04-quality.cjs` (7/7 suites passing).
- **Full Vitest Suite**: 117 test files, 1,788 unit tests, 0 failures.
- **Type Check**: `tsc --noEmit` passed with 0 errors.
- **Production Web Build**: `npm run build:web` built successfully in 2.29s.
