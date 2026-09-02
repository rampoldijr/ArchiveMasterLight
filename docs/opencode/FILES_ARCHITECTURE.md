# ArchiveMaster — Files Architecture

**Document:** FILES_ARCHITECTURE.md
**Status:** CANONICAL
**Canonical For:** FILES module architecture
**Last Verified:** 2026-08-11
**Related Source Files:**
- `src/app/components/FilesPage.tsx` (1076 lines)
- `electron/fileSystem.cjs`
- `electron/fileOperations.cjs`
- `electron/projectDiscovery.cjs`
- `electron/thumbnailProvider.cjs`
- `electron/metadataProvider.cjs`
- `electron/duplicateEngine.cjs`
- `electron/preload.cjs`
- `src/types/electron.d.ts`

---

## 1. Architecture Overview

```
┌──────────────────────────────────────────────────────┐
│ FILES UI (React)                                     │
│ FilesPage.tsx — 1076-line standalone component       │
│ Self-contained state, no dependency on App.tsx state │
├──────────────────────────────────────────────────────┤
│ IPC ABSTRACTION LAYER                                │
│ window.archiveMaster.* (53 methods via preload)      │
├──────────────────────────────────────────────────────┤
│ BACKEND SERVICES (Electron main process)             │
│ fileSystem.cjs · fileOperations.cjs                  │
│ thumbnailProvider.cjs · metadataProvider.cjs         │
│ duplicateEngine.cjs · projectDiscovery.cjs           │
└──────────────────────────────────────────────────────┘
```

**Design principle:** FilesPage is a standalone React component that manages
its own state entirely through `window.archiveMaster` IPC calls. It has zero
dependency on App-level state variables like `indexedFiles`, `scanStatus`, etc.

## 2. Component Structure

### State managed by FilesPage

| State | Type | Purpose |
|-------|------|---------|
| `mode` | `"home" \| "browse" \| "search" \| "duplicates"` | Current page mode |
| `currentPath` | `string \| null` | Current directory being browsed |
| `entries` | `FileSystemEntry[]` | Files/folders in current directory |
| `breadcrumbs` | `BreadcrumbItem[]` | Path breadcrumbs for address bar |
| `historyBack` / `historyForward` | `string[]` | Navigation history stacks |
| `selectedPaths` | `Set<string>` | Selected file/folder paths |
| `viewMode` | `"large" \| "medium" \| "small" \| "list" \| "details"` | Active view |
| `sortBy` / `sortAsc` | `SortBy` / `boolean` | Sort column and direction |
| `searchQuery` / `searchResults` | `string` / `FileSystemEntry[]` | Search state |
| `clipboard` | `{ op: "copy" \| "move"; items: string[] } \| null` | Clipboard state |
| `discoveredProjects` | `DiscoveredProject[]` | Projects found via discovery |
| `locations` / `volumes` | `FileLocation[]` / `FileVolume[]` | Quick access + drives |
| `dupsRunning` / `dupsGroups` | `boolean` / `DuplicateGroup[]` | Duplicate analysis state |
| `metadataResult` | `MetadataResult \| null` | Details pane metadata |
| `thumbnailCache` | `Map<string, string>` | In-memory thumbnail cache |
| `renameTarget` / `renameValue` | `string \| null` / `string` | Inline rename state |

### Rendering in App.tsx

```tsx
{activePage === "files" && <FilesPage />}
```

**Critical rule:** Always JSX syntax (`<FilesPage />`), never function call (`FilesPage()`).
The plain function call form causes Rules of Hooks violations and white screen.

## 3. Project-Centric Design

FilesPage is **project-centric**, not a generic file browser.

### Home page (mode: "home")

Discovered ArchiveMaster projects are prioritized:
- Project cards with name, path, disc count, file count, size, build date
- Paused-state indicator (`.archive-state.json` detected)

Secondary navigation:
- **Quick Access:** Desktop, Documents, Downloads, Pictures, Videos, Music
- **Drives:** Available volumes

### Project browsing

```
Files Home → ArchiveMaster Project → Project Root (discs)
                                    → DISC_001 / DISC_002 / ...
                                    → Organized folders
                                    → Files
```

## 4. Navigation Sidebar

**IMPLEMENTED** — Permanent left sidebar (14rem), always visible during browsing.

```
Projects
  ├── Project A
  ├── Project B
  └── ...

Quick Access
  ├── Desktop
  ├── Documents
  ├── Downloads
  ├── Pictures
  ├── Videos
  └── Music

Drives
  ├── Local Disk (C:)
  ├── Local Disk (D:)
  └── ...
```

- Clicking a project opens its disc folders
- Clicking a Quick Access item navigates via IPC
- Clicking a drive navigates to its root
- Current path shown at sidebar bottom during browsing

## 5. Navigation Bar

**IMPLEMENTED** — Top navigation row during browsing/search modes.

| Button | Function | IPC |
|--------|----------|-----|
| Back | `goBack()` — pops from history | `listDirectory()` |
| Forward | `goForward()` — forward stack | `listDirectory()` |
| Up | `goUp()` — parent directory | `listDirectory()` |
| Refresh | `reload()` — reload current dir | `listDirectory()` |

Buttons disable when history is empty (Back/Forward) or no parent (Up).

## 6. Breadcrumb / Address Bar

**IMPLEMENTED** — Uses `getBreadcrumbs()` IPC.

- Rendered between navigation buttons and search bar
- Each segment clickable, navigates to that directory
- Last segment highlighted as current
- Handles Windows drive letters and Unix paths correctly

## 7. Command Bar

**IMPLEMENTED** — Toolbar below navigation, all buttons context-sensitive.

| Button | IPC | Disabled when |
|--------|-----|:--|
| New Folder | `createFolder()` | Never |
| Copy | Clipboard (set state) | No selection |
| Cut | Clipboard (set state) | No selection |
| Paste | `copyItems()` / `moveItems()` | No clipboard |
| Rename | `renameItem()` | Not exactly 1 selection |
| Delete | `deleteItems()` | No selection |
| Compare | opens `ComparisonWorkspace` | < 2 files selected |
| Find Dups | `analyzeDuplicates()` | Never |
| View | Dropdown (5 modes) | Never |
| Select All | `selectAll()` | Never |

Copy/Cut/Paste use a renderer-side clipboard state: `{ op, items: string[] }`.
- Copy: clipboard persists after paste
- Cut: clipboard clears after successful move
- Conflict resolution: auto-increment names (`file (2).ext`)

## 8. View Modes

**IMPLEMENTED** — All 5 modes, same `entries` data source.

| Mode | Display | Best for |
|------|---------|----------|
| Large Icons | Grid, thumbnails at 256px | Image browsing |
| Medium Icons | Grid, thumbnails at 128px | Mixed content |
| Small Icons | Grid, type icons at 32px | File management |
| List | Single column, icon + name | Compact browsing |
| Details | Multi-column sortable table | Power users |

Details view columns: Name, Date Modified, Size, Type (all sortable by clicking headers).

## 9. Thumbnails

**IMPLEMENTED** — `getThumbnail()` IPC via `thumbnailProvider.cjs`.

| Format | Strategy |
|--------|----------|
| JPG, PNG, GIF, WebP, SVG | Browser-native base64 display |
| HEIC, HEIF, TIFF, BMP | Sharp conversion → JPEG |
| Other | Type icon fallback |

- Thumbnails loaded lazily, on scroll/view
- In-memory cache (`Map<string, string>`)
- Per-thumbnail loading guard (`thumbLoading` Set)
- Disk cache in `{userData}/thumbcache/` (managed by backend)

## 10. Metadata / Details Pane

**IMPLEMENTED** — Right-side 14rem pane on single file selection.

Uses `getFileMetadata()` IPC → `metadataProvider.cjs`.

Displays:
- **Basic:** Name, Type, Kind, Size, Modified date, Created date
- **Image:** Dimensions, format (via Sharp)
- **EXIF:** Camera make/model, ISO, exposure, focal length, GPS availability indicator

Actual GPS coordinates are never displayed — only an emerald indicator if GPS data exists.

Pane is hidden for multi-selection or no selection.

## 11. File Operations

**IMPLEMENTED** — All operations via `fileOperations.cjs` IPC.

| Operation | IPC method | Behavior |
|-----------|-----------|----------|
| New Folder | `createFolder()` | Auto-increments "New Folder (N)" |
| Rename | `renameItem()` | Inline editing (Enter/Blur/Escape), validates filename |
| Delete | `deleteItems()` | OS Recycle Bin via `shell.trashItem()` |
| Copy | `copyItems()` | Recursive copy, conflict resolution |
| Move | `moveItems()` | Atomic rename within same filesystem |

### Security
- Path traversal prevention: `safeResolve()` in backend
- Delete always uses Recycle Bin — no permanent deletion without user confirmation
- Operations validate before execution, errors reported clearly

## 12. Context Menu

**IMPLEMENTED** — Right-click using Radix UI ContextMenu.

**Selected file/folder:**
- Open (folders only), New Folder, Copy, Cut, Rename, Delete

**Multiple selection:**
- Copy, Cut, Delete, Compare (2+ files)

**Empty area:**
- New Folder, Paste, Select All, Sort by (Name/Date/Size/Type), View (5 modes)

Menu opens at cursor, stays in viewport, closes on outside click or Escape.

## 13. Keyboard Shortcuts

**IMPLEMENTED** — All shortcuts, input-aware (not triggered in INPUT/TEXTAREA/contentEditable).

| Key | Action |
|-----|--------|
| Delete | Delete selected |
| Ctrl+C | Copy selected |
| Ctrl+X | Cut selected |
| Ctrl+V | Paste clipboard |
| Ctrl+A | Select all |
| F2 | Rename focused item |
| Backspace | Go up (parent dir) |
| F5 | Refresh |
| Escape | Clear selection / cancel rename |
| Ctrl+Click | Toggle multi-select |
| Double-click | Open folder / (file: no-op) |

## 14. Search

**IMPLEMENTED** — `searchFiles()` IPC via `fileSystem.searchDirectory()`.

- Recursive directory search
- Case-insensitive
- Scoped to current directory
- 500-result limit (backend-enforced)
- Results displayed in same view system as browsing
- Search scope indicated in UI
- Clearing query returns to normal browsing

## 15. Duplicate Detection

**IMPLEMENTED** — Find Dups button in command bar.

Uses `analyzeDuplicates()` IPC → `electron/duplicateEngine.cjs`.

- **Exact:** SHA-256 hash + file size pre-filter
- **Similar:** Perceptual hash (pHash) with hamming distance
- Progress listener for real-time feedback
- Results: groups shown with file count, savings, recommended "KEEP" item
- Read-only — no automatic deletion; user remains in control

### Comparison Workspace integration (09.5)

Each duplicate group shows a **Compare** action that opens `ComparisonWorkspace`
with that group's files (converted to `FileSystemEntry`) and the `DuplicateGroup`
for similarity/recommended context. A **Compare** action also appears in the
command bar and context menu for 2+ selected files (files only).

State ownership:
- `FilesPage` owns `comparisonOpen`, `comparisonFiles`, `comparisonGroup`
- `ComparisonWorkspace` owns all comparison UI state (zoom/pan/sync + Keep/Delete decisions)
- Deletion (09.4) is executed inside the workspace via `deleteItems()` (Recycle Bin); FilesPage exposes an `onDeleted` callback to refresh its `entries`/`searchResults`/`selectedPaths` after successful deletion

Duplicate analysis is NOT re-run inside the workspace — existing `DuplicateGroup[]`
results are reused directly.

Backend features:
- Perceptual hash cache persistence
- Size pre-filter optimization
- 14 tests in `electron/__tests__/duplicateEngine.test.cjs`

## 16. IPC Architecture

All FilesPage IPC calls go through `window.archiveMaster` (preload contextBridge).

| IPC Channel | Preload Method | Handler (main.cjs) | Purpose |
|-------------|---------------|---------------------|---------|
| `files:list` | `listDirectory()` | `fileSystem.listDirectory()` | Directory listing |
| `files:breadcrumbs` | `getBreadcrumbs()` | `fileSystem.generateBreadcrumbs()` | Path breadcrumbs |
| `files:locations` | `getLocations()` | `fileSystem.getLocations()` | Quick access + drives |
| `files:delete` | `deleteItems()` | `fileOperations.deleteItems()` | Delete (trash) |
| `files:rename` | `renameItem()` | `fileOperations.renameItem()` | Rename |
| `files:createFolder` | `createFolder()` | `fileOperations.createFolder()` | New folder |
| `files:copy` | `copyItems()` | `fileOperations.copyItems()` | Copy |
| `files:move` | `moveItems()` | `fileOperations.moveItems()` | Move |
| `files:thumbnail` | `getThumbnail()` | `thumbnailProvider.getThumbnail()` | Image thumbnails |
| `files:metadata` | `getFileMetadata()` | `metadataProvider.getMetadata()` | File metadata |
| `files:search` | `searchFiles()` | `fileSystem.searchDirectory()` | Recursive search |
| `files:duplicates` | `analyzeDuplicates()` | `duplicateEngine.analyzeDuplicates()` | Duplicate detection |
| `files:duplicate:progress` | `onDuplicateProgress()` | Event | Duplicate progress |
| `projects:discover` | `discoverProjects()` | `projectDiscovery.discoverProjects()` | Project discovery |

## 17. Cross-Platform Strategy

- **No hardcoded Windows paths** in renderer (no `C:\`, `D:\`, `\\` separators)
- All path operations through IPC abstraction
- Backend uses `path.join()`, `path.resolve()`, `os.homedir()`
- Volumes: `process.platform === 'win32'` → drive letters; else → `/Volumes`, `/mnt`
- Quick Access locations from `os.homedir()` via `getLocations()` backend

## 18. Caching & Performance

| Concern | Strategy |
|---------|----------|
| Thumbnails | In-memory Map cache + disk cache (backend) + loading guard Set |
| Directory listing | Current-directory only — no pre-loading |
| Metadata | Fetched only on single selection |
| Duplicate processing | Runs in main process, progress events only |
| Search | Runs in main process, results limited to 500 |
| Navigation history | Array stacks (Back/Forward), no pruning |
| Component | Single FilesPage component, no virtualization (adequate for typical dirs) |

## 18a. Catalog Viewer Integration & thumbs Exclusion (14.6+)

- Catalog Viewer reuses the SAME security layer as Files: lectron/catalogSecurity.cjs (safeResolve + isProtectedCatalogPath) guards every catalog open/preview/delete/rename/move.
- Protected set includes .archive-state.json, labels.pdf, any dynamic uild-report - <Project>.json, .archive files and per-disc/master catalog HTML.
- lectron/duplicateEngine.cjs excludes every path segment named 	humbs/ BEFORE analysis (case-insensitive), so generated thumbnails never appear as duplicate candidates.
- Viewer previews are in-memory (data: URLs via WIC for HEIC, fs reads for JPG); the viewer never writes thumbnails to disk.

## 19. Security Model

| Concern | Mitigation |
|----------|----------|
| Path traversal | `safeResolve()` in `fileSystem.cjs` — rejects `..` and absolute injection |
| Arbitrary delete | `shell.trashItem()` — OS Recycle Bin with undo capability |
| Large file access | Stream-based copy in `fileOperations.cjs` |
| Permission errors | `validateDirectory()` / `fs:validateDirectory` before operations |
| Cross-archive access | No path enforcement beyond OS permissions |
| Race conditions | Atomic operations where available: copy via temp+rename, state via temp+fsync+rename |

## 20. Feature Status Summary

| Feature | Status |
|---------|:------:|
| Project discovery | IMPLEMENTED |
| Navigation sidebar | IMPLEMENTED |
| Navigation bar (Back/Forward/Up/Refresh) | IMPLEMENTED |
| Breadcrumb bar | IMPLEMENTED |
| Command bar | IMPLEMENTED |
| New Folder | IMPLEMENTED |
| Copy / Cut / Paste | IMPLEMENTED |
| Rename (inline) | IMPLEMENTED |
| Delete (Recycle Bin) | IMPLEMENTED |
| 5 View modes | IMPLEMENTED |
| Thumbnails | IMPLEMENTED |
| Context menu | IMPLEMENTED |
| Keyboard shortcuts | IMPLEMENTED |
| Search (recursive) | IMPLEMENTED |
| Details Pane (metadata + EXIF) | IMPLEMENTED |
| Duplicate detection | IMPLEMENTED |
| Project-centric design | IMPLEMENTED |
| Cross-platform paths | IMPLEMENTED |
| Comparison workspace | FUTURE |
| Local intelligence/AI | FUTURE |
| Virtualized list (large dirs) | FUTURE |
| Drag-and-drop | FUTURE |
