# ARCHITECTURE — FILES V2 + CROSS-PLATFORM FILE MANAGEMENT FOUNDATION

**Document:** ARCHITECTURE_FILES_V2.md
**Status:** HISTORICAL — Planning document from pre-implementation phase
**Canonical For:** (none — actual implementation in `src/app/components/FilesPage.tsx`)
**Last Verified:** 2026-08-09
**Note:** This document was written BEFORE Files 06.1-R2 was implemented. The actual
implementation exceeds this spec. For current Files architecture, see SYSTEM_INDEX.md
and the source code at `src/app/components/FilesPage.tsx`.

> **Phase:** Architecture only — NO implementation in this cycle.
> **Status:** Document produced 2026-08-09 from full codebase audit.
> **DO NOT IMPLEMENT YET.** This document guides future implementation.

---

## 1. CURRENT ARCHITECTURE (Audit Findings)

### 1.1 FilesPage (Current)

**Location:** `src/app/App.tsx` lines 1744-1869

The current Files tab shows a basic table with columns: Filename, Type, Size, Date, Disc. It uses:
- `indexedFiles` (max 250 per page) loaded via IPC `scan:loadPage`
- `fileFilter` type tabs (All, Image, Video, Pdf, Sheet, Doc, Archive, File)
- `globalSearch` text filter (filename + disc)
- `filesPage` pagination (250 items/page)
- `scan:progress` events for real-time counts during scan

**Limitations:**
- No thumbnails — table has no image preview
- No folder tree / navigation
- Table-only view (no icon, list, or details views)
- No file operations (open, copy, move, rename, delete)
- Only shows scan results, not arbitrary paths
- 250-item pagination means large datasets require page-by-page browsing

### 1.2 Scan Engine

**Location:** `electron/main.cjs` lines 1067-1365

Single-pass scan with phases: discovering → hashing → complete. Files stored in temp JSON (`%TEMP%/archivemaster-scan-{scanId}.json`). Supports:
- SHA-256 hashing (deduplication optimization — only hashes files sharing a size)
- aHash/dHash/pHash image hashing (Sharp, optional)
- Duplicate group detection (exact + similar)
- Paginated loading via `scan:loadPage`

**Limitations:**
- No incremental re-scan
- No directory browsing outside scan
- Windows-specific path handling in renderer (hardcoded `\\`)

### 1.3 Path Handling

The Electron main process correctly uses `path.join()`/`path.resolve()` throughout. However, the renderer (`App.tsx`) has 10+ instances of hardcoded Windows backslash (`\\`) for path construction. Resolution: normalize to `path.join()` or abstract through IPC.

### 1.4 Thumbnail Generation (Current)

Only exists in catalog HTML generation (`buildCatalogHtml`, main.cjs lines 304-582). Uses Sharp to convert HEIC/TIFF/BMP to JPEG. No thumbnails in the main UI.

### 1.5 IPC Contracts

29 APIs exposed via `window.archiveMaster`. File-related: `startScan`, `cancelScan`, `loadScanPage`, `closeScan`, `onScanProgress`, `listFolders`, `openPath`, `checkDiskSpace`.

### 1.6 Test Coverage

No tests exist for:
- The scan IPC handler
- The FilesPage component rendering
- The scan filesystem traversal
- Thumbnail generation

The `buildLifecycle.test.ts` replicates scan logic manually but doesn't test the real code path.

---

## 2. TARGET ARCHITECTURE — FILES V2

### 2.1 Architecture Overview

```
┌─────────────────────────────────────────────────┐
│  FILES UI (React)                               │
│  Navigation · Views · Selection · Operations     │
├─────────────────────────────────────────────────┤
│  FILE MANAGEMENT SERVICE (IPC abstraction)       │
│  mountPoint · readDir · stat · copy · move ·    │
│  delete · rename · mkdir · trash · open         │
├─────────────────────────────────────────────────┤
│  OS ABSTRACTION LAYER                           │
│  ┌──────────┐ ┌────────┐ ┌──────────┐          │
│  │ Windows  │ │ macOS  │ │  Linux   │          │
│  └──────────┘ └────────┘ └──────────┘          │
├─────────────────────────────────────────────────┤
│  THUMBNAIL PROVIDER (shared service)            │
│  native · Sharp · video · document · fallback   │
├─────────────────────────────────────────────────┤
│  LOCATION PROVIDER (cross-platform paths)        │
│  Home · Desktop · Documents · Downloads · ...    │
└─────────────────────────────────────────────────┘
```

### 2.2 UI Layer

The Files UI must NOT know which OS it runs on. It communicates through the IPC bridge using normalized path representations.

**Design principles:**
- React components receive data via props/hooks, never via direct OS calls
- All paths use forward-slash separator internally (like the existing plan engine)
- The IPC bridge translates between internal format and OS-specific format

### 2.3 OS Abstraction Layer

**Interface (conceptual):**
```typescript
interface FileSystemProvider {
  listDirectory(path: string): Promise<FileEntry[]>;
  getFileInfo(path: string): Promise<FileInfo>;
  createDirectory(path: string): Promise<void>;
  copyFile(source: string, dest: string, onProgress?: ProgressCallback): Promise<void>;
  moveFile(source: string, dest: string): Promise<void>;
  deleteFile(path: string, permanent?: boolean): Promise<void>;
  renameFile(path: string, newName: string): Promise<void>;
  openFile(path: string): Promise<void>;       // OS default application
  getDiskSpace(path: string): Promise<DiskInfo>;
  validatePath(path: string, mode: 'read'|'write'): Promise<ValidationResult>;
}

interface FileEntry {
  name: string;
  isDirectory: boolean;
  size: number;
  modifiedAt: Date;
  createdAt?: Date;
  extension: string;
  type: string;   // "image"|"video"|"pdf"|...
}

interface FileInfo {
  size: number;
  created: Date;
  modified: Date;
  accessed?: Date;
  isReadOnly?: boolean;
  isHidden?: boolean;
  isSystem?: boolean;
  // Media metadata
  imageWidth?: number;
  imageHeight?: number;
  videoDuration?: number;
  videoWidth?: number;
  videoHeight?: number;
  pageCount?: number;          // PDF
  codec?: string;              // Video
  mimeType: string;
}
```

### 2.4 Location Provider

Cross-platform user directory enumeration:

```typescript
interface LocationProvider {
  getHomeDir(): Promise<string>;
  getDesktopDir(): Promise<string>;
  getDocumentsDir(): Promise<string>;
  getDownloadsDir(): Promise<string>;
  getPicturesDir(): Promise<string>;
  getVideosDir(): Promise<string>;
  getMusicDir(): Promise<string>;
  getVolumes(): Promise<Volume[]>;
  getNetworkLocations?(): Promise<NetworkLocation[]>;
}

interface Volume {
  name: string;
  path: string;       // Mount point / drive root
  totalBytes: number;
  freeBytes: number;
  isRemovable: boolean;
  filesystem?: string;
}
```

**Windows implementation:** Uses `shell.getPath('home')`, `os.homedir()`, `GetLogicalDrives` equivalent, `fs.statfsSync`.
**macOS implementation:** `app.getPath('home')`, `app.getPath('desktop')`, etc.
**Linux implementation:** `os.homedir()`, XDG user directories.

### 2.5 File Operations Service

The core service wrapping `FileSystemProvider`. Provides:

| Operation | IPC Channel | Notes |
|---|---|---|
| `listDirectory` | `files:list` | Returns paginated results |
| `getFileInfo` | `files:stat` | Full metadata |
| `createDirectory` | `files:mkdir` | Recursive |
| `copyFile` | `files:copy` | With progress events |
| `moveFile` | `files:move` | Trash-aware |
| `deleteFile` | `files:delete` | Recycle Bin preferred |
| `renameFile` | `files:rename` | In-place |
| `openFile` | `shell:openPath` | **REUSE existing** |
| `getDiskSpace` | `disk:checkSpace` | **REUSE existing** |
| `validatePath` | `fs:validateDirectory` | **REUSE existing** |

### 2.6 Thumbnail Provider

Shared architecture serving Files Manager, Build preview, and Catalog Master.

```typescript
interface ThumbnailProvider {
  getThumbnail(path: string, size: ThumbnailSize): Promise<ThumbnailResult>;
  getBatchThumbnails(paths: string[], size: ThumbnailSize, onProgress?: ProgressCallback): Promise<Map<string, ThumbnailResult>>;
  clearCache(): void;
}

type ThumbnailSize = 'small' | 'medium' | 'large';

interface ThumbnailResult {
  dataUrl?: string;      // Base64 data URL for inline display
  filePath?: string;     // Cached file path
  format: 'jpeg' | 'png' | 'webp';
  width: number;
  height: number;
  source: 'native' | 'sharp' | 'cached' | 'fallback';
}
```

**Implementation strategies by source type:**

| Source | Strategy | Priority |
|---|---|---|
| JPG, PNG, GIF, WebP, SVG | Native browser display (direct URL) | 1 |
| HEIC, HEIF | Sharp conversion → JPEG (reuse existing) | 2 |
| TIFF, BMP | Sharp conversion → JPEG (reuse existing) | 2 |
| PDF | Sharp page 1 render → JPEG | 3 |
| Video (MP4, MOV, AVI) | Extract keyframe → JPEG (needs investigation) | 3 |
| Documents (DOCX, XLSX) | OS thumbnail provider → JPEG | 4 |
| Audio, Archives, Code | Generic file-type icon | Fallback |

**Thumbnail cache:** `{userData}/thumbnails/{sha256-of-path}_{size}.jpg`. Use hash of absolute path as cache key. Cache invalidation on file modification time change.

### 2.7 Search Architecture

**Current:** Client-side JS filter on embedded JSON array (Catalog Master).

**Target:** Two-tier search:
1. **Fast:** Filename/extension/type filtering — IPC `files:search` with glob support
2. **Deep:** Future full-text search index — build-time or background indexing

Search results should include: filename, extension, type, size, date, path, disc (if in archive context).

### 2.8 View Architecture

| View | Columns/Display | Best For |
|---|---|---|
| Large Icons | 128×128 thumbnails, filename below | Image browsing |
| Medium Icons | 64×64 thumbnails, filename below | Mixed content |
| Small Icons | 32×32 icons, filename right | File management |
| List | Single column: icon + name | Compact browsing |
| Details | Multi-column sortable table | Power users |

### 2.9 Metadata Architecture

Each file carries two tiers of metadata:
1. **Basic:** name, extension, type, size, dates (always available, from stat)
2. **Extended:** dimensions, duration, codec, pages, EXIF (available after media scan)

Extended metadata should be collected lazily (on folder open/view) rather than during initial navigation, to maintain performance on large directories.

---

## 3. SIMILARITY & COMPARISON ENGINE (Future)

### 3.1 Architecture

```
Files Input → Similarity Engine → Candidate Groups → Comparison Workspace → User Decision
```

### 3.2 Detection Mechanisms

| File Type | Method | Deterministic |
|---|---|---|
| **All** | SHA-256 hash + file size → exact duplicate | Yes |
| **Image** | aHash / dHash / pHash perceptual hashing (reuse existing `imageHashes.ts`) | Yes |
| **Video** | Duration + resolution + metadata | Yes |
| **PDF** | Page count + extracted text + structure hash | Yes |
| **Document** | Text extraction + structural comparison | Yes |
| **Code/Text** | Traditional diff (line-by-line) | Yes |

### 3.3 Scoring Interface (Conceptual)

```typescript
interface SimilarityScore {
  overall: number;        // 0-100
  dimensions: {
    visualSimilarity?: number;
    metadataSimilarity?: number;
    temporalSimilarity?: number;
    namingSimilarity?: number;
    sizeSimilarity?: number;
    structuralSimilarity?: number;
    contentSimilarity?: number;
  };
}
```

### 3.4 Comparison Workspace

Side-by-side type-aware comparison:
- **Image:** Two canvas elements, synchronized zoom/pan
- **Video:** Two video players, eventually synchronized playback
- **PDF:** Canvas-rendered pages, synchronized navigation
- **Text:** Line-by-line diff with highlighting
- **Generic:** Metadata table comparison

**Actions:** Keep A | Keep B | Keep Both | Mark as Not Duplicate
**Safety:** Move rejected to OS Trash, never permanent delete by default.

---

## 4. CATALOG MASTER — CONFIRMED ROLE

Catalog Master is NOT the File Manager. It is a read-oriented, portable archive viewer.

**Scope:**
- Browse archived files by disc
- Search across discs  
- View thumbnails
- Open files in OS default application
- View metadata

**Out of scope (belongs to ArchiveMaster → Files):**
- File operations (copy, move, rename)
- Destructive operations
- Full file management
- Cross-platform file browsing

**Current implementation:** Functional — needs only incremental improvements (better thumbnail caching, search performance).

---

## 5. SECURITY MODEL

| Concern | Mitigation |
|---|---|
| Path traversal | `safeResolve()` — reject `..` and absolute injection |
| Arbitrary delete | `shell.trashItem()` — OS-level Recycle Bin with undo |
| Large file access | Stream-based copy, no memory buffering |
| Permission errors | Validate before operation, report clearly |
| Cross-archive access | Verify path is within expected project root |
| Race conditions | Atomic operations where available, copy-then-verify |

---

## 6. PERFORMANCE MODEL

| Concern | Strategy |
|---|---|
| Large directories (100K+ files) | Virtualized list (react-window), paginated IPC |
| Thumbnail generation | Queued background processing, progressive display |
| Search | Client-side for < 10K entries, future FTS index |
| Copy/Move | Stream-based with progress, cancellable |
| State management | Flat arrays, minimal object creation, lazy loading |
| Memory | Fixed-size caches, LRU eviction for thumbnails |

---

## 7. CROSS-PLATFORM RISKS

| Risk | Mitigation |
|---|---|
| Path separators | Normalize to `/` internally, convert at OS boundary |
| Drive letters (Windows) | Abstract as `Volume` objects |
| Case sensitivity (Linux) | Normalize to lowercase for search, preserve for display |
| Symlinks | Resolve cautiously, respect user intent |
| Permissions (macOS) | Request access via standard dialogs |
| Trash API | `shell.trashItem()` is cross-platform in Electron 13+ |

---

## 8. DEPENDENCY ANALYSIS

| Dependency | Current | Future | Risk |
|---|---|---|---|
| `sharp` | Optional (fallback ok) | Required for thumbnail generation | ARM64 Windows prebuilt availability |
| `react-window` | None | Add for virtualized lists | Low — mature, well-tested |
| `pdfkit` | Already used | Keep for labels | None |
| `exifr` | Already used | Keep for EXIF | None |

---

## 9. TESTING STRATEGY

| Layer | What to test | How |
|---|---|---|
| OS Abstraction | `listDirectory`, `getFileInfo`, file ops | Unit tests with temp filesystem |
| IPC | Request/response contracts | Integration tests with mock Electron |
| Thumbnail | Generation for each supported format | Unit + integration |
| Search | Correctness, case-insensitivity | Unit tests |
| UI | Virtualized list rendering, view switching | Component tests |
| Performance | Large directory loading | Benchmark tests |

**Migration:** Extend existing `buildLifecycle.test.ts` pattern — create temp filesystem, exercise new APIs, verify results, clean up.

---

## 10. IMPLEMENTATION ROADMAP

### Phase 1 — FILES FOUNDATION ✅ IMPLEMENT FIRST
- Create `electron/fileSystem.cjs` — cross-platform file operations
- Add IPC channels: `files:list`, `files:stat`, `files:mkdir`, `files:copy`, `files:move`, `files:delete`, `files:rename`
- Create `src/app/components/FileListView.tsx` — virtualized file list
- Replace hardcoded `\\` paths with `path.join()` in App.tsx

### Phase 2 — NAVIGATION
- Implement `LocationProvider` (Windows first)
- Add Sidebar/Folder Tree component
- Add Breadcrumb navigation
- Back/Forward/Up navigation stack
- Home, Desktop, Documents, Downloads quick-access

### Phase 3 — FILE OPERATIONS
- Cut/Copy/Paste with progress
- Drag-and-drop support
- Multiple selection
- Rename inline editing
- Delete with OS Trash integration
- Create folder dialog

### Phase 4 — VIEWS
- Large Icons, Medium Icons, Small Icons, List, Details views
- Column sorting in Details view
- View state persistence

### Phase 5 — THUMBNAIL ENGINE
- `ThumbnailProvider` with cache
- Queue-based background generation
- Progressive display (placeholder → thumbnail)
- HEIC, TIFF, BMP conversion via Sharp
- PDF preview via Sharp
- Video frame extraction (investigation needed)

### Phase 6 — SEARCH
- Fast filename/extension search
- Metadata-aware search
- Search history/saved searches

### Phase 7 — METADATA
- Extended metadata display panel
- EXIF/GPS data for images
- Media info for video/audio
- Document metadata extraction

### Phase 8 — DUPLICATE DETECTION
- SHA-256 exact duplicate scan
- Perceptual image hash comparison
- Duplicate result grouping UI
- Batch select/action

### Phase 9 — COMPARISON WORKSPACE
- Side-by-side image viewer
- Side-by-side text diff
- PDF page comparison
- Type-aware comparison components

### Future — LOCAL INTELLIGENCE
- Image classification
- Semantic similarity
- Smart organization suggestions
- All local, no cloud, optional

---

## 11. CROSS-PLATFORM IMPLEMENTATION NOTES

### Windows
- Use `shell.getPath('home')`, `fs.statfsSync` for disk info
- File operations via Node `fs/promises`
- Thumbnails via Sharp (primary) or native Windows Shell API (secondary)
- Recycle Bin via `shell.trashItem()`

### macOS (Future)
- Use `app.getPath('home')`, `app.getPath('desktop')`, etc.
- File operations via Node `fs/promises`
- Thumbnails via Sharp (primary) or QuickLook (secondary)
- Trash via `shell.trashItem()`

### Linux (Future)
- Use `os.homedir()`, XDG user dirs
- File operations via Node `fs/promises`
- Thumbnails via Sharp (primary)
- Trash via `shell.trashItem()` or `trash` npm package

---

## 12. MIGRATION STRATEGY

**Principle:** Incremental, never breaking current functionality.

1. **Add** new IPC channels and services WITHOUT removing existing ones
2. **Build** new Files UI alongside existing BUILD ARCHIVE
3. **Switch** Files tab to new implementation once stable
4. **Remove** old code only after new code is validated in packaged app

---

## 13. MAJOR RISKS

| Risk | Severity | Mitigation |
|---|---|---|
| Sharp ARM64 Windows compatibility | Medium | Fallback to native browser display for supported formats |
| Virtual list performance with thumbnails | Medium | Progressive loading, LRU cache |
| Cross-platform path normalization bugs | Medium | Comprehensive test suite for each platform |
| Maintaining dual plan engines | Low | Existing concern, not changed by this architecture |
| Breaking existing BUILD ARCHIVE flow | Critical | Incremental migration, never modify working code |

---

## 14. SUMMARY — WHAT EXISTS VS WHAT'S PLANNED

| Area | Current | Target |
|---|---|---|
| File browsing | Scan-based table, 250/page | Full directory browser with tree |
| File operations | None (build-only) | Copy, move, rename, delete, trash |
| Thumbnails | Catalog HTML only | In-UI preview + catalog |
| Views | Table only | 5 view modes |
| Search | Client-side JS in catalog | IPC-backed search |
| Navigation | None | Tree + breadcrumb + address bar |
| Cross-platform | Windows-hardcoded paths | Abstraction layer |
| Performance | Paginated (adequate for scan) | Virtualized + streaming |
