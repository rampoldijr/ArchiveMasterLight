# ArchiveMaster — Comparison Workspace Architecture

**Document:** COMPARISON_ARCHITECTURE.md  
**Status:** ARCHITECTURE DEFINED — FOUNDATION + IMAGE COMPARISON IMPLEMENTED (09.1, 09.2)  
**Canonical For:** Comparison Workspace  
**Last Verified:** 2026-08-12  
**Related Source Files:**
- `electron/duplicateEngine.cjs` — duplicate detection (reuse)
- `electron/metadataProvider.cjs` — file metadata + EXIF (reuse)
- `electron/thumbnailProvider.cjs` — image thumbnails (reuse)
- `electron/fileOperations.cjs` — delete (trash) (reuse)
- `electron/fileSystem.cjs` — file info, access checks (reuse)
- `electron/preload.cjs` — IPC bridge (extended with readTextFile, getFileDataUrl)
- `src/types/electron.d.ts` — type contracts (extended)
- `src/app/components/ComparisonWorkspace.tsx` — **IMPLEMENTED (09.1)** container/state
- `src/app/components/ImageComparison.tsx` — **IMPLEMENTED (09.2)** image comparison view
- `src/app/components/comparisonMath.ts` — **IMPLEMENTED (09.2)** pure zoom/pan/fit/sync math
- `src/app/components/comparisonShared.tsx` — **IMPLEMENTED (09.2)** shared types + file-type icon
- `src/app/components/comparisonDecisions.ts` — **IMPLEMENTED (09.4)** pure Keep/Delete decision logic
- `src/app/components/DecisionControls.tsx` — **IMPLEMENTED (09.4)** per-file Keep/Delete UI
- `src/app/components/TextComparison.tsx` — **IMPLEMENTED (09.3)** side-by-side text comparison
- `src/app/components/textComparisonDiff.ts` — **IMPLEMENTED (09.3)** pure line-oriented diff engine
- `src/app/components/VideoComparison.tsx` — **IMPLEMENTED (09.6)** side-by-side video comparison
- `src/app/components/videoComparisonMath.ts` — **IMPLEMENTED (09.6)** pure media-time/sync helpers
- `src/app/components/PDFComparison.tsx` — **IMPLEMENTED (09.7)** native PDF viewer + open-in-app
- `src/app/components/FilesPage.tsx` — **INTEGRATED (09.5)** Compare entry points + workspace state

---

## 1. Architecture Overview

The Comparison Workspace is a standalone React component that enables side-by-side
comparison of two or more similar files. It integrates with the existing Files and
Duplicate Engine architecture rather than creating a separate file-management system.

```
┌──────────────────────────────────────────────────────────┐
│ COMPARISON WORKSPACE (React component)                   │
│ src/app/components/ComparisonWorkspace.tsx               │
│                                                          │
│ ┌──────────────┐ ┌──────────────┐ ┌──────────────┐      │
│ │  File A      │ │  File B      │ │  File C (N)  │      │
│ │  (comparator) │ │  (comparator) │ │  (comparator) │     │
│ └──────────────┘ └──────────────┘ └──────────────┘      │
│                                                          │
│ ┌─────────────────────────────────────────────────────┐  │
│ │  Metadata panel · Similarity info · Decision controls│  │
│ └─────────────────────────────────────────────────────┘  │
├──────────────────────────────────────────────────────────┤
│ EXISTING IPC (extended)                                  │
│ window.archiveMaster.*                                   │
├──────────────────────────────────────────────────────────┤
│ EXISTING BACKEND (reused)                                │
│ metadataProvider · thumbnailProvider · fileOperations    │
│ fileSystem · duplicateEngine                             │
└──────────────────────────────────────────────────────────┘
```

## 2. Existing Components That Can Be Reused

| System | Current capability | Reuse in Comparison Workspace |
|--------|-------------------|-------------------------------|
| **duplicateEngine.cjs** | Exact (SHA-256) + similar (pHash) detection, grouping, similarity scores, recommendedIdx, potentialSavings | Source of duplicate groups that the workspace compares. No re-detection needed. |
| **metadataProvider.cjs** | File metadata, image dimensions, EXIF (camera, ISO, exposure, focal, GPS) | Display metadata for both files. Already works for all supported image types. |
| **thumbnailProvider.cjs** | Image thumbnails (64/128/256px), Sharp conversion, disk cache | Thumbnails for file cards. Large-size thumbnails for image comparison view. |
| **fileOperations.cjs** | deleteItems() (Recycle Bin), renameItem(), copyItems() | "Keep A / Delete B" workflow reuses existing trash. No new delete system. |
| **fileSystem.cjs** | listDirectory(), getFileInfo(), safeResolve() | Verify files still exist before comparison operations. |
| **preload.cjs** | 53 method contextBridge API | Extend with comparison-specific methods (read file content, get file URL). |
| **FileSystemEntry type** | .path, .name, .size, .modifiedAt, .extension, .fileType | Existing type used by FilesPage. Workspace accepts the same entries. |
| **DuplicateGroup type** | .id, .type, .similarity, .files[], .potentialSavings, .recommendedIdx | Workspace receives groups directly from duplicate engine results. |
| **MetadataResult type** | .name, .size, .image, .exif | Display metadata for compared files. No new type needed. |
| **Radix UI components** | Dialog, ContextMenu, Tooltip | Workspace uses existing UI primitives. Consistent visual language. |

## 3. Proposed Comparison Workspace Architecture

### Component: `ComparisonWorkspace.tsx`

**Location:** `src/app/components/ComparisonWorkspace.tsx`
**Type:** Standalone React component (same pattern as FilesPage.tsx)
**Rendering:** `<ComparisonWorkspace />` (never `ComparisonWorkspace()`)

### Entry points

The Comparison Workspace is invoked from two contexts:

1. **FilesPage → Duplicates tab:** User clicks a duplicate group → opens workspace
2. **FilesPage → Context menu:** Right-click two selected files → "Compare" menu item

### Props

```tsx
interface ComparisonWorkspaceProps {
  files: FileSystemEntry[];      // Files to compare (2+)
  group?: DuplicateGroup;        // Optional: parent duplicate group
  onClose: () => void;           // Return to FilesPage
  onDecision?: (decision: ComparisonDecision) => void;  // Optional callback
}

interface ComparisonDecision {
  kept: FileSystemEntry[];       // Files marked as "keep"
  deleted: FileSystemEntry[];    // Files marked for deletion
}
```

### State architecture

The Comparison Workspace manages its own state — no dependency on App.tsx state.

| State | Type | Purpose |
|-------|------|---------|
| `files` | `FileSystemEntry[]` | Files currently being compared |
| `metadata` | `Map<string, MetadataResult>` | Metadata per file (lazy-loaded) |
| `viewMode` | `"side-by-side" \| "stacked"` | Layout mode |
| `zoom` | `number` | Current zoom level (images/PDFs) |
| `zoomSync` | `boolean` | Synchronized zoom toggle |
| `panSync` | `boolean` | Synchronized pan toggle |
| `currentPage` | `number` | Current PDF page |
| `syncScroll` | `boolean` | Synchronized scrolling (text/PDF) |
| `diffLines` | `DiffResult \| null` | Text diff result |
| `decided` | `Set<string>` | Paths marked for deletion |
| `activeView` | `"image" \| "video" \| "pdf" \| "text" \| "generic"` | Active comparison type |

## 4. Type-Aware Comparison Strategy

The workspace adapts its comparison UI based on file type:

```
fileType classification (from metadataProvider):
  "image"     → ImageComparison
  "video"     → VideoComparison  
  "document"  → .pdf → PDFComparison
              → .txt/.md/.json/.csv/.xml → TextComparison
              → .docx/.xlsx → GenericComparison (IMPLEMENTABLE NOW via external app)
  "code"      → TextComparison (with syntax highlighting)
  "audio"     → GenericComparison (metadata table only)
  "archive"   → GenericComparison
  default     → GenericComparison
```

### Generic Comparison (fallback)

When a file type cannot be visually compared within the app:

- Side-by-side metadata tables (name, size, dates, type)
- "Open in default application" button for each file (uses existing `openPath` IPC)
- Works even for unsupported types — no "not supported" dead end

This ensures the workspace is always useful regardless of file type.

## 5. Image Comparison Architecture

### Strategy (IMPLEMENTED — 09.2)

Browser-native `<img>` elements with CSS transforms for zoom/pan.
No additional dependencies needed.

### Features

| Feature | Implementation | Status |
|---------|---------------|:------:|
| Side-by-side display | Two `<img>` elements in flex/grid | IMPLEMENTED (09.2) |
| Zoom | CSS `transform: scale()` on mouse wheel / buttons | IMPLEMENTED (09.2) |
| Pan | CSS `transform: translate()` on drag | IMPLEMENTED (09.2) |
| Synchronized zoom | Same zoom multiplier applied to both images | IMPLEMENTED (09.2) |
| Synchronized pan | Same translate offset applied to both images | IMPLEMENTED (09.2) |
| Fit-to-screen | `computeFitScale()` + ResizeObserver | IMPLEMENTED (09.2) |
| Actual-size | 100% = 1 image pixel = 1 CSS pixel | IMPLEMENTED (09.2) |
| Reset view | fit + center pan, preserves sync toggles | IMPLEMENTED (09.2) |
| Zoom presets | 25/50/75/100/150/200/300/400% | IMPLEMENTED (09.2) |
| Full-screen overlay | Optional zoom into single image | FUTURE |
| Image metadata | MetadataResult from `getFileMetadata()` IPC | IMPLEMENTED (09.2) |
| EXIF comparison | Side-by-side EXIF: camera, ISO, exposure, focal, date, GPS availability | IMPLEMENTED (09.2) |
| Resolution/dimensions | Width × Height from metadataProvider | IMPLEMENTED (09.2) |
| File size display | MetadataResult.sizeFormatted | IMPLEMENTED (09.2) |
| Similarity score | DuplicateGroup.similarity if from duplicate engine | IMPLEMENTED (09.2) |

### Zoom/pan implementation

```
zoom:    1.0 (actual) → 0.25 (min) → 4.0 (max), steps 25/50/75/100/150/200/300/400%
pan:     mouse drag → translate(x, y) px, clamped to overflow bounds
sync:    both images share same { zoom, translateX, translateY } via toggles
fit:     per-pane fit flag; computeFitScale(naturalW, naturalH, viewportW, viewportH)
```

Pure math lives in `comparisonMath.ts` (unit-tested); the component (`ImageComparison.tsx`)
consumes it. Zoom values are bounded — no negative, zero, NaN, or Infinity values.

## 6. Video Comparison Architecture

### Strategy (IMPLEMENTED — 09.6)

Browser-native `<video>` elements fed by a custom privileged `media://` streaming
protocol (`protocol.handle` in `main.cjs`). This keeps the renderer sandboxed (no
`file://`) while enabling native streaming without buffering whole files into JS
memory. No FFmpeg, no conversion backend, no new IPC (a preload method was not
needed — the renderer builds `media://<encodeURIComponent(path)>` directly).

### Features

| Feature | Implementation | Status |
|---------|---------------|:------:|
| Two video players | Two `<video>` elements + custom controls | IMPLEMENTED (09.6) |
| Play/pause per player | `video.play()` / `video.pause()` | IMPLEMENTED (09.6) |
| Timeline display | `<input type="range">` over `video.currentTime` | IMPLEMENTED (09.6) |
| Duration display | `video.duration` via `loadedmetadata` | IMPLEMENTED (09.6) |
| Synchronized playback | play/pause events with a timestamp sync guard | IMPLEMENTED (09.6) |
| Synchronized seek | `syncTargetTime()` clamps to target duration | IMPLEMENTED (09.6) |
| Mute (independent) | per-pane mute, not synchronized | IMPLEMENTED (09.6) |
| Reset | currentTime → 0 + pause; sync toggles preserved | IMPLEMENTED (09.6) |
| Unsupported fallback | `.mov/.avi/.mkv/.wmv` → thumbnail + notice | IMPLEMENTED (09.6) |
| N>2 | primary A/B selector (only two panes mounted) | IMPLEMENTED (09.6) |
| Metadata display | Duration, resolution, file size from metadataProvider | REUSE EXISTING |
| Frame comparison | Screenshot via `<canvas>` at matching timestamps → compare visually | FUTURE |
| Actual frame-by-frame comparison | Perceptual hash of frame grabs | FUTURE |

### Limitations

- `.mov`, `.avi`, `.mkv`, `.wmv` are NOT natively renderable by Chromium → controlled
  unsupported state (thumbnail fallback), no conversion attempted.
- `.ogg` is classified "audio" by metadataProvider and therefore not routed to
  VideoComparison (renders via GenericComparison).
- Frame-accurate seeking is browser-dependent → best-effort.
- No video codec transcoding in scope; container support is a gate, actual playback
  depends on the codec (browser-verified at load time).

## 7. PDF Comparison Architecture

**Status:** IMPLEMENTED (09.7) — PDF FOUNDATION + native Chromium viewer. Rendered
via `<iframe src="media://…">` (the same streaming protocol added in 09.6), which
serves the file as `application/pdf`; Chromium's built-in PDF viewer (PDFium)
renders it with zoom/page navigation. No pdf.js, no conversion backend. A
"Open in default application" button (`shell.openPath`) is always available as a
fallback. Page-level canvas rendering (Tier 2/3) remains deferred.

### Strategy (IMPLEMENTED — 09.7)

**Tier 1 — External app + native viewer (IMPLEMENTED):**
- Metadata side-by-side (file size, dates, type)
- Native in-app PDF rendering via `media://` `<iframe>` (Chromium PDFium)
- "Open in default app" button for both PDFs (`shell.openPath`)

**Tier 2 — Canvas viewer (FUTURE, requires pdf.js):**
- Render PDF pages via `<canvas>` using Mozilla's pdf.js
- Side-by-side page display, synchronized page navigation, zoom

**Tier 3 — Text comparison (FUTURE):**
- Extract text via pdf.js and diff extracted content

### Architecture (Tier 2 — FUTURE)

```
pdf.js → renderPage(pageNum) → Canvas
  ├── renderPage(5) on canvas A
  ├── renderPage(5) on canvas B  
  └── sync: pageNum shared between both viewers
```

**Dependency:** `pdfjs-dist` npm package (mature, 18K+ GitHub stars, Mozilla-maintained)

### Required IPC additions (FUTURE)

```
getFileBuffer(filePath) → Buffer (read PDF in main process, return Uint8Array to renderer)
```

pdf.js needs the raw file bytes. This IPC method reads in the main process
and transfers the buffer to renderer, maintaining sandboxing.

## 8. Text / Code Comparison Architecture

### Strategy (IMPLEMENTED — 09.3)

Read file content via the existing `readTextFile()` IPC (`files:readText`, bounded at
512 KB). Compute a line-oriented LCS diff in the renderer via the pure
`textComparisonDiff.ts` engine. No new dependency needed.

### Features

| Feature | Implementation | Status |
|---------|---------------|:------:|
| Side-by-side text display | Two scroll-synced panes, fixed-height monospace rows | IMPLEMENTED (09.3) |
| Line numbers | Per-side 1-based gutter column | IMPLEMENTED (09.3) |
| Synchronized scrolling | `onscroll` + timestamp guard (no feedback loop) | IMPLEMENTED (09.3) |
| Difference highlighting | added (green), removed (red), changed (amber) + `+`/`-`/`~` symbols | IMPLEMENTED (09.3) |
| Summary counts | total lines · additions · removals · changes | IMPLEMENTED (09.3) |
| Identical detection | "Files are identical" banner | IMPLEMENTED (09.3) |
| CRLF/LF normalization | read-only, `normalizeLineEndings()` | IMPLEMENTED (09.3) |
| Unified diff view | Toggle between side-by-side and unified diff | DEFERRED |
| Syntax highlighting | Not required for comparison; basic monospace is sufficient | DEFERRED |

### Diff algorithm

Use a simple LCS (Longest Common Subsequence) or Myers diff algorithm.
Many lightweight JS diff libraries exist (e.g., `diff` npm package, ~2KB minified).
Alternatively, implement a minimal line-by-line diff in ~50 lines.

### IPC addition

```
readTextFile(filePath) → { ok, content, error }
```

Read file in main process, return text content to renderer. Sandbox-safe.

### Supported text formats

| Format | Strategy |
|--------|----------|
| `.txt` | Direct diff |
| `.json` | Pretty-print + diff (whitespace-tolerant) |
| `.xml` | Pretty-print + diff |
| `.csv` | Table view of differences |
| `.md` | Direct diff (Markdown is plain text) |
| `.js/.ts/.py/.c/.cpp/.h/.java/.css/.html/.yaml` | Direct diff (code is plain text) |
| `.docx` | GenericComparison — not a text format |

## 9. User Decision Workflow

**Status:** IMPLEMENTED (09.4). Per-file decision state is `undecided | keep | delete`
(`comparisonDecisions.ts`). `recommendedIdx`/RECOMMENDED is advisory only and is never
auto-converted to keep. Deletion requires explicit marking plus a confirmation dialog,
and is executed exclusively through `deleteItems()` (Recycle Bin).

### Principles

- **No automatic deletion.** User always confirms.
- **Uses existing Recycle Bin.** Same `deleteItems()` IPC as Files module.
- **Batch decision.** User marks files, then confirms all at once.
- **One-step undo.** Recycle Bin provides OS-level recovery.

### Workflow

```
1. Compare files
2. Mark files (Keep / Delete per file)
3. Review summary
4. Confirm
5. Execute via fileOperations.deleteItems()
6. Show result
7. Return to File(s) view
```

### Decision UI

```
File A: [ Keep ] [ Delete ]     ← selection state per file
File B: [ Keep ] [ Delete ]     ← primary recommendation highlighted

Recommended: File A (larger, newer, higher quality)
Similarity: 95%

[ Cancel ]  [ Confirm & Remove Marked ]
```

### Edge cases

| Scenario | Handling |
|----------|----------|
| File deleted externally while comparison open | `getFileInfo()` → detect missing → show "File unavailable" |
| File modified while comparison open | `getFileInfo()` → detect mtime change → show warning |
| File moved externally | `getFileInfo()` fails → show "File not found" |
| Permission denied on delete | `deleteItems()` returns error → show toast |
| User closes workspace without deciding | Normal close, no action taken |

## 10. Duplicate Engine Integration

### Current contract (duplicateEngine.cjs → renderer)

```ts
interface DuplicateGroup {
  id: string;           // "exact_0" or "similar_0"
  type: "exact" | "similar";
  similarity: number;   // 0-100
  files: Array<{
    path: string;
    name: string;
    size: number;
    mtime?: number;
    sha256?: string;    // exact group
    extension?: string;
    phash?: string;     // similar group
  }>;
  totalSize: number;
  potentialSavings: number;
  recommendedIdx: number;  // Index into files[] of recommended "keep"
}
```

### Integration flow

```
FilesPage "Find Dups" → analyzeDuplicates() → DuplicateGroup[]
    ↓
User clicks group → FilesPage shows group list
    ↓
User clicks "Compare" on group → opens ComparisonWorkspace
    ↓
ComparisonWorkspace receives DuplicateGroup + FileSystemEntry[]
    ↓
Shows similarity score, recommendedIdx highlighted
    ↓
User makes decision → callbacks to FilesPage
```

### What the Comparison Workspace does NOT do

- Does NOT re-run duplicate detection
- Does NOT recompute similarity scores
- Does NOT scan the filesystem
- Does NOT manage duplicate group state

It receives data from the duplicate engine and FilesPage, and provides the
comparison and decision UI.

## 11. IPC Architecture

### Existing IPC to reuse (zero changes)

| Method | Purpose in Workspace |
|--------|---------------------|
| `getFileMetadata(path)` | Metadata for both files |
| `getThumbnail(path, size)` | Thumbnails/image display |
| `deleteItems(paths)` | Execute user's deletion decisions |
| `openPath(targetPath)` | Open unsupported files externally |
| `getFileInfo(filePath)` | Verify files still exist |

### New IPC methods to add

| Method | Channel | Purpose |
|--------|---------|---------|
| `readTextFile(filePath)` | `files:readText` | Read text file content for diff comparison |
| `getFileDataUrl(filePath)` | `files:dataUrl` | Get file as base64 data URL for full-res image display |

### New IPC — implementation plan

**main.cjs handler (files:readText):**
```
ipcMain.handle('files:readText', async (_e, { path: p }) => {
  const text = await fs.readFile(p, 'utf8');
  return { ok: true, content: text };
});
```

**main.cjs handler (files:dataUrl):**
```
ipcMain.handle('files:dataUrl', async (_e, { path: p }) => {
  const buf = await fs.readFile(p);
  const ext = path.extname(p).toLowerCase();
  const mime = ext === '.png' ? 'image/png' : ext === '.svg' ? 'image/svg+xml' : 
               ext === '.webp' ? 'image/webp' : ext === '.gif' ? 'image/gif' : 'image/jpeg';
  return { ok: true, dataUrl: `data:${mime};base64,${buf.toString('base64')}` };
});
```

**preload.cjs additions:**
```
readTextFile: (filePath) => ipcRenderer.invoke('files:readText', { path: filePath }),
getFileDataUrl: (filePath) => ipcRenderer.invoke('files:dataUrl', { path: filePath }),
```

**electron.d.ts additions:**
```
readTextFile: (filePath: string) => Promise<{ ok: boolean; content?: string; error?: string }>;
getFileDataUrl: (filePath: string) => Promise<{ ok: boolean; dataUrl?: string }>;
```

## 12. State Architecture Decision

### Recommendation: Standalone component with props

The Comparison Workspace should be a **standalone React component** (same pattern
as FilesPage.tsx) that receives files as props. It does NOT belong inside App.tsx.

**Rationale:**
- FilesPage.tsx is already 1076 lines — adding comparison logic would make it unmaintainable
- Comparison is a distinct user workflow (detach, compare, decide)
- The workspace manages its own comparison state (zoom, pan, sync, diff)
- Multiple comparison sessions could be stacked in future

### Rendering model

**Option A — Overlay/modal:** ComparisonWorkspace appears as a full-screen overlay triggered from FilesPage.
**Option B — Route/page:** Active when user navigates to comparison context.
**Recommended: Option A (overlay).** The workspace is a distinct workflow that replaces the current view temporarily. It returns to FilesPage when complete.

```tsx
// In FilesPage.tsx (or App.tsx):
{comparisonOpen && (
  <ComparisonWorkspace
    files={selectedForComparison}
    group={selectedGroup}
    onClose={() => setComparisonOpen(false)}
    onDecision={handleComparisonDecision}
  />
)}
```

## 13. Multi-File Comparison

The architecture supports N files from the start (not limited to 2).

### Layout strategy

```
2 files:  side-by-side (50/50 split)
3 files:  horizontal row (33/33/33) or grid
4+ files: grid layout (2×2, 3×2, etc.)
```

The component adapts its grid based on `files.length`:

```
grid-template-columns: repeat(min(${files.length}, 3), 1fr)
```

Metadata panel is always below all file viewers.

## 14. Performance Model

| Concern | Strategy |
|----------|----------|
| Large images (>50MB) | Thumbnails for preview, full-res only on demand |
| Large videos | Browser-native `<video>` — streaming, no in-memory loading |
| Large PDFs | pdf.js renders one page at a time on canvas |
| Large text files | Stream-read in main process, return first 100KB for diff |
| Metadata | One-time fetch per file via `getFileMetadata()` |
| Component | Single workspace instance, unmount on close |
| Memory | Files not kept in React state — only paths and metadata |
| Thumbnails | Reuse existing thumbnail cache in main process |

## 15. Cross-Platform Model

- No Windows-only APIs in the workspace
- All file access through existing IPC (sandboxed)
- `<img>`, `<video>`, `<canvas>` are cross-platform browser primitives
- pdf.js is cross-platform (runs in any Chromium)
- Path handling delegated to backend (main process normalizes per platform)

## 16. Security Model

| Concern | Mitigation |
|----------|----------|
| Path traversal | Files already validated by FilesPage before workspace is invoked |
| File content access | Main process reads files, renderer receives content via IPC |
| Temporary files | No temporary files created by workspace |
| File URLs | Files served via IPC data URLs or main-process-reading, never via `file://` |
| Malformed files | Main process error handling returns `{ ok: false, error }` |
| Delete safety | `shell.trashItem()` — Recycle Bin, undoable |

## 17. Future Local Intelligence Extension Points

The Comparison Workspace architecture leaves these extension points for future
local intelligence — no external APIs, no cloud, no AI required:

| Extension | Input Data | Output |
|-----------|-----------|--------|
| Image quality scoring | metadataProvider image dimensions, sharp metadata | Quality rank (0-100) |
| Blur detection | Sharp Laplacian variance on image | Blur score |
| Best-image recommendation | Quality score + resolution + file size + date | Recommended "keep" index |
| Document similarity | Text extraction + TF-IDF or simple word overlap | Similarity score |
| Semantic grouping | File naming patterns + timestamps + folder proximity | Group confidence |
| Automatic recommendation | All of the above + duplicate engine scores | Auto-mark "keep" vs "delete" |

These extensions would be **optional modules** within the ComparisonWorkspace
component hierarchy, not separate subsystems. Each receives the existing metadata
and computes a recommendation locally in the main process.

## 18. Dependency Requirements

| Dependency | Needed for | Status |
|-----------|-----------|:------:|
| pdfjs-dist | PDF page rendering (Tier 2) | FUTURE — opt-in |
| diff (or inline impl) | Text diff for code/text comparison | FUTURE — lightweight |
| sharp | Already installed — not needed by workspace directly | EXISTING |
| exifr | Already installed — not needed by workspace directly | EXISTING |
| No other new dependencies | — | — |

## 19. Files That Would Be Created

| File | Purpose |
|------|---------|
| `src/app/components/ComparisonWorkspace.tsx` | Main workspace component (container + state) — IMPLEMENTED 09.1 |
| `src/app/components/ImageComparison.tsx` | Image comparison view (zoom/pan/sync/fit) — IMPLEMENTED 09.2 |
| `src/app/components/comparisonMath.ts` | Pure zoom/pan/fit/sync math — IMPLEMENTED 09.2 |
| `src/app/components/comparisonShared.tsx` | Shared types + file-type icon — IMPLEMENTED 09.2 |
| `src/app/components/imageComparison.test.ts` | Unit tests for comparison math — IMPLEMENTED 09.2 |
| Sub-components (future): VideoComparison, TextComparison, PDFComparison, DecisionBar | FUTURE |
| `electron/main.cjs` (2 new handlers) | files:readText, files:dataUrl (~15 lines) — IMPLEMENTED 09.1 |
| `electron/preload.cjs` (2 new methods) | readTextFile, getFileDataUrl (~2 lines) — IMPLEMENTED 09.1 |
| `src/types/electron.d.ts` (2 new types) | readTextFile, getFileDataUrl (~4 lines) — IMPLEMENTED 09.1 |

## 20. Files That Must NOT Be Modified

| File | Reason |
|------|--------|
| `electron/duplicateEngine.cjs` | No changes needed — Workspace consumes its output |
| `electron/metadataProvider.cjs` | No changes needed — Workspace calls existing methods |
| `electron/thumbnailProvider.cjs` | May need a "full" size option — minimal add |
| `electron/fileOperations.cjs` | No changes needed — Workspace calls existing `deleteItems()` |
| `electron/fileSystem.cjs` | No changes needed — Workspace calls existing methods |
| `electron/buildState.cjs` | Unrelated |
| `electron/buildIdentity.cjs` | Unrelated |
| `src/app/App.tsx` | May need a `comparisonOpen` state toggle — minimal add |
| `src/engine/` | Unrelated |

## 21. Implementation Sequence

### Phase 1 — Foundation
1. Add 2 IPC methods: `files:readText`, `files:dataUrl` (main + preload + types)
2. Create `ComparisonWorkspace.tsx` shell component with basic layout
3. Implement GenericComparison (metadata table + external open)

### Phase 2 — Image Comparison ✅ (COMPLETE — 09.2)
4. Implement ImageComparison sub-component (side-by-side, zoom, pan)
5. Add sync-zoom/pan controls
6. Integrate metadataProvider → EXIF and dimension display
7. Wire full-resolution loading via `getFileDataUrl()` IPC

### Phase 3 — Text Comparison ✅ (COMPLETE — 09.3)
8. Implement basic LCS line-by-line diff
9. Implement side-by-side text view with line numbers
10. Add sync-scrolling and diff highlighting

### Phase 4 — Decision Flow ✅ (COMPLETE — 09.4)
11. Implement Keep/Delete per-file selection UI
12. Wire `deleteItems()` IPC for confirmed deletions
13. Add confirmation dialog and result feedback

### Phase 5 — Integration ✅ (COMPLETE — 09.5)
14. Add "Compare" entry point from FilesPage duplicates view
15. Add "Compare" context menu item for multi-selection
16. Add state management: comparisonOpen toggle in FilesPage

### Phase 6 — Video ✅ (COMPLETE — 09.6)
17. Implement VideoComparison sub-component with sync playback

### Phase 7 — PDF ✅ (FOUNDATION COMPLETE — 09.7)
18. Implement PDFComparison (native Chromium viewer via media://, no pdf.js)
19. Page-rendering canvas viewer (pdf.js) — DEFERRED

### Phase 8 — Local Intelligence (FUTURE)
20. Add quality scoring extension point
21. Add recommendation engine
22. Add automatic mark-for-keep

---

## 22. Summary

| Aspect | Decision |
|--------|----------|
| Component | Standalone `ComparisonWorkspace.tsx`, not in App.tsx |
| Rendering | Full-screen overlay, triggered from FilesPage |
| Backend | 2 new IPC methods (`files:readText`, `files:dataUrl`), no new services |
| Delete | Reuses existing `fileOperations.deleteItems()` (Recycle Bin) |
| Duplicate engine | Receives `DuplicateGroup[]` — no re-detection |
| Metadata | Reuses existing `metadataProvider` and `thumbnailProvider` |
| Image viewing | Browser-native `<img>` with CSS transforms |
| Video viewing | Browser-native `<video>` with sync playback |
| PDF viewing | Tier 1: external app. Tier 2 (FUTURE): pdf.js |
| Text diff | Lightweight JS diff in renderer |
| N-file support | Grid layout adapts to file count |
| Cross-platform | Browser primitives, no platform-specific APIs |
| Security | Sandboxed renderer, main process reads files |
| Local intelligence | Extension points defined, no implementation planned |
