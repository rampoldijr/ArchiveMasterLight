# ARCHIVEMASTER — BASELINE 14.10-R1

**Document:** BASELINE_14.10-R1.md
**Status:** CANONICAL
**Canonical For:** Verified development baseline reference after 14.10-R1
**Baseline date:** 26-Aug-2026

> **BASELINE RULE:** This document describes the verified 14.10-R1 baseline. It is the reference state against which future ArchiveMaster implementations must be evaluated. Historical documentation may describe earlier behaviour and must not override this baseline.

---

## 1. Baseline Identity

| Field | Value |
|---|---|
| Product | ArchiveMaster |
| Version | 2.3.0 |
| Release commit | `b496f13` |
| Tag | `v2.3.0` |
| Branch | `master` |
| Implementation | 14.10-R1 |
| Baseline date | 26-Aug-2026 |
| Status | **VERIFIED / FROZEN** |

This is the verified development baseline after IMPLEMENTATION 14.10-R1 (Comparison Workspace Image Preview Fix), on top of the released v2.3.0.

---

## 2. Git Baseline

- HEAD: `b496f13`
- Branch: `master`
- Tag: `v2.3.0`
- Package version: `2.3.0`

**Working tree at freeze is NOT clean by design:** the complete uncommitted 14.6 → 14.10-R1 implementation lives in the working tree and was intentionally preserved (34 status entries at freeze). No git mutations were performed during the freeze.

Protected files (never modified, never committed):
- `Historico de Implementacoes no ArchiveMaster.txt`
- `Prompt Master.txt`

---

## 3. Test Baseline

| Check | Result |
|---|---|
| Vitest | **774 tests PASS** (59 files) |
| TypeScript (`tsc --noEmit`) | PASS, 0 errors |
| ESLint | PASS — 1 documented pre-existing warning (`App.tsx appendHistory`) |
| Vite build | PASS |
| check-build-ui | PASS (23 invariants) |
| check-documentation | PASS |
| `node -c electron/main.cjs` | PASS |
| `node -c electron/preload.cjs` | PASS |
| E2E Suite A (lifecycle/real build/save/mid-build save/reports/thumbnails) | PASS |
| E2E Suite B (app behaviours/catalog/security/settings/file menu) | PASS |
| E2E Suite C (interruption/checkpoint/resume/isolation) | PASS |
| E2E Suite D (Build History dashboard) | PASS |
| E2E Suite E (Comparison previews JPG+HEIC) | PASS |
| `npm run test:baseline` | **PASS / exit 0** |

---

## 4. Source Integrity Baseline

Dataset: `C:\ronaldo-dev\Arquivos para Teste\Geral`

| Metric | Value |
|---|---|
| Files | 1625 |
| Directories | 173 |
| Bytes | 3,419,998,864 |

BEFORE == AFTER during the verified gate. The permanent gate snapshots this dataset around every E2E run and fails on any drift. No `.tmp`, `.part`, verification reports or `thumbs/` artifacts exist inside the source.

Known historical sample inside the dataset: `Geral\TESTE\My Archive 2024\build-report.json`. This is pre-existing user sample data and MUST NOT be treated as a newly generated product artifact.

---

## 5. Project Lifecycle Baseline

Verified behaviour:

- New Project (fresh identity; thumbnails ON @ quality 20 defaults)
- Open Project (`.archive` only; build-report/invalid JSON/unknown schema rejected with a clear message)
- Save / Save As / Save Current Operation
- **Save during Build** supported without stopping or corrupting the build
- Project persistence via ArchiveProjectV3 `.archive` files
- **Build checkpoints**: atomic temp→fsync→rename writes of `.archive-state.json`; per-file batch (≤25 files), DISC-boundary and master-catalog phase checkpoints, plus the 3 s timer
- **Project identity**: state binds `projectId` + `buildId` + `outputPath` + plan + copied set
- **Resume**: explicit Continue Project / Start New Project / Cancel choice; never silent
- **Foreign build-state isolation**: a state from another project is never resumable; the requesting build gets a fresh suffixed output folder and the foreign file remains untouched
- **Source fingerprint validation** with detailed rejection: "Source files changed since the build checkpoint (Changed: N. Missing: M. Added: K)."
- Resume is idempotent (completed files skipped; `.part` tolerated)

---

## 6. Build Pipeline Baseline

Scan Source → Archive Plan → Build Archive with: DISC planning against capacity/safety margin (custom sizes supported), atomic copy pipeline (`runPool`, bounded `parallelCopies`, `.part` + verify-after-copy), thumbnail generation (WIC persistent worker), per-DISC catalog HTML + master catalog + labels.pdf, reconciliation, dynamic build report, finalization (state removed only on success).

Default thumbnail quality for NEW projects: **20 %**. Saved project values are never reset on reopen.

---

## 7. Build Report Baseline

- Naming: **`build-report - <Project>.json`** (dynamic; collision suffixes `-01`, `-02`, …)
- Protected: no delete/rename/move through app surfaces; never openable as an `.archive` project
- Reconciliation tolerates the dynamic name as a root artifact
- `projectName` field = output folder base name; `thumbnailQuality` reflects the current project configuration
- Legacy fixed `build-report.json` is NOT an active generated convention (historical files in user datasets remain valid source data)

---

## 8. Thumbnail Baseline

- Default quality 20 %, user-configurable 1–100
- Legacy saved values preserved across reopen
- Windows WIC pipeline (`DecodePixelWidth`, persistent worker, JPEG-in-memory)
- Thumbnail disk cache under archive `thumbs/` directories (build-time only)
- Catalog Viewer uses lazy in-memory previews — it never writes physical thumbnails
- Source files are never modified

---

## 9. Catalog Viewer Baseline

Search · Filter · Sort · View modes (Large/Medium/Small/List/Details) · Selection incl. Ctrl+Click / Shift+Click range / Ctrl+A (input-scoped isolation) · Delete · Delete Selected · Rename · Move · Open · Open Folder · Quick View with carousel/zoom/fullscreen · Lazy thumbnail loading via IntersectionObserver over an LRU preview cache · JPG preview · HEIC preview (WIC).

Catalog Viewer is functionally aligned with Files where applicable, sharing the same security layer for every operation.

---

## 10. Find Duplicates Baseline

Exact duplicate detection (SHA-256) + perceptual detection (aHash/dHash/pHash ≥95 %). **Detect Duplicates rule**: OFF means the duplicate engine performs NO work for that scan/plan/build; ON uses the existing single engine. Every `thumbs/` directory segment is excluded BEFORE analysis. Duplicate groups feed Comparison Workspace with Keep Both / Skip / Open original. ONE production duplicate engine exists (`electron/duplicateEngine.cjs`); no secondary implementation is permitted.

---

## 11. Comparison Workspace Baseline

**14.10-R1 correction.** Previous defect: duplicate-engine entries carried no `extension`, so the image-preview gate received an empty extension and panels showed "No preview available".

Current solution:
- `comparisonPreviewResolver.ts`: `resolvePreviewExtension` (derives extension from filename when absent), `isPreviewableImage`
- WIC-first preview (`files:wicPreview`, DecodePixelWidth, data URL)
- Fallback chain: thumbnailProvider ('large') → raw data URL (`files:dataUrl`) → "No preview available" only after all mechanisms fail
- Original-file Open preserved (`openPath(entry.path)`)

Verified: JPG preview ✓ · HEIC preview ✓ · Exact Match both panels ✓ (naturalWidth > 0). Validated by 19 regression tests (`comparisonWorkspace.preview.regression.test.ts`) and real-Electron Suite E.

**Comparison Workspace image preview is VERIFIED.**

---

## 12. Verify Archive Baseline

Structure mode and Full Integrity mode (streaming SHA-256, concurrency-bounded, progress, cancellation). Detects missing/unexpected/temporary (`.part`/`.tmp`) files, size mismatches, hash mismatches, read errors; validates DISC folders and required artifacts. Writes the protected dynamic `verification - <Project>.json`.

Known limitation: **Full verification is baseline-relative** — build reports do not contain per-file hashes, so the first Full run records the hash baseline and later runs compare against it.

---

## 13. Build History Baseline

Read-model dashboard (`electron/buildHistory.cjs` + `BuildHistoryDashboard.tsx`, IPC `history:list`). Derives records exclusively from existing artifacts (build reports, verification reports, state files). Watched folders persisted in settings.json (`historyFolders`; parent auto-watched after each build). Search (project/destination/source/buildId), status filters (All/Completed/Interrupted/Failed/Resumed/Verified/Issues), sorting (Date default desc/Project/Status/Files), expandable detail grid, Open Report / Open Project (only when reliably recorded) / Open Archive Folder ("Destination unavailable" when missing). Strictly read-only — no deletion. Live In-Progress view reuses `build:progress`. **No second database or build engine.**

Statuses derived only from durable evidence; Cancelled builds leave no durable record and therefore have no filter.

---

## 14. Settings Baseline

Implemented: Theme · Language · Default Source Folder · Default Destination Folder (applied to NEW projects only) · Parallel Copy Threads (persisted, clamped 1–16, feeds the copy pool) · Auto-open Reports (persisted, consumed post-build) · Debug Log.

Locked: Hash Algorithm = SHA-256 (structural standard).

Removed placebos (must not return): Archive Database · Auto-backup Database.

---

## 15. Security Baseline

`contextIsolation: true` · `sandbox: true` · `nodeIntegration: false` · single `contextBridge` namespace (`archiveMaster`) · renderer has no direct filesystem/ipRenderer access.

Enforced everywhere: `safeResolve` (traversal + absolute-path rejection) · `isProtectedCatalogPath` protecting `.archive-state.json`, `labels.pdf`, dynamic `build-report*.json`, dynamic `verification - *.json`, catalog HTML, `.archive` files. No Sharp / libvips / @types-sharp / unexpected `.node` binaries ship or run.

---

## 16. Architecture Invariants

1. ONE Duplicate Engine.
2. ONE WIC implementation.
3. ONE thumbnail architecture.
4. ONE Project Schema — ArchiveProjectV3.
5. ONE security layer.
6. ONE reconciliation system.
7. ONE build-report naming system.
8. ONE file-operation system.
9. ONE contextBridge namespace.
10. Renderer does not directly access the filesystem.
11. No Sharp/libvips/native image replacement.
12. thumbs are excluded from duplicate analysis.
13. Build state is project-identity bound.
14. Build reports are dynamically named.
15. Verification reports are dynamically named.
16. Comparison Workspace reuses the existing image-preview infrastructure.

---

## 17. Regression Baseline

Future implementations MUST preserve this baseline. Recommended flow:

1. Read this baseline.
2. Read relevant project documentation.
3. Identify affected invariants (§16).
4. Implement minimally.
5. Run targeted tests first.
6. Run broader regression when justified.
7. Update documentation.
8. Produce an implementation report.
9. Re-establish a new baseline when appropriate.

The full 774-test gate (`npm run test:baseline`) is mandatory whenever lifecycle, build, security, engines or user-facing behaviour change; trivial isolated UI copy changes may use targeted tests plus the fast layers unless risk justifies the full gate.

---

## 18. Known Limitations

Genuine current limitations (not defects):

- Verify Archive Full mode is baseline-relative (no per-file hashes in build reports).
- Cancelled builds do not create durable Build History records (no Cancelled filter).
- Resume-choice prompt reuses the existing Portuguese-titled dialog component.
- Mixed image/non-image duplicate groups do not occur in the current dataset; the generic-panel path is unit-guarded and the Suite E step auto-skips.
- External Open / Open Folder / Open Verification Report targets are asserted enabled but not clicked by automation (they launch OS applications); validated manually in prior rounds.

---

## 19. Historical Implementation Chain

```
14.6      → lifecycle closure: Save-during-build, dynamic build report, q20 default,
            Catalog selection/lazy loading groundwork, settings audit
14.6-R1   → runtime validation of the above (real Electron)
14.7      → permanent regression suite + E2E harness + npm run test:baseline gate
14.8      → Verify Archive (Structure/Full SHA-256, protected verification reports)
14.9-R0   → resume lifecycle hardening (projectId-bound checkpoints, foreign-state
            isolation, detailed source diffs, automatic checkpointing, Detect
            Duplicates rule enforcement, thumbnails layout)
14.10     → Build History Dashboard (read-model over reports/state)
14.10-R1  → Comparison Workspace image preview fix (shared resolver + fallback chain)
```

Detailed records live in CHANGELOG.md and CURRENT_STATE.md; this timeline is navigation only.

---
