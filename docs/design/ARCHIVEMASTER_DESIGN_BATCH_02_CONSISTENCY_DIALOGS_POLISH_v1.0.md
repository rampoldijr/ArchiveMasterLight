# ARCHIVEMASTER — DESIGN BATCH 02 — CONSISTENCY, DIALOGS & POLISH v1.0

**Document:** ARCHIVEMASTER_DESIGN_BATCH_02_CONSISTENCY_DIALOGS_POLISH_v1.0.md
**Status:** DESIGN IMPLEMENTATION (visual only)
**Baseline:** v2.3.0 · implementation 14.10-R1
**Preceding:** Design Foundation v1.0 · Phases 03–06 · Batch 01

## 1. Baseline

- Version: 2.3.0
- Implementation baseline: 14.10-R1
- Release commit: b496f13
- All prior design phases and Batch 01 preserved

## 2. Design Authorities

Design Foundation v1.0, Phases 03–06, Batch 01, `ARCHIVEMASTER_DESIGN_SYSTEM_v1.0.md`, `ARCHIVEMASTER_UI_AUDIT_v1.0.md`.

## 3. Areas Audited

- All dialogs (Permission, All Discs, Project Properties, Custom Extensions, Confirm/Alert, Existing Project Prompt)
- File menu and Recent submenu
- Toasts/notifications (none active)
- Legacy status colors across all components
- Micro-typography across all components
- Settings page
- Icon-only controls
- Interaction states
- Surfaces and borders
- Empty/loading/success/warning states

## 4. Areas Changed

| Area | Change |
|------|--------|
| Permission Dialog | `bg-card`→`bg-surface`, `border-border`→`border-border-subtle`, `text-emerald-400`→`text-success`, `bg-primary/10`→`bg-accent-subtle`, `bg-primary`→`bg-accent` |
| All Discs Dialog | `bg-card`→`bg-surface`, `border-border`→`border-border-subtle`, `bg-secondary/30`→`bg-surface-secondary`, `text-muted-foreground`→`text-foreground-muted` |
| Project Properties | `bg-card`→`bg-surface`, `border-border`→`border-border-subtle`, `text-muted-foreground`→`text-foreground-muted`, button tokens |
| Custom Extensions | `bg-card`→`bg-surface`, `border-border`→`border-border-subtle`, `bg-secondary`→`bg-surface-secondary`, `text-[10px]`/`text-[11px]`→`text-caption`, `text-primary`→`text-accent`, `hover:text-red-400`→`hover:text-error` |
| Existing Project Prompt | Portuguese→English translation, `bg-card`→`bg-surface`, button tokens to design system |
| File Menu | `bg-popover`→`bg-surface`, `text-muted-foreground`→`text-foreground-muted`, `hover:bg-accent`→`hover:bg-surface-hover`, `text-[11px]`→`text-caption` |
| Settings Page | All CSS migrated to design tokens: `bg-secondary`→`bg-surface-secondary`, `border-border`→`border-border-subtle`, `text-muted-foreground`→`text-foreground-muted`, `text-[11px]`→`text-caption`, `bg-primary`→`bg-accent`, focus rings updated |
| ImageComparison | `text-emerald-400`→`text-success`, `text-amber-400`→`text-warning`, `text-[10px]`/`text-[11px]`→`text-caption`, surfaces/borders tokens |
| TextComparison | `text-emerald-400`→`text-success`, `text-amber-400`→`text-warning`, `text-red-400`→`text-error`, `bg-*-500/10`→`bg-*-subtle`, micro-text→`text-caption` |
| VideoComparison | `text-emerald-400`→`text-success`, `text-amber-400`→`text-warning`, micro-text→`text-caption`, surfaces/borders tokens |
| PDFComparison | `text-red-400`→`text-error`, `text-emerald-400`→`text-success`, `text-amber-400`→`text-warning`, micro-text→`text-caption` |
| comparisonShared.tsx | `text-blue-400`→`text-info`, `text-red-400`→`text-error`, `text-emerald-400`→`text-success`, `text-yellow-400`/`text-amber-400`→`text-warning`, `text-zinc-400`→`text-foreground-muted` |
| LocalIntelligencePanel | `text-emerald-400`→`text-success`, `text-amber-400`→`text-warning`, micro-text→`text-caption`, `text-muted-foreground`→`text-foreground-muted` |
| FilesPage | `text-amber-400`→`text-warning`, `text-blue-400`→`text-info`, `text-red-400`→`text-error`, `text-yellow-400`→`text-warning`, `text-emerald-400`→`text-success`, `text-zinc-400`→`text-foreground-muted` |

## 5. Design-system Components Reused

Button, IconButton, StatusBadge, Section, SectionHeader, PageHeader, Field, OptionCard, MetricTile, SearchBox, ProgressBar, Spinner, Dialog, AlertDialog

## 6. New Components Created

None

## 7. Dialog Changes

All 6 dialogs migrated to design token surfaces (`bg-surface`, `border-border-subtle`):
- Permission Dialog: token surfaces + `text-success` checkmarks + `bg-accent` button
- All Discs: token surfaces + `bg-surface-secondary` disc rows
- Project Properties: token surfaces + token buttons
- Custom Extensions: token surfaces + `text-caption` typography + `text-accent` selected chips + `text-error` clear all
- Confirm/Alert: AlertDialog uses existing shadcn defaults (unchanged)
- Existing Project Prompt: translated to English + token surfaces + `bg-accent` primary button

## 8. File Menu Changes

- Surface: `bg-popover`→`bg-surface`
- Text: `text-muted-foreground`→`text-foreground-muted`
- Hover: `hover:bg-accent`→`hover:bg-surface-hover`
- Keyboard shortcuts: `text-[11px]`→`text-caption`
- Separators: `border-border`→`border-border-subtle`

## 9. Toast/Notification Changes

No active toast/notification system found. The sonner Toaster wrapper exists but `toast()` is not called anywhere. No changes needed.

## 10. Typography Changes

Migrated micro-text across 8 component files:
- `text-[9px]`→`text-caption`
- `text-[10px]`→`text-caption`
- `text-[11px]`→`text-caption`

Preserved professional desktop density. Technical metadata uses `text-caption font-mono` consistently.

## 11. Status-token Changes

Migrated hardcoded status colors to semantic tokens across 10 files:
- `text-emerald-400`→`text-success`
- `text-red-400`→`text-error`
- `text-amber-400`→`text-warning`
- `text-yellow-400`→`text-warning`
- `text-blue-400`→`text-info`
- `text-zinc-400`→`text-foreground-muted`
- `bg-emerald-500/10`→`bg-success-subtle`
- `bg-amber-500/10`→`bg-warning-subtle`
- `bg-red-500/10`→`bg-error-subtle`
- `border-emerald-500/20`→`border-success/20`

## 12. Interaction/Accessibility Changes

- Focus rings updated to `focus:border-accent focus:ring-1 focus:ring-accent/20` in Settings and dialogs
- Keyboard shortcuts in menus preserved
- All aria-labels preserved
- Tooltips preserved

## 13. Light/Dark Verification

All changes use shared semantic tokens (`--success`, `--warning`, `--error`, `--info`, `--accent`, `--surface`, `--surface-secondary`, `--border-subtle`, `--foreground-muted`). Both themes adapt automatically.

## 14. Future-proofing

- All dialog surfaces now use the same token pattern
- All status colors use semantic tokens — future theme changes propagate automatically
- Typography uses the design system scale (`text-caption`, `text-body`, `text-body-secondary`)
- No duplicate styling systems introduced

## 15. Files Changed

- `src/app/App.tsx` (dialogs, File menu, Settings, Existing Project Prompt)
- `src/app/components/ImageComparison.tsx`
- `src/app/components/TextComparison.tsx`
- `src/app/components/VideoComparison.tsx`
- `src/app/components/PDFComparison.tsx`
- `src/app/components/comparisonShared.tsx`
- `src/app/components/FilesPage.tsx`
- `src/app/localIntelligence/LocalIntelligencePanel.tsx`

## 16. Files Intentionally Untouched

- `electron/*.cjs` (all backend modules)
- `electron/preload.cjs`
- `src/engine/*`
- `src/app/projectSchema.ts`
- `src/types/electron.d.ts`
- `src/styles/tokens.css`
- `src/app/components/ui/design/*`
- `src/app/components/CatalogViewer.tsx`
- `src/app/components/ComparisonWorkspace.tsx`
- `src/app/components/DecisionControls.tsx`
- `src/app/components/BuildHistoryDashboard.tsx`
- `src/app/components/VerifyArchiveCard.tsx`

## 17. Test Fixture Used

No filesystem fixtures required. All changes are CSS class-name and token substitutions.

## 18. Tests Performed

| Check | Result |
|-------|--------|
| TypeScript | PASS (0 errors) |
| Vitest | PASS (774 tests, 59 files) |
| Vite build | PASS |
| check-build-ui | PASS |
| check-documentation | PASS |

## 19. Problems Encountered

None.

## 20. Problems Fixed

None needed — all changes applied cleanly.

## 21. Deferred Items

- **FileTypeIcon and ProfileIcon colors**: These use category-specific colors (blue for images, purple for video, etc.) that are intentionally semantic for file-type differentiation, not status. Migrating them to status tokens would destroy useful visual differentiation. Left as-is.
- **Toast system**: No active toast calls found. If toasts are added in the future, they should use the design token system from the start.

## 22. Functional Regression Assessment

**No functional regressions.** All changes are CSS class-name and design token substitutions within JSX. No business logic, IPC, schema, security, engine, or data structure was modified. 774 unit tests pass. TypeScript compiles cleanly.

## 23. Documentation Updated

- `docs/design/ARCHIVEMASTER_DESIGN_BATCH_02_CONSISTENCY_DIALOGS_POLISH_v1.0.md` (new)
- `docs/opencode/CURRENT_STATE.md` (Batch 02 status added)
- `docs/opencode/CHANGELOG.md` (Batch 02 entry added)

## 24. Git Status

All changes uncommitted (working tree). No git operations performed.

## 25. Final Classification

**A — BATCH IMPLEMENTED / VERIFIED**
