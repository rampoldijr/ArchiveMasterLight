# ArchiveMaster — Find Duplicates & Comparison Workspace Stable Functional Baseline
## Official Baseline Index & Architecture Contract

**Document:** Baseline Index & Architecture Contract  
**Baseline Identifier:** ArchiveMaster — Find Duplicates & Comparison Workspace Stable Functional Baseline  
**Version:** v2.5.0  
**Git Tag:** `v2.5.0-certified-find-duplicates-comparison-workspace`  
**Parent Baseline Tag:** `v2.4.0-certified-workspace-stable` (`87c7c214588ee636613c78e3363a7910cae91af6`)  
**Historical Baseline Tag:** `v2.3.0-certified-multidestination` (`07706633d8c269c17a8b9501a5685ec2b07b95f4`)  
**Date:** 2026-10-01  
**Status:** CERTIFIED & FROZEN BASELINE  

---

## 1. Baseline Identity

| Attribute | Value |
|---|---|
| **Project** | ArchiveMaster |
| **Baseline Name** | Find Duplicates & Comparison Workspace Stable Functional Baseline |
| **Version** | v2.5.0 |
| **Git Tag** | `v2.5.0-certified-find-duplicates-comparison-workspace` |
| **Parent Baseline Tag** | `v2.4.0-certified-workspace-stable` (`87c7c214588ee636613c78e3363a7910cae91af6`) |
| **Historical Anchor Tag** | `v2.3.0-certified-multidestination` (`07706633d8c269c17a8b9501a5685ec2b07b95f4`) |
| **Date** | 2026-10-01 |
| **Automated Validation** | 153 test files / 2,183 tests PASS; Typecheck PASS (`0 errors`); Build PASS (`vite build` 0 exit code) |
| **Duplicate & Comparison Tests** | 41 test files / 635 tests PASS |

---

## 2. Purpose & Mission

This baseline establishes a permanent, immutable restoration point and functional specification for ArchiveMaster's **Find Duplicates** and **Comparison Workspace** subsystems.

It captures the certified, known-good implementation state prior to future UI/UX redesigns and modular refactorings. If any future UI, styling, component reorganization, or state management rework introduces functional regressions, this document and its associated Git tag (`v2.5.0-certified-find-duplicates-comparison-workspace`) serve as the authoritative standard and restoration boundary.

---

## 3. Architecture & Subsystem Boundaries

```text
┌──────────────────────────────────────────────────────────────────────────────────┐
│                         RENDERER PROCESS (React 18 + TS)                         │
├────────────────────────────────────────┬─────────────────────────────────────────┤
│          Find Duplicates View          │           Comparison Workspace          │
│        (FindDuplicatesPage.tsx)        │         (ComparisonWorkspace.tsx)       │
│  - Configuration & Root Selection      │  - Side-by-Side Dual Viewport           │
│  - Live Scan Progress & Telemetry      │  - Media Renderers (Img/Vid/Txt/PDF)    │
│  - 4-Tier Group & Item Presentation    │  - Perceptual Diff Overlay & Histogram  │
│  - Presentation Filtering & Sorting    │  - Decision Bar (Keep/Delete/Trash)     │
│  - Cleanup Modal & Execution Bridge    │  - Telemetry & Signal Breakdown Drawer  │
├────────────────────────────────────────┴─────────────────────────────────────────┤
│                          PRELOAD BRIDGE (preload.cjs)                            │
│  - contextBridge.exposeInMainWorld('archiveMaster', { ... })                     │
│  - IPC Channels: files:duplicates, files:cleanup:*, fileActions:*, media://      │
├──────────────────────────────────────────────────────────────────────────────────┤
│                          ELECTRON MAIN PROCESS (Node.js)                         │
├────────────────────────────────────────┬─────────────────────────────────────────┤
│        Duplicate Engine Backend        │        Safety & Cleanup Backend         │
│          (duplicateEngine.cjs)         │         (duplicateCleanup.cjs)          │
│  - SHA-256 Bitwise Exact Grouping      │  - Server-Side SHA-256 Re-Verification  │
│  - WIC Decoded 64-bit DCT pHash/dHash  │  - Hard Block on Non-Exact Deletion     │
│  - 4-Way Orientation & Geometry        │  - Keeper Protection & Root Containment │
│  - MIH 4-Chunk Inverted Indexing       │  - Active Path Mutex & Double-Del Guard │
│  - Persistent Visual Cache (JSON)      │  - Safe Recycle Bin (shell.trashItem)   │
└────────────────────────────────────────┴─────────────────────────────────────────┘
```

---

## 4. Core Functional Contracts

### 4.1 Duplicate Detection & Engine Contract (`duplicateEngine.cjs`)
1. **Exact Bitwise Duplicate Authority:** Exact duplicates are identified strictly by full SHA-256 cryptographic hashing. Perceptual or visual signals NEVER downgrade or alter exact duplicate classification.
2. **Perceptual Visual Deduplication:** Visual duplicates are processed via 64-bit DCT perceptual hash (`pHash`), 64-bit gradient difference hash (`dHash`), aspect ratio analysis, and 4-way orientation invariance ($0^\circ, 90^\circ, 180^\circ, 270^\circ$).
3. **4-Tier Deterministic Taxonomy:**
   - `exact`: Bitwise SHA-256 identical match.
   - `exact_visual`: Perceptually identical content across resolutions/formats ($T \ge 98\%, d_{\text{pHash}} \le 1, d_{\text{dHash}} \le 2, 0^\circ$).
   - `near`: High visual similarity or rotation ($90^\circ/180^\circ/270^\circ \lor T \ge 88\%$).
   - `possible`: Plausible visual similarity below high threshold ($T < 88\%$).
4. **Dynamic Sensitivity Continuum:** Piecewise monotonic mapping across sensitivity range $S \in [10, 100]\%$. Any match set at sensitivity $S_2 > S_1$ is guaranteed to be a subset of the matches at $S_1$ ($\text{Matches}(S_2) \subseteq \text{Matches}(S_1)$).
5. **Multi-Index Hashing (MIH):** 4-chunk inverted index guarantees zero false dismissals against brute-force search for all Hamming distances $d \le 16$ ($S > 75\%$).
6. **Persistent Signature Cache:** `archivemaster_visual_signatures.json` stores extracted signatures keyed by file size and mtime. Stale or modified files are automatically invalidated.
7. **Cross-Root Universal Scope:** Scans across $N$ arbitrary root folders with physical deduplication (`seenPaths`), preserving accurate root identity metadata (`root`, `relativePath`, `rootId`).

### 4.2 Comparison Workspace Contract (`ComparisonWorkspace.tsx`)
1. **Multi-Media Side-by-Side Viewport:**
   - **Images (`ImageComparison.tsx`):** Side-by-side split view, synchronized pan & zoom, perceptual pixel diff overlay, and RGB histogram comparison.
   - **Videos (`VideoComparison.tsx`):** Dual synchronized video players with frame stepping, synchronized play/pause, time synchronization, and audio toggle.
   - **Text & Code (`TextComparison.tsx`):** Split and unified diff views with syntax highlighting, whitespace ignore toggle, and line-by-line diff markers.
   - **PDF & Documents (`PDFComparison.tsx`):** Synchronized page-by-page rendering and dual viewport scrolling.
2. **Decision Engine & Selection Intents (`comparisonDecisions.ts`):**
   - User actions in the comparison UI record explicit selection intents: `keep_left`, `keep_right`, `trash_candidate`, `keep_both`.
   - Invariant: **"Selection is intent, never permission."** UI selections do NOT execute deletions directly; they queue actions that are strictly validated server-side.
3. **Explainability & Perceptual Telemetry:**
   - Level 1 summary badge indicates match quality, confidence tier, and signal agreement.
   - Level 2 diagnostic drawer displays DCT similarity, dHash similarity, geometry ratios, rotation angle, and divergence penalty details.

### 4.3 Deletion Authority & Safety System Contract (`duplicateCleanup.cjs`)
1. **Pre-Execution Cryptographic Re-Verification:** Live candidate and keeper SHA-256 hashes are independently re-computed by the Electron main process immediately prior to deletion.
2. **Strict Non-Exact Deletion Block:** Any duplicate group classified as `exact_visual`, `near`, `possible`, or unknown is **STRICTLY BLOCKED** (`status: 'BLOCKED'`) from automatic or batch deletion.
3. **Keeper Immutability:** Case-insensitive path normalization ensures keeper files are NEVER deleted under any circumstance.
4. **TOCTOU Guard:** File size and modification time (`mtimeMs`) are checked against scan-time values to prevent deletion if files were altered post-scan.
5. **Double-Delete & Concurrency Lock:** In-memory `activeCleanupPaths` lock set prevents concurrent or duplicate deletion requests on the same path.
6. **Reversible Recycle Bin Boundary:** Deletion is executed exclusively via Electron's `shell.trashItem` (`fileOperations.deleteItems`). Permanent unlinking (`fs.unlink`, `rimraf`) is prohibited.
7. **Audit & Recovery:** Every cleanup operation produces a structured audit record with full paths, hashes, and outcomes. Recovery verifies SHA-256 hashes upon restore.

---

## 5. UI/UX Interaction States & Workflows

### 5.1 Find Duplicates Workflow Modes
1. **Configuration Mode:**
   - Multi-root folder selection with browse dialogs and drag-and-drop.
   - Mode selection: Exact (SHA-256) vs Visual (Perceptual pHash/dHash).
   - Dynamic sensitivity slider (10% to 100%) with continuous threshold feedback.
   - File type filter toggles (Images, Videos, Documents, Audio, Archives).
2. **Live Scan Mode:**
   - Real-time phase indicator (Discovery $\rightarrow$ Hashing / Signature Extraction $\rightarrow$ Candidate Matching $\rightarrow$ Group Assembly).
   - Live file counters, processed byte meters, and elapsed time telemetry.
   - Responsive, non-blocking cooperative cancellation via `files:duplicates:cancel`.
3. **Results & Triage Mode:**
   - Overview metrics cards: Total duplicate groups, duplicate files count, reclaimable storage volume.
   - 4-Tier filter tabs (`All`, `Exact`, `Exact Visual`, `Near Match`, `Possible`).
   - Multi-attribute sorting: Quality, size, file name, path, modification date, root origin.
   - 50-item windowed group pagination guaranteeing 60 FPS UI performance on large result sets.
   - One-click "Open in Comparison Workspace" bridge for side-by-side inspection.
   - Batch selection tools (Select All Duplicates, Keep Newest, Keep Oldest, Keep in Primary Root).
   - Safe Cleanup Action Button triggering the Confirmation Modal.

### 5.2 Comparison Workspace Layout
- **Top Header:** Group title, classification badge, similarity percentage, keeper/candidate tags, and navigation between duplicate groups.
- **Center Canvas:** Dual viewport container hosting the active media renderer (Image, Video, Text, or PDF) with synchronizer controls.
- **Right Sidebar:** Metadata comparison table (file size, dimensions/duration, format, path, modified date) and diagnostic signal evidence drawer.
- **Bottom Decision Bar:** Explicit keeper/delete action triggers with visual feedback and confirmation prompts.

---

## 6. IPC Contracts & Security Boundaries

| Channel Name | Direction | Payload Schema | Security & Safety Rules |
|---|---|---|---|
| `files:duplicates` | Renderer $\rightarrow$ Main | `{ roots: string[], mode: 'exact' \| 'visual', sensitivity?: number, fileTypes?: string[] }` | Path traversal prevention, boundary normalization, worker concurrency clamping (`VISUAL_CONCURRENCY = 4`). |
| `files:duplicates:cancel` | Renderer $\rightarrow$ Main | `{}` | Idempotent cooperative cancellation; terminates workers safely. |
| `files:cleanup:execute` | Renderer $\rightarrow$ Main | `{ candidates: Array<{ path: string, keeperPath: string, expectedHash: string, classification: string }> }` | Live SHA-256 pre-check, visual match hard-block, keeper protection, Recycle Bin delegation. |
| `files:cleanup:cancel` | Renderer $\rightarrow$ Main | `{}` | Halts remaining batch deletions immediately. |
| `files:recovery:restore` | Renderer $\rightarrow$ Main | `{ auditId: string, items: Array<{ path: string, originalPath: string, hash: string }> }` | Restores from Recycle Bin / quarantine with SHA-256 post-verification. |
| `fileActions:moveTo` | Renderer $\rightarrow$ Main | `{ sourcePath: string, destinationDir: string }` | Validates target existence and root containment. |
| `fileActions:copyTo` | Renderer $\rightarrow$ Main | `{ sourcePath: string, destinationDir: string }` | Streaming copy with SHA-256 verification. |
| `media://` Protocol | Renderer $\rightarrow$ Main | `media://<encoded-absolute-path>` | Protocol handler restricts access to regular files, blocks scripts/executables (`.exe`, `.bat`, etc.). |

---

## 7. Canonical File Manifest

### Frontend Components & Logic
- `src/app/components/FindDuplicatesPage.tsx` — Main Find Duplicates page controller, state, and UI.
- `src/app/components/ComparisonWorkspace.tsx` — Comparison Workspace container and orchestration.
- `src/app/components/comparison/ImageComparison.tsx` — Dual viewport image viewer with zoom/pan sync.
- `src/app/components/comparison/VideoComparison.tsx` — Dual video player with frame-step & timeline sync.
- `src/app/components/comparison/TextComparison.tsx` — Split & unified text/code diff viewer.
- `src/app/components/comparison/PDFComparison.tsx` — Document viewer with page synchronization.
- `src/app/components/comparison/PerceptualDiffOverlay.tsx` — Visual pixel difference overlay component.
- `src/app/components/comparison/HistogramDiffView.tsx` — RGB color histogram comparison view.
- `src/engine/comparisonDecisions.ts` — Comparison decision state, intents, and action builders.
- `src/engine/resultsPresentation.ts` — Results normalization, sorting, filtering, and pagination.
- `src/engine/cleanupPreview.ts` — Cleanup impact calculation and validation preview.

### Backend Engine & IPC
- `electron/duplicateEngine.cjs` — Core duplicate detection engine (SHA-256, pHash, dHash, MIH index).
- `electron/duplicateCleanup.cjs` — Deletion authority, SHA-256 re-verification, and Recycle Bin safety.
- `electron/main.cjs` — IPC channel registration and lifecycle management.
- `electron/preload.cjs` — Secure contextBridge bindings for renderer.
- `electron/securityPolicy.cjs` — IPC payload sanitization and path validation.

---

## 8. Verification & Quality Matrix

| Verification Layer | Command | Status | Result |
|---|---|:---:|---|
| **Full Vitest Suite** | `npx vitest run` | **PASS** | 153 / 153 test files passed (2,183 / 2,183 tests) |
| **Duplicates Test Suite** | `npx vitest run duplicate` | **PASS** | 28 / 28 test files passed (403 / 403 tests) |
| **Comparison Test Suite** | `npx vitest run comparison` | **PASS** | 11 / 11 test files passed (202 / 202 tests) |
| **Presentation & Preview** | `npx vitest run resultsPresentation cleanupPreview` | **PASS** | 2 / 2 test files passed (30 / 30 tests) |
| **TypeScript Compilation** | `npm run typecheck` | **PASS** | 0 errors |
| **Production Build** | `npm run build` | **PASS** | `vite build` completed successfully (exit code 0) |

---

## 9. Known Limitations & Forensic Disclosures

1. **Visual Deletion Intentional Limitation:** By design, visual duplicate groups cannot be deleted automatically via batch cleanup. This is an intentional safety invariant, not a missing feature.
2. **Video Audio Channel Sync:** Video comparison synchronizes playback time and frame stepping, but audio output is muted on the secondary player to avoid acoustic phase interference.
3. **Large Image Memory Boundaries:** Images exceeding 100 Megapixels are downsampled by WIC decoders prior to perceptual hash extraction to prevent process heap exhaustion.

---

## 10. Git Restoration Procedure

To restore the exact source tree represented by this baseline:

```bash
git fetch --tags
git switch -c restore-find-duplicates-baseline v2.5.0-certified-find-duplicates-comparison-workspace
```

To compare current working tree against this baseline:

```bash
git diff v2.5.0-certified-find-duplicates-comparison-workspace
```
