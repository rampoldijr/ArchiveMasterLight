# PRODUCT MEGA BATCH 52+53 — ADVANCED CATALOG VIEWER + GLOBAL OFFLINE SEARCH + PROJECT DATABASE REGISTRY — v1.0

**Document:** ARCHIVEMASTER_PRODUCT_MEGA_BATCH_52_53_ADVANCED_CATALOG_AND_GLOBAL_SEARCH.md
**Date:** 2026-09-02
**Baseline:** v2.3.0 / b496f13 / master (descriptive) · Windows · Electron 33.2.1 · Node v24.18.0. Immediate functional baseline: MB50+51. Provider: SiliconFlow.

## 1. Architecture
MB52 + MB53 implemented as ONE increment on top of the MB50/51 architecture. The MB51 `.archive` index remains authoritative; the registry references `.archive` files (never a second copy of file records); Global Search reads registered `.archive` databases (no filesystem rescans, no SHA-256, no thumbnails). Search + Catalog search are READ-ONLY. No second index/build/filesystem/persistence/media-identity architecture was created.

## 2. Project Database Registry (MB52)
`electron/projectRegistry.cjs` — a small registry of project `.archive` databases:
- Entry: projectId, projectName, indexPath, schemaVersion, projectStatus, sizeBytes, registeredAt, lastCheckedAt, availability.
- Deterministic + idempotent (re-registering updates, never duplicates), atomic tmp+rename persistence, corruption-aware (preserve-corrupt-aside, start clean), restart-safe.
- **Registration sources**: (a) automatic — `writeIndex` registers whenever the canonical `.archive` is written by a build; (b) explicit user action — "Add Project Database" opens a directory, finds the `.archive`, validates it, registers. **No recursive drive scanning**.
- Corrupt/unavailable `.archive` files are marked `invalid`/`unavailable` (never deleted, never silently rewritten, never fabricated).

## 3. Search engine (MB52/53)
`electron/archiveSearch.cjs` — pure, deterministic functions:
- Reuses the existing extension taxonomy (`electron/extensions.json`) — no second taxonomy.
- `filterCatalogFiles`: query (filename/partial/full/path), folder, extension, type group (All/Images/Videos/Audio/Documents/RAW/Archives/Executables/System/Other), discLabel, mediaId, destinationPath, created/modified FROM-TO date ranges.
- `enrichResult` / `searchIndexes`: project/disc/media/location + media status via the MB51 `mediaStatus` probe — distinguishes **found in index** from **currently accessible**.

## 4. Archive dates (MB52)
The `.archive` file records now carry real `createdAt`/`modifiedAt` (from the scan's `birthtime`/`mtime`, only when captured — never fabricated). Date filters operate on these actual values. Existing indexes without dates simply don't match date filters.

## 5. Catalog Viewer (MB52)
- Preserved: Details / List / Thumbnails / Compact, navigation, archive loading, file presentation, HEIC/preview compact indicators, lazy thumbnails (catalog membership stays separate from preview capability).
- Added **Project Database Search** panel (`CatalogSearchPanel.tsx`): discovers the root's `.archive`, search + filters (query, folder, extension, type, disc, media, status, created/modified dates, Clear Filters), Explorer-style result table (Name/Folder/Path/Size/Type/Created/Modified/Disc_/Media/Status), contained horizontal+vertical scroll + sticky header.
- **Offline**: files remain visible when media is offline; opening is disabled with "File is offline. Media required / Disc / Expected location".

## 6. Global Search (MB53)
`GlobalSearchPage.tsx` replaces the old session-only search page:
- Registry management bar (registered projects, Add Project Database, Remove, invalid/unavailable badges).
- Primary "Search all projects…" + full filter panel (project, filename, folder, extension, type, created/modified ranges, disc, media, status All/Connected/Offline).
- Explorer-style results table with File Name / Project / Folder / Path / Size / Type / Created / Modified / Disc_ / Media / Status.
- **Offline intelligence**: results come from `.archive`; offline media shows NOT CONNECTED/OFFLINE with the media identity; opening is blocked with "Connect: <media>. Disc: <disc>. to access this file."
- Validated open via `index:open` (main-process: media CONNECTED, path exists, optional SHA-256 verify against the index, `fileActions.validateOpenTarget`); never opens blindly on identity mismatch.

## 7. IPC (main-process authority)
`registry:list`, `registry:add`, `registry:remove`, `index:search`, `search:global`, `index:open` (+ existing `index:mediaStatus`, `index:lookupFile`). All read-only except registry persistence (which references, never rewrites, `.archive` files).

## 8. Schema compatibility
Global Search inspects `schemaVersion` via `loadIndex` (rejects unsupported versions safely, marks the project invalid) and uses the MB51 root `.archive` as authoritative (never rewrites; Disc_1 divergence surfaced via `sync.disc1CopyOutOfSync`).

## 9. Performance
Search reads indexed metadata only — no rescans, no hashing, no thumbnails, no duplicate `.archive` loads per project per search; results are sorted in memory; the table uses a contained scroll region (no heavy virtualization needed for the current scale; documented limitation).

## 10. Tests
- **Unit — Vitest 1242/67** (+17): projectRegistry (idempotent, unregister, restart persistence, corruption-aware, availability), archiveSearch (normalization/taxonomy reuse, type groups, date ranges, filename/folder/extension/disc/media/destination filters, AND combinations, enrich, multi-index global search, determinism).
- **Integration**: `.archive` → registry → `index:search`/`search:global` wired through preload/IPC.
- **Physical Electron E2E `suite-m52.cjs` 26/26 PASS** (isolated %TEMP% fixtures; two projects — one CONNECTED, one OFFLINE): registry add/list/idempotence, global search by filename/location, CONNECTED vs NOT CONNECTED, extension/type/disc/project/date/status filters, no fabricated results, offline open blocked with media info, connected-but-missing not opened, Catalog Viewer project-database search, **restart** (registry persists, search + offline status + catalog search still work), Geral unchanged (918→918).

## 11. Regression
MB42 + MB46-B + MB47 + MB47-B + MB48 + MB49 + MB49-C + MB49-D + MB49-E + MB50 all PASS, no unexplained failures. Gates: tsc 0, vite build 0, check-build-ui 0, check-documentation 0, `node -c` PASS.

## 12. Limitations
- No column resizing in the Explorer tables (contained horizontal scroll + sticky header instead; resizable columns would require disproportionate architecture — documented).
- Catalog Viewer browse still loads per-disc catalog files; the Search panel uses the index. They are complementary.
- No virtualized rows for very large result sets (contained scroll region; acceptable at current scale).
- Global Search UI is not a Settings-managed database manager.

## 13. Deferred MB54
Settings → Project Databases management (the registry APIs/components are MB54-reusable), the >500 MB warning, centralized database manager UI. Not implemented here.

## 14. Deferred MB55
Six concurrent operations / tabs. Existing single-active guards untouched; operation identity is kept page-local.

## 15. Final status
**IMPLEMENTATION COMPLETE — AWAITING MANUAL USER AUDIT** — stop after this batch; no MB54/55.