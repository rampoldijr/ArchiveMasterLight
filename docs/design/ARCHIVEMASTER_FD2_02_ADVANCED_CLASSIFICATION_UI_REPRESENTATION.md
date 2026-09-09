# ARCHIVEMASTER — FD2.02 ADVANCED CLASSIFICATION & UI REPRESENTATION
## Architectural Design & Certification Document

**Milestone:** `FD2.02 — ADVANCED CLASSIFICATION & UI REPRESENTATION`  
**Subsystem:** Find Duplicates / Visual Similarity & Presentation Layer  
**Predecessors:** `FD1.00`, `FD2.00`, `FD2.01`  
**Status:** IMPLEMENTED & CERTIFIED  
**Date:** September 2026  

---

## 1. Executive Summary

Milestone **FD2.02** establishes a transparent, deterministic, 4-tier classification taxonomy and explainable UI representation for duplicate detection in ArchiveMaster. It bridges the gap between raw mathematical perceptual distances (DCT 64-bit pHash, 64-bit dHash, and multi-resolution aspect ratio features from FD2.00/FD2.01) and the end user, transforming opaque similarity percentages into auditable, justifiable visual evidence.

### Core Accomplishments
1. **Deterministic 4-Tier Taxonomy**:
   - `exact`: 100% SHA-256 bitwise identical files. Fully eligible for cleanup with keeper selection.
   - `exact_visual`: Perceptually identical images across formats (PNG/JPG/WEBP), re-encodings, or resolutions ($T \ge 98\%$, $d_{\text{pHash}} \le 1$, $d_{\text{dHash}} \le 2$, 0° rotation). Strictly **BLOCKED** from automatic deletion.
   - `near`: Identical visual content with rotation (90°, 180°, 270°) or near-identical features ($T \ge 88\%$). Strictly **BLOCKED** from automatic deletion.
   - `possible`: Visually related or similar composition requiring human review ($T < 88\%$). Strictly **BLOCKED** from automatic deletion.
2. **Explainability & Multi-Signal Payloads**:
   - Engine emits rich `DuplicateSignals` object containing DCT similarity, dHash similarity, combined similarity, aspect ratio score, best orientation, minimum hamming distance, sensitivity, and threshold.
   - Plain-language deterministic rationale generated via `buildMatchExplanation()`.
3. **UI Integration & Presentation**:
   - `FindDuplicatesPage.tsx`: Group cards display semantic status badges (`Exact`, `Exact Visual`, `Near Match`, `Possible`), similarity percentage, orientation tags, match reason, and an expandable **"Why was this matched?"** drawer breaking down individual perceptual signals.
   - `ComparisonWorkspace.tsx`: Comparison header and a collapsible **"Match Evidence & Perceptual Signals"** drawer detailing signal evidence side-by-side.
   - `resultsPresentation.ts`: Pure classification helpers and filter options updated to support `exact_visual`.
4. **Safety Guarantees**:
   - Exact duplicate authority remains 100% SHA-256 streaming bitwise verification.
   - All visual groups (`exact_visual`, `near`, `possible`) remain strictly blocked from automatic deletion (`status: 'BLOCKED'`).
   - Source data remains 100% bit-for-bit immutable.

---

## 2. Classification Taxonomy & Decision Rules

```
                             [Candidate Pair]
                                    |
                        +-----------+-----------+
                        |                       |
                  SHA-256 Match?           Visual Match
                        |                       |
                     [YES]                    [YES]
                        |                       |
                    "exact"                     v
               (Cleanup Allowed)        Is Orientation == 0°
                                        AND Combined >= 98%
                                        AND pHash Dist <= 1
                                        AND dHash Dist <= 2?
                                                |
                                       +--------+--------+
                                       |                 |
                                     [YES]              [NO]
                                       |                 |
                                "exact_visual"    Is Orientation in (90,180,270)
                               (Cleanup BLOCKED)  OR Combined >= 88%?
                                                         |
                                                +--------+--------+
                                                |                 |
                                              [YES]              [NO]
                                                |                 |
                                             "near"          "possible"
                                        (Cleanup BLOCKED) (Cleanup BLOCKED)
```

### Detailed Decision Logic (`classifyVisualMatch`)

| Category | Conditions | Confidence | Cleanup Safety Status |
| :--- | :--- | :--- | :--- |
| `exact` | Bitwise SHA-256 streaming hash match | `high` (1.0) | **ELIGIBLE** (with keeper) |
| `exact_visual` | $T \ge 98\% \land d_{\text{pHash}} \le 1 \land d_{\text{dHash}} \le 2 \land \text{orientation} = 0^\circ$ | `high` | **STRICTLY BLOCKED** |
| `near` | $(\text{orientation} \in \{90^\circ, 180^\circ, 270^\circ\} \land T \ge 80\%) \lor T \ge 88\%$ | `high` / `medium` | **STRICTLY BLOCKED** |
| `possible` | $T < 88\% \land T \ge T_{\text{threshold}}$ | `medium` / `low` | **STRICTLY BLOCKED** |

---

## 3. Signal Payload Architecture

Every visual match group payload emits an explicit, structured `signals` object defined in `electron/duplicateEngine.cjs`:

```typescript
export interface DuplicateSignals {
  dctSimilarity: number;       // e.g. 98.44 (%)
  dHashSimilarity: number;     // e.g. 100.0 (%)
  combinedSimilarity: number;  // e.g. 98.91 (%)
  aspectRatioMatch: boolean;   // true if AR delta <= 0.05
  aspectRatioScore: number;    // e.g. 100.0 (%)
  bestOrientation: number;     // 0, 90, 180, or 270
  bestOrientationLabel: string;// "0° (original)", "90° CW", "180°", "270° CW"
  minPhashDist: number;        // e.g. 1 (bits)
  dhashDist: number;           // e.g. 0 (bits)
  sensitivity: number;         // e.g. 80 (%)
  threshold: number;           // e.g. 88.0 (%)
  confidence: "high" | "medium" | "low";
}
```

---

## 4. UI & Explainability Components

### 4.1 Group Card Header & Drawer (`FindDuplicatesPage.tsx`)
- **Badge**: Semantic `StatusBadge` indicating `Exact` (Success / Green), `Exact Visual` (Info / Blue), `Near Match` (Info / Blue), or `Possible` (Warning / Amber).
- **Match Reason Tag**: Human-readable explanation summarizing why the pair matched.
- **Orientation Tag**: Rendered when rotation is detected (e.g., `90° CW rotation detected`).
- **Interactive Evidence Drawer**: Toggled via *"Why was this matched?"* / *"Hide signals"*, exposing:
  - DCT Frequency Match: `$X\% \ (d = Y \text{ bits})$`
  - Difference Gradient Match: `$X\% \ (d = Y \text{ bits})$`
  - Orientation Alignment: `$0^\circ \text{ / } 90^\circ \text{ / } 180^\circ \text{ / } 270^\circ$`
  - Aspect Ratio Compatibility: `Match / Mismatch`
  - Effective Threshold & Calibration: `User Sensitivity vs Engine Threshold`

### 4.2 Workspace Comparison Drawer (`ComparisonWorkspace.tsx`)
- Integrated drawer in the side-by-side comparison modal displaying perceptual signal metrics, rotation notice, and resolution differential.

---

## 5. Test Suite & Verification Matrix

| Test Suite | Scope | Result |
| :--- | :--- | :--- |
| `findDuplicatesClassification.test.cjs` | 20 unit tests (`CLASS-01` to `CLASS-20`) testing all 4 categories, rotation bounds, signal payload integrity, and explanation generation | **20/20 PASSED** |
| `suite-fd2-02-classification.cjs` | End-to-end integration test validating exact SHA-256, exact visual, rotated near, possible matches, signal payloads, and deletion safety blockage | **11/11 PASSED** |
| `vitest run` (Full Engine & UI) | Complete regression and unit test suite (115 test files, 1,738 tests) | **1738/1738 PASSED** |
| `tsc --noEmit` | Strict TypeScript static analysis across engine, UI, and components | **0 ERRORS** |
| `npm run build:web` | Production Vite web bundle compilation | **BUILD CLEAN** |
| `Geral` Dataset Immutability | Bit-for-bit file count (1468), directory count (151), and total bytes (2,845,997,942) verification | **VERIFIED** |
