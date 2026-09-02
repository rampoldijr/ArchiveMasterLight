# ARCHIVEMASTER — PRODUCT MEGA BATCH 38 — DISCOVERY + UI ARCHITECTURE CONTRACT — v1.0

**Document:** ARCHIVEMASTER_PRODUCT_MEGA_BATCH_38_UI_ARCHITECTURE_AUDIT.md
**Date:** 2026-08-30
**Type:** READ-ONLY discovery/architecture batch. **NO product code was modified.**
**Baseline:** v2.3.0 / b496f13 / 14.10-R1 · Windows · Electron real (Electron 33.2.1, Node v24.18.0). Immediate validated baseline: MB37 — A.

---

## 1. Executive Summary

ArchiveMaster's Find Duplicates workflow (MB25–MB27) and Cleanup/Recovery chain (MB30–MB37) are validated and authoritative. MB38 confirms that most of the infrastructure the master plan (MB39–MB45) needs **already exists and can be reused**:

- **This PC / Devices and Drives** data source already exists: `fileSystem.getVolumes()` (Windows A–Z enumeration) exposed to the renderer via the existing `files:locations` IPC / `getLocations()` preload API (no new IPC required).
- **Folder picker** already exists: `dialog:openDirectories` / `openDirectoryDialog` (already used by Find Duplicates "Add folder").
- **Engine pre-hash filters** already exist for `recursive`, `minSize`, `maxSize` (inclusive semantics). Date / zero-byte / read-only / hidden / system and file-types filters are **capability gaps** that can be added **in the engine scan** (pre-hash), additively.
- **Extension/type normalization** already exists: `electron/extensions.cjs` (single source `extensions.json`, shared with renderer via `src/engine/extensions.ts`) with `normalizeExtension`, `getFileType`, `allExtensions`, `isImageExtension`.
- **File operations** already exist: `fileOperations.cjs` (`deleteItems`→Recycle Bin, `renameItem`, `copyItems`, `moveItems` with no-overwrite collision policy) exposed via `files:delete/rename/copy/move` IPC.
- **Safe OS-open** already exists: `shell:openPath` IPC (open with default app; `shell.openPath(path.dirname(p))` opens the containing folder).
- **Context menu / table / dialog / checkbox / dropdown** primitives all exist in the Design System (`ui/context-menu.tsx`, `ui/table.tsx`, `ui/dialog.tsx`, `ui/checkbox.tsx`, …).
- **Comparison zoom** is centralized in `comparisonMath.ts` (`MIN_ZOOM=0.25`, `MAX_ZOOM=4`, `ZOOM_STEPS`); MB45 is a two-constant + steps change.
- **Cleanup/Recovery integration** is authoritative and must be reused, never paralleled (MB44).

Capability gaps confirmed: **file attributes (read-only/hidden/system) are not read anywhere**; **no ignore-list exists**; **no hard-link detection exists**; **drive labels and free space are not populated**; the analysis result lacks `createdAt`/`fileType`/attributes; `shell:openPath` is unvalidated (broad). These are documented as gaps with safe boundaries.

## 2. Baseline

v2.3.0 / `b496f13` / 14.10-R1 · Windows · Electron real · Electron 33.2.1 · Node 24.18.0. Validated MB25–MB37.

## 3. Documentation Reviewed

- `docs/ARCHIVEMASTER_DUPLICATE_ANALYSIS_IMPLEMENTATION_MASTER_PLAN.md` (full).
- `docs/opencode/CURRENT_STATE.md`, `CHANGELOG.md`, `BASELINE_14.10-R1.md`.
- `docs/design/DESIGN_SYSTEM_v1.0` (tokens + primitives).
- `docs/audit/ARCHIVEMASTER_DUPLICATE_ANALYSIS_AUDIT.md`.
- MB33 recovery audit, MB34 foundation, MB35–MB37 docs.

## 4. Repository/Architecture Reviewed (exact evidence)

| Area | File / function | Evidence |
|---|---|---|
| Drive enumeration | `electron/fileSystem.cjs:91 getVolumes()` | Windows A–Z `statSync(root)` → `{ id:'drive-X', name:'Local Disk (X:)', path:'X:\\', type:'drive', freeBytes:null, totalBytes:null }`. **freeBytes/totalBytes always null; no drive label.** |
| Locations IPC | `electron/main.cjs:1889 files:locations`; `electron/preload.cjs:68 getLocations` | Returns `{ ok, locations: getDefaultLocations(), volumes: getVolumes() }`. Reusable as the "This PC / Devices and Drives" source. |
| Folder picker | `dialog:openDirectories` IPC; `electron/preload.cjs:11 openDirectoriesDialog`; used by `FindDuplicatesPage.tsx` "Add folder" | Multi-folder picker, e2e-overridable. |
| Engine options | `electron/duplicateEngine.cjs` `analyzeDuplicates(root, onProgress, isCancelled, options)`; `passesSizeFilter` (lines 190–191); `opts.recursive !== false` (208/215/320) | Pre-hash filters already exist for `recursive`, `minSize` (size<min excluded), `maxSize` (maxSize>0 && size>max excluded) → **inclusive min, inclusive max**. |
| Engine result | `buildResult` (`duplicateEngine.cjs:51`) + `groupsFromHashMap` (`:92`) | `{ ok, status: success|partial|cancelled, groups, totalFiles, errors, cacheHits, cacheMisses, hashOperations }`. Files: `{ path, name, size, mtime, sha256 }`. Groups: `{ id, type, classification, confidence, similarity, files, mediaType, totalSize, potentialSavings, recommendedIdx }`. |
| Extensions | `electron/extensions.cjs` (source `extensions.json`, shared with renderer via `src/engine/extensions.ts`) | `normalizeExtension` (trim/lower/strip dot → no-dot canonical), `getFileType` (image/video/audio/sheet/doc/archive/executable/file/pdf), `allExtensions`, `allCategories`, `isImageExtension`, `isKnownExtension`. |
| Secondary type resolvers | `electron/fileSystem.cjs:20 getFileType`; `electron/duplicateEngine.cjs` `classifyMediaType`/`IMAGE_EXTS` etc. | Duplicate extension lists exist in 3 places (fileSystem, duplicateEngine media categories, extensions.json). MB42 should consolidate behind `extensions.cjs`. |
| File operations | `electron/fileOperations.cjs` (`deleteItems`→`shell.trashItem`, `renameItem`, `copyItems`/`moveItems` with `resolveDest` no-overwrite "(2)" suffix) | IPC: `files:delete/rename/copy/move`. No-overwrite by default for copy/move; rename fails if target exists. |
| Safe OS open | `electron/main.cjs:2674 shell:openPath` (shell.openPath); preload `openPath` | Opens any path with default app. **No path validation beyond string** (see §18). `catalog:openFolder` (`main.cjs:2848`) opens a containing folder (catalog-scoped). |
| Metadata | `electron/metadataProvider.cjs` `getMetadata` (`files:metadata`) | Per-file: name/path/size/createdAt(birthtime)/modifiedAt/accessedAt/fileType. **No Windows attributes.** |
| Attributes (read-only/hidden/system) | none | **CAPABILITY GAP** — no code reads Windows file attributes. |
| Ignore list | none | **CAPABILITY GAP** — no ignore-list persistence anywhere. |
| Hard-link detection | none (only `recoveryService.cjs` uses `fs.link` to create links during restore) | **CAPABILITY GAP** — no detection (no `nlink`/FILE attributes). |
| Settings store | `electron/main.cjs:1329` `settings.json` in `userData`; `settings:read/write` merge-write (non-atomic); preload `readSettingsFile/writeSettingsFile` | Project settings (`projectSchema.ts`) live in `.archive` files; app settings (theme/language) in `settings.json`. Custom analysis extensions NOT currently persisted in settings. |
| Selection model | `FindDuplicatesPage.tsx` `selectedPaths: Set<string>`, `selectAll`, `selectGroup`, `clearSelection`, `togglePath`; `keeperByGroup: Map<groupId, keeperPath>` | **Path-based** selection; groups can be partially selected; hidden/filtered items don't exist yet (no result filters). |
| Cleanup chain | `cleanupPreview.ts` → `FindDuplicatesPage.runCleanup` → `duplicateCleanup.executeCleanup` → `fileOperations.deleteItems` → `shell.trashItem` → `cleanupHistory.add` → `recoveryService/recoveryFacade` (MB35/36) → Recovery History (MB37) | Authoritative destructive path; confirmation via MB31 dialog. |
| Comparison zoom | `src/app/components/comparisonMath.ts` `MIN_ZOOM=0.25`, `MAX_ZOOM=4`, `ZOOM_STEPS=[0.25,0.5,0.75,1,1.5,2,3,4]`; `clampZoom/zoomIn/zoomOut/computeFitScale/formatZoomPercent`; used in `ImageComparison.tsx` (`zoomAll`, fit, 100%, reset, pan via `clampPan`) | Zoom change is isolated to `comparisonMath.ts`. |
| Shortcuts | `App.tsx` global `keydown` handler (2190–2205) mapping Ctrl+N/O/S/Shift+S | Global Ctrl+O = "Open Project" — **collision** with MB43's proposed Ctrl+O (open default app). |
| Design System | `ui/design/`: PageHeader, Section, Button, StatusBadge, MetricTile, ProgressBar, Spinner, Badge, IconButton, SearchBox, Field, OptionCard. `ui/`: table, context-menu, dialog, alert-dialog, checkbox, radio-group, select, input, dropdown-menu, tabs, tooltip, badge, breadcrumb, card, scroll-area, separator, switch, calendar, popover, command, etc. | All toolbar/table/menu/dialog/checkbox primitives exist. |
| E2E bridge | `electron/e2eBridge.cjs` (dialog overrides + guarded `e2e:recovery`) | Test-only channels; guarded by `ARCHIVEMASTER_E2E=1`. |

## 5. Current Find Duplicates Architecture

- **Structure** (`src/app/components/FindDuplicatesPage.tsx`): `PageHeader`; Sections: *Folders to analyse* (multi-folder rows + Add folder), *Analysis options* (recursive checkbox, min/max size inputs), *Analysis* (Start/Re-run, progress, cancel), *Duplicate Analysis Results* (MetricTiles; per-group cards with classification badge, keeper `<select>`, candidate checkboxes, Select group, Compare), *Cleanup Preview* (keeper-driven, READY/BLOCKED), *Cleanup History* (list, details, single restore + Recovery History panel), Comparison Workspace overlay, cleanup + restore + clear confirmation dialogs.
- **Workflow**: choose folders → Start analysis → `files:duplicates` IPC → engine → result (groups) → keeper selection → cleanup preview → execute → history → recovery.
- **Grouping**: engine groups (exact/near/possible) rendered as cards; `classification` from engine.
- **Selection**: `Set<string>` of paths; selectAll/selectGroup/clear; no Ctrl/Shift range selection (single click toggle); no result filters.
- **Toolbar/actions**: Select all groups, Clear selection, Export JSON/CSV, Compare; no result View/Sort/Group; no context menu; no keyboard shortcuts on results.
- **Comparison**: `ComparisonWorkspace` overlay (2-file compare, keeper set, delete-to-trash, navigation).
- **Cleanup**: keeper-per-group → preview → confirmation → `executeCleanup` → history.

**State classification:** EXISTS (folders, options min/max/recursive, results, selection path-based, cleanup, comparison, export, single restore). PARTIALLY EXISTS (no result toolbar beyond select/export; no view/sort/group; no context menu; no keyboard selection semantics; cleanup history + recovery are inside the page). DOES NOT EXIST (drives UI, date/attribute/file-type options, ignore list, hard-links, result quick filters, delete-marked toolbar, file actions menu, multi-file rename).

## 6. Existing Capabilities

- `getVolumes()` + `files:locations` (This PC / drives data).
- `dialog:openDirectories` (Add folders).
- Engine pre-hash `recursive`/`minSize`/`maxSize`.
- `extensions.cjs` normalization + categories (canonical, no-dot, case-insensitive).
- `fileOperations.cjs` delete(trash)/rename/copy/move (no-overwrite).
- `shell:openPath` (open default app), catalog open-folder.
- `metadataProvider.getMetadata` (createdAt/modifiedAt/fileType per file via IPC).
- Cleanup/Recovery authoritative chain (MB30–37).
- Design System toolbar/table/context-menu/dialog/checkbox/dropdown/input/calendar primitives.
- Settings store (`settings.json` merge) + `settingsContract.regression.test.cjs`.

## 7. Capability Gaps

| Gap | Evidence | Safe boundary |
|---|---|---|
| Drive labels / free space | `getVolumes()` sets `name:'Local Disk (X:)'`, `freeBytes:null` | Additive main-side enhancement (e.g., PowerShell `Get-PSDrive`/`GetVolume` subprocess, main-only) or keep "Local Disk (X:)". Not required for selection. |
| Date filter | engine ignores dates | Add `startDate`/`endDate` to engine scan options (uses existing `st.mtime/birthtime`) — pre-hash. |
| Zero-byte exclusion | engine has no `size===0` skip | Add option; trivial `passesSizeFilter` extension. |
| Read-only / hidden / system exclusion | **no attribute read anywhere** | **REQUIRES a trustworthy main-process helper** (PowerShell `(Get-Item -Force).Attributes` subprocess — project precedent: `fileMetadata.cjs`, `nativeThumbnail.cjs` — cached during scan). **Do NOT use path/extension heuristics.** |
| File Types (All/Custom) analysis filter | `extensions.cjs` has the resolver; no engine filter | Add `fileTypes: {mode:'all'} | {mode:'custom', extensions}` to engine options; filter by `path.extname` pre-hash; canonical `.ext` via `extensions.normalizeExtension`. |
| Custom-extension persistence | App.tsx `customExtensions` is per-project (Workspace plan) only | Persist analysis custom extensions in `settings.json` (settings:write), additive; no second store. |
| Ignore list | none | New additive settings section + renderer state; no filesystem mutation. |
| Hard-link filter | none | **CAPABILITY GAP** — document; do not infer from hash/size/name. Safe future: main-side `fs.statSync().nlink > 1`-style or native metadata; not in MB42 scope unless a trustworthy signal is added. |
| Result createdAt / fileType columns | engine files lack them | Extend engine scan additively (files already `stat`'d: add `birthtime`/`fileType` via `extensions.getFileType`); or per-file `files:metadata` (renderer rescan — discouraged). |
| Result view/sort/group/filters | none in Find Duplicates | Renderer-only presentation over loaded result metadata. |
| `shell:openPath` validation | main handler accepts any string | MB43: validate path (absolute, exists where required) in main before `shell.openPath`. |
| Shortcut collisions | App.tsx global Ctrl+O | MB43: scope/redirect; document collision. |
| Multi-file rename | `renameItem` is single-file | Document single-file-first; defer multi-rename. |

## 8. MB39 Architecture Contract — Folders to Analyse (This PC / Drives / Add folders)

- **EXISTING/REUSE**: `getLocations()` (preload) returns `{ locations, volumes }` → render a "This PC → Devices and drives" checkbox list from `volumes`; "Add folders" already works via `dialog:openDirectories`. No new IPC.
- **Drive metadata**: `volumes[i] = { id:'drive-X', name:'Local Disk (X:)', path:'X:\\', type:'drive', freeBytes:null, totalBytes:null }`. Optional additive enhancement (main) for labels/free space — **not required** for selection.
- **Root validation** (main-authoritative): reuse `insideAllowedRoot`-style normalize + `fs:validateDirectory` (exists/readable) for added roots; drive roots are absolute `X:\`. **Duplicate-root prevention**: dedupe normalized lowercased roots. **Nested-root rule** (documented): when one selected root contains another, scan the parent only (avoid redundant traversal) — implement in the engine request builder (renderer) and document; engine already merges roots and scans each; avoid double-scan by pruning nested roots before the request.
- **Unavailable drive**: renderer shows volumes returned by main (unavailable drives are absent — `statSync` fails); handle a drive that becomes unavailable at analysis time via engine error path (`errors[]`, status partial).
- **Files**: renderer-only (`FindDuplicatesPage.tsx` "Folders to analyse" section extended with drives); optional additive main `getVolumes` enhancement. **Security**: renderer only receives the existing structured `volumes` array (no fs access); analysis still sends roots through `files:duplicates`.

## 9. MB40 Architecture Contract — Analysis Options + File Types

- **Engine (additive, pre-hash)**: extend `analyzeDuplicates` options with `startDate?`, `endDate?`, `ignoreZeroByte`, `ignoreReadOnly`, `ignoreHidden`, `ignoreSystem`, `fileTypes`. Filters run in the scan before hashing (like `passesSizeFilter`), keeping the existing cache keyed on path+size+mtime unaffected (cache key unchanged).
- **Boundary semantics (documented)**: minSize inclusive (`size >= min`), maxSize inclusive (`size <= max`, 0 = unlimited — matches current `passesSizeFilter`); dates inclusive on `mtime` (or a documented `modified`/`created` source); invalid range (min>max, start>end) → renderer blocks with a validation error.
- **Attributes (system/read-only/hidden)**: **CAPABILITY GAP** — implement a main-process, main-only helper using the existing PowerShell-subprocess precedent (`fileMetadata.cjs`) e.g. `Get-Item -LiteralPath <p> -Force | Select Attributes` (or `attrib`), cached per-scan keyed by path+size+mtime; conservative rule: only treat a file as system/hidden/read-only when Windows attributes actually report it. **Do NOT classify by extension/path.** If the helper is unavailable/fails, the filter excludes nothing (fail-open documented) — never hide legitimate files.
- **File Types**: `extensions.cjs` is authoritative. Canonical form: normalized **no-dot lowercase** (as `CATEGORY_MAP`); renderer accepts `xyz` or `.xyz` and normalizes via a renderer-side mirror (`src/engine/extensions.ts`) before sending; dedupe case-insensitively; validation (alphanumeric + up to N chars, no separators) owned by renderer for UX + re-validated by main/engine. Persistence: add `analysis.customExtensions` to `settings.json` via `settings:write` (merge) — restart persists; **no second settings store**; backward compatible (missing key → default All Files).
- **Renderer**: options UI (calendar for dates — `ui/calendar.tsx` exists; attribute checkboxes; File Types All/Custom with extension editor reusing the existing custom-extensions modal pattern from `App.tsx`).
- **New IPC**: none for options (engine `options` object is already passed through `files:duplicates`). New main helper only for attributes (not renderer-reachable).

## 10. MB41 Architecture Contract — Results Toolbar + Selection

- **Reuse existing selection**: `Set<string>` path-based; `selectAll` (all groups), `clearSelection`, `selectGroup`. Add `selectPossibleDuplicates`: select, for every group, the candidate files (all files except the chosen keeper per group, or all files when no keeper) — **selection only**, no re-analysis, no similarity computation, no deletion, keeper never selected. Use existing `result.groups` + `keeperByGroup`.
- **Toolbar order**: Select all groups → Select possible duplicates → Clear selection → Delete Marked Files → File Actions.
- **Delete Marked Files**: routes to the **existing** cleanup flow: build `keeperByGroup` from current state → `buildCleanupPreview` → if keeper missing, group is blocked (user must pick keepers) → confirmation dialog (MB31) → `executeCleanup` → history. **Never raw deletion.** Reuse `runCleanup`/`cleanupConfirm`.
- **Button-state rules**: Delete disabled when no selection; Select all disabled when no groups; Select possible duplicates disabled when no eligible candidates; File Actions disabled when no selection. Safety errors (blocked groups) surfaced in the Cleanup Preview, not hidden behind disabled buttons.
- **Files**: renderer-only (`FindDuplicatesPage.tsx`); shared command layer introduced (small) so toolbar/context menu/shortcuts call one implementation.

## 11. MB42 Architecture Contract — Quick Filters / View / Sort / Group

- **Renderer-only presentation** over the loaded result; **never triggers re-analysis or a filesystem rescan**.
- **Quick filters**: Images/Videos/Audio/Documents via `extensions.getFileType` (renderer mirror `src/engine/extensions.ts`); Custom filter = the analysis `customExtensions`; Ignored items = items in the new ignore list (MB43); Hard-links = **CAPABILITY GAP — not implemented** (documented; no trustworthy signal).
- **View modes**: reuse the CatalogViewer/FilesPage `viewMode` pattern (List/Details/Thumbnails/Compact) — renderer-only.
- **Sort**: Name/Size/Date/Type/Group over already-loaded metadata (files carry `name,size,mtime`; `fileType` derived via extensions; group id).
- **Group-by**: Group/Folder/Type/Date as presentation groupings; the **duplicate group identity remains authoritative**.
- **Analysis filters vs result filters** explicitly separated (analysis = engine options; result = presentation).

## 12. MB43 Architecture Contract — File Actions / Context Menu / Shortcuts

- **Shared command model (PROPOSED, smallest)**: a command map in `FindDuplicatesPage` (or a small `fileActionCommands.ts`) so toolbar, context menu (`ui/context-menu.tsx`) and page-level keydown call the same functions. Reuse; do not create parallel implementations.
- **Actions** (reuse existing services):
  - *Move Marked to Trash (Ctrl+D)* → existing cleanup flow (MB41 gate; MB44 confirmation).
  - *Move Marked to… (Ctrl+M)* → reuse `files:move` (main validates source/dest, `resolveDest` no-overwrite) behind a trusted destination picker (`dialog:openDirectories`); confirmation; partial results. **Must NOT route through duplicate-cleanup semantics.**
  - *Copy Marked to… (Ctrl+Shift+M)* → reuse `files:copy` (no-overwrite); no history impact.
  - *Remove Selection from Results (Ctrl+Del)* → renderer-only session-state removal (non-destructive; **not** silently persisted).
  - *Add Selection to Ignore List (Ctrl+Shift+Del)* → new additive ignore-list persistence in `settings.json` (main `settings:write` merge or a dedicated additive `settings:update`); duplicate-prevented; no filesystem mutation; restart-persistent.
  - *Open Selection with Default App (Ctrl+O)* → reuse `shell:openPath` (preload `openPath`); **main adds validation** (absolute, exists, is file) before `shell.openPath`. **Collision**: App.tsx global Ctrl+O = Open Project → MB43 must scope the duplicate-results shortcut (e.g., only when the Find Duplicates page is active) and document.
  - *Open Folder of Selection / File (Ctrl+Shift+O)* → `shell:openPath(path.dirname(file))` via the validated handler; multi-file behavior documented (open the folder of the focused/first file; no uncontrolled Explorer windows).
  - *Rename (F2)* → reuse single-file `files:rename` (main validates name, blocks collisions, never overwrites). **Multi-file rename deferred** (documented single-file-first).
  - *Double-click* → open default app via `shell:openPath` (NOT Compare).
  - *Compare* → existing `ComparisonWorkspace`.
- **Files**: renderer (`FindDuplicatesPage.tsx`, new `fileActionCommands.ts`), main validation for `shell:openPath`, settings addition for ignore list.

## 13. MB44 Architecture Contract — Delete Confirmation + Cleanup Integration

- **Reuse, do not parallel**: selection → `buildCleanupPreview` (cleanupPreview.ts) → MB31 confirmation dialog ("Confirm Duplicate Cleanup"; "These files will be moved to the Windows Recycle Bin. ArchiveMaster will not permanently delete them."; Cancel / Move to Recycle Bin) → `duplicateCleanup.executeCleanup` → `fileOperations.deleteItems` → `shell.trashItem` → `cleanupHistory.add` → Recovery History.
- **Delete Marked Files** = the MB41 toolbar button triggering this exact flow. Toolbar, context menu and shortcut share the same confirmation gate (shared command model).
- No new safety logic; no new IPC; keeper protection, SHA-256, preview validation all preserved.

## 14. MB45 Architecture Contract — Comparison Workspace Zoom

- **Existing**: `comparisonMath.ts` — `MIN_ZOOM = 0.25` (line 9), `MAX_ZOOM = 4` (line 10), `ZOOM_STEPS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4]` (line 12); `clampZoom/zoomIn/zoomOut/computeFitScale/formatZoomPercent/clampPan`; consumed by `ImageComparison.tsx` (`zoomAll`, Fit, 100%, Reset, pan, sync zoom/pan).
- **Smallest safe change (PROPOSED for MB45, not done now)**: `MIN_ZOOM = 0.01`, `ZOOM_STEPS` = 5% steps from 1% (e.g. `[0.01, 0.05, 0.10, 0.15, …, 0.95, 1, 1.05, …, 4]`), keep `MAX_ZOOM = 4`; verify `computeFitScale`/`clampPan`/`formatZoomPercent` handle 0.01 (percent text `1%`); performance of large images at 1% is a render test (transform scale on a single `<img>` — cheap). Unit tests on `clampZoom/zoomIn/zoomOut` bounds + 5% stepping; E2E zoom to 1% and back to 100%, no crash.

## 15. MB46 Validation Contract

Execute all MB25–MB37 relevant E2E suites + MB39–MB45 suites; tsc/Vitest/vite build/check-build-ui/check-documentation/`node -c`; `Geral 909 → 909`; fixtures in `%TEMP%` only; honest partial-result model; no crash.

## 16. Selection Model

- Current: `selectedPaths: Set<string>` (path-based), `selectAll`, `selectGroup`, `clearSelection`, `togglePath`; groups partially selectable (per-file checkboxes); keeper stored per group (`keeperByGroup`); selection is UI-only — execution (cleanup/restore) re-validates in main.
- MB41+: add Ctrl-click (add/remove), Shift-click (range) and `selectPossibleDuplicates` (candidate-only, keeper-aware) — renderer-only. **Selection ≠ permission**; every destructive execution re-validates (cleanup preview → main).
- Hidden/filtered items (MB42) do not exist yet; when added, document whether filtered items affect selection (recommended: selection operates on visible rows; filtered-out items excluded from `selectAll`).

## 17. Result Metadata Contract

- **Already present**: file `{ path, name, size, mtime, sha256 }`; group `{ id, type, classification, confidence, similarity, files, mediaType, totalSize, potentialSavings, recommendedIdx }`. Drive/Folder/Group derivable from path+group without rescan. File Created (birthtime) and File Modified (mtime) — mtime present; **birthtime not in the analysis result** (only via per-file `files:metadata`).
- **Smallest additive change (PROPOSED)**: engine scan adds `birthtime` (ms) and `fileType` (via `extensions.getFileType(path.extname)`) to file entries — files are already `stat`'d; no rescan, no renderer hashing. Renderer renders columns from the result.
- **Never**: renderer-side rescan to populate metadata; SHA-256 in renderer (comes from engine cache only).

## 18. File Type Contract

- Canonical: `extensions.cjs` no-dot lowercase (e.g., `jpg`); UI displays `.jpg`. `normalizeExtension` is the single normalization path. MB40 filter uses `extensions.getFileType`/`allExtensions` (main/engine) and the renderer mirror `src/engine/extensions.ts`.
- Custom extensions: validated (charset, length), deduped case-insensitively, persisted in `settings.json` (`analysis.customExtensions`), backward-compatible. Avoid maintaining additional extension lists in components.

## 19. Settings Contract

- App settings: `userData/settings.json` via `settings:read/write` (main merge-write; non-atomic today — document; additive fields safe). Project settings: `.archive` file (`projectSchema.ts`).
- MB40/43 additions: `analysis.customExtensions`, `ignoreList` → `settings.json` merge (backward compatible). No second store. Respect `settingsContract.regression.test.cjs` (single contextBridge, no raw Node globals, SHA-256 fixed, e2e guard).

## 20. File Operations Contract

- Reuse `fileOperations.cjs`: `deleteItems` (trash, Recycle Bin), `renameItem` (single, collision-blocked, never overwrite), `copyItems`/`moveItems` (no-overwrite `resolveDest` "(2)" suffix), `createFolder`. IPC `files:delete/rename/copy/move`.
- Move-to… / Copy-to… reuse these services behind a trusted destination picker + main validation; partial results reported honestly. Rename single-file-first; multi-rename deferred. Audit: only trash (cleanup) writes Cleanup History; copy/move/rename do not fabricate cleanup/recovery records.

## 21. Cleanup/Recovery Integration Contract

- Authoritative: cleanupPreview → duplicateCleanup → fileOperations.deleteItems → Recycle Bin → cleanupHistory (append-only events) → recoveryService/recoveryFacade → Recovery History. MB44's Delete Marked Files is a thin trigger of this chain; never a parallel deletion implementation.

## 22. IPC/Security Contract

- Renderer never receives fs/shell/PowerShell/Recycle Bin access; all destructive + path-mutating ops validated in main. New additive IPC: none required for MB39 (drives already exposed); none for MB40 options (options object flows through `files:duplicates`); attribute helper is main-internal (PowerShell subprocess in main only); MB43 adds main validation to `shell:openPath` and (optionally) an additive `settings` merge for ignore list. Recovery stays `renderer → preload → main/recoveryFacade → recoveryService`.

## 23. Design System Mapping

| Requested UI | Existing Design System component |
|---|---|
| Toolbar | `ui/design/Button`, existing page toolbars |
| Checkbox | `ui/checkbox.tsx` |
| Radio | `ui/radio-group.tsx` |
| Select/Dropdown | `ui/select.tsx`, `ui/dropdown-menu.tsx` |
| Input | `ui/input.tsx` |
| Table | `ui/table.tsx` |
| Context menu | `ui/context-menu.tsx` |
| Dialog/confirmation | `ui/dialog.tsx`, `ui/alert-dialog.tsx` |
| Badge/status | `ui/design/StatusBadge`, `ui/design/Badge` |
| Tooltip | `ui/tooltip.tsx` |
| Date picker | `ui/calendar.tsx` |
| Empty states / metrics / progress | `ui/design/PageHeader, Section, MetricTile, ProgressBar, Spinner, SearchBox, OptionCard` |
| Icons | `lucide-react` |
Gaps: none blocking. No custom CSS needed for the requested features.

## 24. Exact File Impact Map

| Batch | Feature | Existing files (REUSE) | Likely new files (PROPOSED) | IPC changes | Settings changes | Risk |
|---|---|---|---|---|---|---|
| MB39 | This PC/Drives/Add folders | `electron/fileSystem.cjs` (getVolumes), `electron/main.cjs` (files:locations), `src/app/components/FindDuplicatesPage.tsx`; optional `fileSystem.cjs` drive-label/free-space enhancement | renderer drives section (within FindDuplicatesPage) | none | none | Low |
| MB40 | Options + File Types | `electron/duplicateEngine.cjs` (options/filters), `electron/extensions.cjs`, `src/app/components/FindDuplicatesPage.tsx`, `ui/calendar.tsx` | attribute helper (`electron/attributes.cjs`, PROPOSED) | none (options via `files:duplicates`); main-internal helper | `analysis.customExtensions` in settings.json | Med (attribute/system rule) |
| MB41 | Toolbar + selection | `FindDuplicatesPage.tsx` selection model, cleanupPreview, duplicateCleanup | `src/app/components/fileActionCommands.ts` (PROPOSED, shared) | none | none | Low |
| MB42 | Filters/View/Sort/Group | `FindDuplicatesPage.tsx`, `extensions.cjs`/`src/engine/extensions.ts`, CatalogViewer viewMode pattern | renderer-only within page/helpers | none | none | Low (hard-links deferred) |
| MB43 | Actions/context/shortcuts | `fileOperations.cjs` (copy/move/rename/delete), `shell:openPath`, `ui/context-menu.tsx`, App.tsx keydown | `fileActionCommands.ts`; ignore-list module (PROPOSED `electron/ignoreList.cjs`) | additive `settings` merge for ignore list; `shell:openPath` validation in main | `ignoreList` in settings.json | Med (shortcut collision, openPath validation) |
| MB44 | Delete confirmation | MB31 dialog, cleanupPreview, duplicateCleanup, cleanupHistory | none | none | none | Low |
| MB45 | Comparison zoom | `comparisonMath.ts`, `ImageComparison.tsx` | none | none | none | Low |
| MB46 | Validation | all suites | — | — | — | — |

## 25. Test Matrix

- **MB39**: unit (drive enumeration shape, duplicate/nested-root dedupe, unavailable drive, invalid root); E2E (select drive(s), Add folder, remove source, Start analysis, assert roots in request; regression: existing Add-folders flow).
- **MB40**: unit per option (min/max boundaries inclusive, dates inclusive, zero-byte, attributes with synthetic attribute fixture via injected helper, file-types all/custom normalization/dedupe, invalid range); settings persistence + restart; E2E real analysis included/excluded files. Attribute tests use a **main-injected attribute helper with synthetic fixture**; only E2E uses real Windows attributes.
- **MB41**: unit (selection semantics, selectPossibleDuplicates never selects keeper/non-candidates, button state); E2E toolbar + delete flow.
- **MB42**: unit (sort/filter/group pure functions over loaded metadata; hard-link filter asserted not-present); E2E view/sort/group; no-rescan proof (filtering never calls files:duplicates).
- **MB43**: unit (command model dispatch, ignore-list dedupe/persistence, openPath validation, rename collision); security tests (renderer cannot inject destination/source for move/copy; cannot bypass shell validation); E2E each action + shortcut + context menu parity.
- **MB44**: reuse MB31/MB36/MB37 cleanup+confirmation tests; E2E Delete Marked → confirmation → Recycle Bin → history → recovery.
- **MB45**: unit clampZoom/zoomIn/zoomOut bounds + 5% steps; E2E zoom to 1%, return to 100%, no crash.
- **Synthetic-fixture vs real-Windows**: all filesystem-mutating tests use `%TEMP%` fixtures; `Geral` is read-only (909→909); Recycle Bin behavior is exercised on real Windows in E2E only (cleanup/recovery suites).

## 26. Regression Protection Matrix

Protected contracts: duplicate engine identity/cache/concurrency (MB25/27), Find Duplicates (MB26), reporting (MB28), Comparison Workspace (MB29/45), Cleanup Preview (MB30), safe execution (MB31), Cleanup History (MB32/36/37), Recycle Bin identity (MB34), Recovery Service/Facade/History (MB35/36/37), SHA-256, keeper protection, IPC security, settings contract, `e2e:recovery` guard. Every MB39–45 batch runs tsc/Vitest/vite build/check-build-ui/check-documentation/`node -c` + applicable historical E2E suites + `Geral 909 → 909`.

## 27. Dependency Graph

MB39 (sources) → MB40 (options/types) → MB41 (toolbar/selection, needs keeper flow) → MB42 (presentation over result; depends on MB40 fileType + MB43 ignore list for two quick filters) → MB43 (actions; needs MB41 command model; ignore list) → MB44 (delete confirmation; needs MB41) → MB45 (zoom; independent) → MB46 (all). MB45 has no dependency on MB39–44 and could run independently.

## 28. Implementation Order

The proposed order **MB39 → MB40 → MB41 → MB42 → MB43 → MB44 → MB45 → MB46 is safe** and dependency-consistent. Notes: (1) MB42's "Ignored items" and "Custom filter" quick filters depend on MB43's ignore list and MB40's custom extensions — implement the filters but gate on those fields being present (or fold MB43 ignore-list persistence earlier). (2) MB41's Delete Marked Files should be built together with MB44's confirmation to keep one destructive path. (3) MB45 is independent; can be scheduled in parallel if desired. **No reordering of the plan is required.**

## 29. Risks and Mitigations

| Risk | Mitigation |
|---|---|
| UI bypasses cleanup validation | Centralized destructive command → cleanupPreview → executeCleanup; MB44 confirmation gate shared by toolbar/context/shortcut |
| selectPossibleDuplicates selects keeper | Keeper-aware selection (excludes keeper paths per group) |
| System filter hides legitimate files | Trustworthy Windows-attribute helper only; fail-open on helper failure; documented conservative rule |
| Custom extensions corrupt settings | Versioned settings.json merge; renderer validation + main re-validation; backward compatible |
| Toolbar/context/shortcut diverge | Shared command model (`fileActionCommands.ts`) |
| Move/Copy bypass security | Main-side validation; reuse fileOperations no-overwrite; destination from trusted picker |
| Rename overwrites | `renameItem` collision-block; single-file-first |
| Hard-link filter false claims | Not implemented without a trustworthy signal (documented gap) |
| Large results slow | Metadata-only client filtering/sorting; no rescan |
| Shortcut collision (Ctrl+O) | Scope shortcuts to the results page; document App.tsx global Ctrl+O |
| openPath unvalidated | MB43 main validation before `shell.openPath` |
| Partial ops shown as success | Honest per-file + aggregate partial model |
| Recovery/cleanup regression | MB30–MB37 E2E gates per batch |

## 30. Explicit Non-Goals

Permanent deletion; Empty Recycle Bin; Force Restore; automatic conflict overwrite; native addon; new database; renderer fs access; re-analysis triggered by presentation; fabricated similarity; automatic Possible-deletion; extension/path-based system classification; large refactor; engine replacement.

## 31. Definition of Done for MB38

[✓] Master plan read in full. [✓] All mandated docs read. [✓] Source inspected with exact evidence. [✓] Audit document created at `docs/design/ARCHIVEMASTER_PRODUCT_MEGA_BATCH_38_UI_ARCHITECTURE_AUDIT.md` with all 32 sections. [✓] **No production source, tests, fixtures, settings, user data, or Recycle Bin modified.** [✓] Final validation (git diff/status) performed.

## 32. Final Classification

**A — FULLY VALIDATED** — MB38 is a complete, evidence-backed discovery/architecture audit. All discovery questions for MB39–MB45 were answered with exact repository evidence (file paths, functions, IPC channels, types, test names); reuse-vs-gap was classified precisely (EXISTING / PROPOSED / REQUIRES CHANGE / CAPABILITY GAP / DEFERRED); the implementation order was confirmed safe; the exact file impact map and test matrix for MB39–MB46 were produced; and **no product code, test, fixture, settings, user file, or Recycle Bin content was modified**.