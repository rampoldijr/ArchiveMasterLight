# PRODUCT MEGA BATCH 40 — ANALYSIS OPTIONS + FILE TYPES — v1.0

**Document:** ARCHIVEMASTER_PRODUCT_MEGA_BATCH_40_ANALYSIS_OPTIONS_FILE_TYPES.md
**Date:** 2026-08-30
**Baseline:** v2.3.0 / b496f13 / 14.10-R1 · Windows · Electron real (Electron 33.2.1, Node v24.18.0). Immediate validated baseline: MB39 — A.

## 1. Baseline
See above. MB40 is the second implementation batch (Analysis options + File Types) over the MB39 Folders-to-Analyse foundation.

## 2. Documentation read
Master plan, MB38 UI architecture audit (§9 MB40 contract), CURRENT_STATE, CHANGELOG, BASELINE, DESIGN_SYSTEM.

## 3. Architecture investigated
`duplicateEngine.cjs` (`analyzeDuplicates`/`analyzeImageSimilarity` scan loops, `passesSizeFilter`, cache), `extensions.cjs` + `src/engine/extensions.ts` (`normalizeExtension`), `main.cjs` (`files:duplicates`, `settings:read/write`), `fileMetadata.cjs`/`nativeThumbnail.cjs` (PowerShell subprocess precedent), `FindDuplicatesPage.tsx` options UI, settings contract tests.

## 4. Root causes / problems
Only `recursive`/`minSize`/`maxSize` existed. No date, attribute (read-only/hidden/system), or file-type scoping; no Windows-attribute reader; custom extensions were per-project only (not analysis settings).

## 5. Design decisions
Additive, engine-side, pre-hash filters (cheap-first, attributes last, one PowerShell call per directory, fail-open); a new main-only `electron/attributes.cjs`; a renderer options UI reusing Design System controls + `extensions.normalizeExtension`; custom extensions persisted in `settings.json` (merge-safe); defaults preserve prior behavior (ignore flags default OFF).

## 6. Analysis options implementation
- Include subfolders: existing `opts.recursive` semantics (true → recursive; false → top-level) unchanged.
- File size range: `minSize`/`maxSize` in bytes; `toBytes(value, unit)` deterministic; min inclusive, max inclusive, 0 = unlimited; renderer validates min>max.
- Date filter: Any date default (no filter); otherwise `startDate`/`endDate` (YYYY-MM-DD) inclusive on file **mtime** with local day boundaries; only-start, only-end, start+end supported; invalid dates ignored (no crash); start>end blocked in the UI and yields an empty intersection in the engine (documented).
- Ignore: zero-byte (size===0), read-only, hidden, system — all default OFF to preserve MB39 behavior.

## 7. Attribute architecture
`renderer → preload → main (engine) → attributes.cjs → PowerShell → Windows`. `readDirectoryAttributes(dir)` returns a path-keyed `{ readOnly, hidden, system }` map for every file child in one `Get-ChildItem -Force -File` call (env-injected path, no injection risk). Failures fail-open (return `{}`) — a read error never hides legitimate files. The System filter uses the REAL Windows attribute (no path/extension heuristics). Single-file `getAttributes` for targeted checks. Injectable `run` for unit tests.

## 8. Date filter semantics
Inclusive on mtime; `startDate` = local start-of-day, `endDate` = local end-of-day; `Any date` disables. Invalid string dates are ignored.

## 9. Size filter semantics
min inclusive (`size >= min`), max inclusive (`size <= max`), `maxSize === 0` = unlimited — identical to the pre-existing `passesSizeFilter`; unit conversion is exact (no rounding beyond integer bytes).

## 10. File Types architecture
All Files = no extension filter. Custom Extensions = engine filters by `path.extname` against the canonical no-dot lowercase set built via `normalizeExtension` (case/dot tolerant, deduped). The renderer chip list is the union of known extensions (`allExtensions`) + custom-added; UI validation (letters/digits/-/_, ≤20 chars, no separators/wildcards/paths) in `customExtensions.ts`.

## 11. Custom extension persistence
Stored under `analysis.{fileTypesMode, customExtensions}` in `settings.json` via the existing `settings:write` (main now deep-merges the `analysis` sub-object; `ARCHIVEMASTER_SETTINGS_PATH` overrides the file for E2E isolation). Survives close/reopen; backward compatible (missing key → defaults).

## 12. Security
No renderer fs/PowerShell/shell; attributes only via the main-process helper; custom extensions are data (validated, cannot inject paths/wildcards/commands); `files:duplicates` still rejects non-absolute roots; cleanup/recovery/keeper/SHA-256 untouched.

## 13. Performance
Cheap filters (extension, size, zero-byte, date) run before hashing; attribute read is one PowerShell call per scanned directory and only when an attribute filter is on; filtered files never reach the hash cache (proven: `hashOperations === 0` when all files filtered).

## 14. Unit tests
- `attributes.test.cjs` **6/6**: directory parse, fail-open on error, malformed lines, single-file, single-file fail-open, main-only contract.
- `duplicateEngine` MB40 describe **22** (engine total 62): subfolders on/off; min/max inclusive; unlimited; zero-byte; read-only/system/hidden (injected attrs); attribute read failure fail-open; dates any/start/end/start+end/invalid/start>end; all/custom; normalization; dedupe; invalid extensions ignored; no-hashing; backward compatibility.
- `customExtensions.test.ts` **7/7**: normalization, reject invalid, dedupe, add/remove, `toBytes` determinism.
- `findDuplicates.options.regression.test.ts` **6**: options UI present, no renderer fs/PowerShell/shell, settings persistence usage, shared extensions module, attributes main-only.
- Vitest **996/59 PASS**.

## 15. E2E tests
`suite-m40-analysis-options.cjs` — **19/19 PASS** on real Electron: options UI rendered; engine filter matrix via production IPC (zero-byte, hidden, read-only, system, custom .txt/.jpg, min/max inclusive, no-hashing); **real Windows attributes** (Hidden/Read-only/System set on %TEMP% fixtures via PowerShell → correctly excluded when ignored → restored to Normal after); UI baseline; custom-extension added in the UI, used in an analysis (Files analysed = 1), persisted to settings.json, and present after close/reopen; no crash; Geral 909→909.

## 16. Real Windows validation
Hidden, Read-only and System attributes were applied to controlled %TEMP% fixture files and read back through the real `attributes.cjs` → PowerShell → Windows chain; each was excluded when its ignore checkbox/filter was on and included otherwise; attributes were cleared (restored to Normal) afterwards. No real user file was modified.

## 17. Regression
tsc 0 · Vitest 996/59 · vite build · check-build-ui · check-documentation · `node -c` all PASS. MB25–MB39 E2E suites all PASS (executed): m25, m26, m27, m28, m29, m30, m31, m32, m34, m35, m36, m37, m39.

## 18. Files changed
`electron/attributes.cjs` (new), `electron/duplicateEngine.cjs`, `electron/main.cjs`, `src/app/components/FindDuplicatesPage.tsx`, `src/app/components/customExtensions.ts` (new), `src/app/components/customExtensions.test.ts` (new), `src/app/components/findDuplicates.options.regression.test.ts` (new), `electron/__tests__/attributes.test.cjs` (new), `electron/__tests__/duplicateEngine.test.cjs`, `scripts/e2e/suite-m40-analysis-options.cjs` (new), docs.

## 19. Remaining limitations
- System attribute filter requires the Windows System attribute (set on fixtures needed elevation on some systems; E2E documented the set attempt).
- Date filter uses mtime (documented); a created-date source is not offered.
- Custom-extension selection is the persisted state (deselected custom extensions are removed from the persisted list).

## 20. Deferred items
MB41+ (results toolbar/selection, quick filters, file actions); optional drive free-space/labels; created-date filter source.

## 21. Final classification
**A — FULLY VALIDATED** — Analysis Options (subfolders, size range with units, date filter, zero-byte/read-only/system/hidden via the REAL Windows attributes, All Files / Custom Extensions with settings persistence) were implemented additively and physically verified on the real Windows Electron app, including real Windows attribute filtering on fixtures and close/reopen persistence; filtered files are never hashed; defaults reproduce prior behavior; engine/cleanup/recovery untouched; Geral 909→909; no regressions.