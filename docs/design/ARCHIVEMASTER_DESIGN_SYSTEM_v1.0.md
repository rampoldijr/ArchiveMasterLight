# ARCHIVEMASTER — DESIGN SYSTEM v1.0

**Document:** ARCHIVEMASTER_DESIGN_SYSTEM_v1.0.md
**Status:** DESIGN FOUNDATION (visual architecture only)
**Phase:** 02 — Design Foundation
**Baseline:** v2.3.0 · implementation 14.10-R1
**Related:** `ARCHIVEMASTER_UI_AUDIT_v1.0.md` (preceding discovery)

> This document defines the reusable visual foundation introduced in Phase 02. It is presentation-only. It never touches archive engines, scanning, build, duplicate/thumbnail/WIC, verification, reconciliation, build history, project schema, IPC, filesystem, or security. Pages are NOT redesigned yet.

## 1. Objective

Provide a centralized, theme-aware, accessible visual foundation — design tokens + a consolidated set of presentation-only primitives — so future page redesigns and re-theming happen at the token/component layer, never inside functional code.

## 2. Principles

- **Presentation-only:** components accept props and render; no business logic, no IPC, no fs, no engines.
- **Token-first:** no raw semantic colour scales in future code; use semantic tokens.
- **Reuse over duplication:** the shadcn/Radix primitives already present are the canonical implementations; the Design System consolidates and extends them.
- **Theme-agnostic:** light and dark share the same token names.
- **Accessible:** focus-visible, aria-labels, icon+label status, reduced-motion.
- **Windows/Fluent, calm, low visual noise:** no decorative gradients/glassmorphism/card-storms.

## 3. Architecture

```
Tokens            src/styles/tokens.css        (semantic CSS vars + @theme mapping)
   ↓
Primitives        src/app/components/ui/       (shadcn/Radix — canonical)
   ↓               src/app/components/ui/design/ (consolidated API + composites)
Composites        Section, StatusBadge, SearchBox, IconButton, ProgressBar, Spinner
   ↓
Page patterns     (future phase — page shell, command bars, section grids)
   ↓
Screens           (future phase — Workspace, Files, Catalog, Reports, History, Settings)
```

## 4. Tokens

Defined in `src/styles/tokens.css`, mapped to Tailwind utilities via `@theme`/`@theme inline`.

**Color (surface / text / accent):**
`surface`, `surface-secondary`, `surface-tertiary`, `surface-hover`; `border-subtle`, `border-strong`; `foreground-muted`, `foreground-subtle`, `foreground-disabled`; `accent`, `accent-hover`, `accent-pressed`, `accent-subtle`.

**Semantic status:**
`success`, `warning`, `error`, `info`, `in-progress` + `-subtle` variants.

**Interaction:**
`hover-overlay`, `pressed-overlay`, `selected-overlay`, `disabled-overlay`, `focus-ring`.

**Typography (semantic scale):** `display`, `page-title`, `section-title`, `subsection-title`, `body`, `body-secondary`, `label`, `caption`, `metadata` — exposed as `text-*` utilities (e.g. `text-body`, `text-caption`). Font families remain Inter (UI) + JetBrains Mono (mono); Segoe UI Variable is the recommended Windows-native replacement when the redesign lands.

**Spacing:** Tailwind's built-in 4px scale (`p-1`=4 … `p-8`=32) is the canonical spacing scale; `--spacing-page-margin` (24px) and `--content-max-width` (980px) are provided for future page patterns.

**Control sizes:** `--control-height-sm/md/lg` = 28/32/36px.

**Radius:** existing `--radius-sm/md/lg/xl`; `rounded-full` for pills. No decorative rounding.

**Elevation:** `shadow-elevation-1/2/3` (subtle, hierarchy-only).

**Motion:** `--duration-fast/normal/slow`, `--ease-standard`; reduced-motion handled globally.

## 5. Typography

Use semantic tokens, not arbitrary `text-[Npx]`. 9–11px micro-text (flagged in the audit) must be avoided in new UI; minimum comfortable size is `caption` (12px).

## 6. Spacing

4/8/12/16/20/24/32 via Tailwind scale. Avoid one-off values; use the scale + `gap-*`/`space-*` utilities.

## 7. Colours

- Surfaces and text: `surface*` / `foreground*` / `border*` tokens.
- Accent: `accent*` (the existing primary blue).
- Status: `success`/`warning`/`error`/`info`/`in-progress` only — **never** raw `emerald-*`, `red-*`, `amber-*`, `blue-*`, `yellow-*` for functional state.

## 8. Semantic states

`SUCCESS`, `WARNING`, `ERROR`, `INFO`, `NEUTRAL`, `IN_PROGRESS`. Each state = icon + label + subtle background + optional border (see `StatusBadge`). Never colour-only.

## 9. Control sizes

`sm` 28px · `md` 32px · `lg` 36px. Applied uniformly across Button/Input/Select/Checkbox/Radio/Toggle.

## 10. Themes

Light (`:root`) and Dark (`.dark`) values share token names. Re-theming = changing variable values, never structure. Current app default remains dark; the Settings theme switch is unchanged.

## 11. Primitives

Public surface: `import { ... } from "@/app/components/ui/design"`.

| Primitive | Source | Notes |
|---|---|---|
| `Button` | wrapper over shadcn `button` | variants `primary/secondary/outline/ghost/danger`; sizes `sm/md/lg/icon` |
| `IconButton` | composite | requires `aria-label`; optional `tooltip` |
| `Input` | shadcn `input` | |
| `SearchBox` | composite | search icon + optional clear |
| `Checkbox` | shadcn `checkbox` | |
| `Radio` (`RadioGroup`/`RadioItem`) | shadcn `radio-group` | |
| `Toggle` | shadcn `switch` (re-exported as `Toggle`) | |
| `Select` (+ Trigger/Value/Content/Item) | shadcn `select` | |
| `Badge` | composite | neutral/strong/outline chip |
| `StatusBadge` | composite | semantic status + icon |
| `ProgressBar` | composite | determinate/indeterminate + status colour |
| `Tooltip` (+ Provider/Trigger/Content) | shadcn `tooltip` | |
| `Card` (+ Header/Title/Description/Content/Footer) | shadcn `card` | |
| `Section` / `SectionHeader` | composite | title + description + actions |
| `Divider` | shadcn `separator` (re-exported) | |
| `Spinner` | composite | accessible loading indicator |
| `Label` | shadcn `label` | |

## 12. Component usage

```tsx
import { Button, StatusBadge, Section, ProgressBar } from "@/app/components/ui/design";

<Section title="Profile" description="Choose a capacity." actions={<Button variant="secondary">Reset</Button>}>
  <StatusBadge status="success" label="Healthy" />
  <ProgressBar value={64} status="info" />
</Section>
```

Components are dumb: logic stays in page handlers; pass props only.

## 13. Accessibility

- Every interactive primitive has `focus-visible:ring-2 ring-focus-ring`.
- Icon-only controls must use `IconButton` (aria-label/tooltip) or equivalent.
- Status uses icon+label (`StatusBadge`); colour is reinforcement, not the only signal.
- `Spinner` uses `role="status"`; `ProgressBar` uses `role="progressbar"` + `aria-valuenow`.
- `prefers-reduced-motion` is honoured globally (tokens.css).

## 14. Naming conventions

- Semantic token names describe ROLE, not value (`--color-error`, never `--color-red-500`).
- Primitives: `PascalCase`, one component per file under `ui/design/`.
- `cn()` from `ui/utils` for class merging; never hand-rolled string concat for conditional classes.

## 15. Prohibited patterns

- Raw semantic colour scales (`emerald-*`, `red-*`, `amber-*`, `blue-*`, `yellow-*`) for functional state.
- Arbitrary `text-[9px]`/`text-[10px]` micro-text.
- Business logic, IPC, fs, engine, schema imports inside any `ui/design` component.
- Creating a parallel implementation of an existing shadcn/Radix primitive.
- Decorative gradients, glassmorphism, floating-card layouts.

## 16. Extension rules

1. Is there a token? use it; else add ONE semantic token.
2. Is there a primitive? use it; else extend the closest one; else add a presentation-only composite.
3. Does it break Light/Dark? both must keep legible contrast.
4. Does it affect accessibility? keep focus/aria/status-icon rules.
5. Does it duplicate an existing solution? consolidate instead.
6. Does it change functionality? **STOP** — separate visual change from functional change.

## 17. Migration strategy

Phase 02 (this) = tokens + primitives only. Phases 03+ migrate pages incrementally (per the UI audit priority A→B→C), swapping raw patterns for primitives/tokens one screen at a time, with `check-build-ui` + `tsc` + targeted tests each step; the full `npm run test:baseline` gate runs before any release/freeze.

## 18. Future redesign strategy

Redesign = re-skin via tokens/primitives/composites; page code (handlers, state, IPC) stays intact. New themes and Windows/Fluent evolution are value-only changes to `tokens.css` + optional primitive refinements.

---

**Files (foundation):** `src/styles/tokens.css` (new), `src/styles/index.css` (import added), `src/app/components/ui/design/*` (Button, Badge, StatusBadge, IconButton, SearchBox, ProgressBar, Spinner, Section, index.ts).
