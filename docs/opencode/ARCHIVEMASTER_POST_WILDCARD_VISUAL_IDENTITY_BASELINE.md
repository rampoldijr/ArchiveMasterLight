# ArchiveMaster — Certified Baseline
# Directive: AM-BASELINE-FREEZE-002

## Baseline Metadata
- **Version**: 2.5.0
- **Tag**: `v2.5.0-certified-post-wildcard-visual-identity`
- **Branch**: `main`
- **Parent Baseline**: `v2.5.0-certified-post-catalog-offline` (`a35c752b1ffdf7b1af6ef2c438ce86803a960651`)

---

## Previous Certified Baseline
- **Baseline Tag**: `v2.5.0-certified-post-catalog-offline`
- **Commit**: `a35c752b1ffdf7b1af6ef2c438ce86803a960651`

---

## Included Functional Scope
1. **Global Search Wildcard Search (`AM-GS-WILDCARD-SEARCH-001`)**:
   - Explorer / DIR style wildcard matching with `*` (zero or more characters) and `?` (exactly one character).
   - Safe Regex compilation without arbitrary regex injection (escapes special characters `.`, `+`, `(`, `)`, `[`, `]`, `{`, `}`, `^`, `$`, `|`, `\`).
   - Extensions: `*.jpg`, `*.jpeg`, `*.png`, `*.pdf`, `*.mp4`, `*.docx` (literal dot handling).
   - Prefixes & Suffixes: `photo*`, `sensor*`, `*final.pdf`, `*1.wav`.
   - Single-character wildcards: `IMG_????.jpg`, `audit_report_?.pdf`.
   - Folders and paths: `Photos/*`, `*/Photos/*`, `Travel/*/IMG*.jpg`.
   - Unicode & spaces: `Minha Foto*.jpg`, `São Paulo/*`.
   - Coexistence with Category Filters (Images, Videos, Audio, Documents, RAW, Other).
   - Full support across Scopes: Single Project, "All Files", and "Search All Projects".
   - Normal text search preservation when `*` and `?` are absent.
   - Preserves 150ms debounce and requires zero filesystem rescans.
   - Full offline metadata discoverability from local index caches.
2. **Project Visual Identity Enhancement (`PROJECT-VISUAL-IDENTITY-001`)**:
   - Custom Project Icon file upload (PNG, JPG, JPEG, SVG, ICO) with &le;100 KB guideline and 500 KB limit.
   - Automatic aspect ratio normalization via CSS `object-fit: contain` within 48x48 bounds.
   - Real-time image preview before saving; cancel leaves registry untouched.
   - Expanded Accent Color Palette across 7 families (28 curated colors).
   - Native system Color Picker integration.
   - Direct Color Specification in HEX (`#0A66ED`), RGB (`0–255`), and HSL (`0–360°`, `0–100%`) with two-way synchronization and validation.
   - Custom Color Favorites manager ("Save Current" and delete on hover).
   - Recent Colors tracking (up to 8 colors).
   - WCAG relative luminance calculation for high-contrast badge text (`#ffffff` vs `#0f172a`).
   - Multi-project isolation: changing one project's identity leaves all other projects untouched.
   - Atomic persistence exclusively in `project-registry.json`.

---

## Protected Systems (100% Intact & Untouched)
- `src/app/components/workspace/*` (100% preserved)
- `src/engine/*` (100% preserved)
- `plan.ts`, `archiveBuilder.ts`, `duplicateEngine.ts`, `cleanupEngine.ts` (100% preserved)
- Catalog Generator, Master Catalog, and physical Disc_X payloads (100% preserved)
- Physical Archive Immutability: SHA-256 before === after (`isImmutable === true`)

---

## Validation Results
- **TypeScript (`npm run typecheck`)**: **PASS** (0 errors)
- **Production Build (`npm run build`)**: **PASS** (1796 modules transformed cleanly)
- **Documentation Validator (`node scripts/check-documentation.cjs`)**: **ALL CHECKS PASSED**
- **Vitest Full Test Suite**: **PASS** (176 test files passed, 2373 tests passed)
- **Real Electron Runtime Validation (E2E)**: **19/19 PASS** ([suite-am-gs-wildcard-and-project-visual-identity.cjs](file:///c:/ronaldo-dev/ArchiveMaster/scripts/e2e/suite-am-gs-wildcard-and-project-visual-identity.cjs))
- **Physical Archive Integrity**: SHA-256 before === after (`isImmutable === true`)
- **Console / IPC Status**: 0 uncaught exceptions, 0 unhandled promise rejections, 0 IPC errors

---

## Known Coverage Limitations & Clarification
- **Direct Real Electron E2E Evidence**:
  - Global Search: All Files, `*.jpg`, `*.pdf`, `sensor*`, `*1.wav`, `audit_report_?.pdf`, `Photos/*`, Category filter coexistence, `São Paulo/*` Unicode/spaces, normal search preservation, clearing query, "Search All Projects".
  - Project Visual Identity: Opening modal, custom HEX entry, Add to Favorites, Apply Theme, Multi-Project isolation, Project Card icon & accent rendering, physical immutability check.
- **Unit & Integration Test Evidence**:
  - RGB / HSL conversion math, invalid color string error states, custom icon file format validation, and atomic JSON registry reload.
