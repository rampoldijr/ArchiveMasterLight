# ARCHIVEMASTER — GLOBAL SEARCH PROJECT MANAGEMENT & SAFE UNREGISTRATION
## Architecture & Specification Document
**Document ID:** `AM-GS-PROJECT-MGMT-SPEC-001`  
**Directive Reference:** `AM-GLOBAL-SEARCH-PROJECT-MANAGEMENT-001`  
**Repository:** `C:\ronaldo-dev\ArchiveMaster` (Branch: `main`)  
**Protected Functional Baseline:** `v2.5.0-certified-post-catalog-offline` (`a35c752b1ffdf7b1af6ef2c438ce86803a960651`)  

---

## 1. Executive Purpose

This document specifies the project database registration lifecycle and safe unregistration architecture for ArchiveMaster Global Search.

### Governing Principle:
> **GLOBAL SEARCH MAY FORGET A PROJECT. THE PHYSICAL ARCHIVE MUST NEVER BE TOUCHED.**  
> **REMOVE FROM GLOBAL SEARCH IS NOT DELETE ARCHIVE.**

The user must be able to remove any project database from Global Search indexing without ever deleting, moving, modifying, or destroying physical archive files, folder structures, Disc_X directories, Master Catalogs, labels, or `.archive` database files.

---

## 2. Data Ownership Model

ArchiveMaster strictly enforces a three-tier separation of data ownership:

```
+-------------------------------------------------------------------------------+
| 1. PHYSICAL ARCHIVE DATA (Immutable / Protected)                              |
|    - Disc_X Folders (e.g. "Project - DISC_001", "Project - DISC_002")         |
|    - Archived Files & Directory Trees                                         |
|    - Per-Disc HTML Catalogs ("Catalog Project - DISC_X.html")                 |
|    - Master HTML Catalog ("Catalog Project.html")                             |
|    - Printable Disc Labels ("labels.pdf")                                     |
|    - Authoritative Project Index ("Project.archive")                          |
|    * NEVER MODIFIED OR DELETED BY GLOBAL SEARCH MANAGEMENT                     |
+-------------------------------------------------------------------------------+
                                      |
                                      | Referenced (Read-Only)
                                      v
+-------------------------------------------------------------------------------+
| 2. LOCAL SEARCH REGISTRY (Mutable Local State)                                |
|    - Store: "project-registry.json" (in app userData or local working path)   |
|    - Holds list of known archive index paths: { indexPath, projectName, ... } |
|    - Manages discoverability and availability flags                           |
|    * "Remove from Global Search" affects ONLY this local JSON reference list  |
+-------------------------------------------------------------------------------+
                                      |
                                      | Loaded at Search Time (Read-Only)
                                      v
+-------------------------------------------------------------------------------+
| 3. GLOBAL SEARCH RUNTIME QUERY ENGINE                                         |
|    - Memory-resident query execution over loaded .archive file records         |
|    - Cross-project filtering by name, type, disc, date range, folder          |
|    - Offline-capable with zero network or server dependencies                 |
+-------------------------------------------------------------------------------+
```

---

## 3. Registration Lifecycle

```mermaid
stateDiagram-v2
    [*] --> Discovered: Build Completed / Manual Directory Select
    Discovered --> Registered: Add Project Database (registry:add)
    Registered --> Searchable: Indexed by Global Search
    Searchable --> UnregisterPrompt: Click 'Remove from Global Search'
    UnregisterPrompt --> Searchable: Cancel
    UnregisterPrompt --> Unregistered: Confirm (registry:remove)
    Unregistered --> Registered: Re-add via 'Add Project Database'
```

1. **Registration (`registry:add`):**
   - User selects an archive root or disc directory via *Add Project Database*.
   - Main process locates the `.archive` file in the folder or immediate subdirectories.
   - Validates `.archive` schema via `archiveIndex.loadIndex()`.
   - Adds an entry to `project-registry.json` via atomic `tmp + renameSync`.
   - The project immediately appears in the Global Search project database bar and becomes searchable.

2. **Unregistration / Remove from Global Search (`registry:remove`):**
   - User clicks the remove action (`X`) on a project chip in the Global Search interface.
   - UI presents a clear, non-alarming safety confirmation dialog:
     > *"This removes the project from Global Search only. Your archived files, folders, and .archive database will NOT be deleted or modified. You can re-add this project at any time using Add Project Database."*
   - Upon confirmation, `ipcRenderer.invoke('registry:remove', { indexPath })` is called.
   - `projectRegistry.unregister(indexPath)` removes the map entry from `project-registry.json` and atomically persists the updated file.
   - Physical archive files, directories, Master Catalogs, and `.archive` files remain 100% untouched on disk.
   - Global Search immediately refreshes its project list and clears any active filter on the removed project.

3. **Re-Registration (`registry:add`):**
   - The user can click *Add Project Database* at any time to re-register the unlinked project.
   - The project is immediately re-indexed without requiring any rebuild or re-scan of the archive.

---

## 4. Safety & Non-Destructive Guarantees

The Global Search unregistration subsystem satisfies the following strict invariants:

1. **Zero Destructive File Operations:** The unregistration code path contains ZERO calls to `fs.unlink`, `fs.rm`, `fs.rmdir`, `shell.trashItem`, or file-moving operations.
2. **Multi-Project Isolation:** Removing Project B when Projects A, B, and C are registered leaves Projects A and C fully searchable and registered.
3. **Restart Persistence:** Removed projects remain unregistered across application restarts until explicitly re-added.
4. **100% Offline Operation:** All registration and unregistration operations operate strictly on local filesystem paths without requiring internet connectivity.
5. **No Workspace Impact:** Workspace components and build engines are completely decoupled from project database registration management.

---

## 5. Verification Test Evidence

All lifecycle contracts have been verified with automated unit/integration test suites:

- [`electron/__tests__/projectRegistryLifecycle.test.cjs`](file:///c:/ronaldo-dev/ArchiveMaster/electron/__tests__/projectRegistryLifecycle.test.cjs)
  - `TEST A`: Add Project Database &rarr; registered and searchable.
  - `TEST B`: Search &rarr; locates files with full metadata.
  - `TEST C`: Remove from Global Search &rarr; unregisters cleanly.
  - `TEST D`: Physical integrity &rarr; file count, directory tree, `.archive`, Master Catalog SHA-256 hashes byte-for-byte identical.
  - `TEST E`: Multi-project isolation &rarr; A & C remain searchable when B removed.
  - `TEST F`: Re-registration &rarr; B re-added and searchable without rebuild.
  - `TEST G`: Restart persistence &rarr; unregistration survives cold start.
  - `TEST H`: Offline self-containment &rarr; zero network requirements.
