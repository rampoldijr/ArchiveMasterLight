# ArchiveMaster — Development Rules

**Document:** DEVELOPMENT_RULES.md  
**Status:** CANONICAL  
**Canonical For:** Mandatory development workflow  
**Last Verified:** 2026-09-08 (MB50.02-E)  

These rules are mandatory for all development work, whether manual or AI-assisted (OpenCode).

---

## RULE 0 - ENGLISH IS THE IMMUTABLE APPLICATION LANGUAGE (MB50.02-E)

All user-facing ArchiveMaster text MUST be English: buttons, labels, headings,
descriptions, status messages, warnings, errors, dialogs, confirmations,
validation messages, empty states, progress messages, Scan Result, Archive
Plan, Destination Folders, Source Folders, Build messages, capacity messages
and continuation messages.

No other language may be introduced into the user interface. This is a
product-level invariant, not a preference. Never ship a Portuguese, Spanish,
German, French or other localized string in user-facing application text.

Architecture, IPC, code comments, documentation, test names and reports may
use English (and should), but only English is permitted in the UI.

---

## RULE 1 — NO UNAUTHORIZED GIT RESTORE

Never restore source files from Git unless explicitly instructed.

Never use:
```
git checkout -- <file>
git restore <file>
git revert <commit>
git reset --hard
```
to recover from an implementation problem without explicit authorization.

**Why:** App.tsx was previously restored from git during failed JSX splicing, reverting
to a pre-FIX-13 version and losing BUILD UI fixes, FilesPage, and Pause/Save/Resume.

---

## RULE 2 — PREFER SURGICAL EDITS OVER REWRITES

Never rewrite a working subsystem simply because a new implementation is easier.
Modify only the lines that need changing. Keep the scope minimal.

---

## RULE 3 — AUDIT BEFORE MODIFYING

Before modifying any subsystem:
1. Read PROJECT_MEMORY.md
2. Read SYSTEM_INDEX.md (identify affected files)
3. Read CURRENT_STATE.md (understand what exists)
4. Read this DEVELOPMENT_RULES.md
5. Read the subsystem's canonical architecture document
6. Read the ACTUAL current source code (do not trust old docs)
7. Identify invariants that must be preserved

---

## RULE 4 — MANDATORY WORKFLOW

```
READ → AUDIT → PLAN → PATCH → TEST → VERIFY → DOCUMENT → REPORT
```

Never skip steps. Never declare completion after compile alone.

---

## RULE 5 — DO NOT MODIFY UNRELATED SUBSYSTEMS

When working on BUILD ARCHIVE, do not modify FilesPage or Files module.
When working on FILES, do not modify BUILD ARCHIVE or build backend.
When restoring renderer functions, do not modify backend handlers.

---

## RULE 6 — REUSE EXISTING ARCHITECTURE

Do not create duplicate IPC handlers, persistence systems, or identity systems
when an existing service already provides the required functionality.

**Examples of reuse:**
- Build state → `electron/buildState.cjs` (atomic persistence)
- Build identity → `electron/buildIdentity.cjs` (fingerprint validation)
- File operations → `electron/fileOperations.cjs` (copy/move/delete)
- Filesystem → `electron/fileSystem.cjs` (listing/search/locations)

---

## RULE 7 — DO NOT REMOVE EXISTING FUNCTIONALITY

Do not remove or disable working features to simplify implementation.
If a function is dead code, document that it is dead before removing it.
If a feature is temporarily missing, document it as a known issue.

---

## RULE 8 — COMPLETION REQUIRES VERIFICATION

Never declare an implementation complete solely because compilation succeeds.

Minimum verification:
1. `npm run lint` — 0 errors, 0 warnings
2. `npx tsc --noEmit` — 0 errors
3. `npm run build:web` — success
4. `npx vitest run` — all passing
5. `node scripts/check-build-ui.cjs` — all PASS
6. `npm run dev:desktop` — runtime verification (for UI changes)

---

## RULE 9 — RUNTIME VERIFICATION REQUIRED FOR UI

If the change affects the renderer UI (new buttons, new components, changed layout),
run `npm run dev:desktop` and verify manually. Compile-time checks are not sufficient.

---

## RULE 10 — DOCUMENTATION MUST BE UPDATED

Every meaningful architectural change must update the relevant documentation:
- Subsystem architecture document
- CURRENT_STATE.md (if feature status changed)
- CHANGELOG.md (new entry)
- check-build-ui.cjs (if invariants changed)

If a change does not affect documentation, the final report must state:
"Documentation reviewed — no update required."

---

## RULE 11 — PRESERVE CRITICAL INVARIANTS

Every change must preserve the invariants listed in PROJECT_MEMORY.md.

Key invariants to verify:
- `currentStepIdx` starts at -1
- Expected Result absent
- Building Archive absent
- `suggestProjectName()` module-level
- `<FilesPage />` rendering (JSX syntax)
- No hardcoded Windows paths in renderer

---

## RULE 12 — FILESPAGE RENDERING

FilesPage must always be rendered as:
```tsx
<FilesPage />
```
Never as:
```tsx
FilesPage()
```
The plain function call form causes a Rules of Hooks white-screen crash.

---

## RULE 13 — FILESPAGE ISOLATION

Do not modify `src/app/components/FilesPage.tsx` when working on BUILD ARCHIVE,
settings, or any other subsystem unless explicitly required and approved.

---

## RULE 14 — RENDERER-ONLY RESTORATION

When backend functionality already exists and only the renderer UI is missing,
do not modify backend files. Restore only the renderer connections.

---

## RULE 15 — CROSS-PLATFORM PATHS

Never introduce Windows-only paths (`C:\`, `D:\`, hardcoded backslashes) into
renderer code. All filesystem access must go through the IPC abstraction layer
which handles platform-specific path normalization.

---

## RULE 16 — NO DUPLICATE IPC CONTRACTS

Do not create new IPC handlers that duplicate existing functionality.
Before adding an IPC channel, check:
- `electron/preload.cjs` — is it already exposed?
- `electron/main.cjs` — does a handler already exist?
- `src/types/electron.d.ts` — is the type already declared?

---

## RULE 17 — NO SILENT BEHAVIOR CHANGES

Do not silently change user-visible behavior. If a button changes meaning,
a feature changes its workflow, or a state transition changes, document it.

---

## RULE 18 — VERSION CONTROL

Initialize Git (`git init`) and create a baseline commit before further major changes.
This project has experienced regressions without version history to recover from.

---

## RULE 19 — VALIDATION SCRIPT

Before completing any implementation, verify:
1. Tests pass: `npx vitest run`
2. TypeScript clean: `npx tsc --noEmit`
3. Lint clean: `npm run lint`
4. Build succeeds: `npm run build:web`
5. BUILD UI invariants pass: `node scripts/check-build-ui.cjs`

---

## RULE 20 — DOCUMENTATION SHELF LIFE

Documentation must be reviewed after changes affecting:
- Architecture
- Public IPC contracts
- Filesystem behavior
- Data/state model
- BUILD lifecycle
- Files architecture
- UI behavior
- Security
- Performance
- Cross-platform behavior
- Dependencies
- Tests
- Release/versioning
- Development workflow
