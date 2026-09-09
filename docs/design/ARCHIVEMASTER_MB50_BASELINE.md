# ARCHIVEMASTER — MB50.00 — BASELINE / FREEZE

**Document:** ARCHIVEMASTER_MB50_BASELINE.md
**Status:** CANONICAL BASELINE — MB50.00 FREEZE
**Baseline date:** 2026-09-08
**Scope:** Exact technical state of ArchiveMaster immediately before the MB50 Smart Destination Capacity Management implementation. This document is the reproducible reference point for MB50.01 → MB50.17.
**Model/Provider:** DeepSeek v4 Flash — OpenCode · **Mode:** BASELINE / FREEZE (no product implementation).

---

## 1. Repository baseline

| Item | Value |
|---|---|
| Branch | `main` |
| HEAD | `09aed8c` ("mensagem" — Ronaldo Rampoldi Junior) |
| Working tree | **CLEAN** (0 changes) — all prior MB52–MB54-A + Workspace/date corrections were committed externally |
| Tags | none in this repository (user's external recovery TAG is outside the repo) |
| Package version | 2.3.0 |
| Canonical dataset `Geral` | 918 files / 119 dirs / 659,684,034 bytes (read-only; verified before and after every run) |
| Test destination `Teste Realizado` | archive output area (contains prior audit run folders) |

**Freeze rule:** no `git reset/clean/stash/checkout/revert/commit` performed; the clean tree is preserved exactly.

## 2. Architecture (three-layer Electron)

- **Renderer** — React 18 + Vite 6; `src/app/App.tsx` (Workspace orchestration, project lifecycle, six Rules), `src/app/components/*` (FindDuplicatesPage, CatalogViewer, ComparisonWorkspace, GlobalSearchPage, RecoveryHistoryPage, FilesPage, …), `src/app/projectSchema.ts` (ArchiveProjectV3), `src/app/i18n/index.ts`, `src/engine/*` (shared pure logic).
- **Preload** — `electron/preload.cjs` (`contextBridge` namespace `archiveMaster`; contextIsolation, sandbox, nodeIntegration disabled).
- **Main** — `electron/main.cjs` (all IPC handlers + scan/build/verify/reconcile/index), plus modules: `plan.cjs`, `dateResolution.cjs`, `reconcile.cjs`, `archiveIndex.cjs`, `projectRegistry.cjs`, `archiveSearch.cjs`, `buildState.cjs`, `buildIdentity.cjs`, `buildFinalization.cjs`, `buildReportName.cjs`, `buildHistory.cjs`, `analysisJobs.cjs`, `jobState.cjs`, `scanHistory.cjs`, `cleanupHistory.cjs`, `recoveryService.cjs`, `recoveryFacade.cjs`, `recycleBin.cjs`, `duplicateEngine.cjs`, `duplicateCleanup.cjs`, `destinationCapacity.cjs`, `mediaIdentity.cjs`, `fileSystem.cjs`, `fileOperations.cjs`, `fileActions.cjs`, `ignoreList.cjs`, `catalogViewer.cjs`, `catalogSecurity.cjs`, `archiveVerifier.cjs`, `verifyCopy.cjs`, `extensions.cjs`, `attributes.cjs`, `timestamp.cjs`, `thumbnail*`, `wicImageProvider.cjs`, `e2eBridge.cjs`.

## 3. Current Workspace Flow (source-reconstructed)

```
CREATE/OPEN PROJECT (ArchiveProjectV3 config)
 → SOURCE SELECTION (sourceFolders) + DESTINATION (destFolder)
 → SCAN SOURCE (scan:start, workspace-scan job, single-active guard)
     file enumeration → metadata → DATE RESOLUTION → SHA-256 (duplicate-size only,
     not all files) → duplicate groups (exact + image-similarity)
 → ARCHIVE PLAN (plan:build → plan.cjs buildArchivePlan)
 → BUILD ARCHIVE (build:start → per-disc loop: capacity guard → copy → verify →
     index upsert → checkpoint → catalog/labels)
 → RECONCILE → FINALISE → <Project>.archive (canonical) + build report
 → COMPLETE
```
Downstream consumes `file.date` only (Never Split a Day / plan / build / catalog).

## 4. Current Destination behaviour

- **One destination** per project (`destFolder`), persisted in the project config; multi-destination **continuation** exists (MB50/51: `continuationStatePath`, `discStartIndex`, `indexRootPath`) driven by a capacity stop, not a destination manager UI.
- Validation: `validateDirectory(path, "write")` + `disk:checkSpace` (fixed: sync `statfsSync`) + `destination:inspect` + per-disc `destinationCapacity.inspectDestination` (authoritative, 5% reserve).
- Destination identity: `mediaIdentity.cjs` → `media-<sha256(device|fsType|root)>`; recorded in `.archive.media`.
- Available space: `destinationCapacity.inspectDestination` (`statfs`, `safeUsableBytes = free − ceil(5%×total)`); continuous per-disc guard.
- Custom Size / Safety Margin: applied in `plan.cjs` (`effectiveCapacityBytes`); Safety Margin default 5%.
- Insufficient space: build stops before the next disc with `needs-new-destination` (persisted state, no partial disc, no false completion).

## 5. Current Scan

`scan:start` → workspace-scan job: discovery (readdir/stat/header/date resolution), SHA-256 **only for files whose size occurs more than once**, image-hash (WIC) + exact/similar duplicate grouping, in-memory `scanDatabases` + `%TEMP%\archivemaster-scan-<id>.json`, progress events, scan history. Results do not survive a restart (honest `scan:hasData`).

## 6. Current Date Resolution (single authority — `electron/dateResolution.cjs`)

- **Definitive hierarchy:** Level 1 EXIF capture (DateTimeOriginal/CreateDate/DateTimeDigitized/ModifyDate/DateTime, incl. resilient embedded EXIF/TIFF extraction for HEIC `heix/MiHB/MiHA` containers exifr rejects) → Level 2 unambiguous **filename date** (YYYYMMDD / YYYY-MM-DD / YYYY_MM_DD / YYYY.MM.DD / DD-MM-YYYY / DD_MM_YYYY / DD.MM.YYYY) → Level 3 **Modified** when `Modified < Created` (filesystem-transfer indicator) → Level 4 **Created** → Level 5 **unknown** (never fabricated; **atime never used**).
- Invalid/implausible (future) candidates are discarded; WARN logged when an image container is unreadable and no date recovered.
- `resolveDate` → `{ date, source }`; `dateSource ∈ exif | filename | modified | creation | null`.
- **Single authority:** main delegates to `dateResolution`; planner/build/catalog consume `file.date` only.

## 7. SHA-256 / Duplicate Detection

- SHA-256 streaming `computeSha256` (identity + Verify After Copy + `.archive`).
- Duplicate detection: exact (SHA-256, duplicate-size files) + perceptual image similarity (aHash/dHash/pHash via WIC); `thumbs/` excluded before analysis; Detect Duplicates excludes non-keepers from the plan (near-duplicate distinct-content images are skipped by design).
- Verify After Copy: `copyOne` → `decideCopyOutcome` (source == destination); false `Hash mismatch` eliminated (plan-hash-null case fixed). `.archive` records per-file sha256 (resolved from scan or computed at build).

## 8. Current Plan Engine (`electron/plan.cjs`)

- Sorts by resolved date group (`extractYearMonthDay(file.date)`), `neverSplitDay` keeps same resolved day together, `ensureUniqueDestPaths` (case-insensitive), `DISC_00x` labels, capacity per effective size (Custom Size × Safety Margin), `oversizedFiles`, `duplicateCount`/`excludedCount`. DestPath = `YYYY/MM/DD/<name>` (or `unknown/` for unknown dates).

## 9. Current Build Engine (`electron/main.cjs` `build:start`)

- Per-disc loop: missing-file guard, oversized guard, destination capacity guard, `mkdir <baseName> - DISC_00x`, `runPool(copyOne)` (atomic `.part` copy + verify), thumbnail generation (WIC), per-disc catalog + index upsert, checkpoint (`buildState`), master catalog, labels.pdf, `finalizeBuild` (reconcile → dynamic report → state removed on clean success). Pause/cancel/resume via existing IPC; index status decided after finalization (`complete`/`errors`/`in-progress`).

## 10. Current Verify / Reconcile

- Verify After Copy: per-file source==dest via `decideCopyOutcome`; `.archive` holds sha256.
- Reconcile: `reconcile.cjs` — plan vs physical (data files, `.part/.tmp`, unexpected/missing/collapsed, prior-session discs `< discStartIndex` tolerated).

## 11. Current `.archive` (canonical project database)

- Schema v1 (`kind: 'ArchiveMaster Project Index'`), `indexVersion`/`indexHash`, project (id/name/baseName/created/updated/status/lastStatePath), `discs[]`, `files[]` (sha256, name, ext, type, sizeBytes, sourcePath, sourceRelPath, discNumber, discLabel, archivedRelPath, destinationPath, mediaId, createdAt, modifiedAt, **archivedDate, dateSource**, archivedAt, status), `media[]`, `log[]` (bounded 1000), `sync` (disc1CopyOutOfSync). Root + Disc_1 copies identical (atomic temp+rename). Registry references it (never rewrites).
- **Distinguished:** `.archive` = canonical project database; `.archive-state.json` = temporary build state (removed on clean success); `build-report - <Project>.json` = derived report; catalogs/labels/thumbs = derived artifacts. No competing persistent project database.

## 12. Current Rules (six, wired)

| Rule | Config | Pipeline position |
|---|---|---|
| 1. Never Split a Day | project.rules.neverSplitDay | plan.cjs on `file.date` |
| 2. Detect Duplicates | rules.detectDuplicates / duplicateSettings | scan + plan exclusions |
| 3. Include Camera Info in Catalog | rules.includeExifInCatalog | buildCatalogHtml (extractExifCatalog, incl. HEIC embedded fallback) |
| 4. Generate HTML Catalog | rules.generateCatalog | build per-disc + master |
| 5. Generate Labels | rules.generateLabels | buildLabelsPdf |
| 6. Verify After Copy | rules.verifyAfterCopy | copyOne → decideCopyOutcome |

## 13. Current Persistence

- Project config (ArchiveProjectV3 `.archive`), build state (`.archive-state.json`), job metadata (`job-state.json`), scan history (`scan-history.json`), cleanup history (`cleanup-history.json`), settings (`settings.json`), project registry (`project-registry.json`), canonical index (`.archive`). All atomic (temp+rename) / corruption-aware; results are not persisted for jobs (honest `resultAvailable`).

## 14. Current Capacity handling

`destinationCapacity.cjs` — `inspectDestination` (statfs, 5% reserve of total), `estimateProjectBytes`, `discCostBytes`, `fitDiscsToCapacity`, `nextDiscFits`; continuous per-disc guard in build; capacity simulation env for E2E only. `disk:checkSpace` IPC (fixed sync `statfsSync`) is a pre-build sanity check; the authoritative capacity authority is `destinationCapacity`.

## 15. Tests executed (MB50.00 baseline)

| Gate | Result |
|---|---|
| Vitest | **1304 tests / 94 files PASS** |
| `tsc --noEmit` | 0 errors |
| `vite build` | PASS (chunk-size warning only) |
| `check-build-ui` | PASS |
| `check-documentation` | PASS |
| `node -c` (main, dateResolution, reconcile, archiveIndex, plan, analysisJobs, jobState, destinationCapacity) | PASS |
| ESLint (key changed files) | 0 errors |

## 16. Real-application baseline (performed)

Fresh real Windows Electron run: Geral → Teste Realizado (project `My Archive – 08-09-2026`). Result: plan ready (1 disc), build completed, `.archive` status `complete` (816 records, schema v1), report 816/816 errors=0, no `.archive-state.json`, dateSource distribution exif=185 / filename=10 / modified=620 / creation=1, the three `20260623_*_iOS.heic` files → `2026/06/23` (exif). Log: `Hash mismatch`=0, `fs.statfsSync`=0, `unexpected DISC folder`=0, disk check OK, 18 auditable `EXIF date extraction failed` WARNs (genuinely date-less images). Geral 918/119/659,684,034 unchanged.

## 17. Known limitations / technical debt

- Workspace scan hashes only duplicate-size files (unique-size files hashed at build); results are in-memory (fresh scan required after restart — honest).
- Near-duplicate distinct-content images are skipped by Detect Duplicates by design (content not archived).
- Master catalog has no hyperlinks to per-disc catalogs; WIC image-hash logs ERROR for SVG/unsupported-HEIC (non-fatal); unbounded `userData/archivemaster.log`; pre-existing lint warnings in untouched App.tsx regions; project config and canonical index share the `.archive` extension (documented).
- Capacity: multi-destination is continuation-only (no destination manager UI); capacity checks are per-destination/per-disc, not a global multi-destination planner.

## 18. Files inspected (authoritative source, this freeze)

`electron/main.cjs`, `electron/plan.cjs`, `electron/dateResolution.cjs`, `electron/reconcile.cjs`, `electron/archiveIndex.cjs`, `electron/destinationCapacity.cjs`, `electron/mediaIdentity.cjs`, `electron/analysisJobs.cjs`, `electron/jobState.cjs`, `electron/verifyCopy.cjs`, `electron/buildState.cjs`, `electron/buildIdentity.cjs`, `electron/buildFinalization.cjs`, `electron/projectRegistry.cjs`, `electron/archiveSearch.cjs`, `electron/preload.cjs`, `src/app/App.tsx`, `src/app/projectSchema.ts`, `src/app/workspaceDate.rules.regression.test.ts`, `src/app/workspaceFlow.correction.regression.test.ts`, `electron/__tests__/dateResolution.test.cjs`, `electron/__tests__/archiveIndex.test.cjs`, `electron/__tests__/reconcile.test.cjs`, `scripts/e2e/exifFixtures.cjs`, `scripts/e2e/suite-workspace-date.cjs`.

## 19. Files modified by MB50.00

Only this baseline document. No product source, test, configuration, or dataset file was changed; no commit created.

---

## MB50.00 FREEZE STATEMENT

**MB50.00 BASELINE / FREEZE COMPLETE**

- **A. Currently implemented:** full Workspace flow (scan → date resolution → SHA-256 → duplicates → plan → build → verify → reconcile → `.archive` → catalogs → labels), six Rules, definitive date policy (EXIF → filename → transfer-aware Modified → Created → unknown), HEIC EXIF resilience, `.archive` schema v1 with `archivedDate`/`dateSource`, canonical database contract, single-active jobs, restart continuity, disk-space IPC.
- **B. Currently partially implemented:** multi-destination support exists as build-time **continuation** (capacity stop → `discStartIndex` → continue on a new destination) but there is **no Destination Manager UI / multi-destination selection**; capacity is checked per destination/per disc, not globally across a set of destinations.
- **C. Currently not implemented:** a Destination Manager (add/select/remove destinations in the UI), a global capacity plan across multiple destinations, proactive per-destination capacity selection before build, and the MB50 roadmap items (MB50.01–MB50.17).
- **D. Known limitations:** listed in §17.
- **E. Pre-existing technical debt:** listed in §17.
- **F. MB50 requirements to be implemented in future stages (NOT implemented in MB50.00):** destination manager UI and persistence, multi-destination selection, global capacity planning, per-destination safe-capacity budgeting, destination change mid-build UX, and any related capacity-management features defined by the MB50 plan.

No product implementation was performed. No canonical dataset was modified. No commit/reset/clean/stash/revert was performed. The state above is reproducible from this document and commit `09aed8c`.