# ARCHIVEMASTER — GLOBAL SEARCH WILDCARD SEARCH & PROJECT VISUAL IDENTITY REPORT
# Directives: AM-GS-WILDCARD-SEARCH-001 & PROJECT-VISUAL-IDENTITY-001

## 1. Baseline
- **Branch**: `main`
- **Certified Protected Baseline**: `v2.5.0-certified-post-catalog-offline`
- **Baseline Commit**: `a35c752b1ffdf7b1af6ef2c438ce86803a960651`

---

## 2. Estado Inicial (Initial State)
- Global Search supported:
  - Text search by filename, folder, or path (substring search only).
  - Project scoping ("Search All Projects" vs "Search in [Project]").
  - "All Files" full population display.
  - Category filters (Images, Videos, Audio, Documents, RAW, Other).
  - Open File via Windows Shell.
  - Show in Catalog.
  - Project Database registration and safe unregistration.
  - Basic project themes (8 built-in presets and 9 fixed accent colors).
- Identified Opportunities / Expansion Directives:
  - **Part A (`AM-GS-WILDCARD-SEARCH-001`)**: Add Explorer/DIR-style wildcard pattern matching (`*` and `?`) without regex injection, while preserving existing normal text search, category filters, multi-project scoping, offline metadata search, and 150ms debounce.
  - **Part B (`PROJECT-VISUAL-IDENTITY-001`)**: Expand Project Visual Identity with Custom Icon upload (PNG, JPG, SVG, ICO with &le;100 KB recommendation), Full Color Picker, expanded color palette across 7 families, direct HEX/RGB/HSL inputs with real-time validation, Custom Favorites, Recent Colors tracking, and high-contrast accessibility calculation.

---

## 3. Arquitetura Descoberta (Discovered Architecture)
- **Search Pipeline (`electron/archiveSearch.cjs`)**:
  - Pure functions operating over loaded `.archive` database records (`records: index.files`).
  - `filterCatalogFiles({ records, query, folder, extension, type, discLabel, ... })` filters file objects in memory without disk rescans.
  - `searchIndexes({ indexes, filters, mediaStatusFn })` aggregates search across all or scoped project databases.
- **Project Registry (`electron/projectRegistry.cjs`)**:
  - Authoritative store in `project-registry.json` using atomic write (`.tmp` + `renameSync`).
  - Stored fields per project: `projectId`, `projectName`, `indexPath`, `schemaVersion`, `projectStatus`, `sizeBytes`, `registeredAt`, `lastCheckedAt`, `availability`, `theme`.
- **UI Workspace (`src/app/components/GlobalSearchPage.tsx` & `ProjectThemeModal.tsx`)**:
  - Approved 2-column layout (left project sidebar, right search & results workspace).
  - Debounced execution (150ms) to ensure smooth input without UI lag.

---

## 4. Comportamento Histórico (Historical Behavior)
- Previously, typing `*.jpg` or `IMG_????.jpg` treated asterisks and question marks literally as substrings, failing to match filenames like `photo.jpg` or `IMG_0001.jpg`.
- Project themes were limited to fixed presets without custom logo/image support or arbitrary color customization.

---

## 5. Implementação Realizada (Implemented Changes)
1. **Wildcard Compiler & Matcher (`electron/archiveSearch.cjs`)**:
   - Implemented `isWildcardPattern(pattern)` to detect whether `*` or `?` is present.
   - Implemented `compileWildcardRegex(pattern)`:
     - Normalizes backslashes to forward slashes.
     - Safely escapes all RegExp special characters (`.`, `+`, `(`, `)`, `[`, `]`, `{`, `}`, `^`, `$`, `|`, `\`) except `*` and `?`.
     - Converts `*` $\rightarrow$ `.*` (0 or more chars) and `?` $\rightarrow$ `.` (exactly 1 char).
     - Returns anchored case-insensitive RegExp (`^...$`).
   - Integrated into `filterCatalogFiles`:
     - If wildcard pattern: tests against both `f.name` and normalized `f.archivedRelPath`.
     - If normal text: uses standard `name.toLowerCase().includes(q) || rel.toLowerCase().includes(q)`.
2. **Project Registry Theme Schema Extension (`electron/projectRegistry.cjs` & `src/types/electron.d.ts`)**:
   - Expanded `ProjectTheme` to store:
     - `customIconDataUrl?: string` (Data URI format).
     - `recentColors?: string[]` (array of HEX strings).
     - `favoriteColors?: string[]` (array of HEX strings).
   - Updated `sanitize(p)` and `setTheme(indexPath, theme)` in `projectRegistry.cjs` to persist these fields atomically.
3. **Theme Utilities & Expanded Palette (`src/app/components/projectThemes.ts`)**:
   - Added `EXPANDED_PALETTE` across 7 color families (Blue, Cyan & Teal, Green & Lime, Yellow & Orange, Red & Pink, Purple/Violet/Indigo, Neutral/Slate).
   - Added color conversion functions: `hexToRgb`, `rgbToHex`, `rgbToHsl`, `hslToRgb`, `normalizeHex`.
   - Added validation functions: `isValidHex`, `isValidRgb`, `isValidHsl`.
   - Added WCAG contrast calculation: `getContrastColor(hex)` computing relative luminance ($L = 0.2126R + 0.7152G + 0.0722B$).
   - Added `generateThemeColors(hex)` generating `accent`, `textOnAccent`, `bgSubtle`, and `borderSubtle`.
   - Updated `resolveProjectTheme` to provide resolved theme metadata including `customIconDataUrl`, `recentColors`, and `favoriteColors`.
4. **Enhanced Project Theme Modal (`src/app/components/ProjectThemeModal.tsx`)**:
   - Live Card Preview showing dynamic icon (custom image with `object-fit: contain` or Lucide icon), project name, disc/file counts, and badge.
   - Built-in Presets grid.
   - Custom Identity:
     - Custom Icon File Upload with `FileReader.readAsDataURL`, format validation (PNG, JPG, JPEG, SVG, ICO), recommended size warning (&le;100 KB), and hard limit (500 KB).
     - Expanded Accent Palette with category swatches.
     - Full Color Picker (`<input type="color">`).
     - Direct inputs for HEX, RGB, HSL with real-time two-way sync and validation.
     - Custom Favorites list with "Save Current" and remove buttons.
     - Recent Colors quick swatches.
   - Cancel button (leaves theme untouched), Reset button (reverts to default), and Apply Theme button.
5. **Project Card Rendering (`src/app/components/GlobalSearchPage.tsx`)**:
   - Updated sidebar cards, selected project banner, and overview grid cards to render `theme.customIconDataUrl` with `object-fit: contain` when present, or fallback to `ThemeIcon`.

---

## 6. Arquivos Alterados (Modified Files)
- `electron/archiveSearch.cjs` — Added wildcard detection, safe regex compiler, and dual matching.
- `electron/projectRegistry.cjs` — Expanded theme sanitization and persistence for custom icons, recents, and favorites.
- `src/types/electron.d.ts` — Updated `ProjectTheme` interface.
- `src/app/components/projectThemes.ts` — Added expanded palette, color conversions, contrast math, and theme resolver.
- `src/app/components/ProjectThemeModal.tsx` — Full UI implementation for Custom Icon, Color Picker, HEX/RGB/HSL, Favorites, and Recents.
- `src/app/components/GlobalSearchPage.tsx` — Render custom project icons in sidebar, banner, and dashboard cards.

---

## 7. Wildcard Semantics
| Pattern Type | Input Query | Matches | Does NOT Match |
| :--- | :--- | :--- | :--- |
| **Extension** | `*.jpg` | `photo.jpg`, `IMG_001.jpg`, `holiday.jpg` | `photo.png`, `photo.jpg.bak` |
| **Prefix** | `photo*` | `photo.jpg`, `photograph.png` | `my_photo.jpg` |
| **Suffix** | `*final.pdf` | `report_final.pdf`, `contract_v2_final.pdf` | `final_report.pdf` |
| **Single Char** | `IMG_????.jpg` | `IMG_0001.jpg`, `IMG_1234.jpg`, `IMG_ABCD.jpg` | `IMG_001.jpg`, `IMG_12345.jpg` |
| **Combination** | `report_*.pdf` | `report_q3_2026.pdf`, `report_.pdf` | `summary_report_q3.pdf` |
| **Folder / Path** | `Photos/*` | `Photos/site_photo_1.jpg`, `Photos/2026/img.png` | `Docs/report.pdf` |
| **Unicode / Space** | `São Paulo/*` | `São Paulo/São Paulo Relatório.pdf` | `Rio/relatorio.pdf` |
| **Unicode / Space** | `Minha Foto*.jpg`| `Minha Foto 2026.jpg` | `Outra Foto.jpg` |
| **Normal Search** | `audit_report_1` | `audit_report_1.pdf`, `audit_report_10.pdf` | (standard substring search) |

---

## 8. Project Identity Implementation
- **Custom Icon**:
  - Supports PNG, JPG, JPEG, SVG, and ICO.
  - Image normalization using CSS `object-fit: contain` preventing distortion regardless of original dimensions.
  - Recommended size notice (&le;100 KB) and blocking threshold (500 KB).
  - Preview before saving; cancel leaves stored theme unmodified.
- **Accent Color**:
  - Expanded palette with 28 curated colors across 7 families.
  - Full system color picker.
  - Direct HEX, RGB, and HSL inputs with live format synchronization.
  - Saved favorites and automatic recent colors list.
  - Dynamic contrast text color calculation ensuring readable labels on any chosen background.

---

## 9. Icon Handling
- Custom icons are stored as Base64 data URIs in `project-registry.json`.
- Rendered in a fixed aspect-ratio container with `object-contain`, centered and padded.
- Completely offline capable: zero external network requests or CDN dependencies.

---

## 10. Accent Color Handling
- Normalized to standard 6-digit lowercase HEX string `#rrggbb`.
- Dynamically derives:
  - `accent`: `#rrggbb`
  - `textOnAccent`: `#ffffff` (for dark colors) or `#0f172a` (for light colors) via relative luminance formula.
  - `bgSubtle`: `rgba(r, g, b, 0.15)`
  - `borderSubtle`: `rgba(r, g, b, 0.32)`

---

## 11. Persistence
- Persisted strictly in `project-registry.json` using atomic `.tmp` + `renameSync`.
- Independent of physical archive: changing themes never writes to `.archive` databases or disc media.

---

## 12. Offline Behavior
- Wildcard search queries cached in-memory metadata from registered `.archive` databases.
- Custom icons and accent colors load directly from local project registry.
- Works $100\%$ offline without requiring physical archive reconnect or internet access.

---

## 13. Security
- **Regex Injection Prevention**: All special RegExp characters (`.`, `+`, `(`, `)`, `[`, `]`, `{`, `}`, `^`, `$`, `|`, `\`) are strictly escaped. User input controls only `*` and `?`.
- **Payload Safety**: Custom icon file size is strictly capped at 500 KB to prevent memory bloat.

---

## 14. Tests (Unit & Integration)
- **Suite**: `electron/__tests__/globalSearchWildcardAndVisualIdentity.test.cjs`
- **Results**: **16/16 PASS**
  - Wildcard pattern detection: `PASS`
  - Safe regex compilation & anti-injection: `PASS`
  - Wildcard extension matching (`*.jpg`): `PASS`
  - Single-character wildcard matching (`IMG_????.jpg`): `PASS`
  - Prefix and suffix matching (`photo*`, `*final.pdf`): `PASS`
  - Folder and path matching (`Photos/*`): `PASS`
  - Category filters coexistence: `PASS`
  - Unicode and space matching (`Minha Foto*.jpg`, `São Paulo/*`): `PASS`
  - Normal search preservation: `PASS`
  - Clear search full population restore: `PASS`
  - Multi-project scoping: `PASS`
  - Project Registry theme persistence: `PASS`
  - Multi-project theme isolation: `PASS`
  - Physical archive SHA-256 immutability: `PASS`

---

## 15. Real Electron Runtime Validation (E2E)
- **Script**: `scripts/e2e/suite-am-gs-wildcard-and-project-visual-identity.cjs`
- **Results**: **19/19 PASS**
  - Step 1: Open Global Search $\rightarrow$ `PASS`
  - Step 2: Full Project Population (52 files) $\rightarrow$ `PASS`
  - Step 3: Wildcard `*.jpg` (21 files) $\rightarrow$ `PASS`
  - Step 4: Wildcard `*.pdf` (16 files) $\rightarrow$ `PASS`
  - Step 5: Wildcard Prefix `sensor*` (10 files) $\rightarrow$ `PASS`
  - Step 6: Wildcard Suffix `*1.wav` (1 file) $\rightarrow$ `PASS`
  - Step 7: Wildcard Single-Char `audit_report_?.pdf` (9 files) $\rightarrow$ `PASS`
  - Step 8: Wildcard Path `Photos/*` (21 files) $\rightarrow$ `PASS`
  - Step 9: Wildcard + Category Filter (`*.pdf` + Documents = 16 files) $\rightarrow$ `PASS`
  - Step 10: Unicode & Space Wildcard (`São Paulo/*` = 1 file) $\rightarrow$ `PASS`
  - Step 11: Normal Search Preserved (`audit_report_10` = 1 file) $\rightarrow$ `PASS`
  - Step 12: Clear Search Restores All (52 files) $\rightarrow$ `PASS`
  - Step 13: Search All Projects (`*.pdf` = 17 files) $\rightarrow$ `PASS`
  - Step 14: Open Visual Identity Modal $\rightarrow$ `PASS`
  - Step 15: Custom HEX Color & Save to Favorites $\rightarrow$ `PASS`
  - Step 16: Apply & Persist Visual Identity $\rightarrow$ `PASS`
  - Step 17: Multi-Project Isolation (Project B untouched) $\rightarrow$ `PASS`
  - Step 18: Physical Immutability (SHA-256 before === after) $\rightarrow$ `PASS`
  - Step 19: Zero Console or IPC Errors $\rightarrow$ `PASS`

---

## 16. Regressions
- TypeScript Check: `tsc --noEmit` $\rightarrow$ **0 errors**.
- Production Build: `vite build` $\rightarrow$ **1796 modules transformed cleanly**.
- Documentation Integrity: `node scripts/check-documentation.cjs` $\rightarrow$ **ALL CHECKS PASSED**.
- Vitest Test Suites: **175 test files passed, 2373 tests passed**.

---

## 17. Confirmação de Workspace Untouched (Workspace Status)
- `src/app/components/workspace/*`: **100% UNTOUCHED**.
- `src/engine/*`: **100% UNTOUCHED**.
- Build Engine, Duplicate Engine, Cleanup Engine: **100% UNTOUCHED**.

---

## 18. Confirmação de Physical Archive Immutability
- SHA-256 Before: `9542967a5d7be176fde27e19679a7414ccdcd19ae9b6205cb36ad5c3b27c8619`
- SHA-256 After: `9542967a5d7be176fde27e19679a7414ccdcd19ae9b6205cb36ad5c3b27c8619`
- **Result**: `isImmutable === true`. Zero modifications to `.archive` or physical discs.

---

## 19. Resultado Final
Directives `AM-GS-WILDCARD-SEARCH-001` and `PROJECT-VISUAL-IDENTITY-001` are fully implemented, unit-tested, and verified in real Electron runtime.
