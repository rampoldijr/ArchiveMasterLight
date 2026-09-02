# ARCHIVEMASTER — UI AUDIT v1.0

**Document:** ARCHIVEMASTER_UI_AUDIT_v1.0.md
**Status:** DESIGN DISCOVERY (analysis/documentation only)
**Phase:** 01 — Design Discovery & UI Audit
**Baseline:** v2.3.0 · implementation 14.10-R1 (VERIFIED / FROZEN)
**Scope:** Inventory + audit of the CURRENT UI architecture. **No functional changes made.**

> This document records what exists today so that a future visual redesign (Design System v1.0) can be applied safely and incrementally without touching archive engines, scanning, build, duplicate, thumbnail/WIC, verification, reconciliation, build history, project schema, IPC, or security.

---

## 1. Purpose

Establish a factual, code-grounded record of ArchiveMaster's current visual/UX architecture: every screen, the reusable component inventory, styling/token foundation, and the visual/UX/accessibility problems that a future redesign should address. This phase intentionally changes nothing.

## 2. Baseline

- Release `v2.3.0`, implementation baseline `14.10-R1`, commit `b496f13`, tag `v2.3.0`.
- Stack: Electron (main, CommonJS) + React 18 + TypeScript + Vite; Tailwind CSS v4 via `@tailwindcss/vite`; Radix UI primitives (shadcn-style); `lucide-react` icons; `tw-animate-css`; `sonner` (toasts, unused so far).
- Working tree is intentionally non-clean (preserved 14.6→14.10-R1 work). This phase adds exactly one new file.

## 3. Documentation sources inspected

- `docs/opencode/BASELINE_14.10-R1.md` (authoritative baseline)
- `docs/opencode/SYSTEM_INDEX.md`, `CURRENT_STATE.md`, `PROJECT_MEMORY.md`, `CHANGELOG.md`, `DEVELOPMENT_RULES.md`, `TECNICAL.md`, `architecture.md`, `FILES_ARCHITECTURE.md`, `COMPARISON_ARCHITECTURE.md`
- Protected: `Historico de Implementacoes no ArchiveMaster.txt`, `Prompt Master.txt` (not modified)
- Source inspected: `src/main.tsx`, `src/app/App.tsx`, all `src/app/components/**`, `src/app/components/ui/**`, `src/styles/**`, `vite.config.ts`, `package.json`, `index.html`, `guidelines/Guidelines.md` (a template stub only).

## 4. Application architecture summary

- **Entry:** `index.html` → `src/main.tsx` → `App.tsx` (single root component holding all page/screen state via React hooks — no router, no global store).
- **Shell layout (in `App.tsx`):** top bar (brand + version + File menu) → left sidebar (nav) + main content area → bottom status strip (file count, build state, project name + dirty marker).
- **Navigation:** `activePage` state enum — `workspace | files | catalog | search | reports | history | settings`.
- **Pages rendered inline:** `WorkspacePage()`, `SearchPage()`, `ReportsPage()`, `SettingsPage()` are functions inside `App.tsx`; `FilesPage`, `CatalogViewer`, `BuildHistoryDashboard`, `VerifyArchiveCard` are separate components; `ComparisonWorkspace` is an overlay component.
- **Theme:** CSS variables (`--background`, `--card`, `--primary`, `--muted-foreground`, `--border`, `--radius`, …) with a light `:root` block and a `.dark` block; dark mode is applied by toggling the `dark` class on `<html>` (only dark is actively used in practice — see §8).
- **Styling:** Tailwind v4 utility classes in JSX; shadcn/ui primitives exist under `src/app/components/ui/` but feature pages largely hand-roll `<button>`/`<input>` with utilities (see §7).
- **Icons:** `lucide-react` throughout.
- **Typography:** Inter (UI) + JetBrains Mono (code/paths), loaded from Google Fonts (`src/styles/fonts.css`).
- **IPC boundary:** renderer → `window.archiveMaster` (single contextBridge namespace) → `electron/preload.cjs` → `electron/main.cjs`. UI never touches Node/fs directly.

## 5. Complete screen inventory

| # | Screen / view | Location | Notes |
|---|---|---|---|
| 1 | Application shell | `App.tsx` | top bar + sidebar + main + status strip |
| 2 | File menu (dropdown) | `App.tsx` | New/Open/Save/Save As/Project Properties/Recent Projects(→ submenu)/Exit |
| 3 | Workspace — Project config | `App.tsx` WorkspacePage | project name, source folders, destination |
| 4 | Workspace — Archive Profile | `App.tsx` | profile cards + custom size/unit |
| 5 | Workspace — Safety Margin–Thumbnail | `App.tsx` | margin %, capacity/effective, thumbnails + quality |
| 6 | Workspace — Organize By | `App.tsx` | radio cards (7 modes) |
| 7 | Workspace — File Types | `App.tsx` | All Files vs Custom Extensions + chips |
| 8 | Workspace — Rules | `App.tsx` | toggle list |
| 9 | Workspace — Scan Source (idle/running) | `App.tsx` | button / progress + cancel |
| 10 | Workspace — Archive Plan | `App.tsx` | disc summary + per-disc list + "View all discs" dialog |
| 11 | Workspace — SAVE PROJECT / BUILD ARCHIVE | `App.tsx` | action buttons |
| 12 | Workspace — Current Operation | `App.tsx` | step bar, %, ETA, disc, Pause/Resume/Save/Cancel |
| 13 | Workspace — Logs | `App.tsx` | scrolling log list |
| 14 | Files Home | `FilesPage.tsx` | locations, volumes, discovered projects |
| 15 | Files Browse | `FilesPage.tsx` | breadcrumbs, toolbar, view modes, table/grid, metadata pane |
| 16 | Files — Duplicates mode | `FilesPage.tsx` | filters, group cards, Compare |
| 17 | Files — Clipboard/rename/delete flows | `FilesPage.tsx` | copy/cut/paste, inline rename, toast |
| 18 | Catalog Viewer | `CatalogViewer.tsx` | archive root + disc select, toolbar, grid/list/details, duplicates |
| 19 | Catalog — Quick View overlay | `CatalogViewer.tsx` | preview, carousel, zoom, fullscreen, Open/Folder/Rename/Move/Delete |
| 20 | Comparison Workspace overlay | `ComparisonWorkspace.tsx` (+ Image/Text/Video/PDFComparison, DecisionControls) | duplicate side-by-side review |
| 21 | Search (global archive search) | `App.tsx` SearchPage | quick searches, results list |
| 22 | Reports | `App.tsx` ReportsPage | Verify Archive card, build artifacts table, duplicate review |
| 23 | Build History | `BuildHistoryDashboard.tsx` | watched folders, search/filter/sort, table + details |
| 24 | Settings | `App.tsx` SettingsPage | theme/language, default paths, advanced |
| 25 | Project Properties dialog | `App.tsx` | read-only project summary |
| 26 | Alert/Confirm dialogs | `App.tsx` (`showAlert`/`showConfirm`) | Radix AlertDialog |
| 27 | Existing-project prompt | `App.tsx` (`askExistingProjectAction`) | Continue / Start New / Cancel (also used for resume) |
| 28 | Deletion confirmation | `ComparisonWorkspace.tsx`, `FilesPage.tsx` | Move-to-Recycle-Bin dialog |
| 29 | Empty/loading/success/warning states | across pages | ad-hoc inline blocks |

## 6. Screen-by-screen audit

> Each entry: Purpose · Primary action · Secondary actions · Hierarchy · Controls · Visual structure · Patterns reused · Problems (visual/UX only).

### 6.1 Application shell (`App.tsx`)
- **Purpose:** frame all pages; provide global nav + status.
- **Primary action:** navigate pages (sidebar).
- **Secondary:** File menu (project lifecycle), status readout.
- **Hierarchy:** sidebar nav is visually quiet; top bar minimal; status strip tiny.
- **Controls:** brand+version label, File button (dropdown), 7 nav buttons, bottom status text.
- **Structure:** 3-row layout (top / sidebar+content / bottom).
- **Reused patterns:** raw buttons; `DropdownMenu`/`DropdownMenuItem` for File menu.
- **Problems:** nav labels mix English tech terms ("Catalog Viewer", "Build History") with plain ones; active nav item uses `bg-primary/12` (very low contrast, weak selected affordance); the status strip conflates many facts into one small line; version + brand compete with the File menu in the same corner; bottom bar has no persistent app-level progress/notifications surface.

### 6.2 Workspace — Project configuration (A)
- **Purpose:** set up a project (name, source, destination).
- **Primary:** browse/fill folders and proceed to Scan.
- **Hierarchy:** "PROJECT CONFIGURATION" > section cards; the destination/source inputs dominate.
- **Controls:** two `FolderInput` (custom) + "+ Add source folder" text button, plain `<input>` for name.
- **Structure:** stacked `SectionCard`s with `SectionTitle` (accent bar + uppercase label).
- **Reused:** `SectionCard`, `SectionTitle`, `FolderInput`, `ActionButton`.
- **Problems:** "Browse"/"Add source folder" are text-only, low affordance; no visual distinction between "read source" and "write destination" (identical inputs); the phrase "Ready to scan source folder" appears before any action is understood; workflow ordering (configure → scan → plan → save → build) is not visually signposted.

### 6.3 Workspace — Archive Profile / Safety Margin–Thumbnail / Organize By / File Types / Rules (A)
- **Purpose:** configure capacity and content rules.
- **Primary:** pick a profile; secondary: custom size, margin, thumbnails, quality, organize mode, file-type scope, rules.
- **Hierarchy:** several dense section cards; capacity/effective chip is the visual anchor.
- **Controls:** profile card grid, radio cards (Organize By), chip toggles (File Types), checkbox toggles (Rules), number inputs + a unit `<select>`.
- **Problems:** **very high density** — one long scrolling column of many similar cards; "Safety Margin", "Organize By", "File Types", "Rules" each use a different control idiom (radio cards vs chips vs toggles) with no shared visual language; technical terms ("EXIF", "never split day", "include EXIF in catalog", "pHash") shown to beginners; custom-size appears conditionally and can be missed; primary next action (Scan) is far down the page.

### 6.4 Workspace — Scan / Archive Plan / Current Operation / Logs (A)
- **Purpose:** run scan; review plan; execute/monitor build.
- **Primary:** Scan → then BUILD ARCHIVE; during build: Pause/Resume/Save/Cancel.
- **Secondary:** SAVE PROJECT, "View all discs", log inspection.
- **Hierarchy:** during a build the Current Operation block (steps, %, ETA, disc) is the focus; before that the Plan summary (Discs Required / Total Size / Effective / estimated thumbnails / projected total) leads.
- **Controls:** progress bar + step labels + per-disc rows + action buttons + a raw log list.
- **Problems:** plan metrics are dense mono text; the three action buttons (SAVE PROJECT / BUILD ARCHIVE / later Cancel etc.) are not in one clear hierarchy; Current Operation duplicates progress info that the plan section also shows; logs are developer-oriented (English, mono, technical) and always visible to beginners; warning/error status relies on inline colored text without a dedicated notification area.

### 6.5 Files (Home + Browse + Duplicates) (`FilesPage.tsx`)
- **Purpose:** browse filesystem/projects; run and review duplicates; basic file ops.
- **Primary:** navigate + select; in duplicates mode: review groups.
- **Secondary:** New Folder/Copy/Cut/Paste/Rename/Delete, view modes, sort, search, metadata, Compare.
- **Hierarchy:** toolbar of many icon+text actions (7+), then content; selection highlighted subtly.
- **Controls:** detail/list/grid views, breadcrumbs, command buttons, inline rename `<input>`, duplicate filter chips (kind/media/similarity), Compare buttons, toast.
- **Problems:** toolbar overload (7+ equal-weight actions); icon buttons have no tooltips (discoverability); selection affordance is weak (`bg-primary/5`); duplicate filter set (Exact/Near/Possible × media × similarity slider) is advanced and unexplained; metadata pane mixes image/EXIF/technical data with no clear audience.

### 6.6 Catalog Viewer (`CatalogViewer.tsx`)
- **Purpose:** inspect a built archive by disc.
- **Primary:** select archive + disc, browse files, preview.
- **Secondary:** search, sort, view modes, selection, Find Duplicates, file ops (rename/move/delete), Quick View.
- **Hierarchy:** archive root input + disc select at top; toolbar; grid/list; Quick View overlay.
- **Controls:** grid cards with badges ("preview"/"HEIC WIC"), list/details modes, quick view with zoom/carousel/fullscreen.
- **Reused:** selection model shared with Files; `previewCache` LRU; WIC previews.
- **Problems:** "Select Archive Folder" input + disc select and the toolbar are visually similar rows and easy to confuse; per-file badges (preview / HEIC WIC / size / path) create dense cards; Quick View toolbar is long (Prev/Next/Zoom/100%/Fullscreen/Open/Folder/Rename/Move/Delete/Close) with mixed icon+text weights; "Thumbnail ≠ Original" note appears only inside Quick View.

### 6.7 Comparison Workspace overlay (`ComparisonWorkspace.tsx` + per-type children)
- **Purpose:** review duplicate groups side-by-side and decide.
- **Primary:** decide per file (Keep/Delete); group actions Keep Both / Skip.
- **Secondary:** Open original, open folder, Previous/Next group (context-dependent), close.
- **Hierarchy:** header (counts + decisions) → side-by-side comparison area → footer decisions.
- **Controls:** Keep Both / Skip / Delete Marked / Close; per-file Open (native).
- **Problems:** decision semantics ("Skip" vs "Keep Both" vs per-file "Keep") are not visually explained for beginners; file metadata grid is dense; the overlay has no explicit step guidance (what does "Skip" actually do to my archive?).

### 6.8 Search (`App.tsx` SearchPage)
- **Purpose:** search the current scan index.
- **Primary:** type a query; view results.
- **Problems:** placeholder advertises `ext:pdf disc:DISC_001` operators that are NOT implemented (FUNCTIONAL ISSUE — not a design fix); results list is sparse (name/size/disc only); very limited value vs Catalog/Files search.

### 6.9 Reports (`App.tsx` ReportsPage + `VerifyArchiveCard.tsx`)
- **Purpose:** access build reports/labels/catalogs; run Verify Archive.
- **Primary:** open artifacts; verify an archive.
- **Hierarchy:** Verify Archive card (distinct bordered card) then a report artifacts table.
- **Problems:** Verify card is dense (picker + radios + button + result grid + per-disc table + expandable findings); artifact table uses icon-only open affordance (a small `FolderOpen` icon with no label/tooltip).

### 6.10 Build History (`BuildHistoryDashboard.tsx`)
- **Purpose:** observe past builds (read-only).
- **Primary:** search/filter/sort and inspect details.
- **Secondary:** Open Report / Open Project / Open Archive Folder; manage watched folders.
- **Hierarchy:** watched-folders card → search + filter chips → sortable table → expandable details.
- **Problems:** the watched-folders management ("+ Add folder", ✕ remove) is an admin-style concept presented prominently; status chips and verified badges are small; details grid is large but well-structured.

### 6.11 Settings (`App.tsx` SettingsPage)
- **Purpose:** app-level preferences.
- **Primary:** set theme/language/default paths/threads/auto-open.
- **Hierarchy:** Interface → Default Paths → Advanced.
- **Problems:** "Parallel Copy Threads" (1–16) and "Auto-open Reports" are technical; Debug Log ("Open Log") exposes a developer file path; the page mixes app defaults with project-adjacent concepts (default paths apply only to NEW projects — this nuance is only a small footnote).

### 6.12 Modals / dialogs
- File menu + Recent Projects submenu, Project Properties, Alert/Confirm, existing-project prompt, deletion confirmations.
- **Problems:** confirm/alert reuse a single generic modal; destructive actions are styled consistently red, but the "existing project" prompt (Continue/Start New/Cancel) uses a Portuguese title ("Projeto existente detectado") while the rest of the app is English — an i18n gap (see §10).

## 7. Component inventory

### 7.1 shadcn/ui primitives (`src/app/components/ui/`, 47 files)
`accordion, alert-dialog, alert, aspect-ratio, avatar, badge, breadcrumb, button, calendar, card, carousel, chart, checkbox, collapsible, command, context-menu, dialog, drawer, dropdown-menu, form, hover-card, input-otp, input, label, menubar, navigation-menu, pagination, popover, progress, radio-group, resizable, scroll-area, select, separator, sheet, sidebar, skeleton, slider, sonner, switch, table, tabs, textarea, toggle-group, toggle, tooltip, use-mobile, utils`.

- Genuinely reusable: yes (Radix-backed).
- **Usage reality:** feature pages mostly do NOT use them — only `Dialog`, `AlertDialog`, `DropdownMenu`, `Sheet`-style overlays and a few others are used. Buttons/inputs/checkboxes/selects are overwhelmingly hand-rolled `<button>`/`<input>`/`<select>` with inline Tailwind.
- Status: largely dormant/legacy scaffolding (imported from a shadcn theme pack), not part of the current visual system.

### 7.2 App-local shared helpers (`App.tsx`, module scope)
| Component | Purpose | Reuse |
|---|---|---|
| `SectionCard` | bordered card (`bg-card border-border rounded-lg p-6`) | heavy (Workspace/Reports/Settings/Verify) |
| `SectionTitle` | accent-bar + uppercase label | heavy |
| `MajorSectionTitle` | larger section heading w/ icon | Workspace |
| `ActionButton` | primary/secondary/danger action button | Workspace actions |
| `Spinner` | loading spinner | scan/build |
| `Radio` / `Checkbox` | custom check/radio indicators | Organize By / Rules / File Types |
| `ProfileIcon` / `FileTypeIcon` | icon dispatch by category/type | Workspace + Files + Catalog |
| `FolderInput` | labelled folder textbox + browse button | Workspace + Settings |

These live INSIDE `App.tsx`, so other components cannot import them (Coupling finding: `FilesPage`/`CatalogViewer`/`BuildHistoryDashboard` duplicate similar card/toggle/micro-label patterns instead of reusing them).

### 7.3 Feature components
`FilesPage`, `CatalogViewer`, `ComparisonWorkspace` (+ `ImageComparison`, `TextComparison`, `VideoComparison`, `PDFComparison`, `DecisionControls`, `comparisonMath`, `comparisonShared`, `textComparisonDiff`), `VerifyArchiveCard`, `BuildHistoryDashboard`, `comparisonPreviewResolver`.

### 7.4 Duplication findings (visual only)
- Raw `<button>` styling repeated in hundreds of places with subtly different paddings (`py-1.5`, `py-2`, `px-2.5`, `px-3`, `px-4`) and radiuses.
- Micro-label pattern (`text-[9px]/[10px]/[11px] font-mono uppercase tracking-widest text-muted-foreground`) duplicated across SectionTitle, BuildHistoryDashboard, VerifyArchiveCard, CatalogViewer.
- Chip/badge pattern re-implemented per page (File Types chips, duplicate filter chips, Build History filter chips, report type badges).
- Toggle/switch pattern exists twice: Radix `switch` (unused) vs hand-rolled toggle buttons in Settings.
- "Card with header row + action" repeated in Files/Catalog/Build History.

## 8. Visual consistency audit

| Dimension | State | Notes |
|---|---|---|
| Tokens | Partial | `theme.css` defines the shadcn palette + radius + fonts; **but** status colors are NOT tokens |
| Status colours | Inconsistent | hardcoded `emerald-400`/`red-400`/`amber-400`/`blue-400`/`yellow-400`/`zinc-400` used directly; `amber` and `yellow` both used for warnings; `blue-400` overlaps primary-blue semantics |
| Accent | Consistent | `--primary` blue (#2563EB light / #3B82F6 dark); but many ad-hoc `primary/10`, `primary/30` opacities with no scale |
| Typography | Fragmented | UI text spans `text-[9px]`→`text-xl`; micro mono labels at 9/10/11px are hard to read; heading usage inconsistent (some pages use `text-lg font-semibold`, others rely on SectionTitle) |
| Spacing | Fragmented | `p-6` (cards), `p-3/p-4` (inner), `gap-2/3/4`; no spacing scale enforced |
| Control height | Fragmented | `py-2` (text-sm), `py-1.5` (text-xs/[11px]); no token |
| Radius | Mostly consistent | `--radius 0.5rem`; `rounded-md/lg/xl/full` used, occasional `rounded` (default 0.25rem) leaks in |
| Borders | Mostly consistent | `border-border` + `border` widely; occasional `border-primary/30`, `border-emerald-500/40` ad hoc |
| Shadows | Minimal | overlays use `shadow-2xl shadow-black/60`; no elevation scale |
| Icons | Inconsistent size | 11/12/13/14/15/16/17/20px ad hoc; icon-only buttons lack tooltips |
| Hover/focus | Weak | hover via `hover:bg-secondary/40` etc.; **focus-visible states largely absent** (only global `outline-ring/50`), keyboard focus is not clearly visible |
| Disabled | Inconsistent | `disabled:opacity-30/40` ad hoc; some buttons lack disabled styling |
| Selected | Weak | `bg-primary/5` / `border-primary/60` — very low contrast selected affordance |
| Dark mode | Effective single-theme | `.dark` variables exist and are applied; light theme exists but is not the primary shipping look |

## 9. Accessibility audit (findings only)

- **Focus visibility:** no dedicated `focus-visible` ring styles beyond the global `outline-ring/50`; keyboard focus is hard to see. HIGH impact.
- **Icon-only buttons:** artifact open buttons (Reports) and others have no accessible name/tooltip. MEDIUM.
- **Colour-only status:** statuses are colour-coded text (emerald/red/amber) without an accompanying icon/text label in some cases (e.g., log lines, plan warnings). MEDIUM.
- **Contrast:** `muted-foreground` (#7A7A8C on #121214) at 9–11px mono is borderline; many micro labels are below comfortable reading size. MEDIUM.
- **Labels:** most inputs have visible `<label>` text or placeholders; custom `FolderInput` has a label; placeholders used as the only label in some search fields (Search/Catalog). LOW–MEDIUM.
- **Control size:** dense 36px-row tables and tiny chips are small click targets. LOW.
- **Semantic grouping:** sections use `<section>`/`SectionCard` divs; tables have proper `<thead>`; good base, but no `aria-label`s on grouped toolbars. LOW.
- **Keyboard:** nav and dialogs are Radix/native and keyboard-operable; hand-rolled custom selects/radio cards rely on buttons (acceptable) — overall keyboard accessibility is OK, focus visibility is the main gap.

## 10. Beginner-user audit (recommendations, no wording changes yet)

1. **Workflow not signposted:** New user must discover configure→Scan→Plan→Save→Build in one long page; no numbered steps or guidance.
2. **Technical terminology:** "EXIF", "pHash/dHash/aHash", "never split day", "safety margin", "parallel copy threads", "SHA-256", "DISC_001", "custom extensions", "reconciliation" are shown without plain-language explanation.
3. **Ambiguous actions:** "Save" (menu) vs "SAVE PROJECT" (page) vs "Save Current Operation" (build) have overlapping meanings; "Skip" in duplicates is unexplained.
4. **Hidden functionality:** "View all discs" (plan), Quick View preview, metadata pane, and the Find-Duplicates entry point are not obvious.
5. **Portuguese/English mix:** the existing-project/resume prompt title is Portuguese while the rest is English — confusing and inconsistent.
6. **Unclear next steps:** after a build completes, the next action (open Reports? open Catalog? verify?) is not surfaced.
7. **Status without guidance:** "Issues"/"Failed"/"Interrupted" states tell the user something is wrong but not what to do next.

## 11. Reference-design analysis

References (inspiration only): Microsoft Fluent/WinUI (primary), Windows 11 File Explorer, digiKam, Macrium Reflect; governed by Windows UX guidelines.

Applicable principles for ArchiveMaster:
- **Navigation:** persistent, flat left nav with clear active state (Fluent NavigationView); collapse advanced items; group related actions under a command bar per page.
- **Command hierarchy:** a page-level command bar (primary action first, secondary grouped, overflow) — currently actions are scattered across sections.
- **Surfaces/layering:** distinct elevation for overlays/dialogs (Fluent Acrylic/card layering); consistent corner radii.
- **Status:** semantic status with icon+label (not colour-only); a dedicated notifications/progress surface (Fluent InfoBar/ProgressRing) instead of log dumps.
- **File interaction:** Explorer-style selection (already implemented well) + contextual command bar; breadcrumbs and details pane alignment.
- **Image interaction:** large preview canvas with a compact, consistent toolbar (digiKam/Fluent viewer patterns) — current Quick View is close but toolbar is crowded.
- **Progress:** a single, clear progress indicator with phase text and ETA; keep logs in an expandable "Details".
- **Dialogs:** consistent title/body/footer with primary-on-right; destructive actions visually distinct (already partially true).
- **Discoverability:** progressive disclosure — advanced options (hash methods, similarity thresholds, margin) behind "Advanced".

## 12. Candidate Design Tokens

| Category | Centralized today? | Candidate values |
|---|---|---|
| Colours (surface/text) | Yes (theme.css) | keep `background/card/popover/foreground/muted*` |
| Colours (accent) | Partial | `primary` + a defined opacity ramp |
| Colours (status) | **No** | new `success/warning/danger/info` semantic tokens + `*-foreground`, mapped to today's emerald/amber/red/blue (retire raw `yellow-400` vs `amber-400` duplication) |
| Typography | Partial (fonts only) | semantic sizes: `caption-micro (11) / caption (12) / body (14) / subtitle (16) / title (18–20)`; remove 9/10px micro labels or raise to 11px |
| Spacing | No | 4/8/12/16/24 scale |
| Control heights | No | sm 28 / md 32 / lg 36 |
| Corner radius | Yes | `--radius` 0.5rem + `sm/md/lg/xl` |
| Borders | Partial | standardize status/section borders |
| Shadows/elevation | No | `elevation-1/2/3` |
| Icon sizes | No | 12/14/16/20 semantic set |
| Page margins | No | standard page gutter + max-content width (already ~980px/1100px ad hoc) |
| Density | No | comfortable/compact variants |
| Animation | Partial (tw-animate-css) | define durations/easings |
| Focus ring | No | one visible `focus-visible` ring token |

## 13. Proposed Design System architecture

```
Tokens (design tokens — colours/type/spacing/radius/shadow/motion/focus)
    ↓
Primitives (Button, IconButton, Input, Select, Checkbox, Radio, Switch,
           ToggleChip, Badge, ProgressBar, Card, SectionHeader, Table,
           Tooltip, Dialog, AlertDialog, Menu, EmptyState, StatusIndicator)
    ↓
Composite (FolderInput, CommandBar, DiscList, MetricsGrid, FindingsList,
           FileGridCard, DuplicateGroupCard, MetadataPanel, ProgressPanel)
    ↓
Page patterns (WorkspacePage, FilesPage, CatalogPage, ReportsPage,
              HistoryPage, SettingsPage, shell + sidebar + status bar)
    ↓
Application screens (assembled from page patterns)
```

Key property: the Design System evolves independently of engines/IPC/schema/security. Primitives must be **presentation-only** and consume existing handlers/props — never reimplement business logic, never add IPC, never reach the filesystem.

## 14. Future-change safety rules

1. UI components consume existing APIs/state/handlers; they do not implement business logic.
2. Design tokens are centralized; page-specific styles minimized.
3. Consolidated duplicated controls (raw buttons → Button/IconButton primitives) one page at a time.
4. Functional behaviour stays in the owning component/handler layer; visual components are dumb.
5. No new engines, IPC channels, schema fields, or filesystem access introduced by visual work.
6. Selection, Quick View, comparison preview, Verify Archive, Build History read-model, resume, security guards: presentation refactors must not alter their contracts.
7. Status is communicated with icon+label, not colour alone.
8. Every screen change is verified by the existing UI-invariant checks (`check-build-ui`) plus targeted tests; the full 774-test gate is required before release/freeze, not for trivial visual tweaks.
9. Historical docs/baseline stay authoritative; this audit is a companion, not a replacement.
10. No Sharp/libvips/native deps; no second duplicate/thumbnail/WIC/security engine, even in the name of "design".

## 15. Screen redesign priority

| Class | Screen(s) | Rationale |
|---|---|---|
| **A — Major** | Workspace (config + profile + plan + current operation), Files, Catalog Viewer | densest, most duplicated patterns, most beginner friction, primary workflows |
| **B — Moderate** | Settings, Reports (+ Verify card), Build History | solid but inconsistent cards/micro-labels/status |
| **C — Minor** | Search, Comparison Workspace overlay, Quick View | functional and componentized; targeted polish only |
| **D — Preserve** | Application shell structure, File menu, dialogs | keep layout/behaviour; only refine tokens/active-state |

## 16. Functional issues discovered but intentionally untouched

- `SearchPage` placeholder advertises `ext:` / `disc:` operators that are not implemented (cosmetic hint vs real filter). **DO NOT fix in design phase.**
- Existing-project/resume prompt title is Portuguese while the rest is English (i18n gap). **DO NOT fix here.**
- Reports artifact table open affordance is an icon with no tooltip/name (accessibility + discoverability).
- No `focus-visible` ring styling in feature pages.

## 17. Open questions

1. Should the future redesign target **dark-first** (current look) or a Fluent **light/dark system-paired** theme?
2. Is `src/app/components/ui/` (shadcn pack) intended to become the primitive foundation, or should a leaner custom primitive set be built on Tailwind only?
3. Should the workspace be split into a **step wizard** (beginner-friendly) vs the current single-scroll "power" page — or offer both?
4. Acceptable to retire raw status colour classes (`emerald-400` etc.) in favour of semantic tokens?
5. Scope/sequencing for Phase 02 (e.g., tokens + primitives first, then page-by-page migration)?

## 18. Recommended next phase

**Phase 02 — Design Tokens + Primitive foundation.** Freeze the token set (§12), implement semantic status/type/control tokens in `theme.css`, and build/centralize the core primitives (Button/IconButton/Input/Select/Checkbox/Radio/ToggleChip/Badge/Card/SectionHeader/StatusIndicator/Tooltip) as presentation-only components. No page redesign yet. Verify with `check-build-ui` + `tsc` + targeted component tests only.

---

**Files changed:** `docs/design/ARCHIVEMASTER_UI_AUDIT_v1.0.md` (new).
**Files intentionally untouched:** all source, all existing docs, protected files.
**Validation:** `node scripts/check-documentation.cjs` still passes (no canonical doc altered); `git status` confirms no source changes.

**FINAL STATUS: DESIGN DISCOVERY COMPLETE — NO FUNCTIONAL CHANGES**
