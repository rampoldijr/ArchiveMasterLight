# ARCHIVEMASTER — MB46 CONTINUITY AND HARDENING MASTER PLAN

**Document type:** Permanent Implementation Master Plan  
**Project:** ArchiveMaster  
**Scope:** MB46 + post-MB45 hardening + full compliance validation of the Duplicate Analysis implementation  
**Status:** AUTHORITATIVE IMPLEMENTATION CONTRACT  
**Primary objective:** Improve and complete the existing system without breaking validated functionality.

---

## 0. PURPOSE

This document is the authoritative implementation contract for the ArchiveMaster MB46 stage.

It combines:

1. MB46 planned work.
2. Corrections for defects discovered after MB45.
3. Hardening of already implemented Duplicate Analysis functionality.
4. Validation that the requirements established by the original Duplicate Analysis Master Plan remain operational.
5. A new application-wide background-job/navigation requirement.
6. A controlled AI implementation and validation workflow.

This document must be treated as a **living master plan**.

Future sessions must first discover the current documentation and implementation state before changing code. File names, paths, module names, component names, IPC channels, storage locations, and architecture details contained in this document are references to concepts and contracts, not assumptions that they must remain unchanged forever.

If the repository evolves, the implementation must follow the **current documented architecture and actual source evidence** while preserving the requirements and safety invariants defined here.

---

# 1. NON-NEGOTIABLE OPERATING PRINCIPLES

## 1.1 Documentation is the source of truth for project intent

Before implementation, the AI must locate and read all relevant project documentation available in the repository/environment.

Do not assume that the documents are stored in one fixed directory.

Search dynamically for:

- master plans;
- current-state documents;
- architecture documentation;
- design-system documentation;
- changelogs;
- baselines;
- implementation reports;
- audit documents;
- MB reports;
- test documentation;
- security documentation;
- recovery/cleanup documentation;
- relevant feature specifications.

The AI must determine which documents are current, superseded, historical, or authoritative.

Never ignore a newer document merely because an older document is better known.

---

## 1.2 Actual source code outranks assumptions

Documentation describes intended behavior.

The repository source, tests, and real application behavior establish the current implementation.

Before modifying anything:

1. Read the relevant documentation.
2. Inspect the actual source.
3. Trace the existing architecture.
4. Identify current authorities.
5. Identify existing IPC and security boundaries.
6. Identify existing tests.
7. Determine what can be reused.
8. Determine what is genuinely missing.
9. Implement the smallest safe change.

Never recreate an existing authority merely because a new UI requires it.

---

## 1.3 Preserve validated architecture

MB25–MB45 established validated behavior.

The implementation must remain additive wherever possible.

Do not:

- rewrite working subsystems unnecessarily;
- duplicate filesystem authorities;
- move filesystem authority into the renderer;
- bypass the existing cleanup/recovery pipeline;
- replace validated hashing behavior without evidence;
- replace validated selection architecture without evidence;
- remove safety checks;
- weaken path validation;
- introduce overwrite behavior;
- introduce permanent deletion;
- bypass Recycle Bin behavior;
- break recovery history;
- replace working IPC with an unnecessary parallel IPC layer.

---

## 1.4 Read → Analyze → Patch → Test → Document

Every implementation stage follows:

```text
READ
  ↓
ANALYZE
  ↓
PATCH
  ↓
UNIT / STATIC TEST
  ↓
BUILD
  ↓
REAL ELECTRON TEST
  ↓
INTEGRATED REGRESSION
  ↓
DOCUMENT
```

No implementation report may claim "fixed" solely because source code changed.

---

# 2. AI EXECUTION MODEL

MB46 uses two AI models with clearly separated responsibilities.

## 2.1 DeepSeek v4 Flash — PRIMARY IMPLEMENTATION AGENT

Use DeepSeek v4 Flash for:

- repository discovery;
- architecture analysis;
- implementation;
- code changes;
- test creation;
- test updates;
- bug fixing;
- build fixes;
- documentation updates;
- integration work;
- security hardening.

When source code must be changed, use DeepSeek unless explicitly instructed otherwise.

---

## 2.2 Nemotron 3 Ultra Free — VALIDATION / QA AGENT

Use Nemotron 3 Ultra Free in **Plan mode** for:

- independent inspection;
- test planning;
- executing tests that do not require code changes;
- regression validation;
- UI verification;
- behavior verification;
- documentation compliance checking;
- finding inconsistencies;
- identifying remaining defects.

Nemotron should initially operate as a **non-modifying validation agent**.

If Nemotron discovers a defect requiring code changes:

```text
Nemotron identifies defect
        ↓
STOP validation
        ↓
Return to DeepSeek
        ↓
DeepSeek investigates and fixes
        ↓
Rebuild
        ↓
Re-test
        ↓
Nemotron validates again
```

Do not allow two agents to modify the same implementation simultaneously.

---

## 2.3 Model-switch protocol

The implementation controller must explicitly tell the user when to switch models.

Use wording equivalent to:

### IMPLEMENTATION
**Send the following prompt to DeepSeek v4 Flash.**

### VALIDATION
**Now send the following prompt to Nemotron 3 Ultra Free in Plan mode.**

### CORRECTION
**Return to DeepSeek v4 Flash. The validation found an implementation defect.**

This prevents unnecessary model switching and duplicated work.

---

# 3. TEST EXECUTION EFFICIENCY — NON-NEGOTIABLE

The AI must minimize unnecessary Electron launches.

## 3.1 Prefer one application session

When multiple tests can safely be executed in the same application lifecycle:

```text
IMPLEMENT
   ↓
BUILD
   ↓
LAUNCH ELECTRON ONCE
   ↓
TEST A
TEST B
TEST C
TEST D
TEST E
REGRESSION
   ↓
COLLECT RESULTS
   ↓
CLOSE ONCE
```

Do NOT unnecessarily do:

```text
open → test → close
open → test → close
open → test → close
open → test → close
```

for every trivial test.

---

## 3.2 Batch related validations

Where safe, combine:

- UI checks;
- navigation checks;
- selection checks;
- filters;
- menus;
- keyboard shortcuts;
- thumbnails;
- comparison behavior;
- persistence checks;
- non-destructive filesystem checks

into the same Electron execution.

---

## 3.3 When restart is mandatory

Restarting the application is justified when testing:

- persistence after restart;
- startup restoration;
- settings loading;
- migration;
- process lifecycle;
- crash recovery;
- background-job restoration.

Do not avoid a required restart merely to save tokens.

The rule is:

> **Minimize launches without sacrificing test validity.**

---

# 4. BASELINE AND REGRESSION INVARIANTS

The current implementation has reached validated MB25–MB45 stages.

At the start of MB46, the AI must establish the real current baseline.

The following must remain protected unless a requirement explicitly changes them:

- duplicate detection;
- exact duplicate classification;
- SHA-256 confirmation;
- keeper protection;
- selection model;
- cleanup authority;
- Recycle Bin behavior;
- Cleanup History;
- Recovery History;
- recovery metadata;
- Move/Copy no-overwrite behavior;
- rename security;
- path validation;
- Ignore List behavior;
- result presentation;
- Compare integration;
- Comparison Workspace;
- 1%–400% Comparison Workspace zoom contract;
- existing Workspace functionality;
- Files functionality;
- existing navigation.

## 4.1 Filesystem invariant

The test suite must dynamically discover the current "Geral" count or equivalent project-wide regression metric.

Do not hard-code `909`.

The invariant is:

```text
DISCOVER BEFORE
       =
DISCOVER AFTER
```

If the current project baseline is different, use the current discovered value.

---

# 5. MASTER PLAN RECONCILIATION

Before implementation, compare:

1. Original Duplicate Analysis Master Plan.
2. MB38 audit.
3. MB39 report.
4. MB40 report.
5. MB41 report.
6. MB42 report.
7. MB43 report.
8. MB44 report.
9. MB45 report.
10. Current State.
11. Changelog.
12. Current source code.
13. Current tests.

Create a requirement matrix:

| Requirement | Intended | Implemented | Tested | Real Electron | Current Status |
|---|---|---|---|---|---|
| Folder selection | | | | | |
| Analysis options | | | | | |
| File types | | | | | |
| Selection | | | | | |
| File Actions | | | | | |
| Cleanup | | | | | |
| Result presentation | | | | | |
| Comparison | | | | | |
| Zoom | | | | | |
| Persistence | | | | | |
| Background jobs | | | | | |

The final MB46 validation must certify the original requirements against the actual current implementation.

---

# 6. MB46-A — BASELINE AND DOCUMENTATION RECONCILIATION

## Objective

Perform a read-only architectural and documentation audit before modifying production code.

## Required work

- Dynamically locate project documentation.
- Read all authoritative/current documents.
- Inspect the current repository state.
- Inspect git status.
- Identify current baseline.
- Identify uncommitted changes.
- Trace Duplicate Analysis architecture.
- Trace Workspace scan architecture.
- Trace existing scan history.
- Trace progress reporting.
- Trace thumbnail lifecycle.
- Trace Comparison Workspace lifecycle.
- Trace page/navigation lifecycle.
- Identify existing long-running operations.
- Identify which state is page-local versus application-global.
- Identify current persistence mechanisms.
- Identify current background/process boundaries.

## Deliverable

Produce a discovery report before implementation.

No production code changes in MB46-A.

---

# 7. MB46-B — FIND DUPLICATES CORRECTIONS

## 7.1 Ignore options default state

All Ignore checkboxes must be enabled by default:

- Zero-byte
- Read-only
- System
- Hidden

This must be the UI default and must preserve the expected analysis behavior.

If persistence exists, determine whether persisted user preferences should override the default according to the current settings contract.

Do not silently change unrelated persisted settings.

## 7.2 Default size values

Analysis Options must open with:

```text
Minimum size: 1 KB
Maximum size: 0
```

where:

```text
0 = Unlimited
```

Minimum must represent exactly 1 KB according to the existing byte/unit model.

Preserve inclusive filtering semantics.

---

# 8. CUSTOM EXTENSIONS UX

Custom Extensions must be redesigned using the same conceptual organization already used elsewhere in the application.

The UI must provide:

- categorized extension groups;
- clear visual separation;
- search field;
- rapid extension lookup;
- selection/deselection;
- custom extension entry;
- persisted custom extensions.

Preferred category order:

1. Images
2. Videos
3. Audio
4. Documents/Text
5. RAW
6. Archives
7. Executables/System
8. Other / Miscellaneous

The exact taxonomy must reuse existing canonical extension definitions where available.

Do not duplicate extension knowledge unnecessarily.

Search must filter the extension catalogue without modifying the persisted catalogue.

Unknown/custom extensions remain supported.

Extension normalization must remain:

- case tolerant;
- dot tolerant;
- deduplicated;
- safe against path/wildcard/command injection.

---

# 9. DUPLICATE SENSITIVITY

Add **Duplicate Sensitivity** immediately below **Include subfolders**.

## UI

The user can:

- enable/disable the sensitivity system;
- select a value from 10% to 100%;
- use 10% increments.

Values:

```text
10%
20%
30%
40%
50%
60%
70%
80%
90%
100%
```

## Intended semantic contract

When enabled:

| Sensitivity | Intended result |
|---|---|
| 100% | Confirmed duplicates only |
| 90–60% | Very similar files |
| 50–30% | Probably duplicate files |
| 20% | Low-confidence related candidates |
| 10% | Related / visually similar candidates |

When disabled:

> Ignore the sensitivity scale and display all files that the existing duplicate-analysis logic considers duplicates.

## Critical architecture requirement

Before implementation, determine exactly which existing analysis signal(s) can support this feature.

Do NOT fabricate similarity scores.

Do NOT relabel exact duplicates as "similar" without an actual evidence-backed similarity metric.

If image perceptual similarity already exists, determine whether it is authoritative, approximate, or separately reported.

The implementation must document:

- metric;
- threshold mapping;
- classification mapping;
- exact versus possible versus near semantics;
- how non-image files behave;
- what happens when no similarity metric exists.

If the requested semantic cannot be honestly supported by the existing engine, the AI must report the architectural gap before inventing behavior.

---

# 10. SCAN HISTORY

Investigate why a scan apparently was not saved.

Trace the complete lifecycle:

```text
START SCAN
   ↓
JOB / OPERATION CREATED
   ↓
PROGRESS
   ↓
FILES DISCOVERED
   ↓
ANALYSIS
   ↓
COMPLETION / FAILURE / CANCEL
   ↓
HISTORY PERSISTENCE
   ↓
HISTORY UI
```

Verify:

- successful scan persistence;
- failed scan handling;
- cancellation;
- timestamps;
- counts;
- duration;
- result metadata;
- reload behavior;
- application restart behavior;
- navigation away during scan;
- return to Workspace;
- history integrity.

Do not simply patch the History UI if the underlying scan lifecycle is not persistent.

---

# 11. REAL ANALYSIS PROGRESS

The current progress indicator must not pretend to represent progress.

Do not use:

```text
fake timer
fake percentage
linear animation
estimated percentage unrelated to actual work
```

The UI must reflect actual analysis progress.

Where technically possible expose:

- current phase;
- files discovered;
- files eligible;
- files filtered;
- files hashed;
- files processed;
- groups generated;
- completion;
- failure;
- cancellation.

The visual progress bar must be derived from real operation state.

If exact percentage cannot be mathematically established, use an honest indeterminate/phase-based representation rather than fabricating precision.

---

# 12. THUMBNAIL VIRTUALIZATION AND MEMORY MANAGEMENT

The Thumbnails result view must not eagerly load every thumbnail.

Required behavior:

```text
viewport
   ↓
visible rows/items
   ↓
thumbnail request
   ↓
render
   ↓
scroll
   ↓
new visible items
   ↓
load
```

Use:

- viewport awareness;
- lazy loading;
- limited overscan;
- caching;
- request deduplication;
- cleanup/eviction where necessary;
- preservation of current working thumbnail behavior.

The system must not request thumbnails for thousands of invisible items merely because they exist in the result.

## Memory objective

Memory usage must remain bounded enough to handle large result sets.

The AI must measure or otherwise verify:

- visible item count;
- requested thumbnail count;
- cache behavior;
- scroll loading;
- repeated scrolling;
- memory stability.

Do not introduce virtualization that causes thumbnails to flicker, disappear incorrectly, or reload continuously without reason.

---

# 13. SELECTION AND CLEANUP REGRESSION

After implementing MB46 corrections, explicitly revalidate:

## Select possible duplicates

It must:

- select only eligible duplicate candidates;
- exclude keepers;
- exclude keeper-less groups;
- not re-run analysis;
- not touch the filesystem.

## Delete Marked Files

It must:

- enable when eligible selection exists;
- use the existing confirmation;
- use the existing cleanup authority;
- move to Recycle Bin;
- preserve keeper protection;
- preserve history;
- preserve recovery;
- block stale/invalid candidates honestly.

No new destructive authority may be created.

---

# 14. FILE ACTIONS RESPONSIVE MENU

The File Actions menu must display every action completely.

Required behavior:

- no accidental abbreviation;
- no clipped text;
- no unwanted wrapping;
- one action per row;
- enough width for full labels;
- keyboard shortcut aligned separately where appropriate;
- responsive menu width;
- correct enabled/disabled states.

Required actions remain discoverable and unmodified:

- Move Marked to Trash
- Move Marked to...
- Copy Marked to...
- Remove Selection from Results
- Add Selection to Ignore List
- Open Selection with Default App
- Open Folder of Selection / File
- Rename Selection

Use the existing shared command model.

Do not create a second action model.

---

# 15. DOUBLE-CLICK OPEN

In Duplicate Analysis Results:

> Double-clicking a file opens it using the operating system's default application.

Single click remains selection behavior.

Double click must not:

- trigger deletion;
- trigger rename;
- trigger comparison unexpectedly;
- bypass path validation.

The operation must use the validated existing main-side open authority.

---

# 16. COMPARISON WORKSPACE — RESPONSIVE REDESIGN

MB46 must preserve MB45 zoom mathematics while correcting the Comparison Workspace presentation and interaction.

## 16.1 Responsive layout

The Workspace must adapt to:

- window size;
- number of columns;
- image dimensions;
- metadata;
- actions;
- spacing;
- scroll behavior;
- minimized/expanded sections.

Avoid fixed layouts that break at smaller or larger window sizes.

---

# 17. COMPARISON COLUMN COUNT

User-selectable column count:

```text
2
3
4
5
6
```

Maximum = 6.

The selected count determines the active comparison slots.

Examples:

```text
2 → A B
3 → A B C
4 → A B C D
5 → A B C D E
6 → A B C D E F
```

When scrolling, the layout remains consistent with the chosen column count.

---

# 18. IMAGE A–F SLOT MODEL

The existing top toolbar selector remains in the toolbar.

It is a real selector, not a decorative label.

Each slot is independent:

```text
Image A → selected file
Image B → selected file
Image C → selected file
Image D → selected file
Image E → selected file
Image F → selected file
```

Only active slots are displayed.

Labels must remain visibly associated with their columns.

Changing a selector must immediately update only the corresponding slot.

---

# 19. FIXED COLUMN LABELS

Labels must remain aligned with their respective columns.

They must not:

- drift away from the image;
- overlap another column;
- become detached during resize;
- become detached during scroll.

If horizontal scrolling is required, labels and their corresponding content must scroll as one aligned unit.

If the architecture supports sticky column headers safely, they may remain visually fixed while preserving alignment.

---

# 20. COMPARISON ZOOM

MB45 established:

```text
MIN = 1%
MAX = 400%
```

with the defined 5-point ladder.

MB46 must NOT undo that contract.

Instead:

- verify zoom works visually;
- verify zoom works in every active column;
- verify 2–6 column modes;
- verify different image dimensions;
- verify fit;
- verify 100%;
- verify reset;
- verify Zoom All;
- verify scroll behavior at low/high zoom.

If the existing mathematical authority is correct but UI behavior is wrong, fix the integration/UI rather than replacing the math unnecessarily.

---

# 21. MINIMIZED ANALYSIS SECTIONS

The following sections must be minimized by default:

- Duplicate Analysis
- Model Analysis

The user can expand them.

Default state:

```text
collapsed
```

Expanded state:

```text
full details available
```

The implementation must preserve access to all existing information.

---

# 22. PER-FILE ACTIONS

Each displayed comparison file must have its own actions immediately below the image.

Actions:

- Open Source Folder
- Open File
- Set as Keeper
- Keep
- Delete

Actions must operate on the specific file represented by that column.

The existing safety model remains mandatory.

Delete must not bypass the established cleanup authority.

---

# 23. EXIF / TECHNICAL DETAILS

EXIF and technical information should be collapsed by default.

Examples:

- EXIF
- Date Taken
- Camera
- Lens
- technical metadata

The user can expand details for an individual file.

Default:

```text
collapsed
```

The feature must not unnecessarily load expensive metadata for every visible file if the information is not being displayed.

---

# 24. COMPARISON WORKSPACE ACTION SAFETY

All file actions must continue through existing validated authorities.

The renderer must not receive:

- direct filesystem authority;
- direct shell authority;
- direct deletion authority.

Selection remains intent, not permission.

---

# 25. BACKGROUND OPERATIONS — APPLICATION-WIDE REQUIREMENT

This is a major architectural requirement.

A long-running operation must not be owned exclusively by the page that started it.

Example:

```text
Workspace
   ↓
Start Scan
   ↓
Navigate to Files
   ↓
Navigate to Find Duplicates
   ↓
Return to Workspace
```

The scan must continue.

The same principle applies to:

- Workspace scans;
- Find Duplicates analysis;
- other long-running operations that are introduced into the application.

---

# 26. BACKGROUND JOB LIFECYCLE

The application needs a durable operation/job state model.

Conceptually:

```text
APPLICATION
    │
    ▼
JOB MANAGER / OPERATION MANAGER
    │
    ├── Workspace Scan
    ├── Duplicate Analysis
    └── Future long-running operations
             │
             ▼
          JOB STATE
             │
      ┌──────┼──────┐
      ▼      ▼      ▼
   RUNNING COMPLETED FAILED
```

Where applicable also support:

- queued;
- cancelling;
- cancelled;
- partial;
- interrupted/recoverable.

The exact architecture must be derived from the current application rather than blindly implementing a new subsystem.

---

# 27. BACKGROUND JOB STATE REQUIREMENTS

A job should expose, as applicable:

- unique identity;
- operation type;
- start time;
- current status;
- progress;
- current phase;
- counters;
- completion state;
- result availability;
- error information;
- cancellation state.

The state must survive component unmount/remount.

The UI must subscribe to job state rather than owning the operation itself.

---

# 28. NAVIGATION DURING ACTIVE WORK

The user must be able to navigate while a long-running operation continues.

Required:

```text
Start
 ↓
Navigate away
 ↓
Operation continues
 ↓
Navigate elsewhere
 ↓
Return
 ↓
Current state restored
```

The system must not:

- cancel merely because a page unmounted;
- restart the operation automatically;
- lose progress;
- lose completion state;
- lose errors;
- lose available results.

---

# 29. COMPLETED BACKGROUND OPERATIONS

If the user returns after completion, they must see:

- completed state;
- relevant counters;
- result availability;
- history where applicable.

If the operation failed:

- show failed state;
- retain useful error information;
- do not silently discard the operation.

---

# 30. CANCELLATION

Cancellation must remain explicit.

Navigating away is NOT cancellation.

If cancellation exists, it must be initiated intentionally by the user or by a defined lifecycle policy.

Do not introduce accidental cancellation on component unmount.

---

# 31. CONCURRENCY

Before implementing multiple simultaneous jobs, inspect current architecture.

Do not assume unlimited concurrency is safe.

Determine:

- whether two scans can run simultaneously;
- whether scans compete for hashing resources;
- whether thumbnail work can coexist;
- whether comparison can coexist;
- whether duplicate analysis can coexist with Workspace scanning;
- whether resource limits are needed.

If concurrency is unsafe, enforce an explicit policy and document it.

Do not silently serialize operations without understanding the existing behavior.

---

# 32. PERSISTENCE OF BACKGROUND JOBS

Determine whether job state must survive:

- component navigation;
- page reload;
- application restart.

At minimum, navigation must not lose active work.

If application restart cannot safely resume an operation, the system must:

- detect interruption;
- represent it honestly;
- avoid falsely claiming completion.

Do not fabricate resumability.

---

# 33. SECURITY REQUIREMENTS

The following remain mandatory:

### Renderer

No direct:

- filesystem access;
- PowerShell access;
- Recycle Bin access;
- unrestricted shell access.

### Main

Remains authoritative for:

- path validation;
- filesystem mutations;
- shell operations;
- Windows attributes;
- destructive operations;
- security-sensitive job operations.

### Cleanup

All duplicate deletion/trashing continues through the authoritative cleanup pipeline.

### Recovery

Recovery metadata remains authoritative and linked to actual execution.

### Selection

Selection is never permission.

---

# 34. PERFORMANCE REQUIREMENTS

MB46 must not trade correctness for performance.

Required principles:

- cheap filters before expensive hashing;
- lazy thumbnail loading;
- bounded thumbnail work;
- memoized presentation where appropriate;
- no unnecessary rescans;
- no unnecessary IPC;
- no repeated application launches during testing;
- no unnecessary metadata loading;
- no duplicate filesystem work.

Measure where practical.

Do not claim performance improvements without evidence.

---

# 35. TEST STRATEGY

Testing must be layered.

## Layer 1 — Static

- TypeScript compile;
- syntax checks;
- lint/checks where available;
- documentation checks;
- build checks.

## Layer 2 — Unit

Test:

- selection;
- sensitivity mapping;
- extension filtering;
- defaults;
- progress state;
- job lifecycle;
- thumbnail visibility logic;
- comparison layout;
- column slots;
- zoom integration;
- action commands.

## Layer 3 — Integration

Test:

- IPC;
- persistence;
- scan history;
- job state;
- thumbnail requests;
- navigation;
- cleanup;
- recovery.

## Layer 4 — Real Electron

Use the real application.

Validate:

- actual UI;
- actual navigation;
- actual filesystem fixtures;
- actual Recycle Bin where destructive testing is required;
- actual Windows attributes where applicable;
- actual default application opening where feasible.

## Layer 5 — Regression

Run all applicable previous MB suites.

No MB46 completion without regression evidence.

---

# 36. TEST SESSION DESIGN

Whenever practical, create integrated suites that test multiple related behaviors during one Electron launch.

Example:

```text
LAUNCH
 ↓
Workspace scan
 ↓
navigate Files
 ↓
navigate Find Duplicates
 ↓
validate active scan
 ↓
run duplicate analysis
 ↓
validate progress
 ↓
validate results
 ↓
test selection
 ↓
test File Actions
 ↓
open Comparison
 ↓
test 2–6 columns
 ↓
test zoom
 ↓
return Workspace
 ↓
validate completed scan/history
 ↓
CLOSE
```

Use isolated restarts only where persistence/lifecycle testing requires them.

---

# 37. FIXTURE SAFETY

Use synthetic fixtures under a controlled temporary location.

Fixtures must cover:

- exact duplicates;
- near/possible cases where supported;
- keepers;
- stale candidates;
- different sizes;
- different dates;
- Windows attributes;
- images;
- multiple image dimensions;
- custom extensions;
- thumbnail-heavy result sets.

Never use destructive operations against real user files.

For Recycle Bin tests, use controlled temporary fixtures only.

---

# 38. FILESYSTEM REGRESSION

Before destructive/integration tests:

```text
discover baseline
```

After tests:

```text
discover final state
```

Verify:

```text
baseline == final
```

except for deliberately mutated isolated fixtures.

All fixture mutations must be restored or cleaned.

---

# 39. DOCUMENTATION REQUIREMENTS

After every MB46 implementation stage:

Update the appropriate project documentation.

Record:

- what changed;
- why;
- exact behavior;
- architectural decisions;
- files changed;
- tests;
- real Electron validation;
- limitations;
- deferred work;
- security assessment;
- performance assessment;
- regression status.

Never silently change requirements.

---

# 40. REQUIRED MB46 INTERNAL PHASES

MB46 is divided into:

```text
MB46-A  Baseline & Documentation Reconciliation
   ↓
MB46-B  Find Duplicates Corrections
   ↓
MB46-C  Scan History & Real Progress
   ↓
MB46-D  Thumbnail Virtualization & Memory
   ↓
MB46-E  Comparison Workspace
   ↓
MB46-F  Background Job Architecture
   ↓
MB46-G  Full Integration Regression
   ↓
MB46-H  Original Master Plan Compliance Audit
```

Do not skip a phase merely because implementation appears simple.

---

# 41. PHASE COMPLETION RULE

Each phase must produce:

1. Implementation summary.
2. Files changed.
3. Architecture impact.
4. Tests.
5. Real Electron validation.
6. Regression result.
7. Filesystem verification where applicable.
8. Known limitations.
9. Deferred items.
10. Final classification.

Recommended classification:

- **A — FULLY VALIDATED**
- **B — IMPLEMENTED, LIMITED VALIDATION**
- **C — INCOMPLETE / REQUIRES CORRECTION**

Do not classify as A without evidence.

---

# 42. STOP CONDITIONS

Stop implementation and report instead of guessing if:

- the requested behavior conflicts with existing architecture;
- required data does not exist;
- a requested sensitivity metric cannot be honestly derived;
- background processing requires a major architecture decision not yet understood;
- a security invariant would be weakened;
- a destructive path would bypass an authority;
- tests reveal unexplained regression;
- source and documentation disagree materially;
- an implementation would require broad refactoring without architectural justification.

The correct action is:

```text
STOP
INVESTIGATE
DOCUMENT
REQUEST / MAKE EXPLICIT ARCHITECTURAL DECISION
THEN IMPLEMENT
```

---

# 43. ORIGINAL DUPLICATE ANALYSIS MASTER PLAN COMPLIANCE

At the end of MB46, perform a complete audit against the original Duplicate Analysis Master Plan.

Do not assume MB39–MB45 remaining reports are sufficient.

For every original requirement determine:

```text
REQUIREMENT
IMPLEMENTATION
CURRENT BEHAVIOR
TEST EVIDENCE
REAL ELECTRON EVIDENCE
STATUS
```

The final audit must identify:

- fully implemented;
- implemented with changed behavior;
- partially implemented;
- broken;
- obsolete by explicit decision;
- deferred.

Nothing should be silently omitted.

---

# 44. MB46 FINAL DEFINITION OF DONE

MB46 is complete only when:

- all MB46 required defects have been addressed or explicitly classified;
- Duplicate Analysis original requirements have been revalidated;
- Find Duplicates defaults are correct;
- Custom Extensions are organized and searchable;
- Duplicate Sensitivity is honestly implemented or explicitly documented as an architectural gap;
- Scan History works;
- analysis progress is real/honest;
- thumbnails are viewport-driven and memory-conscious;
- Select possible duplicates works;
- Delete Marked Files works;
- File Actions is fully readable and responsive;
- double-click opens files;
- Comparison Workspace is responsive;
- 2–6 columns work;
- Image A–F slot selection works;
- labels remain aligned;
- zoom works across columns;
- analysis sections are minimized by default;
- per-file actions work;
- EXIF/details are minimized;
- background operations survive navigation;
- completed operations remain visible;
- failed operations remain visible;
- cancellation remains explicit;
- security boundaries remain intact;
- cleanup/recovery remain intact;
- unit tests pass;
- integration tests pass;
- real Electron tests pass;
- previous regression suites pass;
- filesystem invariants pass;
- documentation is updated.

---

# 45. FINAL VALIDATION MATRIX

The final report must contain at least:

| Domain | Requirement | Evidence | Status |
|---|---|---|---|
| Find Duplicates | Default Ignore | Test + UI | |
| Find Duplicates | 1 KB minimum | Test + UI | |
| Find Duplicates | Unlimited maximum | Test + UI | |
| Find Duplicates | Custom Extensions | UI + persistence | |
| Find Duplicates | Sensitivity | Unit + integration + UI | |
| Scan | History | Integration + restart | |
| Scan | Real progress | Real Electron | |
| Results | Selection | E2E | |
| Results | Delete | E2E + Recycle Bin | |
| Results | File Actions | E2E | |
| Results | Double-click | Real Electron | |
| Results | Thumbnails | Large fixture | |
| Comparison | Responsive | Real Electron | |
| Comparison | 2–6 columns | E2E | |
| Comparison | A–F slots | E2E | |
| Comparison | Zoom | Unit + E2E | |
| Comparison | Minimized sections | UI | |
| Comparison | Per-file actions | UI + integration | |
| Comparison | EXIF collapsed | UI | |
| Background | Navigation persistence | E2E | |
| Background | Completion state | E2E | |
| Security | Main authority | Source-lock + tests | |
| Regression | Previous MBs | Full suite | |
| Original Plan | Full compliance | Audit | |

---

# 46. FINAL RULE

The objective is not to make ArchiveMaster merely appear correct.

The objective is to make the implementation:

```text
CORRECT
SAFE
DOCUMENTED
TESTABLE
PERFORMANT
RECOVERABLE
MAINTAINABLE
```

The AI must prefer a smaller, evidence-backed implementation over a large speculative refactor.

**Never break a validated subsystem to implement a new UI requirement.**

**Never claim success without evidence.**

**Never invent functionality that the architecture cannot honestly support.**

**Never sacrifice security or recovery for convenience.**

**Never repeatedly restart the application when integrated testing can safely validate multiple behaviors in one session.**

This document remains the authoritative MB46 contract until explicitly superseded by a newer project decision or master plan.
