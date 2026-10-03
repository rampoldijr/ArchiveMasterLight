# ARCHIVEMASTER — HISTORICAL BEHAVIOR AUDIT, CATALOG VIEWER & GLOBAL SEARCH RECOVERY
## Document ID: AM-CATALOG-GLOBAL-SEARCH-AUDIT-001
**Directive Reference:** `AM-CATALOG-GLOBAL-SEARCH-RECOVERY-001`  
**Repository:** `C:\ronaldo-dev\ArchiveMaster` (Branch: `main`)  
**Protected Functional Baseline:** `v2.5.0-certified-post-catalog-offline`  
**Baseline Commit:** `a35c752b1ffdf7b1af6ef2c438ce86803a960651`  
**Status:** DISCOVERY COMPLETE — IMPLEMENTATION JUSTIFIED  

---

## 1. Executive Summary & Audit Scope

This document records the architectural and functional investigation conducted under directive `AM-CATALOG-GLOBAL-SEARCH-RECOVERY-001`. The objective of this audit is to reconstruct the authoritative design, historical evolution, and current defect mechanisms across three interrelated systems:

1. **Catalog Viewer Navigation State Lifecycle:** Investigating state loss when navigating away from the Catalog tab and defining the context preservation model (`NAVIGATION = PRESERVE CONTEXT`) with explicit reset (`New Catalog View`).
2. **Global Search & Project Database Integration:** Tracing why Global Search returned 0 results for registered project databases, uncovering the canonical `.archive` file record population gap in the post-build pipeline.
3. **Master Catalog Disc Link Path Resolution & Layout:** Resolving the 404 relative path error when browsing disc catalogs from the Master Catalog placed inside `Disc_X`, and repositioning the *Search & File Locator* section prominently near the top of the generated master index.

### Absolute Constraints Verified
- **Workspace Out of Scope:** Zero modifications have been made to `WorkspaceSetupView`, `WorkspaceReviewView`, `WorkspaceBuildDashboard`, `WorkspaceCompletedView`, or their operational contracts.
- **Strict Discovery First:** No functional code alterations are made prior to formal completion and verification of this discovery phase.
- **Offline Self-Containment:** All indexing, search, viewer, and catalog mechanisms remain 100% local and offline.

---

## 2. Historical Behavioral Matrix

| Subsystem | Original Architectural Intent | Evolutionary Divergence / Regression | Current Observed Reality | Certified Target Recovery |
| :--- | :--- | :--- | :--- | :--- |
| **Catalog Viewer State** | Browse and inspect built archives disc-by-disc; preserve active session context across tab switching until explicitly cleared. | Monolithic page conditional unmounting in `App.tsx` (`{activePage === "catalog" && <CatalogViewer />}`) destroying all React state hooks upon tab change. | Switching away from Catalog to Search/Settings/Help unmounts component; returning resets `archiveRoot`, `selectedDisc`, and file list to empty. | Retain session state across tab navigation; provide an explicit **"New Catalog View"** / **"Clear View"** action to reset state. |
| **Project Database Indexing** | Canonical `.archive` database populated during build with full disc and file records, metadata, hashes, and EXIF evidence for offline global search. | Index writer initialised destinations and logs, but omitted file/disc record upsertion loop from `plan.discs` during finalisation. | `.archive` file created with empty `files: []` and `discs: []`; Global Search loads index but finds 0 records. | Populate canonical `index.discs` and `index.files` via `archiveIndex.upsertDisc` and `archiveIndex.upsertFile` during build finalisation. |
| **Global Search UI** | Query across all registered project databases offline; filter by name, category, disc, media, and date range. | Minimum query length threshold (`q.length < 2 && !hasFilters`) prematurely suppressed queries; folder resolution sensitive to path delimiters. | Searches required multiple criteria or returned empty; folder and type filters required specific casing. | Normalised query pipeline allowing 1+ char queries, direct project filtering, and resilient path normalization. |
| **Master Catalog Links** | Consolidated offline HTML index linking directly to individual disc catalogs (`Catalog <Project> - <Disc>.html`). | Assumed master catalog was only viewed from archive root (`./<Disc>/...`), failing when copied to `Disc_X` (`outputPath/<Project> - DISC_X/`). | Clicking "Browse Disc Catalog &rarr;" in `Disc_X/Catalog <Project>.html` resolves `./<Disc>/...` resulting in browser 404. | Context-aware relative pathing: sibling discs resolve via `../<Sibling>/...` and current disc resolves via `./...` when placed inside a disc folder. |
| **Master Catalog Layout** | Fast search and file location across multi-disc sets. | Search panel placed below the full discs summary table, requiring scrolling on multi-disc archives. | Discs table appeared above Search panel. | Search & File Locator repositioned directly beneath the Project Summary metrics cards for immediate discovery. |

---

## 3. Deep Architectural Analysis & Root Cause Determination

### 3.1 Catalog Viewer State Loss (RCA-01)
- **Code Path:** `src/app/App.tsx` (Lines 3178–3182) & `src/app/components/CatalogViewer.tsx`.
- **Mechanism:** In `App.tsx`, active views are rendered conditionally:
  ```tsx
  {activePage === "catalog" && (
    <CatalogViewerErrorBoundary>
      <CatalogViewer duplicateExceptions={duplicateExceptions} onDuplicateDecision={persistDuplicateDecision} />
    </CatalogViewerErrorBoundary>
  )}
  ```
  When `activePage` transitions from `"catalog"` to `"search"` or `"settings"`, React unmounts `<CatalogViewer />`. All component-level state hooks (`archiveRoot`, `discs`, `selectedDisc`, `files`, `query`, `selectedRels`, `searchResults`, `searchActive`, `indexPath`) are garbage-collected.
- **Remediation Strategy:** Lift state persistence to an in-memory session store / preserve component mounting via layout visibility (`style={{ display: activePage === 'catalog' ? undefined : 'none' }}`), combined with an explicit **"New Catalog View"** button that invokes a comprehensive state reset.

### 3.2 Global Search 0 Results for Built Archives (RCA-02)
- **Code Path:** `electron/main.cjs` (Lines 3647–3724 & 4038–4052) & `electron/archiveIndex.cjs`.
- **Mechanism:**
  1. During archive creation, `writeIndex(active)` creates an index via `archiveIndex.createIndex()`.
  2. `writeIndex` updates destination metadata via `archiveIndex.upsertDestination` and flushes log entries via `archiveIndex.appendLog`.
  3. However, `writeIndex` never iterates over `active.plan.discs` to invoke `archiveIndex.upsertDisc` and `archiveIndex.upsertFile`.
  4. As a result, the saved `.archive` JSON file on disk contains:
     ```json
     {
       "schemaVersion": 1,
       "project": { "projectName": "Example", "status": "complete" },
       "destinations": [ ... ],
       "discs": [],
       "files": [],
       "log": [ ... ]
     }
     ```
  5. When `search:global` runs `archiveSearch.filterCatalogFiles({ records: index.files, ...filters })`, `index.files` is empty, yielding 0 search results regardless of query.
- **Remediation Strategy:** In `writeIndex(active)`, iterate over `active.plan.discs` and all contained `disc.files`, populating `archiveIndex.upsertDisc` and `archiveIndex.upsertFile` with complete file records (name, sizeBytes, sha256, ext, type, relative path, timestamps, EXIF).

### 3.3 Master Catalog Relative Links 404 in Disc_X (RCA-03)
- **Code Path:** `electron/main.cjs` (Lines 815–825 & 3950–3978).
- **Mechanism:**
  1. In `buildMasterCatalog()`, disc links are rendered with a fixed relative prefix:
     ```html
     <a class="disc-link" href="./${projectName} - ${d.label}/Catalog ${projectName} - ${d.label}.html">
     ```
  2. When the master catalog is written to the archive root (`outputPath/Catalog <Project>.html`), this path correctly resolves to `outputPath/<Project> - DISC_001/Catalog...`.
  3. When the master catalog is copied to the final disc directory (`outputPath/<Project> - DISC_002/Catalog <Project>.html`), the browser resolves `./<Project> - DISC_001/...` relative to `outputPath/<Project> - DISC_002/`. This looks for `outputPath/<Project> - DISC_002/<Project> - DISC_001/...`, which does not exist, causing a 404 error.
- **Remediation Strategy:** Support disc-relative link generation. For root catalogs, use `./<DiscFolder>/...`. For in-disc copies, use `../<DiscFolder>/...` for sibling discs, and `./Catalog...` for the local disc.

### 3.4 Master Catalog Section Ordering (RCA-04)
- **Code Path:** `electron/main.cjs` (Lines 960–986).
- **Mechanism:** The HTML template positioned `Discs in Archive` before `Search & File Locator`. On multi-disc archives with many volumes, the search bar was pushed below the fold.
- **Remediation Strategy:** Reposition `Search & File Locator` directly beneath the summary cards container, before the `Discs in Archive` table.

---

## 4. Minimal Proposed Implementation Plan (Gate 2 Scope)

### Modification Package 1: Master Catalog Generation (`electron/main.cjs`)
1. Update `buildMasterCatalog` signature to accept `inDiscFolder` boolean or `currentDiscLabel`.
2. Generate correct relative paths:
   - Archive root copy: `./${projectName} - ${d.label}/Catalog ${projectName} - ${d.label}.html`
   - In-disc copy: `${d.label === currentDiscLabel ? '.' : '..'}/${projectName} - ${d.label}/Catalog ${projectName} - ${d.label}.html`
3. Swap HTML layout positions so `Search & File Locator` is rendered immediately below `.summary`.

### Modification Package 2: Canonical Index Record Population (`electron/main.cjs`)
1. In `writeIndex(active)`, iterate over `active.plan.discs`:
   - Upsert each disc record via `archiveIndex.upsertDisc`.
   - Upsert each file in `disc.files` via `archiveIndex.upsertFile` with authoritative attributes (`sha256`, `name`, `ext`, `type`, `sizeBytes`, `sourcePath`, `sourceRelPath`, `discNumber`, `discLabel`, `archivedRelPath`, `destinationPath`, `createdAt`, `modifiedAt`, `archivedDate`, `dateSource`).
2. Enhance `findArchiveInDirectory` in `main.cjs` to search the selected directory and its immediate subdirectories (e.g. disc folders) for `.archive` files.

### Modification Package 3: Catalog Viewer Navigation Context Preservation (`src/app/App.tsx` & `src/app/components/CatalogViewer.tsx`)
1. Preserve `<CatalogViewer />` mounting state or maintain an in-memory session store across page transitions in `App.tsx`.
2. Add an explicit **"New Catalog View"** / **"Clear View"** action in `CatalogViewer.tsx` header toolbar to allow the user to reset to an empty state on demand.

### Modification Package 4: Global Search Query Optimization (`src/app/components/GlobalSearchPage.tsx` & `electron/archiveSearch.cjs`)
1. Allow queries with 1+ character or direct project selection.
2. Normalise Windows backslashes in `filterCatalogFiles` path filtering.

---

## 5. Verification & Test Plan

1. **Unit Tests:**
   - Verify `archiveIndex.upsertFile` and `upsertDisc` in `electron/__tests__/archiveIndex.test.cjs`.
   - Verify `archiveSearch.filterCatalogFiles` with various filters, extensions, and query lengths.
   - Verify Master Catalog HTML generator with root and in-disc pathing.
2. **UI & Build Invariants:**
   - `npx tsc --noEmit` -> 0 errors.
   - `scripts/check-build-ui.cjs` -> 23/23 PASS.
   - `scripts/check-documentation.cjs` -> PASS.
   - `npm run build` -> Clean bundle.
3. **E2E Integration Verification:**
   - Execute build simulation generating multi-disc archive with Master Catalog.
   - Verify Master Catalog in root and in `Disc_X` contains valid links and top-positioned search locator.
   - Verify `.archive` contains complete file records.
   - Verify Global Search finds files across registered databases.
   - Verify Catalog Viewer retains loaded archive across tab switches and resets on "New Catalog View".

---

## 6. Stop Condition Conclusion

```
================================================================================
STATUS: DISCOVERY COMPLETE — IMPLEMENTATION JUSTIFIED
================================================================================
The architectural discovery and historical investigation have accurately identified
the exact root causes for:
1. Catalog Viewer navigation state reset.
2. Global Search 0 results across registered project databases.
3. Master Catalog relative link resolution 404 in final Disc_X and search layout ordering.

All findings are grounded in verifiable code references. The proposed changes are
strictly minimal, isolated, and have ZERO impact on Workspace components.
Ready for Gate 2 Implementation.
================================================================================
```
