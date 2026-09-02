# ARCHIVEMASTER — DESIGN PHASE 04 — WORKSPACE REDESIGN v1.0

**Document:** ARCHIVEMASTER_DESIGN_PHASE_04_WORKSPACE_v1.0.md
**Status:** DESIGN IMPLEMENTATION (visual only)
**Baseline:** v2.3.0 · implementation 14.10-R1
**Preceding:** Design Foundation v1.0 · Phase 03 Shell + Navigation

## Objective

Visually and ergonomically restructure the Workspace page into a clear, guided, Fluent-inspired configuration→scan→plan→build hierarchy — without changing any functionality.

## Baseline

14.10-R1 frozen. Every Workspace control, handler, state, and IPC call preserved.

## Documentation consulted

`BASELINE_14.10-R1.md`, `CURRENT_STATE.md`, `SYSTEM_INDEX.md`, `PROJECT_MEMORY.md`, `CHANGELOG.md`, `DEVELOPMENT_RULES.md`, `TECNICAL.md`, `architecture.md`, `FILES_ARCHITECTURE.md`, `COMPARISON_ARCHITECTURE.md`, `ARCHIVEMASTER_UI_AUDIT_v1.0.md`, `ARCHIVEMASTER_DESIGN_SYSTEM_v1.0.md`, `ARCHIVEMASTER_DESIGN_PHASE_03_SHELL_v1.0.md`.

## Existing Workspace structure

One long `max-w-[760px]` column of `SectionCard`/`SectionTitle` cards: Project · Archive Profile · Safety Margin–Thumbnail · Organize By · File Types · Date Source · Rules · Scan · Archive Plan · SAVE PROJECT · BUILD ARCHIVE · Current Operation · Log Viewer.

## Existing functional inventory (all preserved)

Project name · source folders (add/remove/browse) · destination · scan-status line · archive profile (8 cards + custom size/unit) · safety margin · capacity/effective · thumbnails (checkbox + quality) · organize-by (7 modes) · file types (all/custom + configure extensions) · date source (3 + priority order) · rules (6 toggles) · scan/cancel · plan metrics + duplicate-skip + disc list + all-discs dialog · save project · build/stop · current operation (step/disc/ETA/count/percent/steps/pause/resume/save/cancel/paused banner) · logs (autoscroll/clear/export).

## Problems identified (from audit + this phase)

Dense single scroll with no hierarchy; raw status colours; micro-labels (9–11px); every control hand-rolled; primary action not visually distinct; logs dominate.

## New information hierarchy

PageHeader → 9 grouped Sections:

1. **Source & Destination** (name, source folders, destination, scan status)
2. **Archive Configuration** (profile, custom size, safety margin)
3. **Thumbnails & Capacity** (capacity/effective + dedicated thumbnails sub-section — 14.9-R0 invariant retained)
4. **File Organization** (organize by, file types, date source)
5. **Rules**
6. **Scan** (with one-line explanation)
7. **Archive Plan** (conditional; metrics + disc list + all-discs dialog)
8. **Build Archive** (SAVE PROJECT secondary + BUILD ARCHIVE primary, prominent)
9. **Current Operation** (conditional)
10. **Logs** (collapsible `<details>`, no longer dominates)

Not a wizard: single scroll page, guided hierarchy only.

## Visual decisions

| Decision | Reason |
|---|---|
| `Section`/`SectionHeader`/`PageHeader` primitives | canonical PageHeader → Section pattern for future pages |
| `OptionCard` for profile/organize/file-types/date-source/rules | consolidates 5 duplicated selectable-card patterns |
| `Field` (label + control + hint) | consistent form rows |
| `MetricTile` for plan stats | consistent stat presentation |
| `Button` variants (primary/secondary/outline/ghost/danger) | action hierarchy; BUILD ARCHIVE = primary lg |
| Semantic status tokens (success/warning/error/in-progress) | no raw emerald/red/amber/blue/yellow for status |
| Logs in `<details>` | supporting, not dominant; no new state |
| Native `<select>` for unit (3 options) | lighter than Radix Select for inline pickers (documented) |

## Component usage

Reused: `PageHeader`, `Section`, `Button`, `OptionCard`, `Field`, `MetricTile`, `Input`, existing `FolderInput`, `ProfileIcon`, `Spinner`, `Dialog`. Native checkbox/select retained where a card is the control or a tiny picker suffices.

## Reusable patterns introduced

`OptionCard`, `Field`, `MetricTile` (in `ui/design/`). Workspace is now the canonical example of PageHeader → Section → SectionHeader → Field/OptionCard.

## Typography decisions

Design tokens only (`text-body`, `text-caption`, `text-label`, `text-metadata`, `text-page-title`); removed arbitrary 9–11px micro-labels from Workspace.

## Spacing decisions

Tailwind 4px scale + Section padding; page gutters `px-6`, max width 860px.

## Status decisions

Building pulse = `in-progress`; complete = `success`; duplicates/paused = `warning`; errors = `error`; never colour-only (icons/text/state accompany).

## Accessibility

`aria-pressed` on OptionCard; `aria-current` (nav, unchanged); `role="status"` scan; labels on all inputs; focus-visible rings; collapsible logs with focusable summary; status = icon + text.

## Light/Dark

Same structure/tokens; Section boundaries, selected OptionCard, disabled, path text, and status verified against both palettes (values only differ).

## Functional preservation

No change to Scan/Plan/Build/Save/Save As/resume/checkpoint/verify/duplicates/catalog/history/settings/security/IPC/schema/engines. All handlers and state variables unchanged; only the JSX presentation was restructured.

## Files changed

- `src/app/App.tsx` — WorkspacePage JSX restructured; removed 4 now-unused local helpers (`MajorSectionTitle`, `ActionButton`, `Radio`, `Checkbox`); `logLevelColor` switched to semantic tokens; added `ui/design` import.
- `src/app/components/ui/design/` — added `OptionCard.tsx`, `Field.tsx`, `MetricTile.tsx` (+ exports in `index.ts`).
- Docs: this file + minimal canonical updates.

## Files intentionally untouched

`FilesPage`, `CatalogViewer`, `ComparisonWorkspace`, `VerifyArchiveCard`, `BuildHistoryDashboard`, `SearchPage`, `ReportsPage`, `SettingsPage`, all `electron/**`, `preload`, `main.cjs`, `projectSchema`, `types`, engines, IPC, security, filesystem.

## Tests

`tsc --noEmit` 0 · `eslint .` 0 (1 pre-existing warning) · `vite build` PASS · `check-build-ui` PASS (all 23 invariants incl. `data-thumbnails-section`, FilesPage-not-fn-call, dark-not-hardcoded) · `check-documentation` PASS · real-Electron Workspace smoke PASS (sections render, scan→plan on a 2-file disposable fixture, BUILD ARCHIVE + SAVE PROJECT appear, logs collapsible). Full A–E suites not run (visual phase; no functional change).

## Known limitations

`FolderInput` remains an App-local helper (used by Workspace + Settings; extraction deferred). Native `<select>`/`<input>` retained where lightest. Rules still use technical terminology (explanation copy is a later content pass). Sidebar/menu unchanged from Phase 03.

## Future extension strategy

Other pages adopt PageHeader + Section + OptionCard/Field when redesigned; Workspace is the reference implementation.

---

**FINAL STATUS: WORKSPACE REDESIGNED — NO FUNCTIONAL CHANGES**
