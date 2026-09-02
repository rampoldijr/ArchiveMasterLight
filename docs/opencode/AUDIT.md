# ArchiveMaster — Current-State Technical Audit

**Document:** AUDIT.md
**Status:** STALE — Audit from 2026-08-08, predates major recoveries
**Note:** Many findings in §§ 10-11 (resume bugs, state shape, non-atomic writes, identity) have
since been FIXED in `buildState.cjs` and `buildIdentity.cjs`. Consult CURRENT_STATE.md
for current status.

**Date:** 2026-08-08
**Scope:** Read-only audit of the full codebase. No files were modified.
**Purpose:** Handoff to a new architect. Code is the single source of truth; historical docs are suspect and were reconciled in §18.

---

## 1. Project Identity

| Item | Value | Evidence |
|---|---|---|
| Name | @figma/my-make-file (ArchiveMaster) | package.json `name` |
| Version | 0.1.0 (package) vs **2.1.0 (UI)** | package.json `version`; App.tsx:96, App.tsx:2170 hardcode "2.1.0" |
| Description | Electron app to scan a folder, organize media by date/category, copy to output, generate catalog.html | package.json `description` |
| Platform targets | `dist:win` → arm64; `build:desktop` → x64 | package.json scripts + electron-builder config |
| App ID | com.archivemaster.app | electron-builder `appId` |
| Entry points | `electron/main.cjs` (main); `src/main.tsx` (renderer) | — |
| Stack | Electron 33.2.1, React 18.3.1, Vite 6.3.5, TypeScript 5.8.3, Vitest 4.1.10, electron-builder 25.1.8 | package.json |
| Runtime env | Node v24.18.0, npm 11.16.0 | verified live |

**Verdict:** The package version and the UI-reported version disagree (0.1.0 vs 2.1.0). Both the x64 vs arm64 target divergence and the version mismatch must be resolved by the team before release.

---

## 2. Project Structure

```
C:\ronaldo-dev\ArchiveMaster\
├── build\                  installer resources (installer.nsh, icons, etc.)
├── dist\                   Vite build output (renderer)
├── docs\opencode\          team docs (architecture, TECNICAL, etc.)
├── electron\
│   ├── main.cjs            main process (~1757 lines): scan/build/resume/catalog/server/IPC
│   ├── preload.cjs         contextBridge API (43 lines, 31 methods)
│   └── plan.cjs            planning engine (CJS version, 343 lines)
├── guidelines\Guidelines.md
├── node_modules\
├── release\                older build outputs
├── release-new\            "ArchiveMaster Setup 0.1.0.exe" + win-arm64-unpacked
├── scripts\                sign-release.ps1, etc.
├── src\
│   ├── app\App.tsx         monolithic renderer (~2500 lines)
│   ├── app\projectSchema.ts schema + validation + migration (279 lines)
│   ├── app\i18n\index.ts   391 lines, 5 languages
│   ├── engine\             extensions.ts, classify.ts, format.ts, plan.ts (live)
│   │                        imageHashes.ts, deduplicate.ts, deduplicateV2.ts, build.ts (DEAD)
│   ├── engine\__tests__\   4 test files, 41 tests
│   ├── types\electron.d.ts IPC surface (167 lines)
│   ├── main.tsx
│   └── (vite/react entry)
├── .gitignore              present
├── index.html
├── package.json
├── tsconfig.json / tsconfig.node.json
├── vite.config.ts / vitest.config.ts
└── eslint.config.js
```

**No `.git` directory exists** and `git` is not installed on the machine. `.gitignore` exists but there is no repository or history.

---

## 3. Git State

| Check | Result |
|---|---|
| `.git` directory present | **No** |
| `git` executable available | **No** (command not found) |
| `.gitignore` present | Yes |
| Branches / history | None |

**Verdict:** This is a serious gap. There is zero version control and no recovery path. Initialize Git and commit a baseline before any further changes.

---

## 4. Architecture

- **Electron app with a "main-process-heavy" architecture.** All heavy logic (scan, copy, hashing, dedupe, build, resume, catalog HTML) lives in `electron/main.cjs`. The renderer (`App.tsx`) is a thin UI shell over `window.archiveMaster` (a contextBridge API exposed in `preload.cjs`).
- **Preload API:** 31 methods exposed via `contextBridge.exposeInMainWorld("archiveMaster", ...)`, each maps to an `ipcRenderer.invoke` channel handled in main.cjs. All 31 handlers exist (verified); 4 are exposed but never called by the renderer (`ping`, `listFolders`, `startCatalogServer`, `stopCatalogServer`).
- **Event bus:** main pushes progress/status to renderer via `webContents.send` on channels like `scan:progress`, `scan:status`, `scan:complete`, `build:progress`, `build:complete`.
- **State persistence:** `.archive-state.json` in the project folder holds scan results and build state; `build:saveProgress` writes incremental progress into it.
- **Two parallel planning engines:** `electron/plan.cjs` (used by main at runtime) and `src/engine/plan.ts` (TS, used in UI preview/tests) are logically similar but **not identical** (see §9 and §19). This is a maintenance hazard.
- **Multi-process / concurrency:** copies run sequentially; hashing uses `Promise.allSettled` batches; a cluster is clustered via a single-threaded iterative pass; catalog server uses Express in main process.

---

## 5. IPC Audit

Verified every `window.archiveMaster.X` call site in App.tsx against preload.cjs, main.cjs handlers, and electron.d.ts types.

### All 31 methods — mapping & usage

| Method | Preload | Handler in main | Used by App.tsx | Status |
|---|---|---|---|---|
| ping | ✓ | ✓ | — | exposed, unused |
| listFolders | ✓ | ✓ | — | exposed, unused |
| startCatalogServer | ✓ | ✓ | — | exposed, unused |
| stopCatalogServer | ✓ | ✓ | — | exposed, unused |
| (scan group) scanFolder, cancelScan, etc. | ✓ | ✓ | ✓ | used |
| (build group) startBuild, resumeBuild, cancelBuild, getBuildState, etc. | ✓ | ✓ | ✓ | used |
| (project group) loadProject, createProject, openProject, saveProject, etc. | ✓ | ✓ | ✓ | used |
| (misc) getSettings, saveSettings, chooseFile, chooseDirectory, getVersion | ✓ | ✓ | ✓ | used |

### Notes
- **All 31 handlers exist** — no broken channels.
- 4 exposed methods are dead API surface; the catalog server start/stop pair leaks (servers are started but never stopped on quit).
- `getVersion` returns `app.getVersion()` — this is the package version (0.1.0), which conflicts with the UI hardcoded 2.1.0.

---

## 6. Schema Audit

### `src/app/projectSchema.ts` (279 lines)
- **schemaVersion: 2**; defines project file schema: identity (name, created, modified, path), settings (theme, language, advanced?, database?), scan info, folders, file entries, duplicate groups, build state.
- Has `duplicateSettings` with `action` and `similarityThreshold`.
- v1 → v2 migration logic present.
- Strong static validation, exported types used across engine.

### Runtime wiring gaps
- `duplicateSettings.action` is **never applied** — dedupe always behaves one way.
- `similarityThreshold` in schema (percent) vs **hardcoded 95** in main.cjs scan-duplicate clustering — the setting is never read from the project file.
- `Advanced` and `Database` settings are placeholder UI only.
- Persisted settings actually used: `theme`, `language`, `recentProjects` only.

**Verdict:** Schema is well-built and validated, but a large part (duplicate settings, advanced/database) is not wired to runtime behavior.

---

## 7. Scan Engine Audit

- Located in main.cjs: reads source folder recursively, computes size/hash, classifies into media categories via `extensions.cjs` (131 extensions across 10 categories), computes a timestamp if not readable from filename.
- **Hashing is unpooled/over-parallelized** — `Promise.allSettled` over all files at once (memory blow-up on large sets).
- Scan index persisted to `.archive-state.json`; **rewrite is O(n²)** — the whole index is re-serialized roughly every 2000 files.
- Filename parsing: date extraction is heuristic; ambiguous names fall back to category-based naming.
- Duplicate detection in main is single-pass clustering at **hardcoded 95% similarity** (hamming distance over perceptual hash), not the configurable threshold.

### Scalability estimates (from read of the loop shapes)
| Folder size | Risk | Reason |
|---|---|---|
| ≤ 10k files | low | fine |
| ~100k files | medium | memory + serialization time |
| ~500k files | high | O(n²) state writes, unpooled hashing |
| 1M+ files | critical | will likely fail/OOM |

---

## 8. Duplication & Similarity Audit

- **Three hashing implementations exist:** `imageHashes.ts` (browser TS), and the main-process inline `computeImageHash` + hamming-distance clustering. `deduplicate.ts` / `deduplicateV2.ts` (TS engines) are **not imported at runtime** (dead code).
- **Two dedupe engines** (`deduplicate.ts`, `deduplicateV2.ts`) exist in src but **neither runs** in the real app — main.cjs has its own inline clustering. So the tested/documented engines are not what ships.
- This is a triple-maintenance hazard: bugs fixed in TS dead code won't reach production, and vice versa.

---

## 9. Planning Engine Audit

| Aspect | `electron/plan.cjs` (runtime) | `src/engine/plan.ts` (TS/UI) |
|---|---|---|
| Language | CJS | TS |
| Location of output layout | nested dirs preserved for date/category modes | group label sanitized: `/` collapsed to `_` in date and category-by-date modes |
| TB rounding | N/A / different constant | rounded to 1 decimal in some branches |
| Consumed by | main.cjs (real builds) | UI preview + tests |
| Risk | **divergence → different folder layout between preview and actual copy** | same |

**Verdict:** plan.cjs and plan.ts must be unified into one implementation used by both preview and build.

---

## 10. Build Engine Audit

- Build engine (main.cjs) walks the scan index, creates the target layout, copies files, and appends entries to `catalog.html`.
- **Critical bug (resume):** In `copyOne`, when a file's verification (hash/size) fails, the file is still pushed into the `copied` set → on resume it is treated as already copied and **skipped silently**. (main.cjs ~L1503–1520.)
- **Critical bug (state):** `build:saveProgress` writes a **different shape** (`{ buildId, paused, timestamp }`) over `.archive-state.json`, which the scan resume and schema expect to be the scan/build index shape. On process restart the state file may be unusable.
- **State writes are non-atomic** (write-then-rename not used) → partial/corrupt `.archive-state.json` on crash or kill.

---

## 11. Build State & Resume Audit

- Resume path reads `.archive-state.json` and continues from `state.outputPath`.
- **Identity check is only `outputPath`** — planId/scanId are NOT part of resume identity. Changing the plan settings but keeping the same output folder lets a stale build resume into a new plan's layout.
- Because of §10 (verify-fail still marked copied) and §10 (shape overwrite), resume can silently skip files or fail to read state.

### Ranked data-integrity risks (top items)
1. verify-fail files silently omitted on resume (corruption of output).
2. saveProgress overwrites scan index shape → lost scan/build state.
3. resume identity bound only to outputPath.
4. non-atomic state write → partial state file.
5. plan engine divergence → preview ≠ actual output layout.

---

## 12. Catalog HTML Audit

- `catalog.html` is generated by main.cjs: header, folder tree / index, file cards grouped by category/date.
- Thumbnails and media previews are embedded; large catalogs will be large HTML files.
- Catalog server (Express) can serve the catalog but `startCatalogServer`/`stopCatalogServer` are exposed-but-unused and **never stopped** (leak).
- `delete` operation on the server route reads the body without a size limit (unbounded).

---

## 13. Settings Audit

- Persisted: `theme`, `language`, `recentProjects`.
- Advanced/Database panels in Settings UI are placeholders (no persistence, no behavior).
- `duplicateSettings` (action, threshold) present in schema but not consumed at runtime.
- No settings migration story beyond schema v1→v2.

---

## 14. i18n Audit

- `src/app/i18n/index.ts` (391 lines): dictionaries for **en, pt, es, de, fr**.
- **Only the permission modal** calls `t()`; the rest of the UI is hardcoded English strings.
- Language setting is persisted and selectable, but switching it has almost no visible effect.

---

## 15. UI Structure

- `App.tsx` (~2500 lines) is a **monolith**: all screens (Welcome, Project open, Scan, Preview, Build, Settings, Files, Search, Permission modal, About) in one file.
- **Permission modal is never shown** (state only ever `false`) — dead UI.
- Files/Search views show disc column but it is always `DISC_TBD` — the actual disc data is never populated.
- UI version "2.1.0" hardcoded in two places vs package 0.1.0.

---

## 16. Testing Audit

| Run | Result |
|---|---|
| `npm run typecheck` (tsc --noEmit) | PASS |
| `npm run lint` (eslint flat, max-warnings 0) | PASS |
| `npx vitest run` | PASS — 4 files, 41 tests, 281ms |
| `node --check` on main.cjs / preload.cjs / plan.cjs | PASS |

- Coverage only exercises the TS engine: `classify.test.ts` (15), `format.test.ts` (13), `plan.test.ts` (8), `deduplicate.test.ts` (5).
- **No tests for schema, IPC, scan, build, resume, or catalog** — the areas with the critical bugs.
- **No `test` script in package.json** (only `test:ui`, `test:watch`); docs reference `npm run test` (broken).
- Note: the tested `plan.ts`/`deduplicate.ts` may not be the code that ships (main.cjs has its own implementations).

---

## 17. Errors & Warnings

- ESLint/tsc/vitest all clean.
- No `TODO`/`FIXME`/`XXX`/`@ts-ignore`/`eslint-disable` anywhere in `src/` or `electron/`.
- The critical resume bugs in §10/§11 do not throw — they fail silently, which is why lint/typecheck pass.

---

## 18. Docs vs Code Reconciliation

| Doc claim | Reality |
|---|---|
| Version 0.0.3 | package 0.1.0, UI 2.1.0 |
| `npm run test` exists | no `test` script (only `test:ui`, `test:watch`) |
| duplicate threshold setting "Implementado" | hardcoded 95 in main; setting unused |
| dedupe/hash engines as documented | dead TS code; main has its own inline versions |
| plan behavior as documented | plan.ts (tests) diverges from plan.cjs (runtime) |
| TECNICAL.md (docs/opencode/TECNICAL.md, 473 lines) | largely consistent; only the above exceptions |

**Verdict:** TECNICAL.md is reliable; the older docs contain stale version/test/threshold claims.

---

## 19. Feature Status (23-item condensed table)

| # | Feature | Status |
|---|---|---|
| 1 | Folder scan (recursive, classify, hash) | Implemented (risks: perf §7) |
| 2 | Duplicate detection | Implemented, threshold hardcoded, engines diverge |
| 3 | Plan/preview layout | Implemented, plan.cjs vs plan.ts divergence |
| 4 | Build & copy | Implemented (resume bugs §10) |
| 5 | Resume | Implemented (identity + state bugs §11) |
| 6 | catalog.html generation | Implemented (perf risk §12) |
| 7 | Catalog local server | Implemented, leaks, unused |
| 8 | Settings (theme/language/recent) | Implemented |
| 9 | Settings advanced/database | Placeholder only |
| 10 | i18n 5 languages | Implemented but only permission modal translated |
| 11 | Permission modal | Dead (never triggered) |
| 12 | Disc assignment | UI placeholder (always DISC_TBD) |
| 13 | Search / Files views | Implemented, disc column dummy |
| 14 | Version display | Mismatch 0.1.0 vs 2.1.0 |
| 15 | Installer (electron-builder) | Implemented (arm64; x64 script mismatch) |
| 16 | Signing script | Implemented (scripts/sign-release.ps1) |
| 17 | Auto-update | Not present |
| 18 | Unit tests (engine) | Present (41) |
| 19 | IPC type safety | electron.d.ts present; 4 unused methods |
| 20 | Schema v2 + migration | Implemented |
| 21 | Dev hot-reload (Vite) | Present |
| 22 | Git version control | **Absent** |
| 23 | `test` npm script | **Missing** |

---

## 20. Technical Debt (ranked)

**Critical**
1. No version control (Git absent).
2. copyOne verify-fail files still marked copied → silent data loss on resume.
3. saveProgress writes incompatible shape over scan state.
4. Resume identity only outputPath.

**High**
5. plan.cjs vs plan.ts divergence.
6. Dead engines (imageHashes/deduplicate/deduplicateV2/build) vs inline main implementations — 3 hash impls, 2 dedupe impls.
7. Unpooled hashing + O(n²) state writes → poor scaling.
8. Non-atomic state writes.

**Medium**
9. Catalog server leak; unbounded delete body.
10. i18n only partially used; version/UI mismatch; x64/arm64 mismatch.
11. No tests for scan/build/resume/schema/IPC; missing `test` script.
12. Permission modal / disc column / advanced+database settings dead UI.

**Low**
13. 4 unused IPC methods; docs version/test claims stale.

---

## 21. Data Integrity Risks (ranked)

1. Resume silently omits files whose verify failed (§10).
2. saveProgress overwrites `.archive-state.json` shape → lost/corrupt state (§10).
3. Resume identity bound only to outputPath (§11).
4. Non-atomic state write → partial file on kill/crash (§10).
5. Preview layout (plan.ts) ≠ built layout (plan.cjs) → user surprise (§9).
6. Duplicate detection uses hardcoded threshold, ignoring configured setting (§6/§8).
7. Catalog served/leaked server + unbounded delete body (§12).
8. Version mismatch may mislead support/debugging (§1).
9. No Git → no rollback for any of the above (§3).
10. Dead-code divergence: fixes in TS engines never reach production (§8).
11. Unpooled hashing on large sets → OOM/instability (§7).
12. O(n²) serialization on 500k+ files (§7).
13. Unbounded thumbnail/embed catalog growth (§12).

---

## 22. Recommended Development Order

1. `git init` + baseline commit (today, before anything else).
2. Fix `copyOne` verify-fail → `copied` bug (critical, silent data loss).
3. Fix `build:saveProgress` shape clash with scan state (critical).
4. Bind resume identity to planId+scanId; make state writes atomic.
5. Unify plan.cjs / plan.ts into a single implementation (runtime + preview + tests).
6. Wire `duplicateSettings.action` + `similarityThreshold` into main.cjs clustering; delete dead engines or make them canonical.
7. Add tests for schema, IPC, scan, build, resume, catalog (cover the critical paths).
8. Fix catalog server leak + bound delete body.
9. Resolve version/UI-version and x64/arm64 target mismatches.
10. Implement i18n across the UI; activate permission modal or remove; populate disc data or hide column.
11. Add `test` script to package.json; update stale docs.

---

## 23. Files to Touch Next (ranked)

1. `electron/main.cjs` — copyOne verify bug, saveProgress shape, resume identity, atomic writes, threshold wiring, catalog server stop.
2. `electron/plan.cjs` + `src/engine/plan.ts` — unify.
3. `src/engine/imageHashes.ts`, `deduplicate.ts`, `deduplicateV2.ts`, `build.ts` — delete or adopt.
4. `package.json` — add `test`, fix version, fix target scripts.
5. `src/app/projectSchema.ts` — wire duplicateSettings; extend if needed for planId/scanId.
6. `src/app/App.tsx` — version constant, dead UI, i18n hooks.
7. `electron/preload.cjs` + `src/types/electron.d.ts` — prune unused methods.
8. `docs/opencode/*` — reconcile stale claims.
9. New: `.git/` baseline.

---

## 24. Architectural Rules (invariants)

1. **One planning engine.** Never maintain plan.cjs and plan.ts as separate truth.
2. **One hashing/duplication implementation.** Never have inline main-process versions alongside dead TS engines.
3. **State file is the single source of truth.** Only one owner writer; writes must be atomic (temp + rename).
4. **Resume must be deterministic.** Bind to planId+scanId, not outputPath.
5. **Never mark a file copied unless verified.** verify-fail = not copied.
6. **Settings are actually used.** Every persisted setting must map to runtime behavior; remove or implement placeholders.
7. **Version is a single source.** App version and UI version must come from one place (app.getVersion()).
8. **IPC surface is minimal and typed.** Expose only what the renderer calls; keep electron.d.ts in sync with preload.
9. **Tests cover shipping code.** Tests must exercise what actually runs (main.cjs logic via extracted modules), not dead engines.
10. **No silent failures.** Any copy/verify/state error must surface to the renderer or log, never vanish.

---

## 25. Executive Summary

**State:** ArchiveMaster is a working, tested-in-engines Electron app (Electron 33, React 18, Vite 6, TS 5.8) that scans, plans, builds, resumes, and generates a catalog. Typecheck, lint, and 41 unit tests all pass. The engine-layer (classify/format/plan) is healthy and documented.

**Top 10 facts to know:** (1) Not a git repo; no recovery. (2) All heavy logic in main.cjs; renderer is thin. (3) Two critical silent resume bugs (§10). (4) plan.cjs vs plan.ts diverge. (5) Dead TS engines vs inline main implementations (3 hashers, 2 dedupes). (6) Threshold hardcoded 95; settings unwired. (7) O(n²) state writes + unpooled hashing. (8) Only permission modal is translated; version/UI mismatch; x64/arm64 mismatch. (9) No test script; no tests for the critical paths. (10) TECNICAL.md is reliable; older docs stale.

**Top 10 risks:** see §21 (1–10).

**Next phase:** See §22. First action: `git init` + baseline commit; then fix the two critical resume bugs; then unify plan engines; then wire settings; then add integration tests; then resolve version/target mismatches; then complete i18n/UI.

**Confidence ratings:**
- HIGH: IPC surface (31 methods, all handlers exist, 4 unused) — verified by grep cross-reference.
- HIGH: typecheck/lint/test/parse all green — executed live.
- HIGH: dead-code determination (imageHashes/deduplicate/build not imported) — verified via import graph.
- HIGH: critical bugs (copyOne verify, saveProgress shape, resume identity, non-atomic writes) — read from source.
- MEDIUM: scalability figures — estimated from loop shapes, not benchmarked.
- LOW: exact line numbers inside main.cjs — stable for the current file but will shift as it is edited.
