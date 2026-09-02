# ARCHIVEMASTER — DESIGN PHASE 05 — FILES REDESIGN v1.0

**Document:** ARCHIVEMASTER_DESIGN_PHASE_05_FILES_v1.0.md
**Status:** DESIGN IMPLEMENTATION (visual only)
**Baseline:** v2.3.0 · implementation 14.10-R1
**Preceding:** Design Foundation v1.0 · Phase 03 Shell · Phase 04 Workspace

## Baseline

14.10-R1 frozen. All Files functionality preserved verbatim.

## Documentation read

`BASELINE_14.10-R1.md`, `CURRENT_STATE.md`, `SYSTEM_INDEX.md`, `PROJECT_MEMORY.md`, `CHANGELOG.md`, `DEVELOPMENT_RULES.md`, `TECNICAL.md`, `FILES_ARCHITECTURE.md`, `ARCHIVEMASTER_UI_AUDIT_v1.0.md`, `ARCHIVEMASTER_DESIGN_SYSTEM_v1.0.md`, `ARCHIVEMASTER_DESIGN_PHASE_03_SHELL_v1.0.md`, `ARCHIVEMASTER_DESIGN_PHASE_04_WORKSPACE_v1.0.md`.

## Existing Files architecture

Single `FilesPage.tsx` component: left nav sidebar (Files Home / Projects / Quick Access / Drives + current-path), main column (navigation bar: back/forward/up/refresh + breadcrumb + search; command bar: New Folder/Copy/Cut/Paste/Rename/Delete/Compare/Find Duplicates/View/Select All; duplicates header + filters; content area: home grid / duplicates groups / browse-search details-table + icon-grid; details pane; status bar), Comparison Workspace overlay, toast.

## Functional inventory preserved

All modes (home/browse/search/duplicates) · folder navigation/back/forward/up/refresh/breadcrumbs · selection (Ctrl/Shift/Ctrl+A) · sorting · 5 view modes · search · clipboard (copy/cut/paste) · create/rename/delete · metadata pane · thumbnails (cached) · duplicates (exact/perceptual, filters, groups, Compare) · Comparison Workspace (Keep Both/Skip/Open/prev/next) · keyboard shortcuts (Del/Ctrl+C/X/V/A/F2/F5/Backspace/Esc) · toast. No handler, state, IPC, engine, provider, cache, or business rule changed.

## Design changes

- Sidebar: `bg-surface`, section labels → `text-metadata`, items → `text-caption`/`text-body-secondary`, active "Files Home" → `bg-accent-subtle text-accent` + `aria-current="page"`, icon colours → semantic tokens (`info`/`warning`/`foreground-subtle`/`accent`).
- Navigation bar: back/forward/up/refresh → `IconButton` (aria-label + tooltip); breadcrumb → `text-caption`; search input restyled with token border/focus ring + aria-label clear.
- Command bar: actions → `Button` (ghost/secondary, size sm); Delete → danger styling (`text-error`, `hover:bg-error-subtle`); Find Duplicates → `secondary`.
- Duplicates: header + filter selects → tokens; group `Compare` → `Button`; classification + `KEEP` → `StatusBadge` (neutral / success).
- Home: project/drive/quick-access cards → `bg-surface` + token text scale; "Paused" → `StatusBadge warning`.
- Selection: details rows + icon grid → `bg-selected-overlay` (+ `ring-accent/40` in grid), `aria-pressed` on grid items; hover → `bg-surface-hover`.
- Details pane + status bar → token typography; GPS → `text-success`.
- Micro-typography (9–11px) replaced with `text-metadata`/`text-caption`/`text-body-secondary`.

## Design-system components reused

`Button`, `IconButton`, `StatusBadge` (+ existing shadcn `DropdownMenu`/`ContextMenu`).

## New reusable components

None added — existing primitives sufficed (no page-specific duplication).

## Files changed

- `src/app/components/FilesPage.tsx` (visual JSX/CSS only).

## Files intentionally untouched

`App.tsx` (beyond prior phases), `CatalogViewer`, `ComparisonWorkspace`, `VerifyArchiveCard`, `BuildHistoryDashboard`, all `electron/**`, `preload`, `main.cjs`, `projectSchema`, `types`, engines, IPC, security, filesystem.

## Functional preservation

Confirmed: navigation, browse, search, selection, view modes, all actions, duplicate view + comparison opening, preview infrastructure, dialogs, toast — all unchanged. Verified by tsc/eslint/build/check-build-ui + real-Electron smoke (home renders; browse on a real drive lists the full command bar, nav icon buttons, search, status bar; row selection reflects "1 selected").

## Accessibility

`IconButton` aria-labels + tooltips on navigation; `aria-pressed` on grid items; `aria-current` on Files Home; visible focus rings; selection = background + ring (not colour alone); status badges use icon+label.

## Light/Dark verification

Shared tokens; both palettes preserve sidebar/content/selection/hover/focus/status/metadata hierarchy. Verified via token definition review (no separate implementations).

## Testing performed

`tsc --noEmit` 0 · `eslint .` 0 (1 pre-existing warning) · `vite build` PASS · `check-build-ui` PASS (all 23 invariants) · `check-documentation` PASS · real-Electron Files smoke PASS. Full A–E suites not run (visual phase).

## Test dataset used

Read-only browsing of `C:\` drive root in the smoke (no `Geral`, no writes). No generated archives.

## Problems encountered

None (single-pass; tsc/build clean on first attempt after edits).

## Problems fixed

None required.

## Known limitations

File/folder-type icon colours (`kindIcon`/`FileTypeIcon` blues/purples/reds) remain as a legacy coherent type-colour convention — deferred to a future icon-family pass. Search placeholder still advertises plain "Search files..." only (no unsupported operators). Toast and comparison overlay remain styled by their own components.

## Future extension strategy

Catalog Viewer (Phase 06 candidate) can reuse the same sidebar/nav/command-bar/selection token conventions established here. Extract a shared `FileToolbar`/`Breadcrumb` only if Catalog confirms the reuse is real.

## Regression assessment

No functional regression; diff scoped to `FilesPage.tsx` visual layer only.

## Final status

**FILES REDESIGNED — NO FUNCTIONAL CHANGES**
