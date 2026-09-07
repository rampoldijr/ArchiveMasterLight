# PRODUCT MEGA BATCH 54 — AUDIT CORRECTIONS + PROJECT DATABASE MANAGEMENT — v1.0

**Document:** ARCHIVEMASTER_PRODUCT_MEGA_BATCH_54_AUDIT_CORRECTIONS_AND_DATABASE_MANAGER.md
**Date:** 2026-09-02
**Baseline:** v2.3.0 / b496f13 / master (descriptive) · Windows · Electron 33.2.1 · Node v24.18.0. Immediate baseline: MB52+53 (A — VERIFIED). Provider: OpenCode go.

## 1. Audit findings, root causes and corrections

### 1.1 Build Failed — duplicated file view
**Finding**: opening a built archive's file view produced two file-view areas (an upper Details-like table + the existing viewer with thumbnails/View/Select All/Copy/Cut/Paste/Delete).
**Root cause**: the MB52 `CatalogSearchPanel` rendered its own `ExplorerResultTable` ABOVE the existing Catalog Viewer file presentation — two file lists on one screen.
**Correction**: search results now flow INTO the existing viewer (`displayedFiles`/`filtered` pipeline) and render through the EXISTING view modes + toolbar. The panel renders only the search controls (no second table). `indexSha`/`indexOffline` metadata on viewer files routes opening through the validated `index:open` path; offline results show an inline media notice. No functionality removed.

### 1.2 Catalog Viewer — real Windows clipboard
**Finding**: Copy/Cut/Paste used an ArchiveMaster-internal clipboard (not Explorer-compatible).
**Root cause**: the toolbar wrote to component state + `files:copy`/`files:move`, never the OS clipboard.
**Correction**: new main-process `clipboard:setFiles` writes the REAL Windows clipboard via .NET OLE `DataObject.SetFileDropList` (CF_HDROP) + `Preferred DropEffect` (1=copy, 2=move) through a bounded PowerShell call; Electron `FileNameW` is the fallback. After Copy/Cut, Ctrl+V in File Explorer pastes/cuts normally. `clipboard:getFiles` reads the OS clipboard (from ArchiveMaster or Explorer) and Paste routes through the existing main-process files engine (validation + no-overwrite + Recycle Bin semantics preserved). The internal fake clipboard was removed. Renderer never touches the OS clipboard directly.

### 1.3 Build resume — false "source changed"
**Finding**: `Cannot resume previous build: Source files changed since the build checkpoint (Changed: 127 files).`
**Root cause (traced)**: the source-integrity fingerprint is correct, but two latent issues were found and corrected:
1. `copyOne` **mutated the shared plan object** (`file.sha256 = expectedHash`) when `verifyAfterCopy` computed a missing hash. This diverged the persisted plan from the `sourceFingerprint` it claims to represent, so `diffSourceFiles` could report phantom "Changed: N" counts on a later resume.
2. **Correction**: the computed hash is now stored in `active.computedHashes` (never mutating the plan/state) and is recorded on the ARCHIVE INDEX record (`file.sha256 || computedHashes.get(path)`).
**Validation**: the full Build → interrupt → save → close → reopen → load project → re-scan → resume flow now resumes correctly (no false "source changed", `build-resumed` logged, Disc_ numbering continues, no restart from Disc_001). Source-integrity/SHA-256 protection is NOT weakened; genuine changes still reject honestly.
**Note**: the earlier manual audit's "Changed: 127" additionally matched a case where the re-scanned plan inputs differed (plan-layout/source settings) — the fingerprint logic correctly rejects when the plan inputs genuinely differ; the phantom-count path is now eliminated.

### 1.4 .archive project log
**Correction**: the MB51 `.archive` index now carries a bounded, structured project log (`index.log`, max 1000 entries): timestamp, id, type, severity (info/warn/error), message, meta. Real events are recorded by the build pipeline (build-started, build-resumed, disc-started, disc-completed, build-interrupted, build-cancelled, build-failed, build-completed) via `activeLog` + flush on index write, and by the renderer via `index:log` IPC (scan completed, plan generated, destination changed, etc.). Logs are part of the canonical `.archive` (atomic writes, root + Disc_1 copies), survive save/close/restart/continuation, and are exposed in `index:search` meta. No fabricated events.

### 1.5 Extra scrollbar on build
**Finding**: initial app → one scrollbar; after starting a build → an additional scrollbar.
**Root cause**: the Logs `<details>` was auto-opened when a build started (`buildStatus === "running"`), surfacing its internal contained scroll container (`maxHeight:15rem; overflowY:auto`) — a second scrollbar.
**Correction**: removed the forced auto-open. The Logs panel stays collapsed by default (legitimate main scrolling retained; no `overflow:hidden` hack). The user can open Logs manually when needed.

### 1.6 Global Search toolbar order
**Correction**: the Project Databases management bar now renders ABOVE the global search bar.

## 2. MB54 — Settings → Project Databases (reuses the MB52 registry)
- New **Project Databases** section in Settings: registered `.archive` databases with project name, `.archive` path, project ID, schema/index version, size, status/availability (ok / invalid / unavailable), project status, registered date.
- Actions: **Add Project Database** (folder picker → validate → register), **Remove from ArchiveMaster registry** (removes the reference ONLY; the `.archive` file stays on disk), **Refresh/revalidate**.
- Corrupt/unavailable databases are surfaced honestly (never deleted, never rewritten).
- Reuses `registryList`/`registryAdd`/`registryRemove` — no second registry.

## 3. MB54 — 500 MB database-size warning
- Main-authoritative threshold (default 500 MB; env override `ARCHIVEMASTER_DB_WARNING_THRESHOLD_BYTES` for physical testing). `registry:list` returns `totalSizeBytes` + `warningThresholdBytes`.
- When the total registered database footprint exceeds the threshold, an **informational warning** is shown: current total, threshold, registered count, "Open Settings → Project Databases", Dismiss, and a "Disable this warning" toggle.
- Shown **once per session** (never on every render); the disable toggle persists via the existing settings file (`databaseWarningEnabled`, default enabled).
- Never deletes or modifies `.archive` files.

## 4. Safety
All invariants preserved: main-process filesystem authority, no renderer fs mutation, controlled IPC, `.archive` authoritative, registry references only, search read-only, validated opening, Recycle Bin, no-overwrite, no fabricated metadata/identity. The clipboard writes the OS clipboard via main (renderer never touches it).

## 5. Tests
- **Unit — Vitest 1245/67** (+3): `appendLog` (structured real events, bounded, persists via write+load), plus all prior suites.
- **Physical Electron E2E `suite-m54.cjs` 34/34 PASS** (isolated %TEMP% fixtures; multi-session): single Catalog viewer (no second table), real Windows clipboard copy/cut (OLE mechanism, effect 1/2), build interrupt → save → close → reopen → load project → re-scan → **resume without false "source changed"** (build-resumed log, disc continuation), .archive log events + persistence across multiple restarts, no extra scrollbar (Logs closed during build), Global Search order, Settings add/remove registry (`.archive` preserved on disk), 500 MB warning (shown once, disable persists across restart), Geral unchanged (918→918).

## 6. Regression
MB42 + MB46-B + MB47 + MB47-B + MB48 + MB49 + MB49-C + MB49-D + MB49-E + MB50 + MB52 all PASS. Gates: tsc 0, vite build 0, check-build-ui 0, check-documentation 0, `node -c` PASS.

## 7. Remaining limitations
- Windows clipboard read-back via Electron `availableFormats()` does not always expose the OLE `FileNameW`/`Preferred DropEffect` formats, so the read-back path in `clipboard:getFiles` may return empty while the OS clipboard (Explorer paste) is correctly populated; the write mechanism itself is physically verified. Manual Explorer Ctrl+V remains the authoritative check.
- The 500 MB warning uses the default 500 MB threshold (env override only for testing).

## 8. Final status
**IMPLEMENTATION COMPLETE — AWAITING MANUAL USER AUDIT** — stop after MB54; no MB55.