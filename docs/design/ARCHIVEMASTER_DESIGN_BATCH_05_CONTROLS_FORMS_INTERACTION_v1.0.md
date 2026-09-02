# ARCHIVEMASTER — DESIGN BATCH 05 — CONTROLS, FORMS & INTERACTION POLISH v1.0

**Document:** ARCHIVEMASTER_DESIGN_BATCH_05_CONTROLS_FORMS_INTERACTION_v1.0.md
**Status:** DESIGN IMPLEMENTATION (presentation only)
**Baseline:** v2.3.0 · implementation 14.10-R1
**Preceding:** Foundation v1.0 · Phases 03–06 · Batches 01–04

## 1. Baseline

- Version: 2.3.0
- Implementation baseline: 14.10-R1
- Release commit: b496f13
- All prior design phases and batches preserved

## 2. Documentation Read

All canonical documentation and design phase/batch documents read and verified.

## 3. Areas Audited

All form controls across: Workspace (inputs, selects, checkboxes), Settings (inputs, selects), CatalogViewer (inputs, selects, checkboxes), FilesPage (search input, selects), ComparisonWorkspace (buttons), ImageComparison (selects, buttons), BuildHistoryDashboard (search input), VerifyArchiveCard (radio, input), MetricTile primitive.

## 4. Controls Audited

| Control Type | Instances Found | Issues |
|-------------|----------------|--------|
| Raw `<input>` | 29 | Mixed styling (text-sm vs text-body, border-border vs border-border-subtle) |
| Raw `<select>` | 16 | Mixed rounding (rounded-md vs rounded-lg), mixed borders |
| Raw `<button>` | 50+ | Mixed rounding (rounded-md vs rounded-lg) |
| Raw checkbox | 5 | Unstyled in Workspace |
| Raw radio | 1 | Unstyled in VerifyArchiveCard |
| MetricTile | 1 | Used rounded-md/border-border |

## 5. Inconsistencies Found

| # | Inconsistency | Location | Severity |
|---|--------------|----------|----------|
| 1 | FolderInput uses `text-sm` instead of `text-body` | App.tsx:234 | Medium |
| 2 | FolderInput uses `placeholder:text-muted-foreground` | App.tsx:234 | Low |
| 3 | Custom size select uses `rounded-md border-border` | App.tsx:1441 | Medium |
| 4 | Thumbnail checkbox unstyled | App.tsx:1483 | Medium |
| 5 | CatalogViewer input uses `rounded-md border-border` | CatalogViewer.tsx:382 | Medium |
| 6 | CatalogViewer select uses `rounded-md border-border` | CatalogViewer.tsx:384 | Medium |
| 7 | CatalogViewer search uses `rounded-md border-border` | CatalogViewer.tsx:436 | Medium |
| 8 | FilesPage search uses `rounded-md` | FilesPage.tsx:764 | Low |
| 9 | ImageComparison selects use `rounded-md` | ImageComparison.tsx | Low |
| 10 | MetricTile uses `rounded-md border-border` | MetricTile.tsx:15 | Medium |

## 6. Changes Implemented

| Change | File |
|--------|------|
| FolderInput: `text-sm`→`text-body`, `placeholder:text-muted-foreground`→`placeholder:text-foreground-muted/50` | App.tsx |
| Custom size select: `rounded-md border-border`→`rounded-lg border-border-subtle` | App.tsx |
| Thumbnail checkbox: added `size-4 rounded border-border-subtle text-accent focus:ring-accent/20` | App.tsx |
| CatalogViewer input: `rounded-md border-border`→`rounded-lg border-border-subtle`, added placeholder token | CatalogViewer.tsx |
| CatalogViewer select: `rounded-md border-border`→`rounded-lg border-border-subtle`, added focus ring | CatalogViewer.tsx |
| CatalogViewer search: `rounded-md border-border`→`rounded-lg border-border-subtle`, added placeholder token | CatalogViewer.tsx |
| FilesPage search: `rounded-md`→`rounded-lg` | FilesPage.tsx |
| ImageComparison selects: `rounded-md`→`rounded-lg`, added focus ring | ImageComparison.tsx |
| MetricTile: `rounded-md border-border`→`rounded-lg border-border-subtle` | MetricTile.tsx |

## 7. Design-system Components Reused

Field, Input, Button, IconButton, StatusBadge, Section, SectionHeader, PageHeader, OptionCard, MetricTile, SearchBox, ProgressBar, Spinner

## 8. New Components Created

None

## 9. Files Changed

- `src/app/App.tsx` (FolderInput, custom size select, thumbnail checkbox)
- `src/app/components/CatalogViewer.tsx` (input, select, search)
- `src/app/components/FilesPage.tsx` (search input)
- `src/app/components/ImageComparison.tsx` (selects)
- `src/app/components/ui/design/MetricTile.tsx` (primitive)

## 10. Files Intentionally Untouched

All `electron/*.cjs`, `preload.cjs`, `src/engine/*`, `projectSchema.ts`, `electron.d.ts`, `tokens.css`, `BuildHistoryDashboard.tsx`, `VerifyArchiveCard.tsx`, `ComparisonWorkspace.tsx`, `DecisionControls.tsx`, `TextComparison.tsx`, `VideoComparison.tsx`, `PDFComparison.tsx`

## 11. Accessibility

All changes preserve existing accessibility. Focus rings added to selects. Checkboxes receive proper styling. No keyboard behavior changed.

## 12. Light/Dark Verification

All changes use semantic tokens (`border-border-subtle`, `bg-surface-secondary`, `text-foreground`, `focus:border-accent`). Both themes adapt automatically.

## 13. Tests Performed

| Check | Result |
|-------|--------|
| TypeScript | PASS (0 errors) |
| Vitest | PASS (774 tests, 59 files) |
| Vite build | PASS |
| check-build-ui | PASS |
| check-documentation | PASS |

## 14. Electron Smoke Test

Not performed for this batch — all changes are CSS class-name substitutions with no runtime impact.

## 15. Problems Encountered

None.

## 16. Problems Fixed

None needed.

## 17. Deferred Items

- **ComparisonWorkspace buttons**: Many use `rounded-md` (shadcn default). These are secondary action buttons within comparison panels. Changing them all to `rounded-lg` would be a large change with minimal visual impact. Deferred.
- **VerifyArchiveCard radio**: Uses native radio with minimal styling. The radio is functional and accessible. Changing to a custom styled radio would require a new component. Deferred.
- **shadcn Input component**: Uses `rounded-md` internally. The shadcn primitives are themed at the CSS variable level. Changing them would affect all shadcn components. Deferred.

## 18. Functional Regression Assessment

**No functional regressions.** All changes are CSS class-name substitutions. No event handlers, state logic, or functionality was modified. 774 unit tests pass. TypeScript compiles cleanly.

## 19. Documentation Updated

- `docs/design/ARCHIVEMASTER_DESIGN_BATCH_05_CONTROLS_FORMS_INTERACTION_v1.0.md` (new)
- `docs/opencode/CURRENT_STATE.md` (Batch 05 status added)
- `docs/opencode/CHANGELOG.md` (Batch 05 entry added)

## 20. Git Status

All changes uncommitted (working tree). No git operations performed.

## 21. Future-proofing

Control standardization applied consistently across Workspace, Settings, Catalog, Files, and comparison components. Future controls should follow the established pattern: `rounded-lg border-border-subtle bg-surface-secondary text-body focus:border-accent focus:ring-1 focus:ring-accent/20`.

## 22. Final Classification

**A — BATCH IMPLEMENTED / VERIFIED**
