# ARCHIVEMASTER — DESIGN PHASE 03 — APPLICATION SHELL + NAVIGATION v1.0

**Document:** ARCHIVEMASTER_DESIGN_PHASE_03_SHELL_v1.0.md
**Status:** DESIGN IMPLEMENTATION (visual only)
**Baseline:** v2.3.0 · implementation 14.10-R1
**Preceding:** `ARCHIVEMASTER_UI_AUDIT_v1.0.md` (Phase 01), `ARCHIVEMASTER_DESIGN_SYSTEM_v1.0.md` (Phase 02)

## 1. Objective

Visually evolve the application shell (top bar, navigation, content frame) toward a calm Windows/Fluent desktop shell, establishing the container that future page redesigns will inherit — with zero functional change.

## 2. Baseline

14.10-R1 frozen. All navigation destinations, the File menu (+ Recent submenu), status readout, and page mounting behaviour are preserved exactly. Navigation continues to use local `activePage` state (no router migration).

## 3. Current shell analysis

- Single top bar (`h-10`, `#0D0D10`): brand + version · File menu (hand-rolled dropdown w/ outside-click) · right-aligned status (build %, project name).
- Sidebar (`w-[200px]`, `#0F0F12`): 7 nav buttons (icon 14 + label), active = `bg-primary/12 text-primary`.
- Main: `flex-1 overflow-y-auto`; each page manages its own max-width/margins.
- Functional mechanisms: `activePage` state + `setActivePage`, `menuRef` outside-click, `handleFileMenuAction`, `openRecentProject`.

## 4. Design decisions

| Decision | Reason | Impact | Future |
|---|---|---|---|
| Opaque Fluent-inspired surfaces (no Acrylic/blur) | Electron does not guarantee native material rendering | stable, predictable | material can be added later without nav changes |
| Semantic tokens only (no raw status colours in shell) | Phase 02 governance | consistency + light/dark correctness | — |
| Nav grouping (visual sections) preserved order | improves "where am I" hierarchy without changing semantics | grouping is presentational only | sections can be relabelled/reordered freely |
| Keep hand-rolled File menu (restyle only) | avoids changing a working dropdown + outside-click | lower risk | swap to a primitives-based menu later if desired |
| `PageHeader` created but NOT applied to pages | pages are redesigned in later phases | no page churn | pages adopt it during their redesign |
| No global content padding | pages already set their own margins; double-padding risk | no layout regressions | normalize per-page in later phases |

## 5. Navigation decisions

- Width 220px; icons 16px; labels `text-sm` (14px), always visible.
- Active state = left accent indicator bar + `bg-sidebar-accent` + `text-accent` icon + `font-medium` + `aria-current="page"` (not colour-only).
- Inactive = `text-foreground-muted`, hover `bg-surface-hover`.
- `focus-visible:ring-2 ring-focus-ring` on every item.
- Groups: **Workspace** · **Browse** (Files, Catalog Viewer, Search) · **Review** (Reports, Build History) · **System** (Settings). Order unchanged.

## 6. Header decisions

- `h-12`, `bg-surface`, bottom `border-border`.
- Brand: accent-subtle app icon tile + "ArchiveMaster" (`text-sm` semibold) + version as `text-metadata`.
- File menu trigger restyled (height 32, borderless neutral with hover/active + focus ring); menu/submenu panels use `shadow-elevation-2`, `bg-popover`, `rounded-lg`.
- Status readout: `text-in-progress` (building) / `text-success` (complete) / `text-foreground-subtle` (project name).

## 7. Content-container decisions

Main remains `flex-1 overflow-y-auto bg-background`; scrollbar behaviour untouched. No new outer padding (deferred to page phases). Page frames will adopt `--spacing-page-margin`/`--content-max-width` tokens when pages are redesigned.

## 8. Component architecture

- Reused: `src/styles/tokens.css` (tokens), shadcn/Radix + `ui/design` primitives.
- Added: `PageHeader` primitive (`ui/design/PageHeader.tsx`, exported) for future pages.
- Shell JSX edited in place in `App.tsx` (visual-only); nav data refactored to a grouped `navGroups` array (same destinations/order).

## 9. Tokens reused

`bg-surface`, `bg-surface-secondary`, `bg-surface-hover`, `bg-accent-subtle`, `bg-sidebar`, `bg-sidebar-accent`, `border-sidebar-border`, `border-border`, `border-border-strong`, `text-foreground`, `text-foreground-muted`, `text-foreground-subtle`, `text-accent`, `text-in-progress`, `text-success`, `text-metadata`, `text-sm`, `shadow-elevation-2`, `ring-focus-ring`.

## 10. Accessibility

`aria-label="Main"` on nav, `aria-current="page"` active marker, focus-visible rings, icon `aria-hidden`, labels always visible, icon+text status (pulse dot + text), status not colour-only.

## 11. Light / Dark

Both themes share the same structure and token names; active/hover/focus contrast verified against light (`#F9FAFB` sidebar) and dark (`#0F0F12` sidebar) values. Only variable values differ.

## 12. Functional safety

No change to: navigation state mechanism, File menu handlers, Recent submenu, status computation, page components, IPC, preload, main process, schema, engines, security, filesystem. Verified by `tsc`, `eslint`, `vite build`, `check-build-ui`, `check-documentation`, and a real-Electron shell smoke (all 7 destinations mount, File menu lists all actions, active marker present).

## 13. Files changed

- Modified: `src/app/App.tsx` (shell JSX only — top bar, nav grouping, sidebar, status).
- Added: `src/app/components/ui/design/PageHeader.tsx` + export in `ui/design/index.ts`.
- Docs: this file; `CURRENT_STATE`, `CHANGELOG`, `SYSTEM_INDEX`, `PROJECT_MEMORY` updated minimally.

## 14. Deferred visual issues (future phases, recorded not fixed)

Per-page micro-text and raw status colours; page-specific max-widths/margins; Workspace density; Reports icon-only open affordance; Search operator placeholder mismatch (functional); existing-project prompt PT/EN mix (functional/i18n); Quick View toolbar crowding; Comparison decision explainability.

## 15. Future extension strategy

Pages adopt `PageHeader` + `Section`/primitives in later phases; shell remains a thin container over `activePage`. Re-theming = token value changes only.

## 16. Validation

`tsc --noEmit` 0 errors · `eslint .` 0 errors (1 pre-existing warning) · `vite build` PASS · `check-build-ui` PASS (all shell invariants) · `check-documentation` PASS · real-Electron shell smoke PASS (nav/page/menu). Token utilities confirmed present in built CSS.

## 17. Known limitations

Shell restyle is dark-first (app default); light values defined but not separately E2E-toggled. `PageHeader` is provided but not yet consumed by pages (by design). Sidebar not collapsible (no existing collapse mechanism to style).

---

**FINAL STATUS: SHELL + NAVIGATION IMPLEMENTED — NO FUNCTIONAL CHANGES**
