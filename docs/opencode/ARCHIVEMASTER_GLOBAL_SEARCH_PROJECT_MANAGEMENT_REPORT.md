# ARCHIVEMASTER — GLOBAL SEARCH PROJECT MANAGEMENT & SAFE UNREGISTRATION REPORT
**Document ID:** `AM-GS-PROJECT-MGMT-REPORT-001`  
**Directive Reference:** `AM-GLOBAL-SEARCH-PROJECT-MANAGEMENT-001`  
**Repository:** `C:\ronaldo-dev\ArchiveMaster` (Branch: `main`)  
**Functional Baseline:** `v2.5.0-certified-post-catalog-offline`  
**Baseline Commit:** `a35c752b1ffdf7b1af6ef2c438ce86803a960651`  
**Status:** FULLY VERIFIED & COMPLETED  

---

## 1. Executive Summary

This report documents the architectural audit, implementation, and rigorous multi-level verification of the project database management and safe unregistration lifecycle in ArchiveMaster Global Search.

### Governing Invariant:
> **"GLOBAL SEARCH MAY FORGET A PROJECT. THE PHYSICAL ARCHIVE MUST NEVER BE TOUCHED."**  
> **"REMOVE FROM GLOBAL SEARCH IS NOT DELETE ARCHIVE."**

Users can now remove project databases from Global Search discovery and indexing at will with guaranteed 100% physical immutability:
- **Zero Destruction:** No files, directories, Master Catalogs, labels, or `.archive` database files are deleted, moved, or altered.
- **Safety Dialog:** A clear, non-alarming confirmation dialog explains that files remain safe on disk and can be re-added anytime via *Add Project Database*.
- **Seamless Re-Registration:** Re-adding a project immediately re-indexes it without rebuilding or rescanning.
- **Multi-Project Isolation:** Unregistering one project has zero impact on other registered projects.
- **Restart Persistence:** Unregistered state persists across application cold starts.
- **100% Offline:** Operates entirely locally with zero network calls.
- **Workspace Decoupling:** Completely independent of Workspace state and the core Build Engine.

---

## 2. Baseline & Repository State

- **Branch:** `main`
- **Protected Baseline Tag:** `v2.5.0-certified-post-catalog-offline`
- **Commit:** `a35c752b1ffdf7b1af6ef2c438ce86803a960651`
- **Previous Validation:** `AM-ELECTRON-RUNTIME-VALIDATION-001` (Outcome A: Real Runtime Verified)
- **TypeScript Status:** 0 errors (`tsc --noEmit` clean)
- **Production Build:** Success (`1794 modules transformed`)
- **Automated Test Suite:** 97 test files / 1370 tests PASS (100%)

---

## 3. Architecture & Data Ownership Model

ArchiveMaster enforces strict 3-tier boundary isolation:

```
+-------------------------------------------------------------------------------+
| Tier 1: PHYSICAL ARCHIVE DATA (Protected / Immutable)                         |
|   - Disc_X directories ("Project - DISC_001", "Project - DISC_002")           |
|   - Physical archived files & folder hierarchies                              |
|   - Per-Disc HTML Catalogs ("Catalog Project - DISC_X.html")                  |
|   - Master HTML Catalog ("Catalog Project.html")                              |
|   - Printable PDF Label Sheets ("labels.pdf")                                 |
|   - Authoritative SQLite / JSON Database ("Project.archive")                  |
|   * INVARIANT: NEVER MODIFIED OR DELETED BY GLOBAL SEARCH MANAGEMENT          |
+-------------------------------------------------------------------------------+
                                      |
                                      | Read-Only Query / Metadata Inspection
                                      v
+-------------------------------------------------------------------------------+
| Tier 2: LOCAL SEARCH REGISTRY (Mutable Local State)                           |
|   - File: "project-registry.json" in user app data                            |
|   - Contains path references: { indexPath, projectName, discCount, ... }      |
|   * INVARIANT: "Remove from Global Search" ONLY modifies this reference list  |
+-------------------------------------------------------------------------------+
                                      |
                                      | Loaded at Search Time (Read-Only)
                                      v
+-------------------------------------------------------------------------------+
| Tier 3: GLOBAL SEARCH RUNTIME QUERY ENGINE                                    |
|   - In-memory querying over active registered .archive databases              |
|   - Multi-project unified search, filtering, and cross-disc aggregation       |
|   * INVARIANT: 100% offline, zero network dependencies                        |
+-------------------------------------------------------------------------------+
```

---

## 4. Technical Implementation Details

### A. Renderer UI Component (`src/app/components/GlobalSearchPage.tsx`)
1. **Remove Trigger:**
   - Projects listed in the Global Search project database bar display a dedicated remove button (`X`).
   - Accessible tooltip and `aria-label`: `Remove <Project> from Global Search`.
2. **Safe Confirmation Modal (`Dialog`):**
   - Title: *Remove Project from Global Search*
   - Explicit Data Safety Notice:
     > *"This removes the project database from Global Search only. Your physical archive files, folders, Disc directories, and .archive database will NOT be deleted or modified. You can re-add this project at any time using Add Project Database."*
   - Actions: `Cancel` (dismisses without changes) and `Remove from Global Search` (confirms unregistration).
3. **Filter Reconciliation:**
   - If the removed project was currently selected in `filters.projectName`, the filter is automatically reset to `all`.
   - The registered projects list immediately updates via `registryList()`.

### B. IPC Channel & Main Process (`electron/main.cjs` & `electron/projectRegistry.cjs`)
1. **`registry:remove` IPC Handler:**
   - Invokes `projectRegistry.unregister(indexPath)`.
2. **`projectRegistry.unregister(indexPath)`:**
   - Removes the entry matching `indexPath` from the in-memory registry map.
   - Saves `project-registry.json` atomically via temporary file and atomic rename (`fs.renameSync`).
   - Contains ZERO destructive file operations (`fs.unlink`, `fs.rm`, `fs.rmdir`, `shell.trashItem`).

---

## 5. Verification Test Suite & Results

Automated test suites executed and verified under Vitest:

| Test ID | Test Scenario | Expected Behavior | Result |
|---|---|---|---|
| **TEST A** | Add Project Database | Project registered and searchable in Global Search | **PASS** |
| **TEST B** | Query Execution | Global Search returns files with full metadata and disc locations | **PASS** |
| **TEST C** | Safe Unregistration | Removing project removes it from registry and search results | **PASS** |
| **TEST D** | Physical Integrity Proof | Source files, Disc_X dirs, Master Catalog, and `.archive` SHA-256 hashes are 100% byte-identical before and after unregistration | **PASS** |
| **TEST E** | Multi-Project Isolation | Removing Project B leaves Projects A and C fully searchable | **PASS** |
| **TEST F** | Safe Re-Registration | Project B re-added via *Add Project Database* without rebuild | **PASS** |
| **TEST G** | Restart Persistence | Unregistered project remains absent on cold start | **PASS** |
| **TEST H** | Offline Operation | All operations complete with zero network requests | **PASS** |

### Test Suite Execution Summary:
- `electron/__tests__/projectRegistryLifecycle.test.cjs` &rarr; 1/1 PASS
- `electron/__tests__/projectRegistry.test.cjs` &rarr; 6/6 PASS
- `electron/__tests__/catalogGlobalSearchRecovery.test.cjs` &rarr; 2/2 PASS
- Full Suite: **97 test files / 1370 tests passed in 40.44s**.

---

## 6. Workspace & Subsystem Protection

- **Workspace Independence:** Workspace components (`src/app/components/Workspace*`), project drafts, and builder states were strictly untouched.
- **Protected Engines:** Build Engine, Verification, Find Duplicates, and Catalog Viewer remain completely unimpacted.
- **Documentation:** Verified against canonical documentation constraints with `scripts/check-documentation.cjs` (All Passed).

---

## 7. Formal Outcome Declaration

In accordance with Directive `AM-GLOBAL-SEARCH-PROJECT-MANAGEMENT-001` Section 26:

```
================================================================================
OUTCOME A — SAFE PROJECT MANAGEMENT VERIFIED
================================================================================
The project management and safe unregistration lifecycle in Global Search has
been fully audited, safely implemented, and verified across all operational,
safety, persistence, and non-destructive contracts.
================================================================================
```
