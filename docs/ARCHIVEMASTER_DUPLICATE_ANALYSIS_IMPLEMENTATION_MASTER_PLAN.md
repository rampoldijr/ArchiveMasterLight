# ARCHIVEMASTER --- DUPLICATE ANALYSIS UX & FILE ACTIONS

## IMPLEMENTATION MASTER PLAN --- POST MB37

**Status:** Implementation-ready plan\
**Baseline:** v2.3.0 / `b496f13` / 14.10-R1\
**Platform:** Windows / Electron real\
**Validated baseline:** MB37 --- A --- FULLY VALIDATED\
**Primary scope:** Find Duplicates / Duplicate Analysis Results\
**Related scope:** Comparison Workspace\
**Reference:** User-provided Duplicate Cleaner Pro screenshot + existing
ArchiveMaster Design System

------------------------------------------------------------------------

## 1. Purpose

This document defines the controlled implementation plan for the next
evolution of ArchiveMaster's Duplicate Analysis workflow.

The goal is to improve the Find Duplicates experience toward a
professional Windows Explorer-style workflow while preserving the
safety, security, filesystem, IPC, audit, recovery and regression
guarantees validated through MB25--MB37.

Scope:

1.  This PC / Devices and Drives source selection.
2.  Add folders preservation.
3.  Expanded analysis options.
4.  File Types with persistent custom extensions.
5.  Duplicate Analysis Results toolbar.
6.  Quick Filters.
7.  View / Filters / Sort / Group / Compare organization.
8.  Unified File Actions and context menu.
9.  Double-click → default Windows application.
10. Comparison Workspace zoom from 1% in 5% increments.
11. Explicit Recycle Bin confirmation.
12. Integration with existing cleanup and recovery architecture.

**This is not a duplicate-engine rewrite.**

------------------------------------------------------------------------

## 2. Non-negotiable architecture rules

### 2.1 Preserve validated services

Do not replace or bypass:

-   `duplicateEngine.cjs`
-   `cleanupPreview.ts`
-   `duplicateCleanup.cjs`
-   `recycleBin.cjs`
-   `cleanupHistory.cjs`
-   `recoveryService.cjs`
-   `recoveryFacade.cjs`
-   existing main/preload IPC security boundaries
-   existing `fileOperations.deleteItems`
-   SHA-256 verification
-   keeper protection
-   Windows Recycle Bin execution
-   append-only recovery events
-   Recovery History
-   ArchiveMaster Design System

The new UX is an additive presentation/orchestration layer.

### 2.2 Selection is not permission

`Select possible duplicates` only selects files already classified by
the existing result model. It never authorizes deletion.

Destructive execution must remain:

``` text
Selection
  ↓
Cleanup Preview / validation
  ↓
Explicit confirmation
  ↓
duplicateCleanup
  ↓
Windows Recycle Bin
  ↓
Cleanup History
  ↓
Recovery History
```

### 2.3 No renderer filesystem access

Renderer:

``` text
UI intent
  ↓
preload
  ↓
main validation
  ↓
trusted service
  ↓
filesystem
```

Never expose arbitrary `fs`, PowerShell, shell or Recycle Bin access to
the renderer.

### 2.4 No silent weakening

Existing semantics remain authoritative:

-   Compare still requires two selected files.
-   Comparison Workspace remains the existing comparison implementation.
-   Keeper protection remains mandatory.
-   Exact duplicates retain SHA-256 safety.
-   Near/Possible remain safety-restricted.
-   Recycle Bin remains the destructive destination.
-   Recovery remains independently validated.

------------------------------------------------------------------------

# 3. Validated baseline after MB37

MB37 established:

-   production recovery IPC
-   confirmation-gated Restore
-   Recovery History
-   multi-select Restore
-   per-file validation
-   no-overwrite restore
-   keeper protection
-   SHA-256 verification
-   Recycle Bin identity capture
-   persistent Cleanup History
-   append-only Recovery Events
-   honest partial results
-   real Windows/Electron validation

The next work must improve usability without disturbing these contracts.

------------------------------------------------------------------------

# 4. Target product direction

The Duplicate Analysis screen should converge toward:

``` text
Duplicate Analysis
│
├── Source selection
│   ├── This PC
│   ├── Devices and Drives
│   └── Add folders
│
├── Analysis options
│   ├── Include subfolders
│   ├── File size range
│   ├── Date filter
│   ├── Ignore attributes
│   └── File Types
│
└── Duplicate Analysis Results
    ├── Results toolbar
    ├── Quick Filters
    └── Windows Explorer-style result table
```

Reference screenshot structure:

``` text
View | Filters | Sort | Group | Compare

Quick Filters
  Images
  Videos
  Audio
  Documents
  Custom filter…
  Ignored items
  Hard-links

☑ | File Name | Folder | Drive | Group | Size |
File Created | File Modified | File Type
```

The screenshot is a structural UX reference only. ArchiveMaster branding
and Design System take precedence.

------------------------------------------------------------------------

# 5. Mega Batch sequence

  Batch   Scope                                          Nature
  ------- ---------------------------------------------- ----------------
  MB38    Discovery + architecture contract              Read-only
  MB39    This PC / Drives / Add folders                 Implementation
  MB40    Analysis options + File Types                  Implementation
  MB41    Selection toolbar                              Implementation
  MB42    Quick Filters / View / Sort / Group            Implementation
  MB43    File Actions / context menu / shortcuts        Implementation
  MB44    Trash confirmation + destructive integration   Implementation
  MB45    Comparison Workspace zoom                      Implementation
  MB46    Full integrated validation                     Validation

Each batch must follow:

``` text
Read
→ Analyze
→ Patch
→ Test
→ Real Electron validation
→ Regression
→ Document
→ FINAL REPORT
→ Classification
```

Do not combine multiple major batches into one large refactor.

------------------------------------------------------------------------

# 6. MB38 --- Discovery and UI Architecture Contract

## Objective

Perform a read-only architecture audit before changing behaviour.

Inspect:

-   `FindDuplicatesPage.tsx`
-   `ComparisonWorkspace.tsx`
-   duplicate engine request/result contracts
-   `electron.d.ts`
-   preload APIs
-   main IPC
-   settings persistence
-   Design System
-   current selection model
-   current result grouping
-   current context-menu/action patterns
-   ignore-list implementation
-   file operation APIs
-   folder picker
-   drive enumeration
-   shell/open-file APIs
-   relevant MB25--MB37 tests

Produce:

`docs/design/ARCHIVEMASTER_PRODUCT_MEGA_BATCH_38_UI_ARCHITECTURE_AUDIT.md`

The audit must answer:

1.  Which requested capabilities already exist?
2.  Which can reuse existing code?
3.  Which require new IPC?
4.  Which require new main-process services?
5.  Which require renderer-only changes?
6.  What is the current selection model?
7.  What is the current file-operation architecture?
8.  What settings infrastructure can persist custom extensions?
9.  What safe OS-open APIs already exist?
10. What result metadata already exists?
11. What must be added to the result contract?
12. What security risks exist?
13. What regression risks exist?
14. Exact files expected for MB39--MB45.
15. Exact test strategy per batch.

**No product behaviour should be modified in MB38.**

------------------------------------------------------------------------

# 7. MB39 --- Folders to Analyse

## Target UX

``` text
This PC

Devices and drives

☐ Windows (C:)
☐ Data (D:)
☐ External Drive (E:)
...

[ Add folders ]
```

## Requirements

-   checkbox selection for drives
-   multiple drive selection
-   Add folders remains functional
-   selected roots clearly displayed
-   duplicate roots prevented
-   invalid/unavailable roots handled honestly
-   main process remains authoritative for path validation

Nested roots must have a documented rule. Preferred approach is to avoid
redundant scanning when one selected root contains another.

## Safety

Validate:

-   absolute path
-   normalized path
-   existence where required
-   directory status
-   supported location
-   allowed scope

## Tests

Unit:

-   drive enumeration
-   duplicate roots
-   nested roots
-   unavailable drive
-   invalid path
-   multiple roots

E2E:

-   select drive
-   select multiple drives
-   Add folder
-   remove source
-   start analysis
-   verify exact roots received by the analysis request

Existing Add folders behaviour is a regression gate.

------------------------------------------------------------------------

# 8. MB40 --- Analysis Options + File Types

## Target UI

``` text
Analysis options

☑ Include subfolders

File size range
Minimum size: [ 1 MB ▼ ]
Maximum size: [ Unlimited ▼ ]

Date Filter
☑ Any date
Start date: [          ]
End date:   [          ]

Ignore
☑ Zero-byte
☑ Read-only
☑ System
☑ Hidden

File Types

○ All Files
  Process all file types

○ Custom Extensions
  Only process selected extensions
```

## Filters

### Zero-byte

Exclude files where:

``` text
size === 0
```

### Read-only

Use actual Windows file attributes. Do not confuse read-only with
inaccessible.

### Hidden

Use actual Windows metadata/attributes through the existing metadata
abstraction where available.

### System

This is the most sensitive filter.

Do **not** classify files as system merely because they are `.exe`,
`.dll`, or because a path contains `Windows`.

Before implementation, inspect trustworthy signals already available in
the project.

The rule must be conservative and documented.

If the architecture cannot reliably identify a file as system/protected,
do not invent a heuristic that could hide legitimate user files.

## Size/date boundaries

Document inclusive/exclusive semantics before implementation.

Expected examples:

-   minimum size = files at or above minimum
-   maximum size = files at or below maximum
-   invalid range = blocked/validation error
-   date filters use explicit documented boundary semantics

## File Types

Normalize extensions:

``` text
.JPG
.jpg
Jpg
```

→

``` text
.jpg
```

Custom extension entry must accept either:

``` text
xyz
```

or:

``` text
.xyz
```

and persist the canonical form.

## Persistence

Use the existing settings store.

Requirements:

-   restart persistence
-   deduplication
-   case-insensitive handling
-   validation
-   backward compatibility
-   no second settings database

## Contract

The conceptual shape is:

``` ts
type DuplicateAnalysisOptions = {
  roots: string[];
  includeSubfolders: boolean;
  minSize?: number;
  maxSize?: number;
  startDate?: string;
  endDate?: string;
  ignoreZeroByte: boolean;
  ignoreReadOnly: boolean;
  ignoreSystem: boolean;
  ignoreHidden: boolean;
  fileTypes:
    | { mode: "all" }
    | { mode: "custom"; extensions: string[] };
};
```

This is a planning contract only. Inspect the real existing types before
modifying them.

## Tests

Unit each option independently and in combinations.

E2E:

-   configure options
-   run real analysis
-   verify included/excluded files
-   restart
-   verify custom extensions persist

------------------------------------------------------------------------

# 9. MB41 --- Results Toolbar + Selection

## Required order

``` text
Select all groups
Select possible duplicates
Clear selection
Delete Marked Files
File Actions
```

## Select all groups

Preserve current semantics.

## Select possible duplicates

Use only existing analysis classifications.

It must:

-   select eligible duplicate candidates
-   not re-analyze
-   not calculate new similarity
-   not fabricate percentages
-   not delete
-   not bypass keeper safety
-   not modify the result set

Preferred interaction:

``` text
Select possible duplicates
  ↓
candidate selection
  ↓
keeper remains protected
  ↓
Delete Marked Files
  ↓
existing cleanup validation
```

## Clear selection

Pure UI state; no filesystem effect.

## Delete Marked Files

Must use the existing cleanup architecture, never raw deletion.

## Button state rules

Examples:

-   no selected files → Delete disabled
-   no groups → Select all disabled
-   no eligible candidates → Select possible duplicates disabled
-   no selection → destructive File Actions disabled

Safety errors must not be hidden behind disabled controls.

------------------------------------------------------------------------

# 10. MB42 --- Quick Filters / View / Sort / Group

## Top toolbar

``` text
View | Filters | Sort | Group | Compare
```

## View

Required conceptual modes:

-   List
-   Details
-   Thumbnails
-   Compact

Reuse existing infrastructure.

## Filters

Keep analysis filters separate from result filters.

### Analysis filters

Change what is analyzed.

### Result filters

Change what is displayed.

Simple result filtering must not trigger a new filesystem analysis.

## Sort

-   Name
-   Size
-   Date
-   Type
-   Group

Sort already-loaded metadata.

## Group

-   Group
-   Folder
-   Type
-   Date

The duplicate group identity remains authoritative.

## Quick Filters

``` text
Images
Videos
Audio
Documents
Custom filter…
Ignored items
Hard-links
```

These should be presentation filters.

### Ignored items

Reuse the existing ignore-list architecture.

### Hard-links

Before implementation, verify whether actual Windows hard-link detection
exists.

Do not infer hard-links from hash, size or filename.

If trustworthy detection is absent, document it as a capability gap
rather than implementing a false filter.

------------------------------------------------------------------------

# 11. MB43 --- File Actions / Context Menu / Shortcuts

Create one shared command model.

Conceptual command set:

``` ts
type FileAction =
  | "moveToTrash"
  | "moveTo"
  | "copyTo"
  | "removeFromResults"
  | "addToIgnore"
  | "openDefault"
  | "openContainingFolder"
  | "rename";
```

Inspect existing command infrastructure before creating anything new.

Toolbar, context menu and keyboard shortcuts must call the same command.

## Actions

### Move Marked to Trash --- Ctrl+D

Reuse:

``` text
duplicateCleanup
→ Recycle Bin
→ Cleanup History
→ Recovery metadata
```

Confirmation remains mandatory.

### Move Marked to... --- Ctrl+M

New/validated move capability.

Requirements:

-   trusted destination picker
-   no overwrite
-   source validation
-   destination validation
-   partial results
-   explicit confirmation
-   auditability where appropriate

Do not incorrectly route arbitrary moves through duplicate cleanup
semantics.

### Copy Marked to... --- Ctrl+Shift+M

Requirements:

-   trusted destination
-   no overwrite by default
-   source validation
-   partial results
-   honest result

Copy must not alter duplicate cleanup history.

### Remove Selection from Results --- Ctrl+Del

Non-destructive.

Initial interpretation:

> remove from current results/session only.

Do not silently turn this into persistent Ignore List behaviour.

### Add Selection to Ignore List --- Ctrl+Shift+Del

Persist using the existing ignore-list architecture.

Requirements:

-   duplicate prevention
-   restart persistence
-   no filesystem mutation

### Open Selection with Default App --- Ctrl+O

Use existing safe OS-open API.

### Open Folder of Selection / File --- Ctrl+Shift+O

Open the containing folder in Windows Explorer.

Multiple-file behaviour must be documented before implementation; avoid
uncontrolled numbers of Explorer windows.

### Rename Selection --- F2

Filesystem mutation.

Requirements:

-   never overwrite
-   validate source/destination
-   Windows filename validation
-   collision handling
-   clear result per file

If safe multi-file rename does not already exist, implement single-file
rename first and defer multi-rename explicitly.

### Double-click

Double-clicking a result opens the file using the default Windows
application.

It must not trigger Compare.

> **MB43 implementation note (additive, 2026-08-31):** delivered as
> `fileActionCommands.ts` (shared typed command model consumed by the File
> Actions menu, context menu and page-level shortcuts), `electron/fileActions.cjs`
> (main-validated move/copy over `fileOperations` with a `noOverwrite` option),
> `electron/ignoreList.cjs` (persisted in the existing settings.json; path-based
> case-insensitive identity), and a hardened `shell:openPath` (absolute + exists).
> Decisions recorded in the MB43 design doc: multiple-selection Open opens only
> the first (sorted) file; single-file rename only (multi deferred); Ctrl+O is
> owned by the Duplicate Analysis Results context only while results are shown
> (App.tsx global Open Project keeps its meaning elsewhere).

------------------------------------------------------------------------

# 12. MB44 --- Delete Confirmation + Integration

## Target flow

``` text
Select files
  ↓
Delete Marked Files
  ↓
Cleanup Preview / validation
  ↓
Confirmation
  ↓
Move to Windows Recycle Bin
  ↓
Cleanup History
  ↓
Recovery History
```

## Confirmation

Show:

-   number of files
-   names
-   full paths where appropriate
-   total size
-   Windows Recycle Bin destination
-   keeper protection
-   validation warnings
-   permanent-delete distinction

Preferred wording:

> These files will be moved to the Windows Recycle Bin. ArchiveMaster
> will not permanently delete them.

Buttons:

``` text
Cancel
Move to Recycle Bin
```

Toolbar, context menu and shortcut must share the same confirmation
gate.

> **MB44 implementation note (additive, 2026-08-31):** delivered as a
> verification/hardening batch. The confirmation wording now includes the
> permanent-delete distinction; `cleanableCandidates` (selectionModel.ts) is
> EXACT-only so the destructive UI agrees with the Cleanup Preview's
> `executableGroups` rule and the engine gate (Near/Possible/keeper-less
> selections keep Delete/Trash disabled). Confirmed end-to-end: Cancel is a true
> no-op, stale selections are revalidated by main (honest BLOCKED/PARTIAL),
> keepers are never candidates, history + Recycle Bin identity + recovery remain
> intact. See the MB44 design doc.

------------------------------------------------------------------------

# 13. MB45 --- Comparison Workspace Zoom

## Requirements

Current:

``` text
- | zoom | + | 100%
```

New minimum:

``` text
1%
```

Increment:

``` text
5%
```

Examples:

``` text
100 → 95 → 90 → ...
25 → 20 → 15 → 10 → 5 → 1
```

Never below 1%.

Preserve the current maximum unless separately approved.

Verify large images, panning, layout stability and performance.

Tests:

-   increment
-   decrement
-   lower bound
-   upper bound
-   exact 5% steps
-   real Electron zoom to 1%
-   return to 100%
-   no crash

> **MB45 implementation note (additive, 2026-08-31):** delivered in
> `comparisonMath.ts` — `MIN_ZOOM = 0.01`, `MAX_ZOOM = 4` preserved, and
> `ZOOM_STEPS` regenerated as deterministic 5-percentage-point steps from 1% to
> 400% (integer-percent generation ⇒ no floating-point drift). `ImageComparison`
> and the Catalog Viewer's independent zoom are untouched. E2E `suite-m45-zoom.cjs`
> (17/17) verified 1% floor, 400% ceiling, exact 5% steps, 100% / Fit / Zoom All
> preserved. See the MB45 design doc.

------------------------------------------------------------------------

# 14. Unified selection model

Audit the current selection model before implementing changes.

Required semantics:

-   click → one row
-   Ctrl-click → add/remove
-   Shift-click → range
-   group selection → defined and documented
-   Select all groups → all currently selectable/visible according to
    the existing model
-   Select possible duplicates → candidate files only
-   Clear → no selection

Critical distinction:

``` text
Selection = UI state
Execution = separately validated operation
```

------------------------------------------------------------------------

# 15. Result metadata

Target table:

  Column          Source
  --------------- ---------------------------------
  File Name       existing result
  Folder          existing path
  Drive           validated path
  Group           duplicate group id
  Size            existing metadata
  File Created    file metadata
  File Modified   file metadata
  File Type       existing metadata/type resolver

Do not introduce renderer-side rescans merely to populate existing
metadata.

Do not recompute SHA-256 in the renderer.

If metadata is missing from the current result contract, extend it
additively.

------------------------------------------------------------------------

# 16. File type architecture

Use one normalized extension/type representation.

Example:

``` text
.jpg
  ↓
image
```

This supports:

-   Images quick filter
-   Custom Extensions exact filtering
-   File Type column

Do not maintain separate extension lists in multiple components.

------------------------------------------------------------------------

# 17. Settings architecture

Use the existing settings persistence mechanism.

Potential persisted values:

-   custom extensions
-   analysis preferences only if consistent with current product
    behaviour

Do not automatically persist:

-   temporary result selection
-   temporary result filters

unless explicitly approved.

All settings changes must remain backward compatible.

------------------------------------------------------------------------

# 18. Design System

The supplied screenshot is a UX reference, not a CSS implementation
reference.

Use ArchiveMaster's Design System for:

-   buttons
-   dialogs
-   badges
-   checkboxes
-   dropdowns
-   tables
-   toolbars
-   icons
-   spacing
-   typography
-   colours
-   focus states

Do not create one-off visual primitives unless the Design System
genuinely lacks the required capability and the gap is documented.

------------------------------------------------------------------------

# 19. Context menu

Recommended structure:

``` text
File Actions
────────────────
Move Marked to Trash
Move Marked to...
Copy Marked to...
────────────────
Remove Selection from Results
Add Selection to Ignore List
────────────────
Open Selection with Default App
Open Folder of Selection / File
Rename Selection
────────────────
Compare
```

Availability must be identical to the toolbar command model.

------------------------------------------------------------------------

# 20. Keyboard shortcuts

  Action                          Shortcut
  ------------------------------- ----------------
  Move Marked to Trash            Ctrl+D
  Move Marked to...               Ctrl+M
  Copy Marked to...               Ctrl+Shift+M
  Remove Selection from Results   Ctrl+Del
  Add Selection to Ignore List    Ctrl+Shift+Del
  Open Default App                Ctrl+O
  Open Containing Folder          Ctrl+Shift+O
  Rename                          F2

Before registration, inspect current application shortcut handling for
collisions.

Shortcuts should be scoped to the Duplicate Analysis context unless a
global command framework already exists.

------------------------------------------------------------------------

# 21. Safety matrix

  ------------------------------------------------------------------------------
  Action            Mutates filesystem         Confirmation Architecture
  --------------- -------------------- -------------------- --------------------
  Select all                        No                   No Selection
  groups                                                    

  Select possible                   No                   No Selection
  duplicates                                                

  Clear selection                   No                   No Selection

  Remove from                       No                   No Result state
  Results                                                   

  Add to Ignore                     No  Existing convention Ignore architecture
  List                                                      

  Open Default                      No                   No Main/shell
  App                                                       

  Open Folder                       No                   No Main/shell

  Compare                           No                   No Comparison Workspace

  Move to Trash                    Yes              **Yes** `duplicateCleanup`

  Move to...                       Yes              **Yes** Validated move
                                                            service

  Copy to...                       Yes              **Yes** Validated copy
                                                            service

  Rename                           Yes  Per existing safety Validated rename
                                                 convention service

  Restore                          Yes              **Yes** Existing recovery
                                                            architecture
  ------------------------------------------------------------------------------

No new action may bypass the matrix.

------------------------------------------------------------------------

# 22. Security requirements

Never expose from renderer:

-   arbitrary filesystem access
-   arbitrary shell
-   arbitrary PowerShell
-   arbitrary command execution
-   arbitrary Recycle Bin operations

Main process must validate:

-   selected file identity
-   current existence
-   source/destination
-   operation type
-   overwrite policy
-   roots where applicable
-   keeper state where applicable
-   historical identity for recovery

Recovery must remain:

``` text
renderer
  ↓
preload
  ↓
main / recoveryFacade
  ↓
recoveryService
```

------------------------------------------------------------------------

# 23. Performance

Do not introduce:

-   full filesystem rescans for sorting
-   repeated SHA-256 hashing for display
-   renderer directory enumeration
-   repeated Recycle Bin enumeration
-   synchronous expensive renderer work

Use already-loaded metadata for UI filtering/sorting where possible.

Reuse existing thumbnail/cache infrastructure.

------------------------------------------------------------------------

# 24. Accessibility and UX

New controls should support:

-   keyboard navigation
-   visible focus
-   clear labels
-   predictable selection
-   clear disabled states
-   clear confirmation dialogs
-   keyboard shortcuts without breaking text entry

------------------------------------------------------------------------

# 25. Error and partial-result model

Never report global success when some files failed.

Use the established model:

``` text
Operation completed with partial results.

Moved: 4
Blocked: 1
Failed: 1
```

Apply this to Move, Copy, Rename, Trash, Open and Ignore operations
where relevant.

------------------------------------------------------------------------

# 26. Audit and history rules

Destructive cleanup continues to produce:

-   Cleanup History
-   audit records
-   Recycle Bin identity
-   recovery eligibility

Restore continues to produce:

-   append-only Recovery Event
-   Recovery History
-   SHA-256 verification

Non-destructive UI actions must not create fake cleanup/recovery
records.

------------------------------------------------------------------------

# 27. Regression requirements

Every applicable batch must execute:

-   TypeScript check
-   Vitest
-   Vite build
-   build UI validation
-   documentation validation
-   `node -c` for changed CommonJS files
-   applicable historical E2E suites

Integrated MB46 must execute the applicable MB25--MB37 suites, including
MB37.

Filesystem-mutating tests must use isolated fixtures.

Never use `Geral` as a destructive fixture.

Invariant:

``` text
Geral before = 909
Geral after  = 909
```

------------------------------------------------------------------------

# 28. Filesystem verification

For every mutation:

``` text
fixture before
  ↓
operation
  ↓
fixture after
```

Verify:

-   expected mutation only
-   unrelated files untouched
-   keepers untouched
-   conflicts untouched
-   Recycle Bin state correct
-   Cleanup History correct
-   Recovery History correct
-   restore availability correct

------------------------------------------------------------------------

# 29. MB30--MB37 contractual protections

### MB30

> Cleanup Preview does not modify files.

### MB31

> Safe Recycle Bin execution with strict validation.

### MB32

> Persistent cleanup audit record.

### MB34

> Recycle Bin identity + analysed roots.

### MB35

> Never restore what cannot be proven correct.

### MB36

> Restore is confirmation-gated and main-validated.

### MB37

> Multi-select restore remains independently validated per file.

All new functionality must preserve these contracts.

------------------------------------------------------------------------

# 30. Risk matrix

  -----------------------------------------------------------------------
  Risk                                Mitigation
  ----------------------------------- -----------------------------------
  UI bypasses cleanup validation      Centralized destructive command

  Possible-duplicate selection        Keeper-aware selection
  selects keeper                      

  System filter hides legitimate      Conservative documented rule
  files                               

  Custom extensions corrupt settings  Existing versioned settings
                                      contract

  Toolbar/context menu diverge        Shared command model

  Move/Copy bypass security           Main-side validation

  Rename overwrites                   Collision block

  Hard-link filter makes false claims Verify actual metadata first

  Large results become slow           Metadata-only client filtering

  Screenshot conflicts with Design    Structural reference only
  System                              

  Recovery regression                 MB34--MB37 E2E gates

  Destructive shortcut bypasses       Shared confirmation gate
  confirmation                        

  Partial operation shown as success  Honest partial result
  -----------------------------------------------------------------------

------------------------------------------------------------------------

# 31. Definition of Done --- each batch

-   [ ] Documentation read.
-   [ ] Existing architecture inspected.
-   [ ] Smallest compatible change implemented.
-   [ ] No unnecessary refactor.
-   [ ] Existing contracts preserved.
-   [ ] Unit tests pass.
-   [ ] E2E tests pass.
-   [ ] Real Electron tested.
-   [ ] Filesystem checked where applicable.
-   [ ] Security boundary checked.
-   [ ] Regression suites executed.
-   [ ] TypeScript passes.
-   [ ] Build passes.
-   [ ] Documentation checks pass.
-   [ ] FINAL REPORT created.
-   [ ] Limitations documented.
-   [ ] Deferred items documented.
-   [ ] Final classification assigned.

------------------------------------------------------------------------

# 32. Definition of Done --- MB46

## Source

-   [ ] This PC / Devices and Drives
-   [ ] Drive checkbox selection
-   [ ] Multiple drives
-   [ ] Add folders
-   [ ] Deterministic validated roots

## Analysis

-   [ ] Include subfolders
-   [ ] Minimum size
-   [ ] Maximum size
-   [ ] Date filter
-   [ ] Zero-byte
-   [ ] Read-only
-   [ ] System using documented trustworthy rules
-   [ ] Hidden
-   [ ] All Files
-   [ ] Custom Extensions
-   [ ] Custom extension persistence

## Results

-   [ ] View
-   [ ] Filters
-   [ ] Sort
-   [ ] Group
-   [ ] Compare unchanged functionally
-   [ ] Quick Filters
-   [ ] Select all groups
-   [ ] Select possible duplicates
-   [ ] Clear selection
-   [ ] Ctrl/Shift selection semantics
-   [ ] Group selection semantics

## Actions

-   [ ] Move Marked to Trash
-   [ ] Move Marked to...
-   [ ] Copy Marked to...
-   [ ] Remove Selection from Results
-   [ ] Add Selection to Ignore List
-   [ ] Open Default App
-   [ ] Open Containing Folder
-   [ ] Rename within defined scope
-   [ ] Double-click opens default app

## Safety

-   [ ] Destructive actions require confirmation
-   [ ] No permanent delete
-   [ ] Keeper protection intact
-   [ ] SHA-256 safety intact
-   [ ] Near/Possible restrictions intact
-   [ ] No overwrite
-   [ ] No renderer filesystem access
-   [ ] Recovery architecture intact

## History

-   [ ] Cleanup History intact
-   [ ] Recovery History intact
-   [ ] Recovery events append-only
-   [ ] Restart persistence intact

## Regression

-   [ ] MB25--MB37 applicable suites pass
-   [ ] `Geral 909 → 909`
-   [ ] No unrelated mutation
-   [ ] No crash

------------------------------------------------------------------------

# 33. Explicitly out of scope without a separate decision

Do not implement:

1.  Permanent deletion.
2.  Empty Recycle Bin.
3.  Force Restore.
4.  Automatic conflict overwrite.
5.  Native Windows addon.
6.  New database for duplicate UI state.
7.  Renderer filesystem access.
8.  Re-analysis triggered by presentation filtering.
9.  Fabricated duplicate confidence scores.
10. Automatic deletion of Possible duplicates.
11. Arbitrary program-file → System classification.
12. Large architecture rewrite.
13. Replacement of the existing duplicate engine merely to support UI
    improvements.

------------------------------------------------------------------------

# 34. Final integrated workflow

The intended user journey is:

``` text
This PC / Devices and Drives
        ↓
Select drive(s) or Add folders
        ↓
Analysis Options
        ↓
File Types
        ↓
Run Duplicate Analysis
        ↓
Duplicate Analysis Results
        ↓
Filter / Sort / Group / View
        ↓
Select possible duplicates
        ↓
Review
        ↓
Compare if required
        ↓
Delete Marked Files
        ↓
Cleanup Preview / validation
        ↓
Confirmation
        ↓
Windows Recycle Bin
        ↓
Cleanup History
        ↓
Recovery History
        ↓
Restore if required
```

This workflow must preserve the existing trusted services rather than
introducing parallel implementations.

------------------------------------------------------------------------

# 35. Final recommendation

**Do not start MB39 by coding immediately.**

First execute MB38 as a read-only architecture/discovery batch.

MB38 must produce the exact implementation map for MB39--MB45.

Only after MB38 is classified:

``` text
A — FULLY VALIDATED
```

should MB39 begin.

The project should continue using the established:

``` text
Read
→ Analyze
→ Patch
→ Test
→ Document
```

workflow.

------------------------------------------------------------------------

# 36. Project status

``` text
MB25  ── VALIDATED
MB26  ── VALIDATED
MB27  ── VALIDATED
MB28  ── VALIDATED
MB29  ── VALIDATED
MB30  ── VALIDATED
MB31  ── VALIDATED
MB32  ── VALIDATED
MB33  ── ARCHITECTURE READY
MB34  ── VALIDATED
MB35  ── VALIDATED
MB36  ── VALIDATED
MB37  ── VALIDATED
       │
       ▼
MB38  ── NEXT: READ-ONLY DISCOVERY
       │
       ▼
MB39–MB45 ── CONTROLLED IMPLEMENTATION
       │
       ▼
MB46  ── INTEGRATED VALIDATION
```

## Core instruction for OpenCode

> Improve what already exists. Reuse before replacing. Validate before
> mutating. Never weaken an existing safety contract to make a UI
> feature easier to implement.
