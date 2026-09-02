# PRODUCT MEGA BATCH 43 — FILE ACTIONS + IGNORE LIST + SHARED COMMAND MODEL — v1.0

**Document:** ARCHIVEMASTER_PRODUCT_MEGA_BATCH_43_FILE_ACTIONS_IGNORE_LIST_COMMAND_MODEL.md
**Date:** 2026-08-31
**Baseline:** v2.3.0 / b496f13 / 14.10-R1 · Windows · Electron real (Electron 33.2.1, Node v24.18.0). Immediate validated baseline: MB42 — A.

## 1. Baseline
See above. MB43 is the File Actions / Ignore List / shared command-model step (master plan §11, §20; MB38 audit §12, §18).

## 2. Documentation read
Master plan (§11 File Actions, §20 shortcuts, §21 safety matrix, Quick Filters §Ignored items), MB38 audit (§12 MB43 contract, §17 result metadata, §18 shell:openPath), CURRENT_STATE, CHANGELOG, DESIGN_SYSTEM, MB39–MB42 docs.

## 3. Architecture investigated
`FindDuplicatesPage.tsx` (MB41 selection + MB42 presentation), `fileOperations.cjs` (move/copy/rename/delete authority), `main.cjs` IPC (`shell:openPath`, `files:rename`, `files:move/copy`, `settings:write`, `files:duplicates`), `preload.cjs`, `electron.d.ts`, `App.tsx` global keydown (Ctrl+O = Open Project), `duplicateEngine.cjs` `buildAnalysisFilter` (MB40 pre-hash filters), `settings.json` merge-safe contract (MB40), `e2eBridge.cjs` dialog stubs.

## 4. Problems found
- `shell:openPath` was a blind pass-through (MB38 flag) — no absolute/exists validation.
- File Actions was a disabled placeholder; no move/copy/rename/open/ignore commands.
- No Ignore List existed; "Ignored items" quick filter was disabled (MB42).
- `fileOperations.moveItems/copyItems` auto-renamed on collision (`file (2).ext`) — MB43 requires honest per-item CONFLICT with no overwrite and no auto-rename.
- `fileOperations.renameItem` did not reject `.`/`..` (directory escape) and had no explicit NOT_FOUND.
- Ctrl+O was captured globally by App.tsx for Open Project (MB38 collision).
- Playwright/real keyboards send `Ctrl+Shift+M` as key `'m'`+shift (not `'M'`) — shortcut mapping must be shift-aware.

## 5. Design decisions
- **Shared command model** (`fileActionCommands.ts`, pure): one typed definition list (id, label, shortcut, destructive, selectionRequirement) + one enabled-state computation + one keyboard matcher; the File Actions menu, context menu and page-level shortcuts call the same handlers. It is NOT a filesystem authority — it orchestrates the existing services.
- **Move/Copy to…** reuse `fileOperations.moveItems/copyItems` with a new additive `noOverwrite` option (default keeps existing auto-rename for catalog-era callers); new main-validated `fileActions.cjs` orchestrates them (DI-testable): absolute/existing/file sources, absolute/existing/directory destination, no move-into-self, per-item `SUCCESS/CONFLICT/FAILED/BLOCKED/NOT_FOUND`. New IPC `fileActions:moveTo` / `fileActions:copyTo`.
- **Ignore List** persisted inside the EXISTING `settings.json` (`ignoreList: string[]`), merge-safe (preserves every other key + `analysis` sub-object). Identity = normalized absolute path (case-insensitive dedupe; Windows). Main-only authority (`ignoreList.cjs` + `ignore:list` / `ignore:add` IPC). The engine applies it as the FIRST pre-hash check in `buildAnalysisFilter` (O(1) membership; empty list = no-op), injected by main in `files:duplicates` (renderer can never influence exclusion).
- **Remove Selection from Results**: renderer-only session state (`hiddenPaths`) excluded from presented rows; files stay on disk; nothing persisted (no settings/history/IPC).
- **Rename**: single-file only via the existing `files:rename` authority (`fileOperations.renameItem` hardened: reject `.`/`..`, absolute source, NOT_FOUND, CONFLICT). Multi-file rename deferred (documented). UI preserves the extension (Explorer-like stem editing).
- **Open**: both actions reuse the now-validated `shell:openPath` (`fileActions.validateOpenTarget`: absolute + exists, files AND directories allowed because existing callers open reports/logs/folders). Multiple selection opens only the first (sorted) target — avoids uncontrolled app/Explorer windows.
- **Shortcut scoping**: capture-phase page keydown listener owns Ctrl+O/Ctrl+Shift+O only while the Duplicate Analysis Results are displayed (page done + result). With a selection they open the file/folder; without one they are swallowed (Open Project never fires mid-results). Outside the results view Ctrl+O keeps its global Open Project meaning. Text-editing controls (input/textarea/select/contenteditable) never trigger File Actions; checkboxes/buttons do.
- **Keeper protection**: unchanged. Move Marked to Trash reuses the exact MB31/MB41 confirmation + `executeCleanup` pipeline; keepers are never candidates (UI + main/engine).

## 6. Command model
8 commands with the exact mandated labels/shortcuts: Move Marked to Trash (Ctrl+D, destructive, cleanable-only), Move Marked to… (Ctrl+M, destructive), Copy Marked to… (Ctrl+Shift+M), Remove Selection from Results (Ctrl+Del), Add Selection to Ignore List (Ctrl+Shift+Del), Open Selection with Default App (Ctrl+O), Open Folder of Selection / File (Ctrl+Shift+O), Rename Selection (F2, destructive, single-file).

## 7. File Actions menu
Replaces the placeholder. Enabled only with a selection; each command has its own enabled state (rename single-only; trash cleanable-only). All items come from `FILE_ACTION_DEFS`; clicking calls `fileActionHandlers[id]`. Closes on outside click / Escape.

## 8. Context menu
Right-click on any result row (table or thumbnails view) selects the row (if not already selected) and opens a menu built from the SAME command model, plus Compare when the target's group has ≥2 files.

## 9. Move/Copy
Main validation in `electron/fileActions.cjs` (`validateRequest`, `validateDestination`, `preflightSources`) → `fileOperations.moveItems/copyItems(…, { noOverwrite: true })`. Existing destination ⇒ per-item CONFLICT, original untouched, no auto-rename. Honest per-item results and summary; partial success never reported as total.

## 10. Ignore List
`electron/ignoreList.cjs`: `normalizePath` (absolute), `normalizeKey` (case-insensitive), `dedupe`, `loadList` (malformed-safe), `toLookup` (O(1) Set), `addEntries` (merge-safe, per-input added/skipped INVALID_PATH|ALREADY_IGNORED). IPC `ignore:list` / `ignore:add`. Future analyses: `files:duplicates` loads the list in main and sets `options.ignorePaths` → `buildAnalysisFilter` excludes them first (pre-hash). Restart-persistent. Never deletes/moves/copies files.

## 11. Remove Selection from Results
`hiddenPaths` session state; excluded from `presentRows`; selection cleared for those paths; no IPC/settings/history change; re-analysis restores them.

## 12. Ignored items quick filter
Enabled. `QuickFilter` gains `"ignored"`; `ResultFilters.ignoredPaths` (lowercased keys) drives `filterRows` — pure lookup over already-loaded rows, never re-analyse. Files not in the current results are naturally not invented.

## 13. Open default app / open folder
`api.openPath` → `shell:openPath` → `fileActions.validateOpenTarget` (absolute + exists) → `shell.openPath`. Open folder passes `path.dirname(first)`. Multiple selection → first (sorted) target only (documented).

## 14. Rename
Single file. F2 opens an inline dialog prefilled with the stem; extension preserved; `files:rename` validates (invalid chars, `.`/`..`, absolute source, NOT_FOUND, CONFLICT, no overwrite). On success the path is updated everywhere (result groups, selection, keeper map, hidden/ignore keys).

## 15. Button states
File Actions disabled with no selection. Per-command: rename single-only; trash cleanable-only; move/copy/open/remove/ignore any-selection. UI mirrors main validation (never contradicts it).

## 16. Security
No renderer fs/shell/PowerShell/Recycle Bin access. Selection is intent only — every execution re-validates in main. `shell:openPath` hardened. Rename traversal/overwrite/absolute blocked. Move/copy destination validated (absolute/existing/dir, not inside a source). Ignore List main-authoritative; renderer cannot inject ignore data into analysis. No new parallel file-mutation layer; delete/move/copy/rename/cleanup/recovery all go through the existing authorities.

## 17. Files changed
`electron/ignoreList.cjs` (new), `electron/fileActions.cjs` (new), `electron/fileOperations.cjs` (noOverwrite option; rename hardening), `electron/duplicateEngine.cjs` (ignorePaths pre-hash filter), `electron/main.cjs` (shell:openPath validation; `ignore:list`/`ignore:add`/`fileActions:moveTo`/`fileActions:copyTo`; files:duplicates ignore injection), `electron/preload.cjs`, `src/types/electron.d.ts`, `src/app/components/fileActionCommands.ts` (+test, new), `src/app/components/resultsPresentation.ts` (+ignored quick filter), `src/app/components/FindDuplicatesPage.tsx` (File Actions menu, context menu, shortcuts, move/copy/rename/open/ignore/remove flows), `src/app/components/findDuplicates.fileActions.regression.test.ts` (new), `electron/__tests__/ignoreList.test.cjs`, `electron/__tests__/fileActions.test.cjs`, `electron/__tests__/duplicateEngine.ignoreFilter.test.cjs` (new), `scripts/e2e/suite-m43-file-actions.cjs` (new), docs.

## 18. Unit tests
`fileActionCommands.test.ts` (23: definitions/labels/shortcuts/enabled/selection requirements, shift-aware matcher, editing-target guard), `resultsPresentation.test.ts` +1 (ignored quick filter), `electron/__tests__/ignoreList.test.cjs` (11: normalization/dedupe/load/add/merge-safe/restart/INVALID_PATH/empty), `electron/__tests__/fileActions.test.cjs` (23: destination/source validation, no-overwrite CONFLICT, honest per-item, rename planning, open validation, security surface), `electron/__tests__/duplicateEngine.ignoreFilter.test.cjs` (4: pre-hash exclusion, case-insensitive, no-op, no attribute read for ignored), `findDuplicates.fileActions.regression.test.ts` (13: source-lock). **Vitest 1093/62 PASS.**

## 19. E2E tests
`scripts/e2e/suite-m43-file-actions.cjs` — **37/37 PASS** on real Windows Electron (two sessions incl. restart): File Actions appears/disabled/enabled, menu labels+shortcuts, rename disabled multi, Remove Selection from Results (session-only, files stay, not persisted), Add to Ignore (settings persistence), Ignored items quick filter, Copy to… (originals intact), Move to… CONFLICT (no overwrite, dest untouched), Move to… success (source gone), Rename success/conflict/invalid (extension preserved), Open default app scoped Ctrl+O (NOT Open Project), Ctrl+O swallowed with no selection, Open containing folder, context menu + Compare, Move Marked to Trash via Ctrl+D (confirmation + pipeline), keeper survives trash, keeper-only selection disables trash, Delete Marked Files toolbar still works, restart persistence, future-analysis exclusion (ignored file excluded pre-hash), Geral 909→909.

## 20. Real Electron validation
All of the above executed against the real Windows Electron app with fixtures in `%TEMP%`; Recycle Bin used only by the two explicit trash tests; no personal files touched.

## 21. Filesystem verification
Fixture counts/contents verified before/after each move/copy/rename; `Geral` 909 before = 909 after (all suites); Recycle Bin received exactly b1.txt + d1.txt (the two intended candidates); keepers untouched; ignored file untouched.

## 22. Regression assessment
tsc 0, Vitest 1093/62, vite build, check-build-ui, check-documentation, `node -c` all PASS; MB25–MB42 E2E suites (m25, m26, m27, m28, m29, m30, m31, m32, m34, m35, m36, m37, m39, m40, m41, m42) all PASS with no FAIL entries; Geral preserved.

## 23. Remaining problems
None.

## 24. Known limitations
- Multi-file rename is deferred (single-file only; disabled state explained in the menu).
- Open default-app / containing-folder open only the first (sorted) selected file — avoids opening hundreds of app/Explorer windows without explicit intent.
- Ignore List identity is path-based: moving/renaming a file invalidates its ignore entry (consistent with the project's path-based selection/cleanup/recovery identity; documented in ignoreList.cjs).
- A file already excluded by the Ignore List at analysis time is not in the loaded results, so the "Ignored items" quick filter shows it as 0 rows (the page never invents files not in the current results).
- Hard-links quick filter remains a documented capability gap (no trustworthy hard-link detection).
- `shell:openPath` validation is absolute+exists (files and directories); it is not scoped to "result paths only" because existing callers open logs/reports/folders through the same IPC — documented in main.cjs.

## 25. Deferred items
Multi-file rename; hard-link detection; remove-from-ignore UI (additive; the persisted list is currently append-only via File Actions); a dedicated ignore-management page.

## 26. Definition of Done verification
File Actions ✓ · shared command model ✓ (toolbar + context menu + shortcuts) · Move Marked to Trash preserved ✓ · Move Marked to… ✓ · Copy Marked to… ✓ · Remove Selection from Results ✓ · Ignore List ✓ · Ignore persistence ✓ · Ignored items quick filter ✓ · Open default app ✓ · Open containing folder ✓ · Rename single file ✓ · shortcut scoping ✓ · shell:openPath validation ✓ · keeper protection ✓ · no-overwrite ✓ · honest errors ✓ · unit tests PASS · security tests PASS · E2E real Windows PASS · regression PASS · Geral invariant PASS · documentation updated ✓.

## 27. Final classification
**A — FULLY VALIDATED** — the File Actions layer, persistent Ignore List and shared command model were implemented additively over the existing authorities and physically verified on the real Windows Electron app: no new file-mutation layer, no renderer fs/shell access, no bypass of cleanup/recovery, keeper protection intact, no overwrite, honest per-item results, shortcut scoping resolved, restart persistence proven, future analyses exclude ignored files cheaply (pre-hash), Geral 909→909, no regressions.