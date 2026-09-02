# ARCHIVEMASTER — DESIGN BATCH 04 — USER EXPERIENCE & INFORMATION HIERARCHY v1.0

**Document:** ARCHIVEMASTER_DESIGN_BATCH_04_UX_INFORMATION_HIERARCHY_v1.0.md
**Status:** DESIGN IMPLEMENTATION (presentation/UX text only)
**Baseline:** v2.3.0 · implementation 14.10-R1
**Preceding:** Foundation v1.0 · Phases 03–06 · Batches 01–03

## 1. Baseline

- Version: 2.3.0
- Implementation baseline: 14.10-R1
- Release commit: b496f13
- All prior design phases and batches preserved

## 2. Design Authorities

Design Foundation v1.0, Phases 03–06, Batches 01–03, `ARCHIVEMASTER_DESIGN_SYSTEM_v1.0.md`.

## 3. Documentation Read

All canonical documentation and design phase/batch documents read and verified.

## 4. UX Problems Identified

| # | Problem | Severity | Location |
|---|---------|----------|----------|
| 1 | Portuguese string "Teste Realizado" in 3 placeholders | High | BuildHistory, VerifyArchive, CatalogViewer |
| 2 | "Parallel Copy Threads" too technical | Medium | Settings |
| 3 | "SHA-256 integrity check after writing" too technical | Medium | Rules |
| 4 | "Include EXIF in Catalog" uses internal term | Medium | Rules |
| 5 | "File system ctime/mtime" too technical | Medium | Date Source |
| 6 | "Camera metadata" could be simpler | Low | Date Source |
| 7 | Safety Margin hint too abstract | Low | Configuration |
| 8 | "Visual similar" grammar error | Low | Reports |
| 9 | "HEIC WIC" unexplained abbreviation | Medium | CatalogViewer |
| 10 | "Thumbnail ≠ Original" uses symbol | Medium | CatalogViewer |
| 11 | "Missing artifacts" vague | Medium | VerifyArchive |
| 12 | "Count mismatch vs build report" unwieldy | Medium | VerifyArchive |
| 13 | "(X at checkpoint)" too technical | Low | BuildHistory |
| 14 | Search suggestions use unexplained syntax | Medium | Search |
| 15 | "Desktop APIs are not available" too technical | Low | Error message |

## 5. Terminology Decisions

| Concept | Before | After | Rationale |
|---------|--------|-------|-----------|
| Parallel copies | "Parallel Copy Threads" | "Parallel File Copies" | User understands "copies" not "threads" |
| Hash algorithm hint | "application integrity standard (fixed)" | "used for file verification (cannot be changed)" | Explains purpose + constraint |
| EXIF rule | "Include EXIF in Catalog" | "Include Camera Info in Catalog" | "Camera Info" is universally understood |
| EXIF hint | "Show camera metadata in HTML catalog" | "Show camera details in the HTML catalog" | Simpler language |
| Verify rule hint | "SHA-256 integrity check after writing" | "Check file integrity after writing" | Removes technical jargon |
| Safety margin hint | "Reserved headroom as a percentage..." | "How much space to reserve on each disc as a safety buffer." | Task-oriented language |
| Creation date hint | "File system ctime" | "When the file was created" | User understands "when" |
| Modified date hint | "File system mtime" | "When the file was last changed" | User understands "when" |
| EXIF hint | "Camera metadata" | "Photo camera info" | Simpler |
| Portuguese refs | "Teste Realizado" | Removed / replaced with generic examples | Not understandable to non-Portuguese users |
| HEIC badge | "HEIC WIC" | "HEIC Support" | Explains what it is |
| Thumbnail note | "Thumbnail ≠ Original" | "Thumbnail preview only" | Clearer without symbol |
| Verification finding | "Missing artifacts" | "Missing support files (catalogs, labels)" | Explains what artifacts are |
| Verification finding | "Count mismatch vs build report" | "File count differs from build report" | Clearer phrasing |
| Checkpoint note | "at checkpoint" | "copied before interruption" | User understands "interruption" |
| Search suggestions | "ext:pdf", "disc:DISC_002" | ".pdf", "DISC_001" | Intuitive without syntax |
| Desktop error | "Desktop APIs are not available" | "Desktop features are not available" | Non-technical |
| Duplicate grammar | "Visual similar" | "Visually similar" | Grammar fix |
| Verify description | Long technical paragraph | Condensed 2-sentence version | Easier to scan |

## 6. Workspace Changes

- Safety Margin hint improved to task-oriented language
- Date Source hints changed from technical to user-friendly
- Rules section: EXIF→Camera Info, SHA-256→integrity check
- Placeholders changed from hardcoded paths to "Browse or type a folder path"

## 7. Settings Changes

- "Parallel Copy Threads" → "Parallel File Copies"
- Hint improved to explain what it controls
- Hash algorithm hint explains purpose and constraint

## 8. Reports/Verify Changes

- Verify description condensed and clarified
- Finding labels improved ("Missing artifacts"→"Missing support files")
- "Visual similar"→"Visually similar" grammar fix

## 9. Catalog/History Changes

- Portuguese placeholder references removed
- "HEIC WIC"→"HEIC Support"
- "Thumbnail ≠ Original"→"Thumbnail preview only"
- "(X at checkpoint)"→"copied before interruption"

## 10. Search Changes

- Quick search suggestions changed from syntax-based to intuitive

## 11. Empty/Loading/Success/Error States

- Desktop API error message simplified
- No archive plan message simplified
- Empty states remain clear and action-oriented

## 12. Accessibility

All changes are text-only. No accessibility regressions. Labels remain clear and descriptive.

## 13. Light/Dark Review

All changes are text content changes. No theme-specific implications.

## 14. Future-proofing

Terminology decisions documented. Consistent user-facing language established across all screens.

## 15. Files Changed

- `src/app/App.tsx` (Workspace, Settings, Search, error messages)
- `src/app/components/CatalogViewer.tsx` (placeholder, badges, status text)
- `src/app/components/VerifyArchiveCard.tsx` (placeholder, description, finding labels)
- `src/app/components/BuildHistoryDashboard.tsx` (empty state, checkpoint note)

## 16. Files Intentionally Untouched

All `electron/*.cjs`, `preload.cjs`, `src/engine/*`, `projectSchema.ts`, `electron.d.ts`, `tokens.css`, `ui/design/*`, `FilesPage.tsx`, `ComparisonWorkspace.tsx`, `DecisionControls.tsx`, `ImageComparison.tsx`, `TextComparison.tsx`, `VideoComparison.tsx`, `PDFComparison.tsx`

## 17. Tests Performed

| Check | Result |
|-------|--------|
| TypeScript | PASS (0 errors) |
| Vitest | PASS (774 tests, 59 files) |
| Vite build | PASS |
| check-build-ui | PASS |
| check-documentation | PASS |

## 18. Problems Encountered

None.

## 19. Problems Fixed

None needed — all changes applied cleanly.

## 20. Deferred Items

- **Build step names** ("Extract EXIF", "Organize Files", etc.): These are internal step names used in the progress bar. Changing them would require modifying the BUILD_STEPS array which is referenced by the build engine. Documented as deferred.
- **"Catalog Viewer" nav label**: Could be shortened to "Catalog" for consistency with other nav items. Minor, deferred.
- **Detailed verification finding labels**: Some remain technical ("Missing DISC folders", "No DISC folders"). These are accurate and understandable in context. Deferred for future refinement.

## 21. Functional Regression Assessment

**No functional regressions.** All changes are user-facing text string substitutions. No business logic, IPC, schema, security, engine, or data structure was modified. 774 unit tests pass. TypeScript compiles cleanly.

## 22. Documentation Updated

- `docs/design/ARCHIVEMASTER_DESIGN_BATCH_04_UX_INFORMATION_HIERARCHY_v1.0.md` (new)
- `docs/opencode/CURRENT_STATE.md` (Batch 04 status added)
- `docs/opencode/CHANGELOG.md` (Batch 04 entry added)

## 23. Git Status

All changes uncommitted (working tree). No git operations performed.

## 24. Final Classification

**A — BATCH IMPLEMENTED / VERIFIED**
