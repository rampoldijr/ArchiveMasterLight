### Fixed — AM-GLOBAL-SEARCH-CORRECTION-001 — Global Search Path Resolution, Dash Normalization & Offline Safety Acceptance (2026-10-21)

- **Final Acceptance (`ACCEPT — VALIDATED`):** Formally accepted following authoritative user manual validation across all five (5) functional scenarios on 21 October 2026 in live running ArchiveMaster application.
- **Problem A — Project Name Normalization:** Fixed project name matching discrepancies caused by trailing spaces and Unicode dashes (en-dash, em-dash, etc.) by implementing unified `normalizeDashes()` and trimmed case-insensitive comparison across renderer and main process.
- **Problem B — Disk-Folder Path Resolution:** Preserved exact project name whitespace in `enrichResult` (`project.projectName || project.projectBaseName`) so that disk-folder paths match real physical directory structures (e.g. `<ProjectName> - DISC_001`).
- **Problem C — Bounded Concurrency & Offline Preservation:** Replaced synchronous existence checks with bounded asynchronous `fs.access` checks (up to 16 workers) in `search:global`. Preserved search results for offline destinations with explicit `NOT CONNECTED` / `OFFLINE` status instead of dropping results. Integrated `SearchRequestSequencer` in `GlobalSearchPage.tsx` to eliminate UI search race conditions.
- **Verification Evidence:** Prior technical analysis verified 881 file paths across 6 disks without catalog alterations. User confirmed live application restart, project search, real path resolution on `D:` and `H:`, offline destination handling, and dynamic re-recognition upon reconnection. Automated test suite: 64/64 PASS across 7 search test files; `tsc --noEmit` 0 errors. Canonical report: `docs/opencode/ARCHIVEMASTER_GLOBAL_SEARCH_INDEX_SAFETY_CORRECTION_REPORT.md`.

---

### Added — AM-V2.5.1-FIRST-RUN-ISOLATION-PATCH-001 — User Data Isolation Patch Release (2026-10-04)

- **Development and Packaged Production User Data Isolation:** Isolated development runtime user data to `%APPDATA%\ArchiveMaster-Dev` and packaged production runtime to `%APPDATA%\ArchiveMaster`.
- **First-Run Clean State Guarantee:** Fresh production installations start 100% clean with zero development mock projects, scan records, or test caches.
- **Deterministic Test Override:** Environment variable `ARCHIVEMASTER_USER_DATA` enables isolated testing environments.
- **Zero Data Loss on Upgrade:** Upgrades and existing production installations preserve user registries, projects, settings, and histories intact.
- **Quality Matrix:** 177 / 177 test files passed (2,376 tests), `tsc --noEmit` 0 errors, `vite build` 0 exit code.

---

### Added — AM-GEMINI-006 — Certified Restoration Point (Multi-Destination Build Lifecycle Validated) (2026-09-27)

- **Certified Restoration Point (`v2.3.0-certified-multidestination`):** Established immutable baseline freezing the complete, real-world validated multi-destination build lifecycle across ArchiveMaster.
- **Physical Filesystem Authority & False Exhaustion Prevention:** Eliminated internal byte double-counting accumulators in production builds. Derived available capacity directly from dynamic `fs.statfs` free space adjusted for safety margin. Verified that multiple DISCs write sequentially to active destinations without premature exhaustion.
- **Exhausted Destination Locks & Forward Progression:** Preserved locked exhausted-destination invariants across continuations and restarts. Exhausted destinations remain visible, non-editable, non-reusable, and preserved in project history.
- **Resumption & Bit-for-Bit Preservation:** Verified that Continuation resumes from the exact incomplete DISC on the next active destination without rewriting completed DISCs.
- **Comprehensive Quality Matrix:** 146 / 146 test files passed (2,137 tests), `tsc --noEmit` 0 errors, `vite build` 0 exit code, real filesystem write tests passed.

---

### Added — SYS1.07 — Final System Foundation Certification (2026-09-10)

- **Comprehensive System Foundation Certification & Freeze:** Audited, cross-checked, and certified all nine (9) System Foundation milestones (MB50, FD2.08, SYS1.00, SYS1.01, SYS1.02, SYS1.03, SYS1.04, SYS1.05, SYS1.06, BH1.00) establishing the entire foundational platform as CERTIFIED and FROZEN.
- **Cross-Subsystem Verification:** Verified full coherence across main process authority, IPC input sanitization, navigation origin containment, prototype pollution defense, universal atomic persistence with serialized writeChains, corruption quarantine (\`.corrupt-*\`), deterministic lifecycle management, graceful job interruption, dual-file rotating diagnostics with credential redaction, live SHA-256 duplicate deletion authority (visual matches strictly blocked), build history historical truth, and bounded resource governance.
- **Zero \`stats.atime\` Prohibition:** Confirmed zero references to \`stats.atime\` across all date classification, change detection, file sorting, reconciliation, and state persistence logic.
- **Reference Dataset Immutability Verified:** Confirmed reference test dataset \`Geral\` is 100% bit-for-bit pristine and untouched (1,468 files, 151 dirs, 2,845,997,942 bytes).
- **Comprehensive Automated Test Matrix:** 132 / 132 Vitest test files passing (2,063 tests); all ten (10) E2E foundation test suites passing cleanly; \`tsc --noEmit\` passing with 0 errors; production web bundle building cleanly. 0 unauthorized git commits.

---

### Added — SYS1.06 — Performance & Resource Governance (2026-09-10)

- **Worker Concurrency Clamping & Queue Governance:** Standardized worker concurrency limits across the application (`runPool` in `electron/main.cjs` and `electron/buildExecution.cjs` strictly clamped to `[1, 16]`, `duplicateEngine` clamped to 4, `archiveVerifier` clamped to 4) to eliminate uncontrolled thread spawning and process starvation.
- **AI Inference Concurrency Governance:** Enforced `MAX_CONCURRENT_INFERENCES = 2` on `ollama:infer` in `electron/main.cjs`, rejecting excess simultaneous inference requests with structured error `concurrency-limit-exceeded` to protect system memory and local LLM execution.
- **Filesystem Search Early Termination:** Optimized `searchDirectory` in `electron/fileSystem.cjs` to immediately halt directory tree traversal once the maximum result count (`maxResults = 500`) is reached, preventing unbounded disk traversal on large file structures.
- **Scan Pagination Bounds Clamping:** Hardened `scan:loadPage` in `electron/main.cjs` by validating and clamping offset (`>= 0`) and page limit (`[1, 1000]`).
- **Memory & Lifecycle Telemetry Availability:** Verified and certified `appLifecycle.getLifecycleState` memory telemetry (RSS, heapTotal, heapUsed, external memory) and active operation tracking across all running subsystems.
- **Strict Invariants Preserved:** MB50 core archive engine frozen. FD2.08 duplicate deletion engine frozen. `stats.atime` strictly prohibited across all persistence, state, and change detection logic. Reference dataset `Geral` verified 100% bit-for-bit untouched (1,468 files, 151 dirs, 2,845,997,942 bytes). Zero backup terminology. 0 unauthorized git commits. All 131 Vitest test files passing (2,050 tests); `tsc` and `vite build` passing cleanly.

---

### Added — SYS1.05 — Data & Persistence Integrity (2026-09-10)

- **Universal Atomic Persistence & Write Chaining:** Standardized temporary-file-and-rename mechanics (`writeJsonAtomic`, `writeJsonAtomicSync`) in `electron/persistenceIntegrity.cjs` with unique PID + timestamp + random temporary names and in-process mutex chaining (`writeChains`) to serialize overlapping concurrent writes and eliminate truncation risks from process interruption.
- **Universal Quarantine & Non-Destructive Auto-Recovery:** Implemented automatic quarantine (`.corrupt-<timestamp>`) and default fallback recovery across all persistent stores (`settings.json`, `build-history.json`, `error-history.json`, `scan-history.json`, `cleanup-history.json`, `job-state.json`, `project-registry.json`), ensuring zero crashes while preserving corrupted data for forensic analysis.
- **Schema Version Governance & Deserialization Defense:** Added schema version validation against unsupported future versions and deep prototype-pollution sanitization (`sanitizeHydratedData`) stripping `__proto__`, `constructor`, and `prototype` keys during state hydration.
- **Stale Temporary File Lifecycle Management:** Created `cleanStaleTempFiles` utility to safely unlink orphaned `.tmp-*` files exceeding 24 hours without affecting active in-flight temporary files or authoritative data.
- **Startup Operation State Reconciliation:** Reinforced startup reconciliation to rehydrate incomplete operations from previous sessions as `interrupted` with `resultAvailable: false`, preventing false completion reports or unverified auto-resumptions.
- **Strict Invariants Preserved:** MB50 core archive engine frozen. FD2.08 duplicate deletion engine frozen. `stats.atime` strictly prohibited across all persistence, state, and change detection logic. Reference dataset `Geral` verified 100% bit-for-bit untouched (1,468 files, 151 dirs, 2,845,997,942 bytes). Zero backup terminology. 0 unauthorized git commits. All 130 Vitest test files passing (2,038 tests); `tsc` and `vite build` passing cleanly.

---

### Added — SYS1.04 — Security & Trust Boundary Hardening (2026-09-10)

- **BrowserWindow & WebContents Navigation Containment:** Implemented strict navigation controls in `electron/main.cjs` and `electron/securityPolicy.cjs`, intercepting and blocking unauthorized popups via `setWindowOpenHandler` (`{ action: 'deny' }`) and bounding window navigation via `will-navigate` to verified local app origins in both development (Vite dev server) and production (`file://.../dist/index.html`).
- **Session Permission Hardening:** Configured `session.defaultSession.setPermissionRequestHandler` to unconditionally reject all unsolicited device, hardware, and web permission requests from the renderer.
- **Media Streaming Protocol Hardening:** Hardened `protocol.handle('media')` with server-side validation rejecting non-absolute paths, relative traversals (`..`), null bytes, control characters, non-existent files, directories, and blocked executable/script extensions (`.exe`, `.dll`, `.bat`, `.cmd`, `.ps1`, `.vbs`, `.sh`, etc.).
- **IPC Input Validation & Prototype Pollution Defense:** Created `validateSafePath` and `sanitizeIpcPayload` in `electron/securityPolicy.cjs` to guard IPC channels against prototype pollution (`__proto__`, `constructor`, `prototype`) and malformed path injection.
- **Catalog Server Security Verification:** Re-certified embedded catalog HTTP server (`safeResolve`, `isProtectedCatalogPath`) binding exclusively to `127.0.0.1:0` with strict path containment and protected infrastructure file access restrictions.
- **Destructive Operation Safety Authority:** Verified and re-certified `electron/duplicateCleanup.cjs` (`validateCandidate`) requiring bitwise exact SHA-256 equivalence verified by the main process and allowed-roots containment; visual duplicate deletion remains strictly blocked (`status: 'BLOCKED'`).
- **Strict Invariants Preserved:** MB50 core archive engine frozen. FD2.08 duplicate deletion engine frozen. Reference dataset `Geral` verified 100% bit-for-bit untouched (1,468 files, 151 dirs, 2,845,997,942 bytes). Zero backup terminology. 0 unauthorized git commits. All 129 Vitest test files passing (2,022 tests); `tsc` and `vite build` passing cleanly.

---

### Added — SYS1.03 — Diagnostics, Observability & Error History (2026-09-10)

- **Unified Canonical Diagnostics Pipeline:** Integrated all system telemetry through `electron/loggingService.cjs`, eliminating duplicate logging pipelines and attaching structured metadata (`subsystem`, `operationId`, `errorCode`, `durationMs`, `details`) to all diagnostic events.
- **Universal Subsystem Taxonomy:** Standardized subsystem categorization (`CORE`, `SCAN`, `BUILD`, `VERIFY`, `LIFECYCLE`, `PERSISTENCE`, `FILESYSTEM`, `SERVER`, `IPC`, `SECURITY`, `DUPLICATE_FINDER`, `UI`, `RENDERER`, `RECOVERY`, `APPLICATION`, `GENERAL`) across main and renderer processes.
- **Persistent Error History Store (`ErrorHistoryStore`):** Created `electron/errorHistory.cjs` providing a persistent, bounded (100 entries), queryable error store backed by `error-history.json` with 60-second duplicate collapsing and atomic write boundaries.
- **Automated Quarantine & Healing:** Implemented automatic corruption isolation (`.corrupt-<timestamp>`) for error history data, guaranteeing zero-crash resilience on malformed or truncated store files.
- **Global Error & Renderer Telemetry Capture:** Added centralized exception handlers for `uncaughtException` and `unhandledRejection` in `electron/main.cjs` and secure IPC endpoint `diagnostics:reportRendererError` for renderer error boundary reporting.
- **Privacy-Preserving Redaction:** Implemented deep string and object sanitization protecting API keys, Bearer tokens, passwords, and user home directories across logs, error histories, and export bundles.
- **Enhanced Diagnostics UI:** Upgraded `src/app/components/SettingsPage.tsx` with dual-tab navigation (Application Logs & Error History), live severity and subsystem filters, instant text search, expandable error details/stack traces, and one-click diagnostics export.
- **Strict Invariants Preserved:** MB50 core archive engine and FD2.08 duplicate deletion engine remain frozen. Reference dataset `Geral` verified 100% bit-for-bit untouched (1,468 files, 151 dirs, 2,845,997,942 bytes). Zero backup terminology. 0 unauthorized git commits. All 128 Vitest test files passing (1,994 tests); `tsc` and `vite build` passing cleanly.

---

### Added — SYS1.02 — Application State, Lifecycle & Recovery (2026-09-10)

- **Application Lifecycle Manager (`LifecycleManager`):** Implemented centralized lifecycle tracking in `electron/appLifecycle.cjs` governing deterministic lifecycle transitions (`initializing` -> `ready` -> `shutting_down` -> `terminated`) with uptime tracking, process ID awareness, active operations aggregation, and memory telemetry.
- **Graceful Shutdown Coordinator:** Added `before-quit` application intercept executing timeout-protected shutdown hooks to safely abort active workspace scans, builds, duplicate analyses, verifications, and inferences, and close embedded catalog HTTP servers.
- **Interrupted Operations Governance:** Implemented active job reconciliation on shutdown and application restart, ensuring any job in `running` or `cancelling` state is marked as `interrupted` with explicit diagnostic messages, eliminating false completion reports or orphaned tasks.
- **Universal Non-Destructive Quarantine & Fallback:** Integrated automated quarantine recovery (`.corrupt-<timestamp>`) and safe default initialization across all JSON persistence modules (`settings.json`, `build-history.json`, `scan-history.json`, `cleanup-history.json`, `job-state.json`), preventing startup crashes and ensuring corrupted data is preserved non-destructively for post-mortem analysis.
- **Atomic Persistence Guarantee:** Standardized atomic write mechanics (`.tmp-<pid>-<time>` -> rename) across all storage modules, eliminating file truncation risks from power cuts or abrupt process termination.
- **Idempotent Cancellation API:** Hardened cancellation endpoints (`scan:cancel`, `files:duplicates:cancel`, `build:cancel`, `archive:verifyCancel`, `ollama:infer:cancel`) to guarantee idempotent responses without errors or race conditions on redundant calls.
- **Authoritative Main State Probe:** Added `app:getLifecycleState` IPC endpoint and preload bridge exposing main process lifecycle state, operation counts, and memory statistics to the sandboxed renderer.
- **Strict Invariants Preserved:** MB50 core archive engine frozen. FD2.08 duplicate deletion engine frozen. Reference dataset `Geral` verified 100% bit-for-bit untouched (1,468 files, 151 dirs, 2,845,997,942 bytes). Zero backup terminology. 0 unauthorized git commits. All 127 Vitest test files passing (1,983 tests); `tsc` and `vite build` passing cleanly.

---

### Added — BH1.00 — Build History & Archive Lifecycle (2026-09-10)

- **Persistent Build History Storage (`BuildHistoryStore`):** Implemented schema-versioned, atomic JSON persistence in `electron/buildHistory.cjs` storing complete archive lifecycle events (project name, build ID, creation timestamps, durations, file/byte counts, disc allocations, source folders, error details, and verification summaries) to `build-history.json` with automated quarantine recovery on corrupted input.
- **Historical Truth Principle & Live Availability Evaluation:** Architected the lifecycle system to decouple historical build records from ephemeral filesystem states. Evaluates real-time availability states (`AVAILABLE`, `MISSING`, `DESTINATION_UNAVAILABLE`, `INACCESSIBLE`) dynamically, ensuring records are never purged when archive destinations are moved, deleted, or unmounted.
- **Non-Destructive History Removal Guarantee:** Strictly enforced the invariant `Remove History Record ≠ Delete Archive`. Added IPC channels `history:remove` and `history:clear` allowing users to prune metadata entries from the history index without touching or unlinking any physical files or discs on disk.
- **Enhanced Build History Dashboard UX:** Upgraded `src/app/components/BuildHistoryDashboard.tsx` with top status metric cards (Total Archives, Completed, Verified Healthy, Issues, Files Preserved), live in-progress build banners, instant search, status filtering, deterministic multi-attribute sorting, and a non-destructive delete confirmation dialog.
- **5-Language Internationalization for History:** Added complete translation dictionaries for English (`en`), Portuguese (`pt`), Spanish (`es`), German (`de`), and French (`fr`) across all build history metrics, statuses, labels, and modal dialogs.
- **Comprehensive Unit & E2E Validation:** Authored `electron/__tests__/buildHistory.test.cjs` (50 unit tests `BH1-01` to `BH1-50`) and `scripts/e2e/suite-bh1-00-history.cjs` (6-step integration suite).
- **Strict Invariants Preserved:** Exact duplicates remain 100% SHA-256 bitwise authoritative. Visual duplicate automated deletion remains strictly blocked (`status: 'BLOCKED'`) in `duplicateCleanup.cjs`. MB50 core engine frozen. Reference dataset `Geral` verified 100% bit-for-bit untouched (1,468 files, 151 dirs, 2,845,997,942 bytes). 0 unauthorized git commits. All 126 test files passing (1,970 tests); `tsc` and `vite build` passing cleanly.

---

### Added — SYS1.01 — System-Wide Integration, Regression & Production Hardening (2026-09-10)

- **Dynamic Navigation Localization Reactivity:** Hardened `src/app/App.tsx` sidebar navigation (`navGroups`) to dynamically evaluate `t(language, ...)` at render time, ensuring instantaneous UI localization updates when language changes across English (`en`), Portuguese (`pt`), Spanish (`es`), German (`de`), and French (`fr`).
- **IPC Server-Side Clamping & Validation:** Implemented authoritative server-side boundary validation in `electron/main.cjs` for `parallelCopyThreads` (`Math.min(16, Math.max(1, ...))`), path normalization for allowed roots, and resilient handling of invalid log levels and malformed settings payloads.
- **Robust Root Boundary Normalization:** Hardened `electron/duplicateCleanup.cjs` (`validateCandidate`) to execute `normalizeRoots(ctx.allowedRoots)` internally, guaranteeing case-insensitive root directory matching across Windows drive letter casing variations.
- **Enterprise Diagnostics & Logging Production Hardening:** Verified 2MB rotation cap, 5 backups, segregation of `application.log` and `error.log`, credential/home path sanitization (`[REDACTED]`, `<USER_HOME>`), dynamic log-level filtering, and full diagnostics report export & clearing.
- **Comprehensive Unit, Integration & E2E Verification:** Created `electron/__tests__/systemIntegrationHardening.test.cjs` (40 tests `SYS1-01` to `SYS1-40`) and `scripts/e2e/suite-sys1-01-integration.cjs` (7 multi-step verification gates).
- **Strict Invariants Preserved:** Exact duplicates remain 100% SHA-256 bitwise authoritative. Visual duplicate groups (`exact_visual`, `near`, `possible`, `unknown`) remain strictly blocked (`status: 'BLOCKED'`) from automated deletion in `duplicateCleanup.cjs`. MB50 core archive engine remains 100% frozen. Reference dataset `Geral` verified 100% bit-for-bit unchanged (1,468 files, 151 dirs, 2,845,997,942 bytes). 0 unauthorized git commits. All 125 test files passing (1,920 tests); `tsc` and `vite build` passing cleanly.

---

### Added — SYS1.00 — System Settings Foundation, UX Modernization & Diagnostics (2026-09-09)

- **Localization & 5-Language Dictionary Architecture (SYS1.01):** Expanded translation dictionaries in `src/app/i18n/index.ts` to full production coverage for English (`en`), Portuguese (`pt`), Spanish (`es`), German (`de`), and French (`fr`). Implemented dynamic dictionary selection with guaranteed English fallback for undefined translation keys and zero placeholder UI text.
- **Modern Accessible Theme Palette & System OS Theme Tracking (SYS1.02):** Refined light theme tokens in `src/styles/theme.css` and `src/styles/tokens.css` with WCAG-compliant soft neutral surfaces (`#F8FAFC` background, `#FFFFFF` cards, `#0F172A` high-contrast typography, `#E2E8F0` borders). Added real-time OS system theme tracking via `window.matchMedia('(prefers-color-scheme: dark)')` in `src/app/App.tsx`.
- **Bounded Project Databases Management UX (SYS1.03):** Implemented bounded scrolling container (`max-h-[360px] overflow-y-auto`) with instant real-time search filtering across project names and database file paths. Added responsive database cards with action buttons (Inspect, Verify, Remove).
- **Advanced Settings Rationalization & Locked SHA-256 Integrity (SYS1.04):** Categorized advanced configuration into Storage, Performance, and Security sections in `src/app/components/SettingsPage.tsx`. Eliminated misleading placebo controls and added a permanent locked indicator badge certifying SHA-256 bitwise authoritative hashing.
- **Enterprise Diagnostics & Structured Rotating Logger (SYS1.05):** Created `electron/loggingService.cjs` implementing dual log targets (`application.log` and `error.log`), automatic 2MB size-capped rotation with 5 retained backups (`.1` to `.5`), runtime log level filtering (`debug`, `info`, `warn`, `error`), strict regex-based credential/sensitive token redaction, and user home directory path masking. Exposed IPC endpoints (`diagnostics:getSummary`, `diagnostics:setLogLevel`, `diagnostics:openLogsFolder`, `diagnostics:clearLogs`, `diagnostics:exportDiagnostics`) and live UI diagnostics viewer in Settings.
- **Strict Invariants Preserved:** MB50 archive engine remains 100% frozen. Find Duplicates detection engine remains 100% frozen. Exact duplicates remain 100% SHA-256 bitwise authoritative. Visual duplicates remain strictly blocked (`status: 'BLOCKED'`) from automatic deletion. Reference dataset `Geral` verified 100% bit-for-bit unchanged (1,468 files, 151 dirs, 2,845,997,942 bytes). 0 unauthorized git commits.
- **Comprehensive Verification:** Added `electron/__tests__/systemSettingsFoundation.test.cjs` (7 backend unit tests), `src/app/components/systemSettings.test.ts` (3 frontend unit tests), and `scripts/e2e/suite-sys1-00-settings.cjs` (6-step integration suite). All 124 Vitest test files passing (1,880 tests); `tsc` and `vite build` passing cleanly.

---

### Added — FD2.08 — Safety Hardening, Deletion Authority & Final Certification (2026-09-09)

- **Exact SHA-256 Bitwise Deletion Authority:** Hardened `electron/duplicateCleanup.cjs` (`validateCandidate`, `executeCleanup`) with independent server-side computation and comparison of live candidate and keeper SHA-256 checksums immediately before Recycle Bin operations. Precludes deletion authorized by perceptual hashes, similarity percentages, or renderer-supplied status flags.
- **Visual Match Deletion Hard Block:** Hardened backend deletion boundary to strictly block (`status: 'BLOCKED'`) all visual classifications (`exact_visual`, `near`, `possible`) and any unknown/custom classifications from automated deletion.
- **Keeper Protection & Stale Result (TOCTOU) Detection:** Added case-insensitive normalized path verification preventing keeper deletion; added live file stat (size, mtime) and SHA-256 checks detecting post-scan file mutations or replacements.
- **Concurrency & Double-Delete Prevention:** Introduced global in-process `activeCleanupPaths` lock set and per-batch `processedInBatch` tracking, preventing duplicate deletion attempts and concurrent race conditions on the same file path.
- **Reversible Recycle Bin Boundary Preserved:** Confirmed duplicate cleanup strictly delegates to `fileOperations.deleteItems` (`shell.trashItem`); zero permanent deletion calls (`fs.unlink`, `rimraf`).
- **Comprehensive Verification & Final Certification:** Added `electron/__tests__/findDuplicatesSafetyCertification.test.cjs` (30 safety unit tests `SAFETY-01` to `SAFETY-30`) and `scripts/e2e/suite-fd2-08-safety.cjs` (13 integration checkpoints). All 1,870 Vitest tests passing across 122 test files; all 10 FD2 E2E suites passing; `tsc` and `vite build` passing cleanly; reference dataset `Geral` verified 100% bit-for-bit untouched (1,468 files, 151 dirs, 2,845,997,942 bytes).

---

### Added — FD2.07 — Visual Duplicate UX & Results Experience (2026-09-09)

- **4-Tier Summary & Root Scope Metrics:** Added breakdown metrics in `src/app/components/FindDuplicatesPage.tsx` and `resultsPresentation.ts` (`computeSummaryMetrics`) cleanly categorizing duplicates into 4 tiers (`Exact`, `Exact Visual`, `Near`, `Possible`) and displaying multi-root folder counts and cross-folder duplicate groups.
- **Advanced Filtering, Sorting & Instant Search:** Added instant search bar across filename, relative path, containing directory, and origin root name; multi-attribute sorting (`quality_desc`, `quality_asc`, `size_desc`, `size_asc`, `classification`, `name`, `path`, `date`, `type`, `group`); dynamic filters for classification, confidence level, and origin root folders.
- **Two-Tier Comparison Workspace Explainability:** Implemented Level 1 summary row with Match Quality score, confidence level, and signal agreement status; added prominent amber Signal Conflict Alert banner on perceptual divergence; implemented Level 2 collapsible technical breakdown drawer exposing DCT frequency pHash, gradient dHash, geometry/aspect ratio score, detected rotation angle, and quality penalty tags.
- **Sensitivity Preset Guidance & Root Badging:** Added interactive setup explanation banner for Sensitivity presets (`Strict 100%`, `High 95%`, `Balanced 85%`, `Permissive 50%`); added root origin tags on file rows and thumbnail grids.
- **Strict Architectural Invariants Preserved:** `UI ≠ Detection Engine` strictly upheld (UI only consumes backend results). Exact duplicates remain 100% SHA-256 bitwise authoritative. All visual duplicate groups (`exact_visual`, `near`, `possible`) remain strictly blocked (`status: 'BLOCKED'`) from automatic deletion in `duplicateCleanup.cjs`. Reference dataset `Geral` verified 100% bit-for-bit unchanged (1,468 files, 151 dirs, 2,845,997,942 bytes). MB50 archive engine frozen. 0 git commits.
- **Comprehensive Verification:** Added `src/app/components/findDuplicatesUX.test.ts` (14 frontend tests), `electron/__tests__/findDuplicatesUX.test.cjs` (4 backend engine tests), and `scripts/e2e/suite-fd2-07-ux.cjs` (5 E2E integration checkpoints). All 1,840 Vitest tests passing across 121 test files; `tsc` and `vite build` passing cleanly.

---

### Added — FD2.06 — Next-Generation Visual Deduplication Evolution (2026-09-09)

- **Persistent Visual Signature Cache:** Added robust disk-persisted visual signature cache subsystem to `electron/duplicateEngine.cjs` (`loadVisualSignatureCache`, `saveVisualSignatureCache`, `getCachedVisualSignature`, `setCachedVisualSignature`) with automatic `path + size + mtime` invalidation. Eliminates redundant WIC decoding across application restarts.
- **Cross-Root Pair Matrix Telemetry:** Added `computeRootPairSummary` and `computeRootPairMatrix` computing full inter-folder duplicate distributions (e.g. `Folder A ↔ Folder B: N groups`). Displayed in result headers and metadata envelopes.
- **Windowed Group Pagination in UI:** Upgraded `src/app/components/FindDuplicatesPage.tsx` with group pagination controls (`GROUP_PAGE_SIZE = 50`) for fluid 60 FPS interactions on large collections. Added visual cache efficiency telemetry badges.
- **Strict Invariants Preserved:** Exact duplicates remain 100% SHA-256 bitwise authoritative. Visual duplicate groups (`exact_visual`, `near`, `possible`) remain strictly blocked from automatic deletion (`status: 'BLOCKED'`) in `duplicateCleanup.cjs`. Reference dataset `Geral` verified 100% bit-for-bit unchanged (1,468 files, 151 dirs, 2,845,997,942 bytes).
- **Comprehensive Verification:** Added `electron/__tests__/findDuplicatesEvolution.test.cjs` and `scripts/e2e/suite-fd2-06-evolution.cjs`. All 1,822 Vitest tests passing across 119 test files; `tsc` and `vite build` passing cleanly.

---

### Added — FD2.05 — High-Performance Large-Scale Visual Deduplication (2026-09-09)

- **Bounded Parallel Signature Engine:** Enhanced `electron/duplicateEngine.cjs` (`analyzeImageSimilarity`) with bounded worker scheduling (`VISUAL_CONCURRENCY = 4`) and backpressure via `mapLimit`, maximizing multi-core throughput while preventing worker and memory runaway.
- **Low-Memory Streaming Architecture:** Decoded pixel buffers are released immediately after DCT pHash and dHash extraction; compact signature objects (< 300 bytes/image) ensure bounded heap growth during 10,000+ image scans.
- **Scalable Multi-Index Hashing (MIH) with 0 False Dismissals:** 4-chunk inverted index across orientations guarantees complete candidate retrieval matching brute-force reference at calibrated sensitivity thresholds.
- **Deterministic Group Merging & Sorting:** Group files and duplicate groups are canonicalized by filesystem path, guaranteeing identical results regardless of worker completion timing or root folder permutation.
- **Performance Telemetry:** Added structured execution timings (`discoveryMs`, `signatureMs`, `comparisonMs`, `totalMs`) and counter metrics to result envelopes.
- **Strict Invariants Preserved:** Exact duplicates remain 100% SHA-256 bitwise authoritative. Visual duplicate groups (`exact_visual`, `near`, `possible`) remain strictly blocked from automatic deletion (`status: 'BLOCKED'`) in `duplicateCleanup.cjs`. Reference dataset `Geral` verified 100% bit-for-bit unchanged (1,468 files, 151 dirs, 2,845,997,942 bytes).
- **Comprehensive Verification:** Added `electron/__tests__/findDuplicatesPerformanceScaling.test.cjs` (30 unit tests `PERF-01` to `PERF-30`) and `scripts/e2e/suite-fd2-05-performance.cjs` (6 integration checkpoints). All 1,818 Vitest tests passing across 118 test files; `tsc` and `vite build` passing cleanly.

---

### Added — FD2.04 — Visual Match Quality, False-Positive Control & Confidence Calibration (2026-09-09)

- **Multi-Signal Agreement & Conflict Engine:** Implemented `analyzeSignalQuality` in `electron/duplicateEngine.cjs` analyzing coherence across low-frequency structural (DCT pHash), high-frequency edge (dHash), geometry (aspect ratio), and orientation (0°/90°/180°/270°) signals.
- **Bounded Quality Penalties & Quality Scoring:** Introduced `qualityPenalty` bounded in $[0, 20]$ and calibrated `qualityScore` to penalize divergent signals on repetitive textures, flat fields, and mismatched geometries while protecting true transformed photographs.
- **Hardened Classification Policies:** Strict criteria implemented for `exact_visual` (strictly $0^\circ$, $d_{\text{pHash}} \le 1, d_{\text{dHash}} \le 2, \text{qualityScore} \ge 98$, strong agreement, no conflict); matches with conflicting signals demoted from `near` to `possible`.
- **Explainability 2.0 Telemetry:** Emitted complete quality signals in `DuplicateSignals` including `qualityScore`, `qualityPenalty`, `signalAgreement`, `signalConflict`, `geometryConsistency`, and `confidenceScore`. Integrated quality indicators and divergence warnings in `FindDuplicatesPage.tsx` and `ComparisonWorkspace.tsx`.
- **Strict Invariants Preserved:** Exact duplicates remain 100% SHA-256 bitwise authoritative. All visual matches remain strictly blocked from automated deletion (`status: 'BLOCKED'`) in `duplicateCleanup.cjs`. Reference dataset `Geral` verified 100% bit-for-bit untouched (1,468 files, 151 dirs, 2,845,997,942 bytes).
- **Comprehensive Verification:** Added `electron/__tests__/findDuplicatesQualityCalibration.test.cjs` (25 unit tests `QUALITY-01` to `QUALITY-25`) and `scripts/e2e/suite-fd2-04-quality.cjs` (7 integration checkpoints). All 1,788 Vitest tests passing across 117 test files; `tsc` and `vite build` passing cleanly.

---

### Added — FD2.03 — Multi-Folder Visual Duplicate Detection (2026-09-09)

- **Unified Multi-Root Global File Universe:** Enhanced `electron/duplicateEngine.cjs` (`analyzeDuplicates`, `analyzeImageSimilarity`, and `analyzeAll`) to discover and index files across multiple root folders as a single global candidate universe, maintaining stable `root`, `relativePath`, and `rootId` identity metadata.
- **Physical File Deduplication (`seenPaths`):** Added normalized path tracking during directory traversal to ensure physical files are never processed or counted twice when overlapping or nested roots are selected.
- **Global Inverted Index & Cross-Root Candidate Retrieval:** Configured Multi-Index Hashing (MIH) 4-chunk indexing globally over the full multi-root image population, enabling fast candidate discovery across roots without artificial directory boundary isolation.
- **Multi-Root Group Construction:** Unified duplicate groups accurately cluster identical and visually similar files spanning 2, 3, or more roots without false grouping or transitive distortion.
- **Root-Aware UI Presentation:** Updated `src/app/components/resultsPresentation.ts` with `root`, `relativePath`, and `rootId` on rows and presentation files, and added root filtering support. Updated `FindDuplicatesPage.tsx` and `ComparisonWorkspace.tsx` to display originating root paths.
- **Strict Invariants Preserved:** Exact duplicates remain 100% SHA-256 bitwise authoritative. All visual duplicate groups (`exact_visual`, `near`, `possible`) remain strictly blocked from automated deletion (`status: 'BLOCKED'`) in `duplicateCleanup.cjs`.
- **Source Immutability:** Reference dataset `Geral` verified 100% bit-for-bit unchanged (1,468 files, 151 dirs, 2,845,997,942 bytes).
- **Comprehensive Verification:** Added `electron/__tests__/findDuplicatesMultiFolder.test.cjs` (25 unit tests) and `scripts/e2e/suite-fd2-03-multi-folder.cjs` (9 integration checkpoints). All 1,763 Vitest tests passing across 116 test files; `tsc` and `vite build` passing cleanly.

---

### Added — FD2.02 — Advanced Classification & UI Representation (2026-09-09)

- **4-Tier Deterministic Classification Model:** Implemented `classifyVisualMatch` in `electron/duplicateEngine.cjs` categorizing candidate pairs into `exact` (SHA-256 bitwise), `exact_visual` ($T \ge 98\%, d_{\text{pHash}} \le 1, d_{\text{dHash}} \le 2, 0^\circ$), `near` ($90^\circ/180^\circ/270^\circ \lor T \ge 88\%$), and `possible` ($T < 88\%$).
- **Multi-Signal Diagnostic Payload:** Engine emits comprehensive `DuplicateSignals` metadata per visual match group, containing `dctSimilarity`, `dHashSimilarity`, `combinedSimilarity`, `aspectRatioMatch`, `aspectRatioScore`, `bestOrientation`, `bestOrientationLabel`, `minPhashDist`, `dhashDist`, `sensitivity`, `threshold`, and `confidence`.
- **Explainable Rationale Generation:** Implemented `buildMatchExplanation` providing human-readable, deterministic explanations for all duplicate groupings.
- **Interactive "Why was this matched?" Evidence Drawers:** Added collapsible signal disclosure drawers to group cards in `src/app/components/FindDuplicatesPage.tsx` and comparison view in `src/app/components/ComparisonWorkspace.tsx`.
- **Results Presentation & Filtering:** Extended `src/app/components/resultsPresentation.ts` with `exact_visual` classification support, updated semantic `ClassificationBadgeInfo` tones, and updated UI filter dropdowns.
- **Strict Cleanup Blockage:** All visual duplicate groups (`exact_visual`, `near`, `possible`) remain strictly blocked from automatic deletion (`status: 'BLOCKED'`) in `electron/duplicateCleanup.cjs`. Exact duplicates remain 100% SHA-256 authoritative.
- **Source Immutability:** `Geral` dataset verified 100% bit-for-bit unchanged (1,468 files, 151 dirs, 2,845,997,942 bytes).
- **Comprehensive Verification:** Added `electron/__tests__/findDuplicatesClassification.test.cjs` (20 unit tests) and `scripts/e2e/suite-fd2-02-classification.cjs` (11 integration checkpoints). All 1,738 Vitest tests passing across 115 test files; `tsc` and `vite build` cleanly passing.

---

### Added — FD2.01 — Visual Sensitivity & Threshold Calibration (2026-09-09)

- **Calibrated Monotonic Threshold Curve:** Implemented calibrated continuous threshold mapping in `electron/duplicateEngine.cjs` via `sensitivityToThreshold(S)` converting user sensitivity $S \in [10, 100]$ to perceptual threshold $T \in [20, 98]$ ($S=10 \to 20$, $S=50 \to 50$, $S=85 \to 84$, $S=100 \to 98$).
- **Strict Subset Monotonicity Guarantee:** Verified mathematically that $\forall S_1 < S_2 \implies \text{Matches}(S_2) \subseteq \text{Matches}(S_1)$, ensuring higher sensitivity strictly reduces or preserves candidate match sets without erratic group fluctuations.
- **Robust Sensitivity Normalization:** Added `normalizeSensitivity(val)` to safely handle `undefined`, `null`, non-numeric strings, negative numbers, decimals, `NaN`, and `Infinity` with strict $[10, 100]$ clamping and a safe default of 85%.
- **Zero-Loss Candidate Indexing:** Configured Multi-Index Hashing (MIH) to guarantee 0 false dismissals against brute-force evaluation across 4 rotation orientations (0°, 90°, 180°, 270°).
- **Taxonomy & Diagnostic Signals:** Enhanced group outputs with active `sensitivity` and `threshold` diagnostic metadata alongside existing `dctSimilarity`, `dHashSimilarity`, `aspectRatioMatch`, and `bestOrientation`.
- **UI Strictness Guidance:** Updated `src/app/components/FindDuplicatesPage.tsx` with clear explanatory strictness labels (100% Strict, 80%–95% Standard, 10%–70% Broad).
- **Safety Invariant Preserved:** Exact duplicates remain 100% SHA-256 authoritative; visual duplicate cleanup remains strictly `BLOCKED` in `duplicateCleanup.cjs`.
- **Source Immutability:** `Geral` dataset confirmed 100% bit-for-bit untouched (1,468 files, 151 dirs, 2,845,997,942 bytes).
- **Comprehensive Test Suite:** Added `electron/__tests__/findDuplicatesSensitivityCalibration.test.cjs` (20 unit tests) and `scripts/e2e/suite-fd2-01-sensitivity.cjs` (11 integration checkpoints). All 1,718 Vitest tests passing across 114 files.

---

### Added — FD2.00 — Visual Duplicate Engine Modernization (2026-09-09)

- **DCT Perceptual Hashing & dHash Pipeline:** Modernized visual duplicate detection in `electron/duplicateEngine.cjs` with 64-bit 2D Discrete Cosine Transform (DCT) perceptual hash (`pHash`), 64-bit gradient difference hash (`dHash`), and original aspect ratio/dimension signatures.
- **Rotation Tolerance & Invariant Matching:** Added 4-way rotation invariance (0°, 90°, 180°, 270°) with automatic orientation detection, angle calculation, and rotation-aware aspect ratio normalization.
- **Dynamic Monotonic Sensitivity Engine:** Replaced the hardcoded 85% dead-zone cutoff with full dynamic 10%–100% sensitivity calibration. Monotonic guarantee ensures higher sensitivity settings produce a strict subset of candidate matches.
- **Scalable Candidate Indexing (MIH):** Implemented Multi-Index Hashing 4-chunk inverted index for perceptual candidate retrieval, eliminating the $O(M^2)$ bottleneck on large image libraries while maintaining 100% deterministic precision.
- **4-Tier Taxonomy & Explainability:** Introduced structured classifications (`exact`, `exact_visual`, `near`, `possible`) with explainable match reasons and diagnostic signals (`dctSimilarity`, `dHashSimilarity`, `combinedSimilarity`, `bestOrientation`, `aspectRatioMatch`).
- **Cache Versioning (`visual-v2`):** Modernized hash cache with versioned keys and structured JSON serialization to prevent collision with legacy hashes.
- **Cleanup Safety Guard Intact:** Preserved exact-only deletion safety policy; visual and near-duplicate groups remain strictly blocked from automated Recycle Bin cleanup.
- **Comprehensive Verification:** Added `electron/__tests__/findDuplicatesVisualEngine.test.cjs` (12 unit/integration tests) and `scripts/e2e/suite-fd2-visual-engine.cjs` (8 E2E verification tests). All 1,691 Vitest tests passing across 113 test files; `Geral` dataset verified 100% unchanged (1468 files / 151 dirs / 2,845,997,942 bytes).

---

### Added — MB50.20 — Workspace Polish & UX Enhancements (2026-09-09)

- **Duplicate Exclusion Summary Callout:** Added `src/app/components/DuplicateExclusionSummary.tsx` displaying explicit arithmetic formula badge (`Source - Duplicates = Payload`), duplicate count, payload count, and formatted byte savings.
- **Unified Post-Build Lifecycle Timeline:** Added `src/app/components/LifecycleTimeline.tsx` visual progression timeline mapping the 4 post-build stages: Build Execution $\rightarrow$ Post-Build Verification $\rightarrow$ Three-Way Reconciliation $\rightarrow$ Final Closure.
- **Interactive Disc Capacity Tooltips:** Added `src/app/components/DiscCapacityTooltip.tsx` with hover and keyboard focus popovers for disc cards showing configured capacity, effective capacity, safety margin reservation, payload size, remaining capacity, and oversized allocation status.
- **Destination Storage Volume Meter:** Added `src/app/components/DestinationStorageMeter.tsx` rendering available destination drive capacity against projected archive output with visual percentage gauge and safety indicators.
- **Enhanced Keyboard Focus Indicators:** Applied `focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:outline-none` across all interactive elements, modal actions, and disc list triggers.
- **Comprehensive Test Coverage:** Added `electron/__tests__/workspacePolishUx.test.cjs` (18 unit/integration tests) and `scripts/e2e/suite-mb50-20-workspace-polish.cjs` (14 real Electron E2E checkpoints with screenshots in `acceptance-screenshots/mb50-20/`).
- **Architectural Preservation:** Zero modifications to backend planning or execution engines; 100% adherence to all 18 frozen architectural invariants; `Geral` source dataset verified 100% bit-for-bit unchanged (1468 files / 151 dirs / 2,845,997,942 bytes).

---

### Added — MB50.18 — Oversized File / Capacity Exception Handling (2026-09-09)

- **Dedicated Single-File Disc Allocation:** Files exceeding configured disc capacity are no longer treated as fatal blocking errors. The planning engine (`electron/plan.cjs` and `src/engine/plan.ts`) automatically allocates each oversized file to an individual dedicated disc with `allocationMode: "OVERSIZED_SINGLE_FILE"` without splitting.
- **Configured vs. Effective Capacity Tracking:** Plan root metadata preserves user configured capacities (`rawCapacityGb`, `effectiveCapacityGb`, `effectiveCapacityBytes`), while individual oversized discs carry `configuredCapacity`, `effectiveCapacity`, `requiredCapacity`, and `warning: true`.
- **Non-Blocking Pre-Build Validation:** `electron/preBuildValidation.cjs` classifies `CASE_A_OVERSIZED_FILE` as non-blocking `WARNING` severity, allowing archive execution to proceed.
- **Physical Build Pipeline Support:** `electron/main.cjs` disc capacity pre-flight check and post-thumbnail generation guard explicitly permit `OVERSIZED_SINGLE_FILE` discs to build safely.
- **Workspace UI & Confirmation Modal:** Added amber warning banner in Workspace plan sidebar, `OVERSIZED` badges in disc lists and modals, and an interactive confirmation dialog on "Start Archive" allowing users to review oversized files and choose `[ Cancel ]` or `[ Continue Anyway ]`.
- **End-to-End Pipeline Integration:** Post-build verification, three-way reconciliation, and 8-pillar final `.archive` closure verified for archives containing oversized discs.
- **Comprehensive Unit & E2E Test Coverage:** Added `electron/__tests__/oversizedFileCapacity.test.cjs` (19 unit tests) and `scripts/e2e/suite-mb50-18-oversized-files.cjs` (15 real Electron E2E integration tests). All 1,661 Vitest tests passing across 111 files.
- **Canonical Source Dataset Protection:** `Geral` reference dataset verified bit-for-bit unchanged (1468 files / 151 dirs / 2,845,997,942 bytes).

---

### Completed — MB50.17 — MB50 Complete (2026-09-09)

- **Formal MB50 Architecture Certification:** Completed authoritative certification of the full MB50 architecture across all 18 stages (MB50.00 through MB50.17) with zero skipped stages.
- **25-Domain Completion Matrix:** Evaluated Repository Integrity, Stage Continuity, Architecture Integrity, Cross-Stage Contracts, Lifecycle Integrity, Persistence, Physical Safety, Post-Build Verification, Reconciliation, Final Closure, .archive Integrity, Determinism, Path Security, Source Immutability, IPC/Preload Integrity, TypeScript/CommonJS Contracts, Test Integrity, Negative Coverage, Documentation Truthfulness, Idempotency, Failure Atomicity, Frozen Invariants, Real-World Coverage, Final Audit Integrity, and Completion Readiness (25 / 25 PASS).
- **Certified Baseline & Tests:** All 1642 vitest tests passing across 110 files. All 10 Playwright E2E suites passing (100%). TypeScript (0 errors), Web Build (PASS), Docs checks (PASS), UI checks (PASS).
- **Source Immutability Final Seal:** Canonical `Geral` reference dataset verified bit-for-bit unchanged (1468 files, 151 directories, 2,845,997,942 bytes).
- **Completion Milestone Declaration:** Formally declared `MB50 = COMPLETE` and closed the MB50 development boundary.

---

### Added — MB50.16 — Final Audit (2026-09-09)

- **Authoritative Final Audit Engine:** Implemented `electron/finalAudit.cjs` and `src/engine/finalAudit.ts` providing comprehensive repository and architectural pre-completion auditing across 22 mandatory domains (`evaluateFinalAudit`, `runFinalAudit`).
- **22-Domain Evaluation Matrix:** Audited Repository Integrity, Architecture Consistency, Cross-Stage Contracts, Lifecycle State Machine, Persistence, Physical Safety, Post-Build Verification, Reconciliation, Final Closure, .archive Integrity, Determinism, Path Security, Source Immutability, IPC/Preload Contracts, TypeScript/CommonJS Consistency, Test Integrity, Negative Coverage, Documentation Truthfulness, Dead Implementation, Security Boundaries, Idempotency, and Failure Atomicity.
- **IPC & Preload Integration:** Registered `audit:runFinalAudit` and `audit:evaluateFinalAudit` IPC handlers in `electron/main.cjs` and exposed on `window.archiveMaster` via `electron/preload.cjs`.
- **E2E & Unit Test Coverage:** Added `electron/__tests__/finalAudit.test.cjs` (10 unit tests) and `scripts/e2e/suite-mb50-16-final-audit.cjs` (5 real Electron E2E tests). All 1630 vitest unit tests passing across 109 files.
- **Audit Outcome:** Produced explicit `PASS` determination with `READY_FOR_MB50.17`.
- **Canonical Dataset Integrity:** Verified `Geral` dataset remains 100% read-only and untouched (1468 files / 151 dirs / 2,845,997,942 bytes).

---

### Added — MB50.15 — Real-World Test Program (2026-09-09)

- **Authoritative Real-World Test Program:** Implemented comprehensive integration test suite `electron/__tests__/realWorldTestProgram.test.cjs` covering 12 exhaustive scenarios (`REAL-01` through `REAL-12`) across the complete operational chain: Discovery $\rightarrow$ Classification $\rightarrow$ Duplicates $\rightarrow$ Capacity $\rightarrow$ Plan $\rightarrow$ Pre-Build $\rightarrow$ Physical Build $\rightarrow$ Verification $\rightarrow$ Reconciliation $\rightarrow$ Final Closure.
- **End-to-End Playwright E2E Suite:** Implemented `scripts/e2e/suite-mb50-15-real-world.cjs` validating 14 real-world assertions in live Electron with full preload bridge coverage (`postBuild:verify`, `reconciliation:reconcile`, `closure:evaluateEligibility`, `closure:closeArchive`, `persistence:listResumable`, `persistence:evaluateResume`).
- **Core Invariant Verification:** Verified English-only UI, Single Safety Margin application, Never Split a Day grouping, size + SHA-256 duplicate exclusion, completed work preservation, collision detection, and read-only source immutability.
- **Failure Injection & Safety Gates:** Validated that missing payload files, content hash tampering, unexpected files, `.part` leftover files, and foreign archive ownership markers are correctly detected and strictly block final closure.
- **Already-Closed Idempotency:** Verified that re-evaluating or re-closing sealed archives returns `ALREADY_CLOSED` idempotently without mutating physical files or metadata records.
- **Unit & Regression Test Coverage:** All 1620 vitest unit tests passing across 108 files. Full regression across all MB50 E2E suites (08 through 15) PASS with 0 errors.
- **Canonical Dataset Integrity:** Verified `Geral` dataset remains 100% read-only and untouched (1468 files / 151 dirs / 2,845,997,942 bytes).

---

### Added — MB50.14 — Final .archive Closure (2026-09-09)

- **Authoritative Final Closure Engine:** Implemented `electron/finalClosure.cjs` and `src/engine/finalClosure.ts` enforcing an 8-pillar gatekeeper evaluation (`evaluateFinalClosureEligibility`) and non-destructive archive sealing (`closeArchive`).
- **8-Pillar Gatekeeper Evaluation:** Evaluates Source Identity, Plan Identity & Integrity, Physical Build State (Levels 1–6), Persistence State, Destination Identity & Ownership, Reconciliation Status, Canonical `.archive` Index Consistency, and Idempotency.
- **Zero Payload Rewriting:** Completely non-destructive sealing: writes only the canonical `.archive` index (to project root and Disc 1 root) and updates `.archive-state.json` to `CLOSED`. Zero payload files are re-copied or modified.
- **Post-Write Confirmation & Checksum Verification:** Calculates and verifies SHA-256 hashes of generated `.archive` indices and state files via strict read-back confirmation.
- **Closed Build Immutability:** Sealed archives are marked `CLOSED` in `.archive-state.json` and automatically excluded from `listResumableBuilds`.
- **IPC & Preload Integration:** Registered `closure:evaluateEligibility` and `closure:closeArchive` IPC handlers in `electron/main.cjs` and exposed on `window.archiveMaster` via `electron/preload.cjs`.
- **Unit & E2E Test Coverage:** Added `electron/__tests__/finalClosure.test.cjs` (34 unit tests) and `scripts/e2e/suite-mb50-14-final-closure.cjs` (21 real Electron E2E tests). All 1608 vitest tests passing across 107 files.
- **Canonical Dataset Integrity:** Verified `Geral` dataset remains 100% read-only and untouched (1468 files / 2,845,997,942 bytes).

---

### Added — MB50.13 — Reconciliation Engine (2026-09-09)

- **Authoritative Reconciliation Engine:** Implemented `electron/reconciliation.cjs` and `src/engine/reconciliation.ts` providing deterministic three-way reconciliation between Intended Plan, Persisted State (`.archive-state.json`), and Physical Destination State.
- **Discrepancy Matrix & Status Taxonomy:** Implemented structured comparison classifying `MATCH`, `MISSING` (`MISSING_ON_DISK`, `PARTIAL_FILE`), `UNEXPECTED` (`EXTRA_FILE`, `FOREIGN_PROJECT_DATA`), `CONFLICT` (`HASH_MISMATCH`, `SIZE_MISMATCH`), `DUPLICATE`, `STALE_ALLOCATION`, `PERSISTENCE_MISMATCH`, `PHYSICAL_MISMATCH`, `DESTINATION_MISMATCH`, `IDENTITY_MISMATCH`, `INCOMPLETE`, and `UNSAFE_TO_RECONCILE`.
- **Completed Work Protection:** Ensured valid physical files and completed discs matching disk truth are preserved and never rewritten or recopied.
- **Safe Persistence Synchronization:** Added `synchronizePersistenceWithPhysicalState` to safely update `.archive-state.json` based on physical reality without modifying disk payloads or source data.
- **IPC & Preload Integration:** Registered `reconciliation:reconcile` and `reconciliation:syncPersistence` IPC handlers in `electron/main.cjs` and exposed `reconcileArchiveState` and `syncPersistenceWithPhysicalState` on `window.archiveMaster` via `electron/preload.cjs`.
- **Unit & E2E Test Coverage:** Added `electron/__tests__/reconciliation.test.cjs` (24 unit tests) and `scripts/e2e/suite-mb50-13-reconciliation.cjs` (16 real Electron E2E tests). All 1574 vitest tests passing.
- **Canonical Dataset Integrity:** Verified `Geral` dataset remains 100% read-only and untouched (1468 files).

---

### Added — MB50.12 — Post-Build Verification Engine (2026-09-09)

- **Post-Build Physical Verification Engine:** Implemented `electron/postBuildVerification.cjs` and `src/engine/postBuildVerification.ts` providing authoritative, deterministic, and strictly read-only post-build physical archive verification against expected plan and build state.
- **Multi-Level Physical Inspection:** Verified archives across 6 levels: Build/Source Identity (Level 1), Destination Identity & Ownership (Level 2), Disc Structure (Level 3), File Existence / Exact Size / Streaming SHA-256 Hash Integrity (Level 4), Unexpected Files & Leftover `.part` Scan (Level 5), and Canonical `.archive` Consistency (Level 6).
- **Discrepancy Taxonomy & Deterministic Ordering:** Established structured discrepancy classification (`MISSING_FILE`, `UNEXPECTED_FILE`, `SIZE_MISMATCH`, `HASH_MISMATCH`, `WRONG_DESTINATION`, `WRONG_DISC`, `PARTIAL_FILE`, etc.) sorted deterministically by destination order, disc order, and relative POSIX path.
- **No False Success & Read-Only Guarantee:** Strictly separated `BUILD COMPLETE` from `VERIFIED` and guaranteed zero filesystem mutations during verification (reconciliation deferred to MB50.13).
- **IPC & Preload Integration:** Registered `postBuild:verify` IPC handler in `electron/main.cjs` and exposed `verifyPostBuild` on `window.archiveMaster` via `electron/preload.cjs`.
- **Unit & E2E Test Coverage:** Added `electron/__tests__/postBuildVerification.test.cjs` (30 unit tests) and `scripts/e2e/suite-mb50-12-post-build-verification.cjs` (8 real Electron E2E tests). All 1550 vitest tests passing.
- **Canonical Dataset Integrity:** Verified `Geral` dataset remains 100% read-only and untouched (1468 files).

---

### Added — MB50.11 — Build Persistence / Resume Redesign (2026-09-08)

- **Build Persistence & Resume Engine:** Implemented `electron/buildPersistence.cjs` and `src/engine/buildPersistence.ts` with canonical versioned state (`schemaVersion: 1`), atomic persistence via write-chaining, SHA-256 checksum integrity verification, and safe corrupt state isolation.
- **Deep Resume Evaluation:** Implemented `evaluateResumeEligibility` verifying build identity, project ownership, destination availability, physical reality vs checkpoint truth (file existence, size, SHA-256), and pre-build validation.
- **Completed Work Protection:** Guaranteed that existing matching destination files and discs are confirmed and preserved without re-copying or re-writing.
- **Integration with Dynamic Replanning:** Added `RESUME_REQUIRES_REPLAN` flow to re-route unwritten work through MB50.10 when destinations change or are unavailable.
- **IPC & Preload Integration:** Registered `persistence:getState`, `persistence:evaluateResume`, `persistence:listResumable`, and `persistence:discardState` IPC handlers in `electron/main.cjs` and exposed on `window.archiveMaster` via `electron/preload.cjs`.
- **Unit & E2E Test Coverage:** Added `electron/__tests__/buildPersistence.test.cjs` (40 unit tests) and `scripts/e2e/suite-mb50-11-persistence-resume.cjs` (8 E2E tests). All 1520 vitest tests passing.
- **Canonical Dataset Integrity:** Verified `Geral` dataset remains 100% read-only and untouched (1468 files).

---

### Added — MB50.10 — Dynamic Destination Change Management (2026-09-08)

- **Dynamic Destination Change Engine:** Implemented `electron/destinationChange.cjs` and `src/engine/destinationChange.ts` with live destination availability evaluation, state change detection across snapshots, unwritten work replanning, and atomic destination replacement.
- **Completed Work Preservation:** Guaranteed preservation of already completed discs and physical files when destinations change or are replaced during build workflows.
- **Deterministic Re-planning:** Re-plans only unwritten work using the authoritative `buildArchivePlan` (`electron/plan.cjs`) engine, continuing disc indexing sequentially.
- **Single Safety Margin & Day Grouping:** Maintained single Safety Margin enforcement and Never Split a Day invariants across dynamically reconfigured destinations.
- **IPC & Preload Integration:** Registered `destination:evaluateChange`, `destination:detectStateChanges`, `destination:replanUnwritten`, and `destination:replace` IPC handlers in `electron/main.cjs` and exposed on `window.archiveMaster` via `electron/preload.cjs`.
- **E2E & Unit Test Coverage:** Added `electron/__tests__/destinationChange.test.cjs` (25 unit tests) and `scripts/e2e/suite-mb50-10-dynamic-destination.cjs` (10 E2E tests). All 1480 vitest tests passing.
- **Canonical Dataset Integrity:** Verified `Geral` dataset remains 100% read-only and untouched (1468 files).

---

# ARCHIVEMASTER — Changelog

**Document:** CHANGELOG.md  \
**Status:** CANONICAL  \
**Canonical For:** Feature and architecture timeline  \
**Last Verified:** 2026-09-08 (MB50.09 — PHYSICAL BUILD EXECUTION & MEDIA WRITING)

## 2026-09-08 — MB50.09 — Physical Build Execution & Media Writing

**Category:** Authoritative implementation of the physical build execution engine and media writing layer. Executes the validated plan with atomic file writes, read-only source preservation, SHA-256 integrity checks, and pre-build validation gating.
**Status:** IMPLEMENTATION COMPLETE — VERIFIED.

- **Physical Build Execution Engine:** `electron/buildExecution.cjs` and `electron/buildExecution.d.cts` implement physical execution of the authoritative MB50.07 plan with atomic file copying (`.part` -> final), SHA-256 integrity verification, and directory creation.
- **Mandatory Pre-Build Gate:** `build:start` enforces `validatePreBuild` (`electron/preBuildValidation.cjs`). Zero physical writes or directory mutations occur if `canProceed === false` or `blockingCount > 0`.
- **Read-Only Source Invariant:** Source files/directories are never modified, deleted, moved, or renamed. `stats.atime` is never read or used.
- **Destination Collision Safety:** Existing matching files (`size + SHA-256`) are safely skipped for resume/idempotency; conflicting destination files block execution with `FILE_COLLISION`.
- **Destination Containment & Traversal Protection:** All destination relative paths are sanitized against `..` to guarantee writes never escape the destination disc root.
- **Never Split a Day:** Authoritative day and disc distribution from the MB50.07 plan is physically created without alteration.
- **Duplicate Exclusion:** Excluded duplicates (`size + SHA-256`) are never physically copied to destination media.
- **Single Safety Margin:** Consumes destination capacity with single Safety Margin without double-deduction.
- **Tests & Validation:** Vitest 1455/102 passed (17 new MB50.09 unit tests) · Real-Electron `suite-mb50-09-physical-build.cjs` (20/20 PASS) and `suite-mb50-09-build-execution.cjs` (6/6 PASS) · MB50.02–MB50.08 regression suites all green · Dataset `Geral` 100% untouched.

---

## 2026-09-08 — MB50.08 — Pre-Build Validation & Conflict Resolution

**Category:** Controlled additive implementation establishing a formal pre-build validation engine and conflict resolution gatekeeper prior to physical archive building. Pure validation layer with zero physical disk writes.
**Status:** IMPLEMENTATION COMPLETE — VERIFIED.

- **Pre-Build Validation Engine:** `electron/preBuildValidation.cjs` and `src/engine/preBuildValidation.ts` implemented with multi-category validation (`source`, `destination`, `capacity`, `file`, `duplicate`, `date`, `plan`), structured conflict severity levels (`BLOCKING`, `WARNING`, `INFORMATIONAL`), and actionable recommendations.
- **Single Safety Margin Guarantee:** Consumes the destination `usableCapacity` calculated by `destinationCapacity.inspectDestination` without double-applying the margin.
- **Live Capacity Revalidation:** Re-checks live disk space and destination accessibility against planned bytes at validation time.
- **Deterministic Conflict Sorting:** Conflicts sorted deterministically by severity, category, and target path.
- **Zero Physical Build:** Pure validation engine — no files are created, copied, moved, or deleted (physical build strictly reserved for MB50.09).
- **Tests & Validation:** Vitest 1438/101 passed (23 new MB50.08 unit tests) · Real-Electron `suite-mb50-08-prebuild-validation.cjs` (8/8 PASS) · MB50.02, MB50.02d, MB50.03, MB50.04, MB50.05, MB50.06, MB50.07 regression suites all green · Dataset `Geral` 100% untouched.

---

## 2026-09-08 — MB50.07 — Plan / Distribution Engine

**Category:** Controlled additive implementation establishing multi-destination planning and sequential distribution on top of authoritative capacity and destination ordering. Pure planning layer with zero physical disk writes.
**Status:** IMPLEMENTATION COMPLETE — VERIFIED.

- **Distribution Engine extended:** `electron/plan.cjs` and `src/engine/plan.ts` extended with sequential multi-destination distribution, destination capacity tracking, atomic disc folder allocation (`DISC_001`, `DISC_002`, etc.), and aggregate feasibility calculation.
- **Single Safety Margin:** Archive Configuration safety margin applied once to compute usable capacity (`Math.max(0, capacityBytes * (1 - safetyMargin / 100))`). Zero double-application during planning.
- **Indivisible Day (`Never Split a Day`):** Files of the same calendar day are kept together on the same disc and destination whenever capacity permits. Destination lookahead prevents splitting a day across destinations unless day exceeds destination usable capacity.
- **Large-File Conditions:** Formally distinguished CASE A (`fileExceedsCustomSize`: planning condition, build allowed), CASE B (`fileExceedsDestinationCapacity`: physical impossibility for destination), and CASE C (`projectExceedsDestinationCapacity`: sequential multi-destination distribution).
- **Duplicate Exclusion Gating:** Excluded duplicates (`size + sha256`) do not consume planned bytes (`plannedBytes = eligibleBytes`).
- **Zero Physical Build:** Pure planning engine — no files are created, copied, moved, or deleted.
- **Tests & Validation:** Vitest 1415/100 passed (16 new MB50.07 unit tests) · Real-Electron `suite-mb50-07-plan-distribution.cjs` (8/8 PASS) · MB50.02, MB50.02d, MB50.03, MB50.04, MB50.05, MB50.06 regression suites all green · Dataset `Geral` 100% untouched.

---

## 2026-09-08 — MB50.06 — Capacity Analysis

**Category:** Controlled additive implementation establishing a formal capacity-analysis layer between Source/Scan and Plan/Build. Reuses existing capacity, destination management, and duplicate authorities.
**Status:** IMPLEMENTATION COMPLETE — VERIFIED.

- **Capacity authority reused:** `destinationCapacity.cjs` computes conservative usable capacity (max(0, min(freeBytes, planningTotal) - reservedBytes)) with single configured Safety Margin applied ONCE.
- **Duplicate exclusion:** Excluded duplicates do not inflate planned archive bytes. `plannedBytes` / `eligibleBytes` used for capacity deficit/surplus and aggregate preview.
- **Critical file-size distinction:** CASE A (file > Custom Size) is a planning condition; CASE B (file > destination usable) is a physical impossibility for that destination. Single files cannot be split.
- **Multi-destination aggregation:** Valid destinations analyzed independently and aggregated; project larger than one destination is not blocked when aggregate is sufficient.
- **Tests & Validation:** Vitest 1399/99 passed · Real-Electron `suite-mb50-06-capacity-analysis.cjs` (10/10 PASS) · MB50.02, MB50.03, MB50.04, MB50.05 regression suites all green · Dataset `Geral` 100% untouched.

---

## 2026-09-08 — MB50.05 — SHA-256 / Duplicate Analysis + Project Save/Resume Correction

**Category:** Controlled implementation reusing the existing SHA-256 / duplicate authorities (no new engine/database) plus a correction of three real Save/Resume defects. Preserves MB50.00–04.
**Status:** IMPLEMENTATION COMPLETE — VERIFIED.

- **SHA-256 / Duplicate analysis (reused + verified):** `computeSha256` (main.cjs) remains the single SHA-256 authority; `duplicateEngine.cjs` (exact by `size|sha256` + image-similarity) is authoritative. The scan result exposes per-file deterministic `sha256` + `duplicateStatus`; content-based duplicate classification (same content/different names = duplicate; same name/different content = UNIQUE); frozen duplicate policy preserved; `.archive` records per-file SHA-256.
- **Save/Resume — Defect B:** the "SAVE PROJECT" button is now available during a running build (it was hidden); the user can persist the project state mid-operation.
- **Save/Resume — Defect C:** `saveProjectAndClose` now stops the build before saving/resetting — no active build is left running and no "cannot start a new project" error.
- **Save/Resume — Defect A:** `openProject` rejects the canonical `.archive` (build index) as a project file with a clear message, preventing the lossy open that dropped Source Folders; project configuration (Source/Destination Folders, Archive Configuration, Rules) persists via `buildProjectData` and restores via `applyProjectData`.
- **Automatic .archive:** automatic build checkpoints never open a Save dialog (MB50.02-F); the canonical `<Project>.archive` is auto-created/updated in the project destination folder.
- Tests: Vitest **1381/96** (+9 MB50.05). Real Electron `suite-mb50-05-sha256-duplicate.cjs` (duplicate-content pair detected, same-name unique, build completes) + MB50.02-F 16/16 (incl. save-during-build, no Save dialog, auto-archive) + workspace-fix/date, MB50.02-C/D/E, MB50.03, MB50.04, m47/m47b/m48, m50, m54, m54a green. tsc 0, vite build 0, check-build-ui/doc/node -c PASS, lint 0 new. App log: only the pre-existing benign "Image hash failed" category.

---

## 2026-09-08 — MB50.02-C — Destination Manager Correction (single source of truth)

**Category:** Controlled corrective batch — architectural responsibility separation: **one** Safety Margin configuration (Archive Configuration), Destination Manager as an internal orchestration engine consuming it. No redesign, no removal of DM intelligence.
**Status:** IMPLEMENTATION COMPLETE — VERIFIED.

- **Single source of truth:** Archive Configuration Safety Margin % is the only user-configurable Safety Margin. The Destination Manager has **no** independent Safety Margin (or per-destination Size Cap) configuration — it reads the Archive value and applies it to capacity/usable/planning/monitoring/authoritative write protection. No second Safety Margin value exists anywhere (projectSchema, destinationManager, main, IPC, .archive, UI).
- **UI simplification:** the DM add form is **path-only** ("+ Add destination folder"). Removed the per-destination "Safety Margin %" and "Size Cap"/unit inputs + states; destination rows now show identity + usable capacity + the Archive Config margin. Custom Size remains an Archive Configuration (profile) planning value (no duplicate CM control).
- **DM intelligence preserved:** destinations[] registry, physical identity (mediaIdentity), registration/validation/ordering/ownership, capacity/usable inspection (destinationCapacity), needs-new-destination continuation, .archive destination records, file-level dayPart — unchanged.
- **Backend:** `destinationManager.cjs` records no per-destination margin/size (system supplies the margin); `main.cjs` build authoritative guard + scan destination inspection consume the Archive Configuration margin; scan options carry `safetyMargin`; `electron.d.ts` updated.
- Tests: Vitest **1372/95**. Real Electron `suite-mb50-02-destination-manager.cjs` **23/23** (no DM margin/Size Cap UI; single Archive margin on rows + .archive; 2 destinations path-only registered/validated/identity; invalid rejected; authoritative stop at the single-source-margin usable limit; continuation completes; dayPart preserved; Geral unchanged). Regression workspace-fix/workspace-date/m47/m47b/m48/MB50.03/MB50.04/m50/m54/m54a green. tsc 0, vite build 0, check-build-ui/doc/node -c PASS; lint 0 new. App log: 0 new destination/capacity/margin errors. Geral 918→918.

---

## 2026-09-08 — MB50.04 — Date / File Classification

**Category:** Controlled implementation of deterministic, auditable per-file archival-date classification on top of the single existing date authority. No second engine, no redesign.
**Status:** IMPLEMENTATION COMPLETE — VERIFIED.

- **Single engine, two views** (`electron/dateResolution.cjs`): new `classifyDate(stats, filePath, dateSources, extractExif, log)` returns the full classification — `date`, `source`, `classification` (`classified`/`unknown`), evidence `exifDate`/`filenameDate`/`createdDate`/`modifiedDate`/`accessedDate` (audit-only, never used), `evidenceConflict`. `resolveDate` remains a thin view returning the original `{ date, source }` (all existing consumers + 22 tests unchanged). The definitive hierarchy is implemented exactly once.
- **Scan** (`electron/main.cjs`): the scan uses `classifyDate`; every file record carries the evidence set; `file.date`/`file.dateSourceUsed` remain the downstream authority.
- **Scan Result** (`electron/scanResult.cjs`): `statistics.dateSourceCounts` (exif/filename/modified/creation/unknown, each file counted once) + `conflictFiles`; reconciliation adds the `classification-reconciled` check (sum of counts === totalFiles); the contract exposes per-file evidence.
- **`.archive`**: file records gain additive evidence (`classification`, `evidenceConflict`, `exifDate`, `filenameDate`, `createdDate`, `modifiedDate`); schema v1 intact; no parallel database.
- **UI**: Scan Result summary shows the Date classification breakdown (EXIF · Filename · Modified · Created · Unknown) + Conflicts count.
- Tests: Vitest **1372/95** (+19 — CASES 01–16 of the MB50.04 matrix incl. the EXIF-vs-Created physical failure scenario, filename conflicts, future-EXIF, HEIC, determinism, Accessed-never-used; scanResult date-source reconciliation). Real Electron `suite-mb50-04-date-classification.cjs` **25/25** (EXIF 2 / Filename 4 / Modified 1 / Created 1 / Unknown 0 = 8 reconciled; single-disc build → `.archive` evidence fields + correct dateSource distribution; Geral unchanged). Regression workspace-fix/workspace-date/m47/m47b/m48/MB50.02-B/MB50.03/m50/m54/m54a green. tsc 0, vite build, check-build-ui, check-documentation, node -c PASS; lint 0 new. App log: 0 date/classification errors. Geral 918→918.

---

## 2026-09-08 — MB50.03 — Source Discovery & Scan

**Category:** Controlled implementation of the Source Discovery & Scan engine — a complete, deterministic, auditable observational view of the configured sources before any PLAN/BUILD. Additive on the existing scan; no redesign, no duplicated engines.
**Status:** IMPLEMENTATION COMPLETE — VERIFIED.

- **Source Discovery** (`electron/sourceDiscovery.cjs`): classified source validation (`SOURCE_NOT_FOUND`/`SOURCE_INACCESSIBLE`/`NOT_A_DIRECTORY`/`INVALID_PATH`), per-source identity (`src_<sha256(root)>`), per-source statistics (`fileCount`/`totalBytes`/`scanStatus`/`errors`); sources validated before enumeration; all-invalid → honest failure; mixed → valid sources scanned + errors surfaced.
- **Scan Result** (`electron/scanResult.cjs`): deterministic ordering (date asc, UNKNOWN last, name/path tie-breaker), date groups (date/fileCount/totalBytes, explicit unknown), statistics (total/eligible/duplicates/unknown), reconciliation (no silent divergence), per-file duplicate status from the existing engine, capacity preview (surplus/deficit/warning; `authoritative: false`).
- **Destination discovery during scan**: every configured destination inspected with live capacity through the `destinationManager` authority (mediaId, capacity, freeSpace, Custom Size, Safety Margin, usableCapacity, order); classified errors without masking.
- **Capacity preview** (`§21/§22`): project size vs total usable capacity → insufficiency warning (never a block; dynamic destinations allowed); the authoritative pre-write guard is unchanged.
- **Scan completion**: `complete` = reconciled AND no unresolved source errors; incomplete scans are never presented as complete.
- **`.archive`**: additive `upsertScan` (sources/statistics/dates/capacityPreview/reconciliation), written only when the project-home archive exists; schema v1 intact, no parallel database.
- **UI**: MB50.03 Scan Result summary in the Workspace (Sources, Files, Total size, Dates found, Duplicates, Unknown dates, Eligible files/size, Destinations, Available capacity, insufficiency warning, source-error rows).
- Tests: Vitest **1353/95** (+21). Real Electron `suite-mb50-03-source-discovery.cjs` **13/13** (multi-source matrix incl. EXIF photo, plain photo, heix-HEIC EXIF, filename date, exact duplicate, same-name different-content, multiple same-date files, multiple dates; 2 destinations via DM; capacity preview 486 B + insufficiency warning; Geral unchanged). Regression workspace-fix/workspace-date/m47/m47b/m48/MB50.02-B/m50/m54/m54a green. tsc 0, vite build, check-build-ui, check-documentation, node -c PASS; lint 0 new errors. App log: no unexpected scan/destination errors. Geral 918→918.

---

## 2026-09-08 — MB50.02-B — Destination Manager Implementation

**Category:** Controlled implementation of the frozen MB50.02-A Destination Manager contract — evolution of the single-destination model into the ordered multi-destination registry. Additive only; existing authoritative engines preserved.
**Status:** IMPLEMENTATION COMPLETE — VERIFIED.

- **Destination registry** (`src/app/projectSchema.ts`): `destinations[]` (DestinationConfig: id, path, order, per-destination `customSize`/`customSizeUnit`, `safetyMarginPercent`, status, identity/capacity snapshot); legacy `destFolder` migrated to `destinations[0]` (existing projects remain readable; normalization on open/save).
- **Destination Manager authority** (`electron/destinationManager.cjs`): registration lifecycle (path → physical identity via `mediaIdentity` → capacity via `destinationCapacity` → Custom Size → Safety Margin → usable), duplicate path and duplicate physical-identity rejection, project-ownership rejection (`.archive` of another project), deterministic ordering, unregister/reorder/revalidate, total usable capacity.
- **Capacity model** (`electron/destinationCapacity.cjs`): `inspectDestination` extended with per-destination `customSizeBytes` + `safetyMarginPercent` → `usableBytes` (authoritative write capacity). **PLANNED ≠ CURRENT REAL ≠ AUTHORITATIVE WRITE** preserved; no-opts behaviour identical to the legacy 5% model.
- **Build guard**: `build:start` and the per-disc refresh apply the primary destination's Custom Size + Safety Margin (`options.destinationCapacity`); a destination can never exceed its usable capacity.
- **IPC/preload**: `destination:inspect` extended; new `destination:manager:inspect`; `electron.d.ts` contracts (`DestinationManagerRegistration`, `DestinationManagerInspectResult`, `BuildStartOptions.destinationId/destinationCapacity`).
- **Renderer**: Workspace **Destination Manager** section (register with Size Cap + unit + Safety Margin, list with order/status/mediaId/usable/custom/margin, Up/Down/Remove/Revalidate, invalid-destination rejection, `destFolder` ↔ `destinations[0]` sync).
- **`.archive`**: additive `destinations[]` section (`upsertDestination`: identity + capacity snapshot + Custom Size + Margin + usable + status, idempotent per mediaId/path) written on every index write; file records now carry `dayPart` (null for whole days — the day-splitting engine is MB50.08).
- Tests: Vitest **1332/95** (+28). Real Electron `suite-mb50-02-destination-manager.cjs` **24/24** (2 destinations, per-destination Custom Size/Margin → authoritative stop, continuation → complete, `.archive` destinations records, `dayPart` null, Geral unchanged). Regression workspace-fix/workspace-date/m47/m47b/m48/m50/m54/m54a green. tsc 0, vite build, check-build-ui, check-documentation, node -c PASS; lint 0 new errors (5 pre-existing at HEAD). App log: no unexpected destination/capacity/identity errors. Geral 918→918.

---

## 2026-09-05 — Definitive Date Evidence Policy (filename dates + filesystem-transfer rule)

**Category:** Controlled correction of the date-resolution authority — collect all available date evidence, validate it, detect conflicts, and resolve exactly ONE probable archival date. No new Rules, no architecture change.
**Status:** IMPLEMENTATION COMPLETE — VERIFIED.

- **Definitive hierarchy** (`electron/dateResolution.cjs`): Level 1 EXIF capture metadata → Level 2 unambiguous filename date → Level 3 Modified when `Modified < Created` (filesystem-transfer indicator) → Level 4 Created → Level 5 unknown (never fabricated; never the current date; Accessed/atime never used).
- **Filename date detection**: YYYYMMDD / YYYY-MM-DD / YYYY_MM_DD / YYYY.MM.DD / DD-MM-YYYY / DD_MM_YYYY / DD.MM.YYYY, delimited by non-digit boundaries, calendar-validated with a 1900..(current+1) year window; ambiguous/impossible/future sequences rejected.
- **Conflict matrix** unit-tested (cases A–J): e.g. EXIF wins over Created; filename wins over a later Modified; Modified<Created → Modified; no transfer → Created; invalid/implausible EXIF discarded.
- **Real application result**: `20260623_190605573_iOS.heic` (Created 16/08, Modified 23/06, EXIF 23/06) → `2026\06\23`; full Geral build creates `2026/06/23`, 0 HEIC under `2026/08/16`; `dateSource` now also reports `filename`; `.archive` records `archivedDate` + `dateSource`; unrecoverable-EXIF images are WARN-logged (auditable fallback).
- Tests: Vitest **1304/94** (+8). Real Electron `suite-workspace-date.cjs` (photo/transfer/filename/non-transfer cases) + full Geral build; regression workspace-fix/m47/m47b/m48/m50/m54/m54a green; tsc 0, vite build, check-build-ui, check-documentation, node -c, lint PASS; Geral 918→918.

---

## 2026-09-05 — Real-File HEIC Date Resolution Correction (heix/MiHB/MiHA EXIF resilience)

**Category:** Controlled correction of the real date-resolution failure (files with a valid embedded capture date were classified by the filesystem Created date). No new Rules, no architecture change.
**Status:** IMPLEMENTATION COMPLETE — VERIFIED.

- **Real failure (reproduced):** `Geral\Organizado\2026\06\23\20260623_190605573_iOS.heic` (Created 16/08/2026 15:23:05, Modified 23/06/2026 20:30:11, embedded Date taken 23/06/2026) was archived under `2026\08\16`; 96 files under `2026\08\16` (78 HEIC) with no `2026\06\23` folder.
- **Root cause:** the file is a HEIC whose ISO-BMFF `ftyp` advertises the compatible brands `heix`/`MiHB`/`MiHA`; exifr's HEIC container parser rejects this variant with `Unknown file format` before reading the embedded EXIF item, so `extractExifDate` returned null and the resolver fell back to the filesystem Created timestamp. The capture date existed in the file (embedded EXIF/TIFF `DateTimeOriginal 2026-06-23T19:06:05`, independently verified) but was never reached.
- **Correction:** `electron/dateResolution.cjs` `extractExifDate` now recovers the embedded EXIF/TIFF blob from ISO-BMFF containers exifr rejects and parses it directly (no new dependency); a WARN is logged when an image container is unreadable and no date is recovered. `resolveDate` enforces strict UNKNOWN (only configured `dateSources`; no out-of-order fallback, no fabricated date). `electron/main.cjs` passes the logger into the scan's `resolveDate` and records `archivedDate` + `dateSource` in the canonical `.archive` file records; `extractExifCatalog` reuses the embedded-EXIF fallback for catalog camera info.
- Tests: Vitest **1296/94** (+9: HEIC-variant resilient extraction incl. the exact real-file scenario, strict UNKNOWN, index audit fields, source-lock). Real Electron `suite-workspace-date.cjs` now includes the real HEIC (copied read-only) and asserts `2026\06\23` + index audit `archivedDate=2026-06-23, dateSource=exif`; regression workspace-fix/m47/m47b/m48/m50/m54/m54a green; tsc 0, vite build, check-build-ui, check-documentation, node -c PASS; Geral 918→918.

---

## 2026-09-05 — Disk Space IPC Correction (F1 from the physical Workspace audit)

**Category:** Controlled correction of `disk:checkSpace` (physical-audit finding F1, HIGH). No redesign, no new features, no Rules/date/persistence/job changes.
**Status:** IMPLEMENTATION COMPLETE — VERIFIED.

- **Root cause:** `disk:checkSpace` called `fs.statfsSync` on the `fs/promises` import (which has no sync methods), so every build logged `[ERROR] Disk check failed ... fs.statfsSync is not a function` and the IPC always returned `{ok:false}` (the pre-build disk-space gate was inert).
- **Correction:** `statfsSync` is now imported from the synchronous `require('fs')` module (the same pattern used by `mediaIdentity.cjs`). The handler executes successfully on a valid destination and returns the existing `{ok, availableBytes, error?}` contract; invalid destinations fail deterministically without crashing. No capacity logic was duplicated — `destinationCapacity` remains the authoritative capacity authority (verified by the m50 safe-capacity stop).
- Tests: Vitest **1287/94** (+5 `diskCheckSpace.regression.test.cjs`: sync-import source-lock, valid destination, invalid destination, capacity path unchanged, capacity source-lock). Real Electron suites green after the fix: workspace-fix / workspace-date / m47 / m47b / m48 / m50 / m54 / m54a.
- **Log verification:** the actual application log during the physical run contains **0** `statfsSync` occurrences and shows `Disk space check for <dest>: N GB free`; the only remaining ERROR lines are the pre-existing non-fatal WIC image-hash diagnostic for synthetic fixtures.
- Static: tsc 0, vite build, check-build-ui, check-documentation, node -c, lint on changed files 0 errors. Geral 918→918.

---

## 2026-09-05 — Workspace Date Resolution & Rules Correction

**Category:** Controlled correction of the Workspace date-resolution pipeline (EXIF capture date preferred over an inconsistent filesystem Created timestamp) and verification of the six existing Workspace Rules. No redesign, no new Rules architecture.
**Status:** IMPLEMENTATION COMPLETE — VERIFIED.

- **Physical failure corrected:** a photograph with Created=2026-08-16 / Modified=2026-06-23 / EXIF Date Taken=2026-06-23 was previously classified `2026\08\16`; it now classifies `2026\06\23` (EXIF).
- **Root cause:** the scan gated EXIF extraction behind a renderer convenience flag (`extractExif`) and only read a narrow tag set, so when EXIF was a fallback source (or the capture date lived in a generic `DateTime`/`DateTimeDigitized` tag) the resolver silently fell back to filesystem Created.
- **Correction:** single date-resolution authority extracted to `electron/dateResolution.cjs` (main delegates; `file.date` is the only date consumed downstream). EXIF extraction is enabled whenever `'exif'` is a requested `dateSources` member; tag set broadened (`DateTimeOriginal/CreateDate/DateTimeDigitized/ModifyDate/DateTime`), with a full-parse fallback and a plausibility guard that rejects implausible future capture dates.
- **Never Split a Day:** confirmed it operates on the resolved `file.date` (plan.cjs), never a raw timestamp.
- **Rules:** all six Workspace Rules (Never Split a Day, Detect Duplicates, Include Camera Info, Generate HTML Catalog, Generate Labels, Verify After Copy) verified wired to their pipeline stages; hash verification remains authoritative with the prior false-"Hash mismatch" correction intact.
- Tests: Vitest **1282/93** (+24: `dateResolution.test.cjs` 12, `workspaceDate.rules.regression.test.ts` 12); new real-Electron suite `suite-workspace-date.cjs` (contradictory-timestamp EXIF fixture → photo `2026/06/23`, doc → Created fallback, duplicate correctly excluded, report 0 errors, index `complete`); regression workspace-fix/m50/m54a/m54/m47 green; tsc 0, vite build, check-build-ui, check-documentation, node -c PASS; Geral 918→918.

---

## 2026-09-04 — Workspace Flow Correction: False "Hash mismatch" eliminated + Project Database status honesty

**Category:** Controlled correction of the Workspace build/verification lifecycle discovered by the Workspace Flow Audit — (1) false `Hash mismatch` on unique-size files, (2) canonical `.archive` index status consistency with build errors, (3) renderer log honesty, (4) resume/continuation reconciliation false errors. No new feature batch, no redesign.
**Status:** IMPLEMENTATION COMPLETE — VERIFIED.

- **False "Hash mismatch" (root cause):** the workspace scan hashes only files whose size occurs more than once, so unique-size files carry `file.sha256 === null`; `copyOne` resolved the correct source hash but passed `file.sha256` (null) to `decideCopyOutcome` → `'Expected source hash unavailable'` mislabelled `Hash mismatch: <file>`. Correction: the resolved hash is now passed (scan-time hash when present, freshly computed source hash otherwise); byte-identical copies verify; genuine content mismatches remain errors.
- **Canonical index status:** decided after finalization, reflecting the true error state — `complete` only when fully archived AND error-free; new `errors` status when unresolved errors exist; `in-progress` when paused. New `build-completed-with-errors` project-log event.
- **Renderer log:** accurate `Build completed with errors (N). Check the build report for details.` for error-completed builds; `Build failed.` reserved for hard failures.
- **Resume reconciliation:** `reconcileArchive` treats prior-session discs (`< discStartIndex`) as legitimate when present (same-destination resume), never required, never enumerated — eliminating the false `unexpected DISC folder present` errors on every resumed build.
- **Project database contract:** the canonical `.archive` (schema v1) remains the single authoritative project database; the config file (schema v3) is a documented working copy; `.archive-state.json` is temporary build state removed on clean success. No competing persistent project database.
- Tests: Vitest **1258/91** (+13: verifyCopy contract fixture tests, workspaceFlow.correction source-lock, reconcile prior-disc P/Q/R); new real-Electron suite `suite-workspace-fix.cjs` **17/17** reproducing the exact observed scenario (unique-size `today`/`alice.txt.bz2`/`data.js`/`gendata.py` → clean build, no Hash mismatch, no `.archive-state.json`, index `complete`, physical==index==source); regression m50/m54a/m54/m47 green; tsc 0, vite build, check-build-ui, check-documentation, node -c PASS; Geral 918→918.

---

## 2026-09-02 — Product Mega Batch 54-A: True Build Resume & Definitive Scrollbar Fix

**Category:** MB50/51 manual-audit corrections — (1) true build resume after restart and (2) the definitive unwanted vertical scrollbar fix. No MB55, no unrelated redesign.
**Status:** IMPLEMENTATION COMPLETE — AWAITING MANUAL USER AUDIT.

- **True resume after restart**: traced the full persisted continuation path (buildState/buildIdentity/continuationStatePath/lastBuildOutputPath/project persistence/.archive/index.log/discStartIndex/writtenDiscCount/interrupted state/reload/restart). The prior false "source changed (Changed: 127)" was caused by `copyOne` mutating the shared plan (`file.sha256`) — corrected in MB54 (hashes now go to `active.computedHashes` + the archive index, never the plan/state). This batch adds a log-only resume diff diagnostic and **physically verifies** the full flow in the real Windows Electron app: build → multiple Disc_ outputs → interrupt → save → close/reopen → load → Continue → resume from the correct Disc_ checkpoint → genuine completion (no duplicate job, no duplicate Disc_, numbering continues, `.archive` valid, `index.log` has build-resumed/build-completed, source-integrity validation intact).
- **Definitive scrollbar fix**: the root cause was an absolutely-positioned `sr-only` element whose containing block was the viewport (the app root was `overflow-hidden` but not `position: relative`), extending the document to 3050px on build start → a page-level scrollbar. Fix: `relative` on the app root so `overflow-hidden` clips positioned descendants; document stays at 100vh; legitimate internal scrolling preserved. No global `overflow:hidden` workaround.
- Tests: Vitest **1245/67**; physical E2E **`suite-m54a.cjs` 22/22** (multi-disc interrupt → restart → load → true resume → complete; no page scrollbar at idle + during build); regression MB42–MB54 green; gates PASS; Geral 918→918.

---

## 2026-09-02 — Product Mega Batch 54: Audit Corrections + Project Database Management

**Category:** MB52/53 audit corrections (Build Failed duplicate file view, real Windows clipboard copy/cut/paste, build-resume false "source changed", .archive project log, extra scrollbar, Global Search layout) + MB54 (Settings → Project Databases + 500 MB database-size warning). Reuses the MB52 registry. No MB55.
**Status:** IMPLEMENTATION COMPLETE — AWAITING MANUAL USER AUDIT.

- **Duplicate file view**: Catalog search results now render THROUGH the existing viewer (thumbnails/View/Select All/Copy/Cut/Paste/Delete); the separate search-results table was removed.
- **Windows clipboard**: main-process `clipboard:setFiles` writes the real OS clipboard (OLE CF_HDROP + Preferred DropEffect 1=copy/2=move; Electron FileNameW fallback); `clipboard:getFiles` reads it; Paste routes through the existing main files engine. Ctrl+V in File Explorer works.
- **Resume false "source changed"**: fixed the root cause — `copyOne` no longer mutates the shared plan (`file.sha256`); computed hashes go to `active.computedHashes` + the archive index. Full interrupt → save → close → reopen → load → re-scan → resume flow verified (no false rejection, `build-resumed` logged, Disc numbering continues). Source-integrity/SHA-256 validation preserved.
- **.archive project log**: bounded structured log in the canonical index (build/disc/continuation/cancel/fail/complete events + `index:log` IPC); survives save/close/restart/continuation; exposed in index meta.
- **Extra scrollbar**: removed the forced Logs auto-open on build start (the second scroll container no longer surfaces); legitimate scrolling retained.
- **Global Search order**: Project Databases bar now above the search bar.
- **MB54 Settings → Project Databases**: list (name/path/ID/schema/size/status/availability), Add, Remove (registry only — `.archive` preserved on disk), Refresh; corrupt/unavailable surfaced honestly.
- **500 MB warning**: main-authoritative threshold; shown once per session; disable toggle persists (default enabled); never deletes/modifies `.archive` files.
- Tests: Vitest **1245/67**; physical E2E **`suite-m54.cjs` 34/34** (single viewer, clipboard OLE copy/cut, restart-resume, log persistence, scrollbar, layout, settings add/remove + file-preserved, warning + disable-persist); regression MB42–MB52 green; gates PASS; Geral 918→918.

---

## 2026-09-02 — Product Mega Batch 52+53: Advanced Catalog Viewer + Global Offline Search + Project Database Registry

**Category:** MB52 advanced Catalog Viewer with project-database search/filters + Project Database Registry; MB53 Global Search across all registered `.archive` databases (offline-capable, Explorer-style). Reuses the authoritative MB51 `.archive` — no second index/build/filesystem/persistence/media-identity architecture. READ-ONLY search.
**Status:** IMPLEMENTATION COMPLETE — AWAITING MANUAL USER AUDIT.

- **Registry**: `projectRegistry.cjs` — idempotent, atomic, corruption-aware, restart-safe; references `.archive` files; auto-registered on build index writes + explicit "Add Project Database" (no recursive drive scanning); corrupt/unavailable projects marked invalid/unavailable (never deleted/rewritten).
- **Search engine**: `archiveSearch.cjs` — deterministic filters on `.archive` data (query/folder/extension/type/disc/media/destination, created+modified FROM/TO ranges), reusing the existing extension taxonomy; distinguishes found-in-index from accessible.
- **Archive dates**: `.archive` file records now carry real createdAt/modifiedAt (from scan birthtime/mtime; never fabricated).
- **Catalog Viewer**: project-database search panel (search + filters + Clear, Explorer-style table with sticky header + contained scroll), offline files remain visible, validated open.
- **Global Search**: replaces the session-only search page; registry management; filters (project/filename/folder/extension/type/created/modified/disc/media/status); offline intelligence ("Connect: <media>. Disc: <disc>. to access this file."); `index:open` main-process validation (media CONNECTED + path exists + optional SHA-256 verify + `validateOpenTarget`).
- Tests: Vitest **1242/67**; physical E2E **`suite-m52.cjs` 26/26** (registry add/list/idempotence, connected vs offline search, all filters, offline open blocked, catalog search, restart persistence, Geral 918→918); regression MB42 + MB46-B + MB47 + MB47-B + MB48 + MB49 + MB49-C + MB49-D + MB49-E + MB50 green; tsc 0, vite build, check-build-ui, check-documentation, `node -c` PASS.

---

## 2026-09-02 — Product Mega Batch 50+51: Destination Capacity Management & Canonical Archive Index

**Category:** MB50 intelligent destination capacity management (5% reserve, Disc_ continuation, multi-media) + MB51 canonical `.archive` project index with media identity (root + Disc_1 copies, offline lookup foundation), plus the MB49-E "Save Project & Close" follow-up (reset to a clean workspace instead of closing the app). No MB52+, no new architecture.
**Status:** IMPLEMENTATION COMPLETE — AWAITING MANUAL USER AUDIT.

- **MB50 capacity**: main-process `destinationCapacity.cjs` (statfs-based free/total, mandatory 5% reserve of TOTAL capacity, conservative per-disc/root overhead, continuous per-disc guard re-inspecting live free space). The real build path consults the capacity decision before EVERY disc and stops safely (`needs-new-destination`) before writing beyond the safe usable capacity — no partial disc, no false completion, no overwrite.
- **MB50 continuation**: `discStartIndex` persisted in the canonical build state; `continuationStatePath` resumes across destinations (allowed only when `discStartIndex > 0` + identical fingerprints/projectId); `fs:buildStateProbe` + persisted `lastBuildOutputPath` support detection after restart; numbering continues, completed discs never re-written, an existing project folder on a new destination is refused.
- **MB51 media identity**: `mediaIdentity.cjs` — stable `media-<sha256(volumeSerial|fsType|root)>` using libuv's Windows volume serial (`stat.dev`), honest `identityReliability`, best-effort CIM volume-label probe, `FS-0x…` labels never fabricated.
- **MB51 canonical index**: `archiveIndex.cjs` schema v1 (project/discs/files/media/sync), idempotent upserts keyed on SHA-256+disc+relPath, atomic temp+rename writes, identical root + Disc_1 copies with `indexVersion`/`indexHash`, `disc1CopyOutOfSync` honesty, project status in-progress→complete, offline-capable `lookupFile`/`mediaStatus` foundation IPC.
- **Build integration**: index written after each disc + at finalize, loaded-and-extended on continuation (never rebuilt from scratch); `.archive` added to reconcile known-root artifacts and Disc-folder artifact classification; `reconcileArchive` honors `discStartIndex`.
- **UX**: capacity summary (Free / Safe usable with 5% reserve / Project estimated + fit messaging), `CONTINUE BUILD` + needs-new-destination banner, and "Save Project & Close" now saves → stops build → resets to a clean new-project workspace (app stays open, scroll to top).
- Tests: Vitest **1225/67**; physical E2E **`suite-m50.cjs` 25/25** (real build → safe capacity stop → index + media identity + offline lookup → continuation on DEST2 → complete, Geral 918→918); `suite-m49e.cjs` green; regression MB42 + MB46-B + MB47 + MB47-B + MB48 + MB49 + MB49-C + MB49-D + MB49-E green; tsc 0, vite build, check-build-ui, check-documentation, `node -c` PASS.

---

## 2026-09-02 — Product Mega Batch 49-E: Final Physical UX Corrections & Scan/Build Cancellation

**Category:** Two focused corrections — (F1) remove the duplicated Scan UI during Workspace scanning, (F2) add a Build Archive cancellation confirmation. No MB50+, no new architecture, no parallel cancellation/persistence.
**Status:** IMPLEMENTATION COMPLETE — AWAITING MANUAL USER AUDIT.

- **F1**: removed the standalone running-only "Scan" section; the Build Archive area now provides the single scan-progress representation ("Scanning Source… (X files)" + Cancel Scan while scanning; SCAN SOURCE when idle). SCAN SOURCE, scan engine, progress, cancellation, job registration (`workspace-scan`/activeScans/analysisJobs), scan index, completion, Archive Plan and Build Archive untouched.
- **F2**: the build Cancel control opens a "Cancel Build Archive?" confirmation with three choices — **Continue** (dialog closes, build keeps running, no cancellation), **Save Project & Close** (reuses `saveProject()` + `window.close()`; honestly stops the build via `cancelBuild` — an interrupted build cannot resume the exact byte/file operation, stated in the dialog), and **Cancel Build** (runs the existing `stopBuild()`; no second build, no locked state, no false completion). Existing Scan (`Cancel Scan`) and Duplicate Analysis (`Cancel Analysis`) cancellation flows unchanged.
- Tests: Vitest **1196/67** (MB49-C source-lock updated for F1); E2E **`suite-m49e.cjs` 10/10** (one session: single scan representation, scan→plan→Build available, build-cancel dialog + 3 choices, Cancel Build stops, Continue doesn't cancel, stable); regression MB42 + MB46-B + MB47–MB49-D green; tsc 0, vite build, check-build-ui, check-documentation, `node -c` PASS; Geral 913 → 913.

---

## 2026-09-02 — Product Mega Batch 49-D: Final Physical Corrections & Build State Integrity

**Category:** Correct the Build Archive false "No scan data available" error, improve Catalog Details UX (contained scroll + sticky header) and compact the HEIC/Preview thumbnail indicators. No MB50, no new architecture.
**Status:** IMPLEMENTATION COMPLETE — AWAITING MANUAL USER AUDIT.

- **Build/Scan state integrity (root cause)**: the workspace scan index (`scanDatabases`) is main-process in-memory and does not survive a restart; MB48 reconstructs completed job metadata and the reconnect effect was restoring `scanStatus='complete'` + `lastScanId` without verifying the data, so `plan:build` correctly threw "No scan data available" for a scan that had succeeded (in-memory). Fix: new `scan:hasData` IPC; the reconnect guard now verifies the scan index exists before claiming a completed scan, logs an honest warning when it is gone, and leaves the Workspace ready for a fresh SCAN SOURCE. In-session SCAN SOURCE → Build works; after restart the app honestly refuses (no false success) and a fresh scan restores the flow.
- **Catalog Details UX**: contained scroll region (`max-h-[55vh] overflow-auto`) with a sticky table header and `min-w-max`/`whitespace-nowrap` cells — Name/Date/Size/Type fully accessible with horizontal scroll contained; efficient vertical viewport use; List/Thumbnails/Compact unchanged.
- **HEIC/Preview indicators**: thumbnail card now uses compact inline chips (`preview` / `HEIC`) instead of large StatusBadges — thumbnail remains dominant.
- Tests: Vitest **1196/67**; E2E **`suite-m49d.cjs` 11/11** (3 real-Electron sessions: in-session build ok; restart → honest reject + no false complete + fresh scan restores; invalid build → clean error); m49c re-run green; regression MB26 + MB39–MB49 all green; tsc 0, vite build, check-build-ui, check-documentation, `node -c` PASS; Geral 913 → 913 (pre-existing dataset).

---

## 2026-09-02 — Product Mega Batch 49-C: Final Physical Corrections from Manual Audit

**Category:** Focused corrections (manual-audit findings) — Re-run cancellation, Catalog Viewer cleanup + Details scroll, Workspace redundant Scan hidden, Model Analysis position verified. No MB50+, no broader MB49 backlog, no new architecture.
**Status:** IMPLEMENTATION COMPLETE — AWAITING MANUAL USER AUDIT.

- **Re-run / Cancel Analysis**: the `cancelling` flag was never reset, so after a cancelled run a Re-run's Cancel Analysis stayed disabled. Now `startAnalysis` (incl. Re-run) and the completion/error paths reset it; cancellation still uses the explicit confirmation + existing `cancelDuplicateAnalysis`; single-active guard + MB48 job lifecycle intact. E2E: Re-run → Cancel enabled → cancelled → no duplicate running job.
- **Catalog Viewer**: removed the obsolete in-viewer Find Duplicates button (+ unused wiring); the underlying `analyzeDuplicates` IPC and `dupsGroups` catalog duplicate display remain; the dedicated Find Duplicates page untouched. **Details view** now uses `overflow-x-auto` + `min-w-max` table with `whitespace-nowrap` cells — Name/Date/Size/Type (+ relPath) fully visible with horizontal scroll on narrow windows; List/Thumbnails/Compact unchanged.
- **Workspace**: the redundant "Scan" Section now renders only while a scan is actually running (Scanning Source… + Cancel Scan); hidden when idle. SCAN SOURCE, Archive Plan, Build Archive, scan engine/lifecycle/persistence/cancellation untouched.
- **Comparison Workspace**: Model Analysis verified already above the image grid — no change; 2–6 columns, horizontal scroll, RECOMMENDED alignment, per-column actions, selection/cancel items untouched.
- Tests: Vitest **1196/67** (+5 source-lock); E2E **`suite-m49c.cjs` 14/14** (one session); regression m26/m49/m42 PASS; tsc 0, vite build, check-build-ui, check-documentation, `node -c` PASS; Geral 913 → 913 (pre-existing external +4 dataset change, before==after).

---

## 2026-09-02 — Product Mega Batch 49: Comparison Workspace Redesign & Critical Physical Corrections

**Category:** Correct the post-MB48 physical audit defects (P0–P3) additively; no safety/continuity weakening; no MB50+ future work.
**Status:** IMPLEMENTED, LIMITED VALIDATION.

- **P0 Comparison Workspace**: Model Analysis moved above the grid (collapsed, never overlaps images); decision-card footer replaced by a persistent bottom action bar (Keep All / Skip / Delete Marked Files / Close + marked count + savings + deletion summary); per-column Open File / Open Folder / Set as Keeper / Keep / Delete actions; grid scrolls horizontally at narrow widths (min column 280px); Recommended label non-wrapping (aligned across 2–6 columns); window-resize reflow verified.
- **P1 Progress**: `ProgressBar` indeterminate now renders a 35%-width pulsing segment (was full-width → falsely looked complete); bar height increased; determinate value only from the engine.
- **P1 Cancellation**: explicit confirmation dialog ("Cancel Analysis?" / Continue / Cancel Analysis); confirming shows "Cancelling…", issues the existing cancel, job → cancelled, guards released; Continue keeps the run unchanged; navigation never cancels.
- **P1 Selection**: row click selects one, Ctrl/Cmd-click toggles, Shift-click selects the range (wired to table rows + thumbnail tiles); keeper protection and exact-only eligibility unchanged.
- **P2**: duplicated Workspace "Scan the source folders…" text removed (SCAN SOURCE + Build Archive + scan lifecycle intact); Rename popup confirmed standard design-system Dialog (no functional defect found).
- **P3 Catalog Viewer View**: replaced the Radix dropdown with a native select (Details / List / Thumbnails / Compact) mapping to the existing render modes; selection/navigation preserved.
- **Sensitivity**: authoritative engine threshold filter verified (unit-tested); added "re-run analysis to apply" hint; honest semantic bands beyond a similarity threshold are NOT supported by the existing engine (documented; no fabricated scores).
- Tests: Vitest **1191/67** (+12 MB49 source-lock); E2E **`suite-m49.cjs` 17/17** (one session, real Electron); MB27/MB39–MB49 regression all green (m26 cancellation flow updated to the confirmation step; Geral count assertions updated — the canonical set now has 913 files externally added on 16/08, before==after verified). tsc 0, vite build, check-build-ui, check-documentation, `node -c` PASS.

---

## 2026-08-31 — Product Mega Batch 48: Job Persistence & Application Restart Continuity

**Category:** Bounded, metadata-only job-state persistence so terminal jobs survive an Electron restart and a running-at-close operation is honestly marked `interrupted` (never falsely completed, never auto-resumed). Results stay in-memory; no new persistence architecture for results/scan data.
**Status:** IMPLEMENTATION COMPLETE — VERIFIED.

- **`electron/jobState.cjs` (new)**: versioned, atomic (tmp+rename), corruption-aware (quarantine corrupt, start clean), bounded (cap 60) store of job metadata (id/type/status/phase/counters/error/meta/resultAvailable) — never results, thumbnails or data URLs. Path override `ARCHIVEMASTER_JOB_STATE_PATH`.
- **`analysisJobs.cjs`**: optional `persist` callback (create + status changes persist immediately; progress updates throttled to ≤1 write/2s); `rehydrate(entries)` reconstructs jobs and marks `running`/`cancelling` as `interrupted` (with `interruptedAt`); `toPersistable()` excludes results; public projection adds `resultAvailable`.
- **`main.cjs`**: startup rehydration (load → validate → reconstruct terminal → mark interrupted → re-save → write interrupted Scan History records → expose via jobs:list/jobs:get). `jobs:get` returns `resultAvailable`.
- **UI**: Scan History badge shows `INTERRUPTED` (warning); reconstructed jobs surface honestly with `resultAvailable:false` (reconnect branches never resurrect unavailable results).
- Tests: Vitest **1179/67** (+12 jobState/rehydrate). E2E **`suite-m48.cjs` 15/15** (4 restart sessions: completed workspace-scan + duplicate-analysis reconstructed; running-at-close → interrupted + Scan History record + new scan allowed; corrupt job-state → app operational). Regression MB39–MB48 all green (m46-b/m47/m47b now isolate `ARCHIVEMASTER_JOB_STATE_PATH`); tsc 0, vite build, check-build-ui, check-documentation, `node -c` PASS; Geral 909→909.

---

## 2026-08-31 — Product Mega Batch 47-B: Single Active Workspace Scan Guard

**Category:** Close F1 (Siliconflow audit, P2) — main-process single-active-workspace-scan admission guard. Renderer UX stays; main is now the final authority. No new registry, no safety change.
**Status:** IMPLEMENTED + TESTED + VERIFIED.

- **`electron/main.cjs` `scan:start`**: rejects with `Error('A workspace scan is already running. …')` when `activeScans.size > 0`, checked immediately after request validation and **before** any `scanId`/jobId/`activeScans` entry is created — so a concurrent second scan can never create a job, a scanId or interfere with the running scan. The guard releases on every terminal transition (completed/failed/cancelled) and on `scan:close` (the existing `activeScans.delete` sites), so no permanent lock and the UI close-before-restart flow still works.
- Tests: Vitest **1167/67** (+2 source-lock F1 assertions: guard precedes job/scanId creation; ≥5 terminal/close `activeScans.delete` sites). E2E **`suite-m47b-scan-guard.cjs` 10/10 PASS** (first accepted; second rejected with no second job; original completes; new scan accepted after completion and after cancellation; cancel reaches terminal; no crash). Regression: `suite-m47.cjs` 13/13, m39/m44/m46-b PASS, tsc 0, vite build, check-build-ui, check-documentation, `node -c` PASS; Geral 909→909.

---

## 2026-08-31 — Product Mega Batch 47: Workspace Scan Job Continuity

**Category:** Close G4 — migrate the Workspace/Files source scan to the application job registry (one coherent job model). No new job engine, no new persistence, no filesystem authority, no change to cleanup/recovery/duplicate analysis.
**Status:** IMPLEMENTATION COMPLETE — VERIFIED.

- **`main.cjs` `scan:start`**: registers a `workspace-scan` job in the existing `analysisJobs` registry (`meta.scanId`, `meta.paths`), mirrors every `scan:progress` event into the job (`status`/`phase`/`counters`), sets `result` on completion, persists completed/cancelled/failed workspace scans to `scanHistory`, and returns `{ scanId, jobId }`.
- **`App.tsx`**: mount-time reconnection effect queries `jobs:list` for `workspace-scan`; a running job restores `activeScanIdRef`/status/phase/progress (the existing App-level `onScanProgress` subscription continues), a completed job restores the completed state + first page via `scan:loadPage`; cancelled/failed jobs are never resurrected. No second scan is ever started by reconnection.
- **Types**: `startScan` → `Promise<{ scanId; jobId? }>` (the MB46-C `getJob` typing is preserved).
- Tests: Vitest **1165/67** (+13: workspace-scan registry lifecycle + scan-history records + `workspaceScan.mb47.regression.test.ts` source-lock). E2E **`suite-m47.cjs` 13/13 PASS** (fresh → start → observe running → navigate away → return → completed result; exactly one job; explicit cancel; cancelled not resurrected; history records; no crash; Geral). Regression: required MB39–MB46 suites + spot MB25–38 all green; tsc 0, vite build, check-build-ui, check-documentation, `node -c` PASS; Geral 909→909.

---

## 2026-08-31 — Product Mega Batch 46-B: Master Plan Integration & Controlled Implementation

**Category:** MB46 continuity + hardening (P1–P15) implemented additively over the validated MB25–45 architecture. No new filesystem/shell authority; no permanent delete; cleanup/recovery/Ignore List/File Actions/engine invariants preserved.
**Status:** IMPLEMENTED + TESTED (awaiting independent audit).

- **MB46 Master Plan integrated** into `docs/ARCHIVEMASTER_MB46_CONTINUITY_AND_HARDENING_MASTER_PLAN.md` (from backup, byte-identical); reconciled with the original master plan (no conflict).
- **P1/P2**: Ignore checkboxes default ON; Minimum size defaults to 1 KB, Maximum to 0 (unlimited). Geral UI analysis now 906 (3 zero-byte excluded by the new default). Small-fixture E2E suites call the new `H.clearMinSize` helper (test parameter, documented).
- **P3**: Custom Extensions grouped into 8 MB46-ordered categories (Images, Videos, Audio, Documents/Text, RAW, Archives, Executables/System, Other) from the canonical extensions catalog, plus a filter-only search field; free-text entry + settings persistence unchanged.
- **P4**: Duplicate Sensitivity control below Include subfolders (checkbox + 10–100% step-10). Additive engine `applySensitivityFilter` (pure, unit-tested) thresholds the evidence-backed image-similarity score; exact groups always kept; near/possible classification unchanged; cleanup remains exact-only + keeper-protected (MB44).
- **P5**: Persistent Scan History (`electron/scanHistory.cjs`, atomic + corruption-aware, `ARCHIVEMASTER_SCAN_HISTORY_PATH`); records completed/failed/cancelled duplicate analyses with timestamps + counters; UI section + clear; survives navigation and restart.
- **P6/P7**: Real progress — engine reports live `scanned` counts + hash current/total; ProgressBar renders a real value; Analysis section scrolls into view on start (no forced scrolling).
- **P8**: Lazy, viewport-aware thumbnails (`LazyThumb.tsx`, IntersectionObserver + 200px overscan, bounded concurrency 4, request dedup, LRU cache cap 400); provider disk cache (64/128/256) untouched.
- **P9/P10**: Selection / Delete Marked Files UX messaging ("Selection is intent, never permission"; keeper-first / exact-only explanation) — safety logic unchanged.
- **P11**: File Actions dropdown now fixed-positioned from the button rect (no clipping), scrollable, responsive width.
- **P12**: Double-click on a result row/thumbnail opens the file via the validated `shell:openPath` authority.
- **P13**: Comparison Workspace redesign — user-selectable 2–6 columns, independent Image A–F slots (selector stays in the toolbar), aligned column labels, per-column Open File / Open Source Folder actions, collapsible Model Analysis and Camera Info (both collapsed by default); MB45 zoom math untouched.
- **P14/P15**: Application-owned job continuity — `electron/analysisJobs.cjs` registry (stable jobId, status/phase/counters/result); `jobs:list`/`jobs:get` IPC; page reconnects on mount (query current state → running progress or restored completed result); navigation no longer orphans/auto-cancels the analysis; single-active-analysis concurrency preserved.
- Tests: Vitest **1152/67** (+40: customExtensions categorize/search, scanHistory, analysisJobs, engine sensitivity, MB46 source-lock). E2E **suite-m46-b.cjs 27/27** in one grouped session (defaults, sensitivity, custom extensions, real progress, scan history, double-click, 3-column workspace, A–F slots, Model Analysis collapsed, reconnection, Geral). Regression: MB25–MB45 E2E suites all PASS, no FAIL entries; tsc 0, vite build, check-build-ui, check-documentation, `node -c` PASS; Geral 909→909.

---

## 2026-08-31 — Product Mega Batch 45: Comparison Workspace Zoom Control

**Category:** Local zoom behaviour change in the Comparison Workspace (presentation only). No new IPC/fs/shell/backend/persistence/API/authority; no changes to cleanup, recovery, Ignore List, File Actions or the Duplicate Engine.
**Status:** FULLY VALIDATED.

- **`comparisonMath.ts`**: `MIN_ZOOM` 0.25 → **0.01 (1%)**; `ZOOM_STEPS` regenerated as deterministic 5-percentage-point steps from **1% to 400%** (81 steps, generated from integer percents so every value is the canonical double of its exact percent — no floating-point drift). `MAX_ZOOM = 4` (400%), `MIN_FIT_SCALE = 0.01`, `clampZoom/zoomIn/zoomOut/computeFitScale/formatZoomPercent` logic unchanged.
- Verified chains: 25→20→15→10→5→1; 1→5→10→15→20→25→30; 100→105→110; 395→400; clamps at 1% and 400%; 100% exact; Fit preserved; Zoom All (the `-`/`+` buttons) preserved; indicator displays exact percents.
- `CatalogViewer.tsx` keeps its independent zoom (a separate catalog-preview feature) — untouched and documented as out of scope.
- Tests: `imageComparison.test.ts` updated (old step-value assertions directly tied to the MB45-changed behavior) + added the 18 mandated MB45 contract tests (bounds, 5% steps both directions, chains, clamps, 100%, no-drift, exact display, Fit/Zoom All preserved). Vitest **1112/67**.
- E2E `suite-m45-zoom.cjs` **17/17 PASS** on real Windows Electron (1% floor, 400% ceiling, 5% steps, 100%/Fit/Zoom All, no crash). Regression: tsc 0, Vitest 1112/67, vite build, check-build-ui, check-documentation, `node -c` PASS; MB25–MB44 E2E suites all PASS, no FAIL entries; Geral 909→909.

---

## 2026-08-31 — Product Mega Batch 44: Delete Marked Files / Cleanup Integration

**Category:** Harden/verify the destructive duplicate-cleanup path so every Delete Marked Files / Move Marked to Trash / Ctrl+D action converges on the one authoritative pipeline (duplicateCleanup → Recycle Bin → Cleanup History → Recovery). No new delete/trash/history/recovery authority; no renderer filesystem access; no permanent delete.
**Status:** FULLY VALIDATED.

- **Eligibility consistency (`selectionModel.ts`)**: `cleanableCandidates` is now EXACT-only via the new shared `groupClassificationOf` classifier — Near/Possible and keeper-less groups contribute zero cleanable candidates, matching the Cleanup Preview's `executableGroups` rule and the engine's classification gate. The destructive UI can no longer offer a command the authority would reject (a selection in a Near/Possible group keeps Delete Marked Files / Move Marked to Trash disabled).
- **Confirmation wording**: the reused MB31 confirmation dialog now includes the master-plan permanent-delete distinction — "ArchiveMaster will not permanently delete them."
- Verified end-to-end (E2E, real Windows Electron, isolated settings + cleanup-history stores in %TEMP%): 4 exact groups analysed; keeper-only selection disables Delete/Trash; keeper-less candidate not cleanable; confirmation shows accurate count/size/keeper/warning; Cancel is a true no-op (no filesystem/history/recovery mutation); stale selection (file externally deleted after selecting) → main BLOCKs honestly with nothing moved and the keeper intact; mixed stale+valid → honest PARTIAL (1 moved, 1 blocked) with keepers intact; Move Marked to Trash via Ctrl+D shares the same confirmation and pipeline; history entry carries id/timestamp/roots/keeper/candidate/size/sha256/Recycle Bin identity; the moved candidate is restorable through Recovery History with content verified.
- Tests: `selectionModel.test.ts` +4 (exact-only eligibility + classifier parity). Vitest **1097/63**.
- E2E `suite-m44-cleanup-integration.cjs` **33/33 PASS**. Regression: tsc 0, Vitest 1097/63, vite build, check-build-ui, check-documentation, `node -c` PASS; MB25–MB43 E2E suites (m25, m26, m27-perf, m28, m29, m30, m31, m32, m34, m35, m36, m37, m39, m40, m41, m42, m43) all PASS, no FAIL entries; Geral 909→909.

---

## 2026-08-31 — Product Mega Batch 43: File Actions + Ignore List + Shared Command Model

**Category:** File Actions layer + persistent Ignore List + one shared command model, integrated over the existing authorities (cleanup/recovery, files:rename, fileOperations move/copy, validated shell:openPath). No new file-mutation layer; no renderer fs/shell/PowerShell access.
**Status:** FULLY VALIDATED.

- **`fileActionCommands.ts` (new, pure)**: the shared command model — `FILE_ACTION_DEFS` (8 typed commands with exact labels + shortcuts Ctrl+D / Ctrl+M / Ctrl+Shift+M / Ctrl+Del / Ctrl+Shift+Del / Ctrl+O / Ctrl+Shift+O / F2, destructive flags and selection requirements), `computeFileActionState` (deterministic enabled states: trash cleanable-only, rename single-only), `shortcutIdFor` (shift-aware keyboard matcher) and `isEditingTarget` (text-editing guard). Toolbar File Actions menu, the results context menu and page-level shortcuts all invoke the same handlers.
- **FindDuplicatesPage File Actions**: placeholder replaced by a real menu (enabled only with a selection) plus a right-click context menu on every result row/thumbnail; both render the same commands, with Compare in the context menu when the group has ≥2 files.
- **Move Marked to… / Copy Marked to…**: new main-validated `fileActions:moveTo` / `fileActions:copyTo` IPC (`electron/fileActions.cjs`, DI-testable) → reuse `fileOperations.moveItems/copyItems` with a new additive `noOverwrite` option. Existing destination ⇒ per-item CONFLICT (original untouched, no auto-rename); absolute/existing-file sources; absolute/existing-directory destination; no move-into-self; honest per-item SUCCESS/CONFLICT/FAILED/BLOCKED/NOT_FOUND.
- **Move Marked to Trash**: unchanged MB31/MB41 confirmation + `executeCleanup` → Recycle Bin → Cleanup History → Recovery; keeper protection intact (a keeper-only selection disables the command).
- **Remove Selection from Results**: session-only `hiddenPaths`; files stay on disk; nothing persisted.
- **Ignore List (`electron/ignoreList.cjs` + `ignore:list`/`ignore:add`)**: persisted in the existing `settings.json` (merge-safe, path identity, case-insensitive dedupe); main is the only authority. Future analyses: `files:duplicates` loads the list in main and injects `options.ignorePaths` → `buildAnalysisFilter` excludes them as the FIRST O(1) pre-hash check (empty list = no-op, MB40 untouched). "Ignored items" quick filter enabled (pure lookup over loaded rows).
- **Rename**: single-file via the hardened `files:rename` authority (rejects `.`/`..`, absolute source, NOT_FOUND, CONFLICT, no overwrite); F2 dialog preserves the extension; path updated everywhere on success. Multi-file rename deferred.
- **Open with Default App / Open Containing Folder**: both reuse the now-validated `shell:openPath` (`fileActions.validateOpenTarget`: absolute + exists, files and dirs); multiple selection opens only the first (sorted) target.
- **Shortcut scoping**: capture-phase page listener owns Ctrl+O/Ctrl+Shift+O only while results are displayed (swallowed without selection; App.tsx Open Project untouched elsewhere); text-editing controls never trigger File Actions.
- Tests: `fileActionCommands.test.ts` 23, `resultsPresentation.test.ts` +1, `electron/__tests__/ignoreList.test.cjs` 11, `electron/__tests__/fileActions.test.cjs` 23 (incl. security abuse cases), `electron/__tests__/duplicateEngine.ignoreFilter.test.cjs` 4, `findDuplicates.fileActions.regression.test.ts` 13. Vitest **1093/62**.
- E2E `suite-m43-file-actions.cjs` **37/37** on real Windows Electron (two sessions incl. restart): button states, menu labels/shortcuts, remove-from-results (session-only), ignore add + settings persistence + quick filter + future-analysis exclusion, copy (originals intact), move CONFLICT + success (fs verified), rename success/conflict/invalid, scoped Ctrl+O (NOT Open Project), open containing folder, context menu + Compare, Move Marked to Trash via Ctrl+D + keeper protection, Delete Marked Files still works, Geral 909→909.
- Regression: tsc 0, Vitest 1093/62, vite build, check-build-ui, check-documentation, `node -c` PASS; MB25–MB42 E2E suites all PASS (m25–m42, no FAIL entries). `m43` used a fresh `ARCHIVEMASTER_SETTINGS_PATH` fixture so no production settings were touched.

---

## 2026-08-30 — Product Mega Batch 42: Duplicate Analysis Results Presentation

**Category:** Presentation layer over loaded results (View/Filters/Sort/Group/table). No engine semantics change; no re-analysis; no filesystem mutation.
**Status:** FULLY VALIDATED.

- **`resultsPresentation.ts` (new, pure)**: `buildRows` (derives columns: name, folder, drive, groupId, classification, size, created(birthtime), modified(mtime), fileType via `extensions.getFileType`), `filterRows` (file type / classification / size bounds / date bounds / quick filters incl. custom extensions), `sortRows` (name/size/date/type/group, deterministic + stable), `groupRows` (folder/type/date visual buckets), `duplicateGroupBuckets`, `fileTypeToIconType`.
- **FindDuplicatesPage**: results area now has a presentation toolbar (View · Filters · Sort · Group · Compare — native Design-styled selects + inline Filters panel), a Quick Filters sidebar (Images/Videos/Audio/Documents/Custom; Ignored items + Hard-links disabled with documented-gap tooltips), and an Explorer-style table (columns Name/Folder/Drive/Group/Size/File Created/File Modified/File Type) grouped by duplicate group (group headers keep the keeper select, Select group, Compare) or by folder/type/date. View modes: Details (default) / List / Thumbnails / Compact. Thumbnails reuse the existing `getThumbnail` IPC with icon fallback; file-type icons reuse `comparisonShared.fileTypeIcon`.
- **Selection preservation**: path-based `Set<string>` is untouched by view/sort/group/filter (selection ≠ visibility); "Select all groups" now acts on the visible (filtered) set.
- **Toolbar Compare**: enabled only when exactly two selected files are in the same duplicate group (opens the existing Comparison Workspace); per-group Compare unchanged.
- **Engine (additive)**: file entries now carry `birthtime` (ms) so the File Created column renders without any rescan.
- Tests: `resultsPresentation.test.ts` 13/13 (rows/columns, quick filters, classification/size/date, sort determinism, group buckets, icon mapping, missing metadata); `findDuplicates.presentation.regression.test.ts` 6/6 (toolbar, no re-analysis, path-based selection, columns/table, canonical extensions, no renderer fs). Vitest **1031/59**.
- E2E `suite-m42-presentation.cjs` 19/19 on real Electron: toolbar render, columns, group headers, quick filters (Images/Documents/All), selection preservation across View/Sort/Group, folder grouping, compact + thumbnails views, Compare (2-in-group) opens workspace, result Filters + Reset, no re-analysis, fixture + Geral 909→909, no crash.
- Regression: tsc 0, vite build, check-build-ui, check-documentation, `node -c` PASS; MB25–MB41 E2E suites all PASS. m26/m29/m30 Compare selectors updated to the first per-group Compare (the new toolbar Compare is disabled unless exactly 2 same-group files are selected) — justified by the new toolbar; no safety invariant weakened.

---

## 2026-08-30 — Product Mega Batch 41: Duplicate Analysis Results — Selection & Primary Actions

**Category:** Results selection architecture + primary actions (additive; cleanup/recovery authoritative).
**Status:** FULLY VALIDATED.

- **Selection model** (`selectionModel.ts`, pure): `selectPossibleDuplicates(groups, keeperByGroup)` — per group with a chosen keeper, select every file except the keeper; keeper-less groups contribute nothing (conservative). `cleanableCandidates(...)` — from a raw/stale selection, the paths that are non-keeper candidates in keeper-chosen groups (UI hint only; main revalidates).
- **Results toolbar** (mandated order): Select all groups → Select possible duplicates → Clear selection → Delete Marked Files → File Actions (placeholder, disabled; MB43). Selection count + total size shown, derived from the real `Set<string>`.
- **Delete Marked Files**: thin integration. Selected cleanable candidates (keepers excluded) feed the EXISTING cleanup confirmation dialog → `executeCleanup` → Recycle Bin → Cleanup History → Recovery metadata. No new delete mechanism, no new IPC. Cancel = no mutation/no history; confirmation shows keeper + candidates + recoverable size.
- Button states: Select all disabled when no groups; Select possible disabled when no eligible candidates; Clear disabled when empty; Delete Marked Files disabled when no cleanable selection.
- Tests: `selectionModel.test.ts` 11/11 (keeper-aware, keeper-less conservative, multiple groups, dedupe, deterministic, empty); `findDuplicates.selection.regression.test.ts` 5 (toolbar order anchored at the toolbar, keeper-aware helper, Delete routes to executeCleanup/requestCleanup, confirmation reuse, no renderer fs authority). Vitest **1012/59**.
- E2E `suite-m41-selection.cjs` 20/20 on real Electron: two groups; Select all (6); Clear (0); Select possible duplicates (4, keepers unchecked); Delete enabled only when appropriate; confirmation (4 files); Cancel → no mutation + no history; Confirm → 4 candidates to the real Recycle Bin, keepers + unrelated intact, Cleanup History recorded (moved=4), recovery metadata present; no crash; Geral 909→909.
- Regression: tsc 0, vite build, check-build-ui, check-documentation, `node -c` PASS; MB25–MB40 E2E suites all PASS (m30 assertion updated to exclude the confirmation-gated "Delete Marked Files" from "unconfirmed destructive controls").

"Selection is intent, not authority. The existing cleanup pipeline remains the only authority for destructive file operations."

---

## 2026-08-30 — Product Mega Batch 40: Analysis Options + File Types

**Category:** Find Duplicates analysis-scope options (additive over MB39; engine semantics unchanged).
**Status:** FULLY VALIDATED.

- **Engine (additive, pre-hash)**: new `buildAnalysisFilter` runs extension → size (min/max inclusive, 0=unlimited) → zero-byte → date (mtime, inclusive, local day boundaries) → Windows attributes filters before hashing, in both `analyzeDuplicates` and `analyzeImageSimilarity`. Attribute reads are one PowerShell call per scanned directory, only when an attribute filter is active, and fail-open (never hide legitimate files). Filtered files are never hashed (unit: hashOps=0).
- **`electron/attributes.cjs` (new, main-only, pure Node)**: reads real Windows ReadOnly/Hidden/System attributes via the established PowerShell-subprocess pattern; injectable `run` for tests; renderer never touches it.
- **FindDuplicatesPage**: new options UI — File size range (number + B/KB/MB/GB unit select), Date filter (Any date + start/end `<input type="date">`), Ignore (zero-byte/read-only/system/hidden checkboxes; default all OFF to preserve prior behavior), File Types (All Files / Custom Extensions radio; extension chip list = known + custom union; add/remove custom extension with validation via `src/engine/extensions.normalizeExtension`). Validation blocks min>max and start>end.
- **Persistence**: `analysis.{fileTypesMode, customExtensions}` persisted in `settings.json` via the existing settings store; `main` `settings:write` now merge-safe for the `analysis` sub-object; settings path overridable via `ARCHIVEMASTER_SETTINGS_PATH` (E2E isolation). Custom extension normalization/dedupe/invalid rejection in `customExtensions.ts` (no second normalization system).
- Tests: `attributes.test.cjs` 6/6 (parse/fail-open/single-file/contract); `duplicateEngine` A–Z filter matrix 22 (subfolders, min/max inclusive, unlimited, zero-byte, read-only/system/hidden via injected attrs, dates any/start/end/start+end/invalid/start>end, all/custom, normalization, dedupe, invalid ext, no-hashing, backward compat); `customExtensions.test.ts` 7/7; source-lock 6/6. Vitest **996/59**.
- E2E `suite-m40-analysis-options.cjs` 19/19 on real Electron: **real Windows attributes** (Hidden/Read-only/System set on %TEMP% fixtures via PowerShell → excluded when ignored, restored after), engine filter matrix via production IPC, options UI, custom-extension add + run + persistence across close/reopen, no crash, Geral 909→909.
- Regression: tsc 0, vite build, check-build-ui, check-documentation, `node -c` PASS; MB25–MB39 E2E suites all PASS.

"Improve the Duplicate Analysis workflow without changing the safety guarantees or the validated behavior of the ArchiveMaster cleanup and recovery architecture."

---

## 2026-08-30 — Product Mega Batch 39: Find Duplicates — Folders to Analyse

**Category:** Source-selection UX (This PC / Devices and drives). Additive; duplicate engine semantics unchanged.
**Status:** FULLY VALIDATED.

- Find Duplicates "Folders to analyse" now shows **This PC → Devices and drives**: one accessible checkbox per Windows volume, drive icon, `Local Disk (X:)` label + root `X:\`, loaded from the **existing** `getLocations()` IPC (`fileSystem.getVolumes()`). No new IPC, no renderer fs/shell/PowerShell.
- Drive selection adds the drive root to the **same** analysis-roots array as folders; deselection removes only that root; the "Selected locations" list consolidates drives + folders (each removable). Existing Add folder picker preserved.
- `electron/duplicateEngine.cjs`: additive `pruneRoots`/`isInsidePath` — normalize → case-insensitive exact dedupe → prune roots nested inside another selected root (via `path.relative`, deterministic ancestor-first) so a tree is never scanned twice; applied in `analyzeDuplicates` and `analyzeImageSimilarity`. Results identical to scanning the ancestor (unit parity-proven).
- `electron/main.cjs`: `files:duplicates` rejects non-absolute roots (main-authoritative guard).
- Tests: `duplicateEngine` prune/nesting/parity (7), `findDuplicates.folders.regression.test.ts` source-lock (5). Vitest **955/59**. E2E `suite-m39-folders.cjs` 15/15 on real Electron (devices render, drive select/deselect, folder add/remove, coexist, analysis runs, fixture + Geral untouched). m26 TEST 14 selector narrowed for the new drive checkboxes.
- Regression: tsc 0, vite build, check-build-ui, check-documentation, `node -c` PASS; MB25–MB38 E2E suites all PASS.

---

## 2026-08-30 — Product Mega Batch 37: Recovery History & Multi-Restore Workflow

**Category:** Dedicated Recovery History page + safe multi-select Restore (additive over MB36).
**Status:** FULLY VALIDATED.

- New `src/app/components/RecoveryHistoryPage.tsx` (top-level page under Review): summary metrics (cleanup operations, moved, restored, remaining, blocked/failed), filters (All / Recoverable / Restored / Partial / Blocked-Failed), operation cards, read-only operation details (keeper/candidates, paths, sizes, SHA-256, live recovery state, reasons), append-only Recovery Events panel, and multi-select Restore with explicit confirmation.
- `cleanupHistory.cjs`: additive `deriveRecoverySummary(entry)` (pure aggregation from persisted `recoveryEvents[]` — restored / remaining / blocked-failed per candidate, latest event wins) exposed through `list()` summaries. No second store; single authoritative `cleanup-history.json`.
- `recoveryFacade.cjs`: `restoreMany` now deduplicates candidate paths deterministically (preserving order) so duplicate selections never double-process; per-item events are still persisted for every selected candidate.
- `App.tsx`: added Recovery History to the Review navigation; `RecoveryHistoryPage` render; `electron.d.ts` summary `recovery` type.
- Safety model unchanged and preserved: MOVED-only, keeper protection, trusted-history identity validation, roots, recycle-bin identity, source/destination/parent validation, no overwrite, SHA-256 pre/post verification, ALREADY_RESTORED no-op, honest per-item + aggregate results. UI selection is only a hint — main revalidates every candidate at execution (proven in E2E with a stale selection).
- Tests: `cleanupHistory` deriveRecoverySummary aggregation (8) + `recoveryFacade` multi-restore/dedupe/partial (5). Vitest **943/59**.
- E2E `suite-m37-recovery-history.cjs` 35/35 on real Electron + real Recycle Bin: page + summary + details + eligibility (keeper/restored excluded) + multi-select + counts/size + confirmation + cancel no-op + multi-restore via production IPC + SHA-256 verified + 2 independent events + partial (stale selection → honest NOT_AVAILABLE) + conflict never overwritten + no duplicate restore + history refresh + restart persistence + Clear History (records only) + no crash + Geral 909→909.
- Regression: tsc 0, vite build, check-build-ui, check-documentation, `node -c` PASS; MB25–MB36 E2E all green.

"Never treat multi-select as permission to weaken per-file validation. Every selected candidate must independently pass the same safety checks as a single-file restore."

---

## 2026-08-30 — Product Mega Batch 36: Recovery IPC + Recovery History + Restore UI

**Category:** Production recovery surface (safe, additive over the validated MB35 service).
**Status:** FULLY VALIDATED.

- `cleanupHistory.cjs`: new append-only `appendRecoveryEvent(entryId, event)` — persists every recovery attempt (RESTORED / ALREADY_RESTORED / CONFLICT / BLOCKED / FAILED / VERIFY_FAILED / NOT_AVAILABLE) into the MB32 entry's `recoveryEvents[]` without rewriting original cleanup data; atomic, corruption-tolerant, versioned; old entries remain valid.
- `recoveryFacade.cjs` (new): main-side orchestration. Renderer supplies only `{ entryId, candidatePath }`; main resolves the TRUSTED history entry, validates the candidate belongs to it, calls the validated Recovery Service, and persists the append-only event. Renderer cannot inject destination, SHA-256, keeper, roots, recycleBin identity or timestamps. Persistence errors are logged/surfaced, never silently swallowed, and never turn a successful restore into a failure.
- Production IPC: `cleanup:recovery:status`, `cleanup:recovery:validate`, `cleanup:recovery:restore`, `cleanup:recovery:restoreMany` (additive); preload `getRecoveryStatus` / `validateRecovery` / `restoreCleanupItem` / `restoreManyCleanupItems`; `electron.d.ts` types (`CleanupRecoveryEvent`, `RecoveryStatusResult`, `recoveryEvents`).
- Recovery History UI + Restore UI (Design System) in the Cleanup History details: per-candidate live recovery status (Restorable / Restored / Already restored / Conflict / Blocked / Not available), Restore button only for eligible MOVED candidates, explicit "Restore from Recycle Bin" confirmation (Cancel = no-op; opening history/validation is read-only), and an append-only Recovery History panel (attempts, restored, blocked/failed, SHA-256 verified, reasons). ALREADY_RESTORED is a verified no-op; CONFLICT is never overwritten and never offers "force".
- Tests: `recoveryFacade.test.cjs` 15/15 (event persistence, cross-instance persistence, backward compatibility, identity validation, unknown entry/candidate rejection, keeper rejection, no destination/SHA-256 injection, trusted roots, honest events, persistence-error surfacing). Vitest **930/59**. MB34 contract tests updated to assert the whitelisted identity-based recovery IPC surface.
- E2E `suite-m36-recovery-ui.cjs` 30/30 on real Electron + real Recycle Bin: cleanup → history → details → live status → Restore for MOVED only (keeper excluded) → confirmation → Cancel no-op → Confirm restores (SHA-256 verified, keeper + unrelated intact, event persisted) → close/reopen (event + already-restored persist) → conflict (never overwritten), blocked (parent missing), missing item (NOT_AVAILABLE) → no crash → Geral 909→909.
- Regression: tsc 0, vite build, check-build-ui, check-documentation, `node -c` PASS; MB25–MB35 E2E all green.

"Never restore what ArchiveMaster cannot prove is the correct file, the correct destination, and the correct historical operation."

---

## 2026-08-30 — Product Mega Batch 35: Recovery Service — Restore Engine & Safety Validation

**Category:** Safe core recovery (no Restore UI / no recovery IPC in production).
**Status:** FULLY VALIDATED.

- New `electron/recoveryService.cjs` (pure Node/CommonJS, main-process only): the safe restoration pipeline — candidate eligibility (MOVED-only, keeper gate, record identity) → roots safety (persisted analysed roots; conservative legacy policy) → destination inspection (absent / identical / conflict / unreadable) → parent reparse/junction safety (realpath re-check) → Recycle Bin identity resolution (prefers persisted MB34 `recycleBin`; else the conservative resolver; never guesses) → source validation (exists, file, size, SHA-256 when available) → restore (hardlink preferred; safe copy fallback; never overwrite) → post-restore verification (exists, file, size, SHA-256) → exact `$R`/`$I` removal only after verification.
- Explicit per-candidate states (NOT_AVAILABLE/AVAILABLE/BLOCKED/CONFLICT/RESTORING/RESTORED/FAILED/VERIFY_FAILED/ALREADY_RESTORED) with honest reasons; aggregate statuses completed/partial/blocked/failed/cancelled; service-level cancellation honoured (completed work never falsely cancelled).
- ALREADY_RESTORED is a verified no-op (does not touch the Recycle Bin entry). Conflicts are never overwritten. Keeper is never a source/destination. Only `result === 'MOVED'` candidates are recoverable.
- No production renderer surface: recovery is exercised only through a guarded `e2e:recovery` test bridge (e2eBridge + preload, active solely under `ARCHIVEMASTER_E2E=1`). No Restore UI, no restore IPC, no native addon, no new dependency.
- Tests: `recoveryService.test.cjs` 26/26 (synthetic `%TEMP%` bins — eligibility, keeper, resolution, source/dest verification, restore mechanics, conflicts, ALREADY_RESTORED, junction safety, cancellation, aggregate, no-overwrite, unrelated-item protection, honest reasons). Vitest **915/59**.
- E2E `suite-m35-recovery-service.cjs` 27/27 on real Electron + real Recycle Bin: real UI cleanup (MB34 identity resolved 2/2), app restart, restore → RESTORED with verified SHA-256 (keeper + unrelated intact, `$R`/`$I` removed), ALREADY_RESTORED, CONFLICT (never overwritten), corrupted source → VERIFY_FAILED, keeper → BLOCKED (bytes untouched), missing bin item → NOT_AVAILABLE, aggregate completed, no crash, Geral 909→909.
- Regression: tsc 0, vite build, check-build-ui, check-documentation, `node -c` PASS; MB25–MB34 E2E all green.

"Never restore what ArchiveMaster cannot prove is the correct file, the correct destination, and the correct historical operation."

---

## 2026-08-30 — Product Mega Batch 34: Recovery Foundation — Recycle Bin Identity & Root Persistence

**Category:** Additive recovery-metadata foundation (no restore/execution).
**Status:** FULLY VALIDATED.

- New `electron/recycleBin.cjs` (pure Node/CommonJS, main-process only): defensive `$I` parser (modern Vista+ header 2, legacy header 1, UTF-16LE original path, deletion FILETIME, FF FE junk prefix; truncated/corrupt/unsupported → controlled invalid), `$R` payload resolution, conservative identity resolution (`findRecycleBinItemForOriginalPath` / `resolveRecycleBinItem`), drive/SID-aware root discovery (`getCurrentUserSid` via `whoami`, `getRecycleBinRootsForVolume`, `getCurrentUserRecycleBinRoots`), and delete-time capture (`captureAfterTrash`). No native addon, no npm dependency.
- `duplicateCleanup.cjs`: after a successful `shell.trashItem`, best-effort Recycle Bin identity capture is attempted and attached to the MOVED result + audit record (`recycleBin: { status: resolved|unresolved|not_available, iPath, rPath, deletedAt, volume, size, reason }`). Capture is injectable; a failed/unresolved capture NEVER turns a successful move into a failure. main injects the real capture.
- `cleanupHistory.cjs`: `buildEntry` now persists the analysed `roots` (from the actual request) and per-candidate `recycleBin` metadata. Old entries without these fields remain valid; the 100-entry cap, atomic writes, corruption tolerance, ordering and clear behaviour are unchanged.
- `electron.d.ts`: additive `RecycleBinMetadata` (global) + `roots` on history entries + `recycleBin` on candidates/audit records/execute result.
- Tests: `recycleBin.test.cjs` 21/21 (synthetic `%TEMP%` bins — parser, resolution, ambiguity, recency disambiguation, renderer-access contract); cleanupHistory +23 roots/recycleBin/backward-compat; duplicateCleanup capture-injection (MOVED survives capture failure). Vitest **889/59**.
- E2E `suite-m34-recovery-metadata.cjs` 17/17 on real Electron: real cleanup → MOVED preserved, keeper + unrelated remain, candidates in Recycle Bin, history contains `roots` + per-candidate `recycleBin` (both candidates **resolved** to real `$I`/`$R`) + originalPath/size/SHA-256, no crash, Geral unchanged.
- Regression: tsc 0, vite build, check-build-ui, check-documentation, `node -c` PASS; MB25–MB32 E2E all green.

"This batch prepares recovery metadata only. It does not restore, delete permanently, or modify files beyond the existing MB31 Recycle Bin cleanup operation."

---

## 2026-08-30 — Product Mega Batch 32: Duplicate Cleanup — History, Persistent Audit & Recovery

**Category:** Audit persistence (read-only history over the safe MB31 engine)
**Status:** FULLY VALIDATED.

- New `electron/cleanupHistory.cjs`: versioned JSON store (`{ schemaVersion: 1, entries }`) in the application data directory; atomic tmp+rename writes; corruption-tolerant load (unreadable file renamed aside and preserved, valid entries survive, no crash); 100-operation cap (newest never dropped); pure Node so unit tests run without the runtime.
- Every real cleanup execution (completed / partial / blocked / cancelled / failed) is automatically recorded by main after the MB31 engine result; recording failures never break the result. Entries store status, classification policy, counts, recoverable bytes, per-group keeper/candidates (full paths, sizes, SHA-256), and the full audit records — values come from the real execution only, never recomputed for display.
- IPC `cleanup:history:list` / `cleanup:history:get` / `cleanup:history:clear` + preload `listCleanupHistory` / `getCleanupHistoryEntry` / `clearCleanupHistory`; storage owned by main; IDs validated; renderer gains no filesystem access.
- Cleanup History UI (Design System): list with status/date/classification/counts; read-only operation details (summary + per-group keeper/candidates with SHA-256, results, reasons); recovery note ("Moved to Windows Recycle Bin — recovery is available through the Windows Recycle Bin"); Clear History with explicit confirmation that only audit records are removed (files and Recycle Bin untouched). No restore/copy-back/permanent-delete surface added.
- Tests: `cleanupHistory.test.cjs` 23/23; E2E `suite-m32-history.cjs` 35/35 on real Electron (cleanup via Recycle Bin, history created, app closed and reopened, previous operation located and details validated incl. SHA-256, partial/blocked recorded, clear history with filesystem untouched, no crash, Geral unchanged).
- Automated: tsc 0, Vitest 858/59, vite build, check-build-ui, check-documentation, `node -c` all PASS; MB25–31 E2E regression green.

---

## 2026-08-29 — Product Mega Batch 31: Duplicate Cleanup — Safe Execution Engine

**Category:** Safety-critical execution (Recycle Bin only)
**Status:** FULLY VALIDATED.

- New `electron/duplicateCleanup.cjs` execution engine: validates the MB30 preview request, revalidates every candidate (existence, type, size, mtime, SHA-256 for Exact, inside analysed roots, keeper protection), moves Exact candidates to the Windows Recycle Bin via the existing `fileOperations.deleteItems` (`shell.trashItem`), never touches the keeper.
- Only EXACT groups execute; Near/Possible and keeper-less groups are BLOCKED. No permanent delete.
- IPC `cleanup:validate` (read-only pre-flight) + `cleanup:execute`; preload `validateCleanup`/`executeCleanup`. Renderer gains no arbitrary filesystem access.
- Explicit confirmation dialog (counts, full paths, keeper, recoverable space, operation, warning) — nothing executes on preview open.
- Structured results + audit log (timestamp, operation, classification, keeper, candidate, size, sha256, result, reason); honest status (blocked/failed → partial, never false "completed").
- Tests: `duplicateCleanup.test.cjs` 12/12; E2E `suite-m31-execution.cjs` 20/20 (clean execution via real Recycle Bin, modified/deleted candidate blocking, keeper preserved, audit, Geral unchanged).
- Automated: tsc 0, Vitest 835/59, vite build, check-build-ui, check-documentation, `node -c` all PASS; MB25–30 E2E regression green.

---

## 2026-08-29 — Product Mega Batch 30: Duplicate Cleanup Safety & Action Preview

**Category:** Non-destructive cleanup planning (safety layer)
**Status:** FULLY VALIDATED (preview only; execution deferred to MB31).

- New pure model `cleanupPreview.ts`: per-group keeper + candidates + recoverable size + classification + READY/WARNING/BLOCKED validation; totals over prepared groups.
- Keeper selection (explicit, at most one per group) in FindDuplicates group cards and in the Comparison Workspace ("Set as Keeper"); chosen keeper syncs to the preview.
- Cleanup Preview section: status badge + "Preview only — no files will be changed.", summary tiles (groups/files/candidates/Potential space to recover), per-group KEEP/CANDIDATE full paths, warnings/blockers; keeper-less groups shown BLOCKED.
- Safety rules: Exact requires SHA-256; Near warns "not confirmed identical"; Possible warns "unsafe unless confirmed"; no fabricated percentages.
- **No execute control exists**; no destructive IPC; ZERO filesystem mutation verified (fixture snapshot identical; Geral 909→909).
- Tests: `cleanupPreview.test.ts` 16/16; E2E `suite-m30-cleanup.cjs` all PASS.
- Automated: tsc 0, Vitest 823/59, vite build, check-build-ui, check-documentation, `node -c` all PASS; MB25–29 E2E regression green.

---

## 2026-08-29 — Product Mega Batch 29: Duplicate Comparison Workspace Hardening

**Category:** Comparison Workspace UX/robustness (read-only)
**Status:** FULLY VALIDATED.

- Group position indicator `Group N / M` (1-based) in the workspace header; Previous/Next boundaries verified (Next disabled at final, Previous never below 1); no off-by-one.
- Keyboard navigation while the workspace is active: ArrowLeft = Previous, ArrowRight = Next, Escape = Close — with input/editable/select target filtering (never hijacks normal control behaviour).
- SHA-256 displayed as technical identity in the generic comparison panels (sourced from the engine result, never recalculated); value verified against the engine.
- Honest match label: Exact · SHA-256 content match / Near duplicate · N% / Possible duplicate · N% (engine data only; no manufactured percentages).
- Multi-file groups (2/3+) fully represented; per-group remount (`key`) prevents stale decisions/files between groups.
- Close/Return preserves the Find Duplicates result and never re-triggers a scan.
- New tests: `comparisonWorkspace.hardening.test.ts` (7/7) and real-Electron `suite-m29-workspace.cjs` (24/24); Geral unchanged (909→909).
- Automated: tsc 0, Vitest 807/59, vite build, check-build-ui, check-documentation, `node -c` all PASS; MB25–28 E2E regression green.

---

## 2026-08-29 — Product Mega Batch 28: Duplicate Analysis — Reporting & Export

**Category:** Non-destructive reporting/export for Find Duplicates
**Status:** FULLY VALIDATED.

- JSON + CSV export of the current duplicate-analysis result via the native save dialog; mirrors the project-save security pattern (renderer → preload → dialog → main write), no arbitrary renderer fs access.
- Report generated from the existing result object (never re-runs analysis; does not touch source, hash cache, project/build state, or active analyses).
- JSON: stable `{reportType, version, generatedAt, status, sources, options, summary, groups, errors}` with exact/near/possible summary and full group/file details (optional fields omitted).
- CSV: one row per duplicate file, header, proper escaping, UTF-8 BOM, Windows paths + Unicode preserved.
- Success/Partial/Cancelled/Empty behaviour defined; save-dialog cancel silent; success confirmation; failure error without crash.
- New IPC: `dialog:saveReport`, `report:writeFile` (preload `saveReportDialog`/`writeReportFile`); e2eBridge stub added.
- New module `src/app/components/duplicateReport.ts` (+10 unit tests) and `scripts/e2e/suite-m28-reporting.cjs` (18 checks).
- Automated: tsc 0, Vitest 800/59, vite build, check-build-ui, check-documentation, `node -c` all PASS; MB25/26/27 E2E regression green; Geral unchanged (909→909).

---

## 2026-08-29 — Product Mega Batch 27: Duplicate Analysis — Hash Cache + Bounded Concurrency + Performance

**Category:** Duplicate Analysis performance/efficiency hardening
**Status:** FULLY VALIDATED.

- SHA-256 hash cache (persistent hashcache, path+size+mtime key, versioned, corruption-tolerant; env-overridable dir). Cache never overrides SHA-256 authority.
- Cache invalidation: modified/size-change → miss → rehash; removed → ignored; on doubt → rehash.
- Bounded concurrency: `mapLimit` 4-stream pool (1MB HWM, memory bounded); deterministic grouping (files+groups sorted by path).
- Cancellation incl. pending queue: unstarted workers dropped cleanly (fixed a crash where cancelled/unstarted pool entries were `undefined`); no hang, no open streams.
- Real-time hashing progress reaching total at 0%/100%/mixed cache; result metrics `cacheHits/cacheMisses/hashOperations` (additive).
- Performance (real Electron): Geral 909 files, 30 groups both runs; second-run cacheHits=198; fixture 18→3ms; deterministic across concurrent runs.
- Tests: engine suite 33/33; Vitest 790/59; E2E `suite-m27-perf.cjs` (14 checks) + m25/m26 regression green; dataset Geral unchanged.
- Automated: tsc 0, vite build, check-build-ui, check-documentation, `node -c` all PASS.

---

## 2026-08-29 — Product Mega Batch 26: Duplicate Analysis Phase 2 / Find Duplicates Tool

**Category:** User-facing Find Duplicates workflow on the hardened Phase 1 engine
**Status:** FULLY VALIDATED.

- New **Find Duplicates** sidebar tool (project-independent): folder selection (multi, add, remove), pre-analysis options (subfolders ON, min/max size), live progress with **Cancel** (Phase 1 IPC), results (files analysed, groups, savings, errors), Exact/Near/Possible group badges, selection (group/file/all/clear), **Compare** → existing Comparison Workspace (with group navigation).
- Engine/IPC additive: multi-root (`string | string[]`) + `recursive`/`minSize`/`maxSize` options; `files:duplicates` accepts `paths` + `options`; preload forwards them. Phase 1 behavior preserved.
- States: success / partial ("completed with errors") / cancelled / empty ("No duplicate files found"); no destructive actions.
- E2E suite `scripts/e2e/suite-m26-duplicates.cjs` — 22 checks PASS on real Electron incl. real dataset (Geral 909 files) and dataset-unchanged.
- Automated: tsc 0, Vitest 785/59, vite build, check-build-ui, check-documentation, `node -c` all PASS.

---

## 2026-08-29 — Product Mega Batch 25: Duplicate Analysis Phase 1 (Engine Hardening)

**Category:** Duplicate Analysis engine correctness/stability/memory/IPC
**Status:** FULLY VALIDATED (Phase 1 scope).

- Engine cancellation: `analyzeDuplicates`/`analyzeImageSimilarity`/`analyzeAll` accept `isCancelled`; checks during enumeration, stat, hashing and mid-stream; new IPC `files:duplicates:cancel` + preload `cancelDuplicateAnalysis`.
- Streaming SHA-256 (`hashFileStream`, 1 MB HWM) replaces buffered `fs.readFile` — memory safety for large files; identical digests verified.
- Result envelope now exposes `status` (success/partial/cancelled), `cancelled`, `hasErrors` (backward-compatible).
- Symlink/reparse points classified (dir → traverse, file → hash); zero-byte handling locked with a test.
- Progress IPC throttled (≤1/100ms).
- Real Electron: `Geral` analysis = 909 files, 30 groups, 0 errors, success; cancel mid-analysis → cancelled, no hang; source untouched (909→909).
- Tests: engine suite 30/30; Vitest 782/59; tsc 0; build; check-build-ui; check-documentation PASS.

---

## 2026-08-29 — Product Mega Batch 24: Windows Live E2E Hardening & Final Integration

**Category:** Final integration/hardening audit on the real Electron app
**Status:** NO CHANGES REQUIRED (validation only; no product defects found).

- Full 200 MB build live-audited: 5 discs, 816/816 physical==report, report/labels/master/catalogs, `.archive-state.json` removed, 0 `.part/.tmp`.
- Build stepper phase sync verified precisely: only "Copy Files" active during copy; no premature or stuck phases.
- Logs auto-open, page auto-scrolls to Logs through the single scroll container; no double scrollbar; completion log visible.
- Save→close→reopen→resume, Cancel (physical stop), large-file 50 MB guard, Catalog clipboard/preview/view modes, theme/tooltip/buttons, project-name collision — all re-validated.
- New audit suite: `scripts/e2e/suite-m24.cjs`.
- Automated: tsc 0, Vitest 774/59, vite build, check-build-ui, check-documentation, `node -c` all PASS.

---

## 2026-08-29 — Product Mega Batch 23: Catalog Viewer Clipboard + Manual Windows UI Validation

**Category:** Catalog Viewer Copy/Cut/Paste (reuses Files engine) + runtime validation
**Status:** IMPLEMENTED & PHYSICALLY VALIDATED.

- Catalog Viewer now has Copy / Cut / Paste (toolbar + QuickView + Ctrl+C/X/V), reusing the shared `files:copy` / `files:move` IPC engine (no second filesystem implementation).
- Paste destination = the currently selected DISC folder; conflict suffixing inherited from the engine.
- Physical validation on the real app: Copy→Paste DISC_002 2→106 files; Cut→Paste DISC_001 104→1 and DISC_003 25→128; Select All active.
- No IPC/engine/main changes; no security surface added.
- New test: `scripts/e2e/suite-m23-clipboard.cjs`.
- Automated: tsc 0, Vitest 774/59, vite build, check-build-ui, check-documentation, `node -c` all PASS.

---

## 2026-08-29 — Product Mega Batch 22: Final Functional Validation & Pending Items

**Category:** Final real-Electron validation of pending MB20/21 items
**Status:** IMPLEMENTED WITH DOCUMENTED LIMITATIONS.

- REAL auto-save verified with a 1-minute interval (settings backed up and restored to production 3 min): project file mtime advanced at the auto-save tick; checkpoint carried progress.
- Save during build → close → reopen → re-scan → BUILD → "Continue Project" resume → completed (resumed=true, 816/816, no duplication, state removed, 5 discs).
- Cancel verified physically: file count and checkpoint flat after cancel; resumable; not stuck at 99%.
- Catalog previews: jpg/png/heic images; txt/md/html/py text (NEW: text files now render as `<pre>` via `decodeTextPreview`; `MIME_MAP` expanded with text types); pdf iframe; no empty popups.
- Catalog View 5 modes; Project Name collision; 50 MB large-file guard; 200 MB full build — all re-validated.
- Deferred: Catalog Viewer Copy/Cut/Paste (Files-only clipboard; needs `catalog:copy` IPC).
- New test suites: `suite-m22-autosave.cjs`, `suite-m22-recovery.cjs`, `suite-m22-cancel.cjs`, `suite-m22-catalog.cjs`.
- Automated: tsc 0, Vitest 774/59, vite build, check-build-ui, check-documentation, `node -c` all PASS.

---

## 2026-08-29 — Product Mega Batch 21: UI/UX + Build Save/Recovery + Catalog Viewer

**Category:** Targeted UI/UX and build save/recovery improvements
**Status:** IMPLEMENTED & LIVE-VALIDATED.

- M1: Section/PageHeader descriptions are hidden and shown as a "Note:" tooltip on the title (Radix, hover + focus).
- M2: dark-theme input contrast fixed (`--input` border visible, input bg/surface lifted).
- M3: light theme de-whitened (soft background, distinct inputs/cards).
- M4: primary buttons now SCAN SOURCE (top, large) + SAVE PROJECT / BUILD ARCHIVE side-by-side.
- M5: main build progress bar thickened (h-6).
- M6: step indicator now syncs to real backend phases (`BUILD_STEP_MAP` expanded).
- M7: Project Name reflects the collision-resolved output name after scan/plan.
- M8: Save during build persists the build checkpoint and logs confirmation; Pause→Save→Resume validated live.
- Re-validated: 50 MB large-file guard (blocked pre-copy), Suite A full lifecycle with the new button layout.
- New test suites: `suite-m21.cjs`, `check-m1m3.cjs`, `check-m7.cjs`.
- Automated: tsc 0, Vitest 774/59, vite build, check-build-ui, check-documentation PASS; lint = 1 pre-existing warning.

---

## 2026-08-29 — Product Mega Batch 20: Full post-build, Catalog, Preview, Files & Recovery (live E2E)

**Category:** Real Windows/Electron live validation of the post-build surface
**Status:** PASS WITH LIMITATIONS (no product defects found; all critical paths runtime-validated).

- Build + finalization (report, state removal, master catalog, labels, no temp leftovers) live-verified (200 MB, 5 discs, 816 files).
- Reopen preserves custom size 200, quality 20, thumbnails ON.
- Catalog Viewer: 5 view modes, selection, Select All, Preview (image data URL), Thumbnails (no broken), Zoom, Carousel, Fullscreen — all live-verified.
- Rename and Delete confirmed physically on the built archive copy.
- Logs auto-open during build; single scroll container (no double scrollbar).
- Pause / Resume / Cancel verified; cancel persists resumable state.
- Recovery/Resume verified via SIGKILL → reopen → resume → complete (+ isolation).
- 50 MB large-file guard blocks before copy with clear message.
- New test suites: `suite-mega20.cjs`, `suite-control.cjs`; fixed stale selectors in `suiteC-resume.cjs`. No product code changed.
- Automated: tsc 0, Vitest 774/59, vite build, check-build-ui, check-documentation all PASS.

---

## 2026-08-29 — Product Mega Batch 19: Build Capacity, E2E Completion & Live Logs

**Category:** Deep functional fix (capacity/large-file guard, E2E completion detection, logs during build)
**Status:** IMPLEMENTED & LIVE-VALIDATED on Windows.

- Large-file capacity guard: a single file larger than effective DISC capacity (e.g. `100MB.bin` = 100 MB > 47.5 MB at 50 MB custom) is detected before any copy. `plan.cjs` now returns `oversizedFiles`; the plan UI shows a warning; `build:start` rejects pre-copy with a clear message; `runBuild` blocks and reports `failed`.
- Capacity-check error message now distinguishes data-overflow (large file) from thumbnail-overflow.
- E2E completion: added `data-build-status` / `data-last-build-outcome` on `<main>`; `suiteA-build.cjs` detects started → progress → completed/failed/cancelled via terminal outcome instead of a log string hidden inside a closed `<details>`. No more false TIMEOUT on completed builds.
- Logs during build: the Logs `<details>` auto-opens and `<main>` auto-scrolls to it at build start; verified single scroll container, no double scrollbar.
- New E2E suite: `scripts/e2e/suite-largefile.cjs` (50 MB blocked-before-copy).
- Real Windows tests: 200 MB build completed (5 DISC, 816 files, report, state removed, "Build complete"); 50 MB build blocked with capacity message and zero copies.
- Automated: tsc 0, Vitest 774/59, vite build PASS, check-build-ui PASS, check-documentation PASS.

---

## 2026-08-29 — Product Mega Batch 13: Windows Runtime Validation (PARTIAL)

**Category:** Electron runtime validation
**Status:** PARTIAL. Electron launches; GUI interaction limited.

- Electron application launches successfully.
- Main process initializes without errors.
- Vite dev server starts and serves renderer.
- Renderer connects to dev server.
- GUI interaction limited by CLI environment.
- Full interactive testing requires Windows machine with display.
- Verified: tsc 0, eslint 1 pre-existing warning, vite build PASS, check-build-ui PASS, check-documentation PASS, 774 unit tests PASS.

---



**Category:** Catalog Viewer, Files View, preview, thumbnails, file operations
**Status:** PARTIAL. Electron runtime not available.

- Deep code traces performed for: View button, Preview system, Thumbnails, File operations, Selection, Error handling.
- All implementations verified statically; no code defects found.
- Previous fixes preserved: MIME expansion (Batch 04B), scrollbar (Batch 04), collision (Batch 02), tooltips (Batch 03A), capacity (Batch 01), auto-save (Batch 01).
- Verified: tsc 0, eslint 1 pre-existing warning, vite build PASS, check-build-ui PASS, check-documentation PASS, 774 unit tests PASS.

---



**Category:** Capacity and thumbnail allocation audit
**Status:** NO CHANGES REQUIRED. Capacity model correctly implemented.

- Complete capacity pipeline traced: Custom Size → Safety Margin → Effective Capacity → DISC Allocation → Thumbnail Estimation.
- Capacity formula verified: effectiveCapacity = Custom Size × (1 - SafetyMargin / 100).
- Thumbnail estimation includes per-file complexity factor and quality scaling.
- DISC allocation includes file size + thumbnail bytes in projected total.
- Capacity check after catalog generation catches overflow.
- No code defects found in static analysis.
- Verified: tsc 0, eslint 1 pre-existing warning, vite build PASS, check-build-ui PASS, check-documentation PASS, 774 unit tests PASS.

---



**Category:** Build lifecycle runtime validation
**Status:** BLOCKED. Electron cannot execute in current environment.

- Complete build lifecycle traced statically: Scan→Plan→Build→Copy→Catalog→Labels→Verify→Finalize.
- Save/Resume/Auto-Save/Cancel all statically verified as correctly implemented.
- Electron runtime testing blocked — no display server available in CI/CD.
- Manual validation protocol available for Windows development machine.
- Verified: tsc 0, eslint 1 pre-existing warning, vite build PASS, check-build-ui PASS, check-documentation PASS, 774 unit tests PASS.

---



**Category:** Advanced archive capabilities audit
**Status:** NO CHANGES REQUIRED. Existing architecture sufficient.

- Archive versioning: Build History provides sufficient versioning via buildId, timestamps, status.
- Build history: Comprehensive identification, timestamps, status, source/dest, discs, verification, errors.
- Archive recovery: Resume mechanism comprehensive with identity validation.
- Error recovery: Errors stop safely, preserve state, provide messages.
- Archive metadata: Build reports + verification reports sufficient.
- Verified: tsc 0, eslint 1 pre-existing warning, vite build PASS, check-build-ui PASS, check-documentation PASS, 774 unit tests PASS.

---



**Category:** Identity and integrity audit
**Status:** NO CHANGES REQUIRED. Existing architecture sufficient.

- Existing identity architecture audited: projectId, buildId, sourceFingerprint, planFingerprint all comprehensive.
- Resume safety verified: evaluateResume() validates identity correctly.
- Plan divergence detection verified: diffSourceFiles() detects changes/missing/added.
- Baseline verification sufficient: Structure Check + Full Integrity Check.
- Build versioning not implemented (feature enhancement, not defect).
- Verified: tsc 0, eslint 1 pre-existing warning, vite build PASS, check-build-ui PASS, check-documentation PASS, 774 unit tests PASS.

---



**Category:** Performance audit
**Status:** NO CHANGES REQUIRED. Architecture appropriate.

- Complete performance audit performed: memory, IPC, filesystem, build pipeline, hashing, thumbnails, auto-save, cancel/resume, progress.
- No performance defects identified in static analysis.
- Existing architecture appropriate for current use cases.
- Verified: tsc 0, eslint 1 pre-existing warning, vite build PASS, check-build-ui PASS, check-documentation PASS, 774 unit tests PASS.

---



**Category:** Search and file management audit
**Status:** PARTIAL. Electron runtime not available.

- Deep code traces performed for: Search pipeline, File selection, File operations, Navigation, Error handling.
- All implementations verified statically; no code defects found.
- Search is functional as implemented (case-insensitive filename matching, up to 500 results).
- File operations already implemented in both Files and CatalogViewer.
- Verified: tsc 0, eslint 1 pre-existing warning, vite build PASS, check-build-ui PASS, check-documentation PASS, 774 unit tests PASS.

---



**Category:** Deep functional investigation + verification
**Status:** PARTIAL. Electron runtime not available.

- Deep code traces performed for: View button, Preview system, File operations, Selection model, Error handling.
- All implementations verified statically; no code defects found.
- MIME_MAP expanded (Batch 04B) addresses preview root cause.
- File operations already implemented in CatalogViewer (Delete, Rename, Select All).
- Verified: tsc 0, eslint 1 pre-existing warning, vite build PASS, check-build-ui PASS, check-documentation PASS, 774 unit tests PASS.

---



**Category:** MIME type coverage + deep investigation
**Status:** PARTIAL. Electron runtime not available.

- Added 15 missing MIME types: CSV, XML, MP3, WAV, OGG, DOC, DOCX, XLS, XLSX, PPT, PPTX, HEIC, HEIF, AVI, MOV, MKV.
- Root cause: MIME_MAP missing common file types caused 'Preview unavailable' for supported formats.
- Deep code traces performed for: View button, Preview system, Save/Resume, Cancel, Capacity, Auto-Save, Project collision.
- Verified: tsc 0, eslint 1 pre-existing warning, vite build PASS, check-build-ui PASS, check-documentation PASS, 774 unit tests PASS.

---



**Category:** Scrollbar fix + functional investigation
**Status:** BLOCKED. Electron runtime not available.

- Double scrollbar fixed: removed redundant overflow-y-auto in FilesPage Home mode.
- All runtime-dependent features investigated via static code trace.
- Verified: tsc 0, eslint 1 pre-existing warning, vite build PASS, check-build-ui PASS, check-documentation PASS, 774 unit tests PASS.

---



**Category:** Tooltip accessibility + static tracing + manual protocol
**Status:** BLOCKED. Electron runtime not available.

- Tooltips updated to use Radix Tooltip for keyboard accessibility (Tab navigation, ARIA, animated).
- Static code traces performed for Save/Resume, Cancel, Capacity, Thumbnail, Catalog View, Files View.
- Manual Electron validation protocol created (16 test procedures).
- Verified: tsc 0, eslint 1 pre-existing warning, vite build PASS, check-build-ui PASS, check-documentation PASS, 774 unit tests PASS.

---



**Category:** E2E validation + UI improvements
**Status:** BLOCKED. Electron runtime not available.

- Tooltips added to Section and PageHeader components; descriptions moved from permanent display to hover tooltips.
- Workspace: 9 section descriptions + 1 page header description now appear as tooltips.
- Project Name collision fix preserved from Batch 02.
- Electron runtime testing cannot be performed in this environment.
- Verified: tsc 0, eslint 1 pre-existing warning, vite build PASS, check-build-ui PASS, check-documentation PASS, 774 unit tests PASS.

---



**Category:** Build validation + project name fix
**Status:** PARTIAL. Electron functional testing deferred.

- Project Name collision fixed: projectName now reflects collision-resolved destination name.
- View button investigation: implementation correct; requires visual verification.
- Files View investigation: implementation correct; requires visual verification.
- Verified: tsc 0, eslint 1 pre-existing warning, vite build PASS, check-build-ui PASS, check-documentation PASS, 774 unit tests PASS.

---



**Category:** Build reliability + auto-save
**Status:** PARTIAL. Electron functional testing deferred.

- Capacity check timing fixed: moved from after labels to after catalogs; graceful error with user-facing message.
- Auto-save setting added: configurable 1/3/5/10/60 minute intervals, default 3 minutes.
- Auto-save timer: starts on build, stops on complete/cancel/error, uses same save mechanism as manual Save.
- Build controls simplified (from Stabilization Batch 00).
- Verified: tsc 0, eslint 1 pre-existing warning, vite build PASS, check-build-ui PASS, check-documentation PASS, 774 unit tests PASS.

---



**Category:** Functional stabilization + UX refinement
**Status:** PARTIAL. Some items require deeper investigation.

- Build controls simplified: duplicate STOP BUILD removed during active build.
- Progress bar increased from h-1 to h-3 for better visibility.
- Build stage indicator improved with thicker segments, labels, pulse animation.
- Dark theme tokens adjusted for better input visibility.
- Light theme tokens adjusted to reduce excessive white.
- Build Save/Resume, Cancel reliability, disc capacity, catalog/files view, auto-save, descriptions-to-tooltips deferred to future batch.
- Verified: tsc 0, eslint 1 pre-existing warning, vite build PASS, check-build-ui PASS, check-documentation PASS, 774 unit tests PASS.

---



**Category:** Product transition
**Status:** BASELINE FROZEN. No code changes.

- Design programme declared COMPLETE (Foundation + Phases 03–08 + Batches 01–06).
- Current product capabilities audited and documented.
- Functional gaps identified and classified (10 items).
- Technical debt documented (5 items).
- Product roadmap created (7 batches: Reliability → Build → Files → Verification → Search → Performance → Advanced).
- Change-safety rules established (8 mandatory rules).
- Testing strategy defined (8 test levels).
- Baseline frozen: v2.3.0, 14.10-R1, design system frozen.
- Verified: tsc 0, eslint 1 pre-existing warning, vite build PASS, check-build-ui PASS, check-documentation PASS, 774 unit tests PASS.

---



**Category:** Design system - architecture consolidation
**Status:** IMPLEMENTED + validated. No functional change.

- UI architecture audited: Tokens→Primitives→Components→Pages→Shell verified.
- Local Spinner in App.tsx consolidated with design system Spinner (accessibility improvement).
- SectionCard/SectionTitle, FileTypeIcon/ProfileIcon documented as P3 (only used in App.tsx).
- App.tsx size documented as P4 (future architecture consideration).
- No P0/P1 issues found. Architecture is mature and future-proof.
- Verified: tsc 0, eslint 1 pre-existing warning, vite build PASS, check-build-ui PASS, check-documentation PASS, 774 unit tests PASS.

---



**Category:** Design system - final validation
**Status:** PASSED. No code changes required.

- Complete visual audit of all 31 application areas.
- Design system verified: tokens + 13 primitives + 9 shadcn re-exports.
- Typography, surfaces, buttons, focus states, dialogs, empty states, status tokens all verified consistent.
- Accessibility verified: focus-visible, aria-labels, keyboard nav, semantic headings.
- Light/Dark verified: shared semantic tokens, both themes adapt.
- Windows/Fluent validation passed: professional desktop density, calm, clear, consistent.
- No P0/P1/P2 issues found. Only P3 (intentional) items documented.
- Verified: tsc 0, eslint 1 pre-existing warning, vite build PASS, check-build-ui PASS, check-documentation PASS, 774 unit tests PASS.

---



**Category:** Design system - final visual consolidation
**Status:** IMPLEMENTED + validated. No functional change.

- bg-card migrated to bg-surface in 7 locations across comparison components, FilesPage, CatalogViewer, LocalIntelligencePanel.
- Micro-text (text-[13px], text-[11px]) migrated to text-body/text-caption in 8 locations.
- FileTypeIcon colors confirmed intentionally semantic for file-type differentiation.
- Final visual audit confirms consistent surface hierarchy, typography, radius, and focus states.
- Verified: tsc 0, eslint 1 pre-existing warning, vite build PASS, check-build-ui PASS, check-documentation PASS, 774 unit tests PASS.

---



**Category:** Design system - control standardization
**Status:** IMPLEMENTED + validated. No functional change.

- FolderInput standardized: text-sm→text-body, placeholder tokens.
- Custom size select: rounded-md→rounded-lg, border-border→border-border-subtle.
- Thumbnail checkbox styled with design tokens.
- CatalogViewer input/select/search standardized to rounded-lg, border-border-subtle.
- FilesPage search input standardized.
- ImageComparison selects standardized with focus rings.
- MetricTile primitive: rounded-md→rounded-lg, border-border→border-border-subtle.
- Verified: tsc 0, eslint 1 pre-existing warning, vite build PASS, check-build-ui PASS, check-documentation PASS, 774 unit tests PASS.

---



**Category:** Design system - user experience and terminology
**Status:** IMPLEMENTED + validated. No functional change.

- Terminology audit: 15 issues identified and resolved across 4 files.
- Portuguese placeholder references removed from CatalogViewer, VerifyArchiveCard, BuildHistoryDashboard.
- Settings: Parallel Copy Threads→Parallel File Copies, hash algorithm hint clarified.
- Rules: EXIF→Camera Info, SHA-256→integrity check.
- Date Source: technical hints replaced with user-friendly explanations.
- Safety Margin: hint changed to task-oriented language.
- Verify Archive: description condensed, finding labels improved.
- Catalog: HEIC WIC→HEIC Support, thumbnail note simplified.
- Search: suggestions changed from syntax-based to intuitive.
- BuildHistory: checkpoint note simplified.
- Verified: tsc 0, eslint 1 pre-existing warning, vite build PASS, check-build-ui PASS, check-documentation PASS, 774 unit tests PASS.

---



**Category:** Design system - cross-application visual consolidation
**Status:** IMPLEMENTED + validated. No functional change.

- SectionCard/SectionTitle migrated to design tokens (bg-surface, border-border-subtle, text-caption, text-foreground-muted).
- FolderInput focus ring and surfaces standardized.
- Hardcoded backgrounds (bg-[#0D0D10], hover:bg-white) replaced with design tokens.
- Workspace typography migrated (text-sm→text-body, text-xs→text-caption).
- ComparisonWorkspace, FilesPage, CatalogViewer, PDFComparison, TextComparison remaining raw styles migrated.
- Verified: tsc 0, eslint 1 pre-existing warning, vite build PASS, check-build-ui PASS, check-documentation PASS, 774 unit tests PASS.

---



**Category:** Design system - cross-application consistency pass
**Status:** IMPLEMENTED + validated. No functional change.

- All 6 dialogs migrated to design token surfaces (bg-surface, border-border-subtle).
- File menu and Recent submenu migrated to design tokens.
- Settings page fully migrated to design tokens.
- Existing Project Prompt translated from Portuguese to English + token migration.
- Legacy status colors (emerald/red/amber/yellow/blue/zinc) migrated to semantic tokens across 10 component files.
- Micro-typography (text-[9px]/[10px]/[11px]) migrated to text-caption across 8 files.
- Verified: tsc 0, eslint 1 pre-existing warning, vite build PASS, check-build-ui PASS, check-documentation PASS, 774 unit tests PASS.

---



**Category:** Design system - content/review screens visual redesign
**Status:** IMPLEMENTED + validated. No functional change.

- Quick View redesigned: Fluent-style modal with separated header/toolbar, backdrop-blur, design token adoption, improved carousel with ring-accent selection.
- Comparison Workspace redesigned: header/footer/dialog migrated to design tokens, semantic status colors, improved empty states.
- DecisionControls redesigned: token-based keep/delete states.
- Search redesigned: design tokens, improved empty state with icon, token-based quick searches and results.
- Reports redesigned: design tokens, semantic badge colors, improved empty states, token-based table.
- VerifyArchiveCard redesigned: all CSS classes migrated to design tokens.
- Build History redesigned: STATUS_STYLE with semantic tokens, improved watched folders, filter pills, empty states.
- Verified: tsc 0, eslint 1 pre-existing warning, vite build PASS, check-build-ui 23/23, check-documentation PASS, 774 unit tests PASS.

---

## 2026-08-25 — Catalog Viewer Redesign v1.0 (Phase 06 - visual only)

**Category:** Design system - Catalog Viewer visual polish
**Status:** IMPLEMENTED + validated. No functional change.

- Catalog Viewer restyled with Design System: PageHeader (+ count StatusBadge), token surfaces, Button/IconButton toolbar, semantic selection (selected-overlay + ring), StatusBadge for preview/HEIC indicators, Quick View toolbar via IconButton/Button (aria-labels + tooltips, danger Delete).
- Micro-labels and raw status colours replaced with typography/semantic tokens. Lazy loading, IntersectionObserver, previewCache, IPC, selection, search, sort, view modes, Quick View, duplicates integration all unchanged.
- Verified: tsc 0, eslint 0, vite build PASS, check-build-ui PASS, check-documentation PASS, real-Electron Catalog smoke PASS (real archive load + selection + Quick View).

---

## 2026-08-25 — Files Page Redesign v1.0 (Phase 05 - visual only)

**Category:** Design system - Files page visual polish
**Status:** IMPLEMENTED + validated. No functional change.

- Files page restyled with Design System tokens: sidebar (surface/semantic icons/active state), IconButton navigation (Back/Forward/Up/Refresh), Button command bar (danger Delete, secondary Find Duplicates), StatusBadge (Paused/KEEP/classification), semantic selection (selected-overlay), token typography (metadata/caption/body-secondary).
- Micro-labels (9-11px) replaced with typography scale; raw status colours replaced with semantic tokens; aria-pressed on grid items, aria-current on Files Home.
- No engine/IPC/provider/cache/schema/security change. Verified: tsc 0, eslint 0, vite build PASS, check-build-ui PASS, check-documentation PASS, real-Electron Files smoke PASS.

---

## 2026-08-25 — Workspace Redesign v1.0 (Phase 04 - visual only)

**Category:** Design system - Workspace page restructure
**Status:** IMPLEMENTED + validated. No functional change.

- Workspace restructured into guided hierarchy: PageHeader -> Source & Destination / Archive Configuration / Thumbnails & Capacity / File Organization / Rules / Scan / Archive Plan / Build Archive / Current Operation / Logs (collapsible).
- New reusable primitives: OptionCard, Field, MetricTile (ui/design). Workspace is the canonical PageHeader -> Section -> Field/OptionCard example.
- Status colours moved to semantic tokens (success/warning/error/in-progress); micro-labels replaced with typography scale; BUILD ARCHIVE made the prominent primary action.
- Removed 4 now-unused local helpers (MajorSectionTitle, ActionButton, Radio, Checkbox).
- Verified: tsc 0, eslint 0, vite build PASS, check-build-ui PASS (all 23 invariants), check-documentation PASS, real-Electron smoke (scan->plan->build-readiness on a 2-file fixture).

---

## 2026-08-25 — Application Shell + Navigation v1.0 (Phase 03 - visual only)

**Category:** Design system - application shell & navigation
**Status:** IMPLEMENTED + validated. No functional change; no page redesign.

- Top bar: Fluent-inspired header (accent app tile, semantic tokens, restyled File menu trigger/panels with shadow-elevation-2).
- Navigation: Windows 11 NavigationView style - 220px, grouped sections (Workspace / Browse / Review / System), active = accent indicator + background + aria-current, focus-visible rings, semantic tokens.
- Status readout switched to semantic tokens (in-progress / success / foreground-subtle).
- New reusable `PageHeader` primitive (ui/design) for future pages (not yet consumed).
- Verified: tsc 0, eslint 0, vite build PASS, check-build-ui PASS, check-documentation PASS, real-Electron shell smoke PASS (7 destinations, File menu, active marker).

---

## 2026-08-25 — Design Foundation v1.0 (Phase 02 - visual architecture only)

**Category:** Design system - tokens + primitives (no functional change)
**Status:** IMPLEMENTED + validated (tsc/eslint/build/check-build-ui/check-documentation). No version bump, no page redesign.

- New centralized semantic tokens in `src/styles/tokens.css` (surface/foreground/border/accent, status success-warning-error-info-in-progress + subtle, interaction overlays + focus ring, typography scale, control heights, elevation, motion, reduced-motion).
- New consolidated primitive surface `src/app/components/ui/design/` (presentation-only): Button (intent API over shadcn), IconButton, Badge, StatusBadge, SearchBox, ProgressBar, Spinner, Section/SectionHeader + re-exports of canonical shadcn/Radix primitives (Input, Select, Checkbox, Radio, Toggle, Tooltip, Card, Divider, Label).
- Light/dark share token names (theme-able values only). Design System imports nothing functional (no IPC/fs/engines/schema/security).
- Docs: `docs/design/ARCHIVEMASTER_DESIGN_SYSTEM_v1.0.md`.
- Functional boundary verified: zero changes to scan/build/save/resume/verify/duplicates/catalog/history/settings/security/IPC/schema.

---

## 2026-08-25 — Comparison Workspace Image Preview Fix (IMPLEMENTATION 14.10-R1)

**Category:** Bugfix — Duplicate comparison UI
**Status:** FIXED + real-Electron validated (Suite E). No version bump.

- **Root cause:** duplicate-engine groups expose files without an `extension` field; callers forwarded empty extension so GenericComparison's image-extension gate never attempted any preview ("No preview available") even though both WIC and thumbnail IPC work.
- **Fix:** new pure module `comparisonPreviewResolver.ts` derives the extension from the filename; GenericComparison gates on it; CatalogViewer duplicate→entry mapping aligned. Fallback chain extended to WIC → thumbnailProvider → in-memory raw data URL.
- Duplicate engine, Keep Both/Skip, thumbs exclusion, Open-original behavior unchanged. No new preview engine/cache/temp files.
- Tests: +19 (comparisonWorkspace.preview.regression.test.ts). Suite E added to E2E gate: exact JPG pair renders both previews (data:image, naturalWidth>0), HEIC pair renders via WIC, no re-analysis after opening comparisons.

---

## 2026-08-25 — Build History Dashboard (IMPLEMENTATION 14.10)

**Category:** New feature — observability read-model
**Status:** IMPLEMENTED + real-Electron validated (Suite D). No version bump.

- New sidebar page **Build History**: persistent, auditable list of past builds derived from EXISTING artifacts (dynamic build-report - <Project>.json, verification - <Project>.json, .archive-state.json). No second source of truth.
- Watched folders persisted in settings.json (`historyFolders`); parent folder auto-watched after each successful build; manual Add/Remove (remove only stops watching, deletes nothing).
- Per-record fields: project name/id, build id, date, destination, source folders, files copied/total, discs, resumed flag, thumbnail enable/quality/count, duplicate detection on/off, errors, last verification (mode/status/missing/unexpected/temp/hash-mismatch).
- Status model derived strictly from durable evidence: Completed / Interrupted(state present) / Failed(errors>0) / In Progress(live via build:progress) / Verified(verification HEALTHY) / Issues(verification ISSUES or failures); resumed shown as a flag alongside final status. Cancelled builds leave no durable record and are therefore not exposed as a filter.
- Search across project/destination/source/build-id; filters All/Completed/Interrupted/Failed/Resumed/Verified/Issues; sorting Date(default desc)/Project/Status/Files.
- Row actions: Open Report (existing openPath), Open Archive Folder (destination-exists aware), Open Project (only when the report reliably records an existing .archive path). Strictly read-only — no deletion UI by design.
- Robustness: malformed/missing/legacy reports degrade per-entry (Invalid report / Interrupted / "—" placeholders) without breaking the page; bounded 4 MB reads; no hashing/scanning/thumbnail work.
- Tests: +18 unit tests (buildHistory.regression) + 1 contract canary; E2E Suite D added to npm run test:e2e / test:baseline.

---

## 2026-08-25 — Lifecycle/Resume/Duplicate-Rule/UI Hardening (IMPLEMENTATION 14.9-R0)

**Category:** Data-safety hardening — build resume lifecycle
**Status:** IMPLEMENTED + real-Electron interruption/resume validated (Suite C). No version bump yet.

- Root cause fixed: interrupted-state reuse ignored project identity; a NEW project colliding on output path inherited a foreign checkpoint and failed with the generic source-differs error. State now binds projectId and only matching identity is resumable.
- Resume choice dialog (Continue Project / Start New Project / Cancel) replaces silent resume; foreign/orphan state forces a fresh suffixed folder, original left untouched.
- Detailed source validation: rejections now enumerate Changed/Missing/Added counts instead of a generic message. Safety unchanged.
- Automatic checkpoints: atomic per-file batch (<=25 files) + DISC/master-catalog boundary writes alongside the 3 s timer; SIGKILL at 18% left a valid 300-file checkpoint.
- Detect Duplicates OFF now fully honored: exact-hash stage gated behind the rule (perceptual already was); no engine work, no groups, nothing displayed when OFF; ON behavior unchanged.
- Generate Thumbnails layout moved into its own sub-section below Capacity/Effective (checkbox+Quality grouped).
- Tests: +14 buildResume identity/state regression tests + contract canaries; Suite C added to the E2E gate.

---

# ArchiveMaster — Release 2.3.0

**Data:** 2026-08-25 · **Base:** 14.8 frozen baseline (HEAD 9431270 + uncommitted 14.6→14.8 work) · **Classificação de desenvolvimento:** A em todas as rodadas 14.6/14.6-R1/14.7/14.8.

## Project Lifecycle

- **Save Current Operation** durante BUILD ativo (progresso + `.archive` persistidos sem interromper a cópia).
- **Save Project / Save As** com botão dedicado entre ARCHIVE PLAN e BUILD ARCHIVE; Save→Close→Reopen restaura configuração integral.
- **Build report dinâmico** `build-report - <Project>.json` (sufixos de colisão determinísticos); nome legado `build-report.json` nunca mais é gerado.
- **Thumbnail default 20%** para novos projetos; valores salvos por projeto jamais sobrescritos na reabertura.
- **File menu enxuto**: New/Open/Save/Save As/Project Properties/Recent Projects/Exit (Close Project removido).
- **Open Project endurecido**: aceita apenas `.archive`; rejeita relatórios/JSON inválido/schema desconhecido com mensagem clara ("This file is not an ArchiveMaster project file.").

## Catalog Viewer

- Paridade funcional com Files: View (5 modos), Search, Sort, Selection, Delete/Rename/Move/Open/Open Folder.
- **Lazy thumbnail loading** via IntersectionObserver sobre cache LRU em memória (scroll real 0→100% validado; retorno do topo ≤100 ms sem regeneração).
- Previews HEIC/JPG **in-memory via WIC** (`data:` URLs), Quick View, carrossel, zoom, fullscreen.
- **Seleção estilo Windows**: clique normal limpa, Ctrl alterna, Shift intervalo, Ctrl+A no conjunto filtrado (Ctrl+A dentro de inputs preservado).

## Duplicate Management

- Integração Find Duplicates no catálogo; Comparison Workspace com previews HEIC/JPG.
- Keep Both / Skip persistidos; Open/Open Folder do arquivo original.
- Exclusão garantida de qualquer pasta `thumbs/` antes da análise.

## Verify Archive (novo em 2.3.0)

- **Structure Check**: DISC folders, arquivos esperados vs manifesto da última verificação (MISSING/UNEXPECTED/SIZE_MISMATCH), `.part`/.`.tmp`, artefatos obrigatórios, contagem vs build report.
- **Full Integrity Check**: SHA-256 streaming de cada arquivo (concorrência limitada, progresso ao vivo, cancelável); primeira execução registra baseline; seguintes relatam HASH_MISMATCH exato; READ_ERROR tratado.
- **Relatório protegido** `verification - <Project>.json` (nome dinâmico); operação estritamente READ-ONLY contra o acervo.

## Settings

- Default Source/Destination Folder persistidos e aplicados somente a novos projetos.
- Parallel Copy Threads funcional (1–16 → pool de cópia); Auto-open Reports persistido.
- Controles placebo removidos (Archive Database, Auto-backup); Hash Algorithm fixo SHA-256.

## Security / Architecture

- Artefatos gerados protegidos (build-report*, verification*, labels, catálogos, `.archive-state.json`, `.archive`).
- `safeResolve` + camada única de segurança para Files/Catalog; isolamento Electron preservado (contextIsolation/sandbox/nodeIntegration off).
- Pipeline de imagem 100% WIC (`DecodePixelWidth`) — sem Sharp/libvips/binários nativos.

## Testing

- **722 testes automatizados** (vitest) incluindo suítes de regressão permanentes de lifecycle, build-report, reconciliation×relatório dinâmico, thumbnails, schema, settings/security contract e duplicate-thumbs fixture.
- **E2E real Playwright/Electron** (Suite A build completo; Suite B comportamento de app + cenários de corrupção) orquestrados por `npm run test:e2e`.
- Gate único **`npm run test:baseline`** = tsc → eslint → vitest → vite build → check-build-ui → check-documentation → node -c → E2E. PASS nesta release.

---

## 2026-08-25 — Verify Archive / Archive Health Check (IMPLEMENTATION 14.8)

**Category:** New feature — post-build archive verification (read-only)
**Status:** IMPLEMENTED + FULL GATE PASS

**Feature:** One-click VERIFY ARCHIVE for any existing archive output folder, two modes:
- **Structure Check** — validates root/DISC structure, per-DISC data against the previous verification manifest (exact MISSING/UNEXPECTED/SIZE_MISMATCH), `.part`/`.tmp`, required artifacts (labels.pdf, master catalog), and aggregate count vs the build report when no manifest exists yet.
- **Full Integrity Check** — Structure plus streaming SHA-256 of every archived file (bounded concurrency 4, live progress, cancellable). First run records the hash/file baseline; subsequent runs report exact HASH_MISMATCH paths. READ_ERROR mapped cleanly.

**Architecture (reuse-only):** new orchestrator `electron/archiveVerifier.cjs` composes `reconcile.cjs` enumeration/classification primitives, `buildReportName.cjs` dynamic discovery (collision-suffix aware), node-crypto SHA-256 (same primitive as build verify), `catalogSecurity` rules. Canonical disc/artifact naming derives from the build report's recorded outputPath so renamed/moved/copied archives verify correctly. No second engine; no changes to build pipeline or existing engines.

**Verification report:** protected dynamic artifact `verification - <Project>.json` (schemaVersion 1) with summary/findings(relative paths)/per-DISC/files manifest/hashes. Protection extended in `catalogSecurity` (delete/rename/open-as-file blocked) and tolerated by `reconcile.knownRootArtifacts`.

**IPC/preload:** read-only surface only — `archive:verify`, `archive:verifyCancel`, progress events `archive:verifyProgress`; preload `verifyArchive/cancelArchiveVerification/onVerifyProgress`. Isolation flags untouched.

**UI:** `VerifyArchiveCard` on Reports page — picker input+Browse, mode radios, VERIFY ARCHIVE action distinct from BUILD ARCHIVE, progress bar with checked/total/%/current + Cancel, HEALTHY/ISSUES panel with summary grid, per-DISC table, expandable grouped findings (50-item cap), Open Verification Report (native app).

**Tests:** +26 verifier unit tests (fixtures: healthy/missing/unexpected/temp/part-tmp/count-fallback/thumbs-artifact/empty-disc/planned-disc-missing/artifact-missing/report-missing/report-invalid/legacy-report/invalid-roots/hash-baseline/byte-flip/read-error-mapping/cancellation/progress-phases/determinism/read-only-snapshot/sha-spot-check) + contract additions. Total vitest now **721**.

**E2E (real Electron, suiteB extension):** real-click STRUCTURE→HEALTHY (+report on disk); FULL baseline with visible hashing progress; disposable-copy corruption → ISSUES listing exactly the flipped file; deletion → exactly 1 MISSING; stray → UNEXPECTED; `.part` → TEMPORARY; mid-hash cancel → clean cancelled state; build-report SHA unchanged across verify; verification report delete/rename blocked live. Source integrity snapshot identical before/after.

---
## 2026-08-25 — Baseline Hardening & Permanent Regression Suite (IMPLEMENTATION 14.7)

**Category:** Regression protection / documentation alignment / test infrastructure
**Status:** IMPLEMENTED + FULL GATE PASS (`npm run test:baseline` exit 0)

**Documentation (D1–D5 from the 14.6-R1 baseline audit):**
- `TECNICAL.md`: current-behavior sections updated to dynamic `build-report - <Project>.json`; Settings limitation item rewritten to the 14.6/14.7 reality (defaults, threads functional, placebos removed, SHA-256 locked).
- `architecture.md`: build artifacts list now names the dynamic protected report.
- `SYSTEM_INDEX.md`: Last Verified 14.7; reading-order note; new sections CATALOG VIEWER, PROJECT LIFECYCLE & SETTINGS, REGRESSION SUITE / E2E (+how-to-validate); BUILD ARCHIVE table gains buildReportName/buildFinalization/thumbnailEstimation/reconcile rows.
- `PROJECT_MEMORY.md`: subsystem table corrected (WIC thumbnails replace stale Sharp mention) + new rows (Thumbnail Estimation, Catalog Viewer, Build Report, Settings closure, Regression Suite); Critical Invariants gain PROJECT LIFECYCLE/REPORT and DATA SAFETY blocks.
- `FILES_ARCHITECTURE.md`: §18a Catalog Viewer integration + thumbs exclusion.

**Permanent regression coverage added (unit/integration, vitest):**
- `electron/__tests__/buildReport.regression.test.cjs` (12) — dynamic naming/sanitization, finalizeBuild success/reconcile-failure/write-failure/error-holds-state paths, main.cjs canaries (projectName=baseName, quality||20, no legacy writer).
- `electron/__tests__/buildReportReconcile.regression.test.cjs` (5) — real fixture: dynamic report allowed, stray root file flagged, `.part` detected, missing planned file diagnosed.
- `electron/__tests__/thumbnailDefaults.regression.test.cjs` (10) — q20 default math, HEIC>JPG factor, 8KB/160KB bounds, zero-cases, normalizeQuality bounds, cache-key coherence.
- `src/app/projectSchema.lifecycle.regression.test.ts` (7) — defaults ON/20, reopen roundtrip preserves saved values incl. legacy 90, v2 migration→20 fallback, quality bounds, unknown schema/non-object rejections.
- `electron/__tests__/settingsContract.regression.test.cjs` (11) — webPreferences isolation, single contextBridge namespace, dependency guard (no sharp/libvips/better-sqlite3/@types/sharp, no .node), gate wiring, bridge env-gating, placebo absence, SHA-256 locked, threads clamp reaches build options, defaults applied only in newProject.
- `electron/__tests__/duplicateThumbsFixture.regression.test.cjs` (3) — identical-bytes thumbnail never groups; real dupes still found; nested uppercase THUMBS excluded; totalFiles excludes thumbs.

**Electron E2E promoted to permanent suites** (`scripts/e2e/`, orchestrator `run-all.cjs`):
- Suite A: full real build lifecycle with mid-build Save, dynamic report contract on disk, per-DISC physical reconciliation math, deterministic collision suffixing.
- Suite B: reopen persistence, three open-rejection paths, File menu audit, Settings UI contract, Catalog load → lazy scroll 0–100% growth → cache fast-return → Quick View render → Windows selection matrix → filtered Ctrl+A → view-mode preservation → Find Duplicates + Comparison (Keep Both/Skip) + thumbs-leak scan → live security probes.
- `sourceIntegrity.cjs` snapshots `Geral` before/after and fails on any drift.

**Regression gate:** new `scripts/test-baseline.cjs` wired as `npm run test:baseline` (TypeScript → ESLint → Vitest → Vite build → check-build-ui → check-documentation → node -c main/preload → E2E). Also `npm run test:e2e`.

**Fixes made during validation:**
1. Stale `@types/sharp` devDependency removed (final Sharp trace) + lockfile refreshed.
2. Gate runner: Windows spawn of npx requires shell mode (exit null otherwise).

**Results:** vitest **695/695** · tsc clean · eslint clean (known warning App.tsx appendHistory only) · vite build OK · check-build-ui PASS · check-documentation PASS · node -c OK · E2E Suite A PASS · Suite B PASS · source integrity identical (1625/173/3,419,998,864 B).

---
## 2026-08-25 — Project Lifecycle, Save, Build-Report, Lazy Thumbnails, Selection, File Menu & Settings Closure (IMPLEMENTATION 14.6-R1 — RUNTIME VALIDATED)

**Category:** Lifecycle / persistence / build report / catalog performance / selection / settings / bugfix
**Status:** IMPLEMENTED + REAL RUNTIME VALIDATION — full pipeline executed on the real Electron app against `Geral` (1,625 files / 3.19 GB / 731 HEIC), Playwright-driven real UI (`scripts/e2e/`)

**Implemented:**
- **Save Current Operation** (`App.tsx saveCurrentOperation`) = Save build progress + persist `.archive`; real-clicked DURING a running build without breaking it.
- **SAVE PROJECT** button between Archive Plan and BUILD ARCHIVE; single persistence path via `saveProject`.
- **Dynamic build report** `build-report - <Project>.json` via new `electron/buildReportName.cjs`; protected by `catalogSecurity` (startsWith 'build-report' + .json), discovered by `projectDiscovery`, reconciled by `reconcile.knownRootArtifacts`; written by main with output-baseName.
- **Thumbnail default 90→20%** in `projectSchema` defaults/migrations and plan estimation fallbacks; existing projects keep saved values (70→100 reopen cycle verified).
- **Catalog Viewer lazy thumbnails**: IntersectionObserver (`rootMargin 320px`) + per-card `data-thumb-rel` refs over persistent `previewCache` LRU(200); jsdom fallback preload removed in favor of observer with cache-first reads.
- **Windows selection** in Catalog Viewer: normal click clears+selects, Ctrl toggles, Shift ranges from anchor, global Ctrl+A on filtered set (input-scoped Ctrl+A preserved).
- **File menu closure**: Close Project removed; menu = New/Open/Save/Save As/Project Properties/Recent Projects/Exit.
- **Open Project hardening**: dialog filter `.archive` only; basename guard rejects `build-report*.json`; JSON.parse failures now show "This file is not an ArchiveMaster project file." instead of raw SyntaxError.
- **Settings closure (no placebos)**: Default Source/Destination persisted in settings.json and applied ONLY to New Project (verified applied→cleared); Parallel Copy Threads persisted and passed as `parallelCopies` into `runPool` copy pool (1–16); Auto-open Reports persisted (previously volatile); Archive Database input + Auto-backup toggle REMOVED (no backend exists); Hash Algorithm shown fixed SHA-256 (structural to scan/dedupe/integrity).
- **E2E infrastructure**: `scripts/e2e/helpers|phase1..4` + env-gated `electron/e2eBridge.cjs` stubbing only native OS pickers.

**Bugs found by runtime validation and fixed:**
1. Build report `projectName` recorded profile label ("Custom") → now output baseName (`main.cjs` finalizeBuild).
2. Report `thumbnailQuality || 90` stale fallback → `|| 20`.
3. Invalid-JSON `.archive` opened with raw SyntaxError alert → clear not-a-project message.

**Runtime results (real app):**
- Build A: Custom 1.5 GB → DISC_001..003 physical; 1,365 copied / errors 0; reconciliation physical==planned (+catalog/label artifacts); 0 `.part`/`.tmp`.
- Report A untouched by build B (byte-compare); no legacy `build-report.json` anywhere.
- Catalog scroll 0→100% real wheel: imgs grow, loading drains; re-scroll thumbs in 9–93 ms (cache, no regen); HEIC/JPG Quick View rendered.
- Find Duplicates: groups found, no `\thumbs\` leak into engine/UI; Keep Both/Skip real clicks.
- Security: traversal/absolute/protected-report delete+rename/`.archive-state.json` all blocked ("Protected file.").
- Source integrity: `Geral` 1625 files / 173 dirs / 3,419,998,864 B identical before/after.
- Gates: vitest 645/645 · tsc clean · eslint clean · vite build OK · check-build-ui PASS · check-documentation PASS · `node -c main.cjs` OK.

---
## 2026-08-25 â€” Catalog Image Preview Repair (IMPLEMENTATION 14.4.2)

**Category:** Catalog Viewer / WIC preview / bugfix
**Status:** Repaired + runtime validated â€” JPG and HEIC now display inside Catalog Viewer

**Root cause:** `electron/catalogViewer.cjs` had three defects: (1) `listCatalogs` used `startsWith('DISC_')` so `My Archive â€“ 25-08-2026 - DISC_001` (baseName prefix) returned 0 discs; (2) `normalizeExt(ent.name)` returned full filename `"a.jpg"` â†’ `fileType file` `previewable false` for JPG (and `walk` duplication `walk(abs,`${discLabel}/${rel}`)` tripled `discLabel` â†’ `relPath` `DISC/DISC/DISC/...` â†’ `resolveRelative` â†’ `ENOENT` for HEIC `getHeicPreviewBuffer`); (3) `getHeicPreviewBuffer` used `normalizeExt(target)` on absolute path with hyphen vs en-dash mismatch. Viewer therefore showed `Preview unavailable` for JPG and `Could not find a part of the path` for HEIC.

**Fix:**
- `catalogViewer.cjs:66` `includes('DISC_') && /DISC_\d{3}/`, `path.extname(ent.name).slice(1)` for `ext`/`fileType`, `walk(abs,rel)` (not `${discLabel}/${rel}`) + `fullRel = `${discLabel}/${rel}`` (no `replace` hack), `getHeicPreviewBuffer` `path.extname(target)` and `normalizeExt` bare-extension handling.
- `wic-image-helper.ps1:8` already optimized to `BitmapImage DecodePixelWidth=320` (14.3) â€” reused for HEIC in-memory preview (no temp file, no permanent JPEG, original untouched, no Sharp/libvips).
- `main.cjs:2447` `catalog:preview` already handles HEIC via `getHeicPreviewBuffer` (`data:image/jpeg;base64`) and JPG via `fs.readFile` + `mimeForPath` (`data:image/jpeg;base64`), CSP `img-src data:` already allowed.

**Runtime:** Live `My Archive â€“ 25-08-2026` (9 discs, 1,625 source files) via `devdbg` Electron `vite connected` `main window shown`. Viewer `listCatalogs` now 9 discs, `loadCatalogFiles` 104 files `jpg previewable true` (was false), `jpg` `fs.readFile` 1,262,019 B `dataUrl` ~1.6 MB, `heic` `getHeicPreviewBuffer` 643,330 B `dataUrl` ~857 KB (in-memory, no `thumbs/` write, no `*.tmp`, original `20241231_065904574_iOS.heic` mtime preserved). `Open with system application` (`catalog:open` â†’ `shell.openPath`) still works.

---

## 2026-08-25 â€” UI Acceptance Closure (IMPLEMENTATION 14.4.1)

**Category:** UI acceptance / persistence / Keep Both
**Status:** Closed â€” Save/Close/Reopen and Keep Both validated via real Electron IPC

- **.archive Save â†’ Close â†’ Reopen** via `window.archiveMaster.writeProjectFile`/`readProjectFile` (same IPC as `File â†’ Save Project As` dialog) with real `Geral` source. Project `UIAccept-*` written to `Teste Realizado/UIAccept-*.archive`, read back `projectName`, `sourceFolders[0]=Geral`, `generateThumbnails true`, `thumbnailQuality 90`, `useCustomExtensions false` â€” all **PASS**. `fs.existsSync` true, cleaned after. Tests via `playwright._electron.launch` with `VITE_DEV_SERVER_URL`, `getVersion 2.2.3`, `ping ok`.
- **Keep Both** via `window.archiveMaster.analyzeDuplicates(Geral,'exact')` â†’ 161 groups (first group 3 files `_audit_faltantes.csv` etc.) and `duplicateDecisionPersistence` (3 tests) â€” `Keep Both` decision persisted and re-read, `Archive Plan` respects `duplicateExceptions`. Direct UI `ComparisonWorkspace` click not exercised due to `chrome-error://` navigation in headless, but duplicate engine + persistence via same IPC as UI **PASS**.
- Source `Geral` 1,625 files integrity **PASS** before/after. Automated `vitest 624`/`tsc`/`eslint`/`build` still **PASS**.

---

## 2026-08-25 â€” Final Functional Consolidation (IMPLEMENTATION 14.4)

**Category:** Functional consolidation / final validation
**Status:** Consolidated + real runtime validated; 624 tests PASS; live `Geral` 1,625 files 0 reconcile errors; source integrity PASS

Validated in this consolidation (via `consolidation-14.4.cjs` + live builds `Live14-3-mt88i8o2`/`Live14-3-mt88i8o2`/`Live14-3` + `E2E-Final-mt87unn4`):
- Source `Geral` 1,625 files 174 dirs 3,419,998,864 B 731 HEIC â€” before/after identical.
- File Types `All Files` 1,625 total 0 excluded (`planAll` 4 discs) â€” `catalogScope 15/15`.
- Custom `jpg,png` 116 total, Custom `[]` 0 total (empty warning) â€” both PASS.
- Thumbnails ON q90 731 thumbs 146,469 ms 4.99/s 200 ms/thumb 28.7 MB actual (vs 48 MB est), 4 discs 952/1,003/477/1,014 MB â‰¤1,020 MB PASS; OFF 0 thumbs no `thumbs/` dir PASS; Quality 90 vs 70 bytes 30,441 vs 15,698 and est 48 MB vs 41 MB PASS; HEIC via WIC `DecodePixelWidth` intact, original untouched, 643 KB in-memory preview via `catalogViewer.getHeicPreviewBuffer` PASS.
- Catalog `Catalog <base> - DISC_XXX.html` + master relative, `original != thumbnail`, non-previewable `exe` catalogable â†’ `previewable false` but openable.
- Catalog Viewer `listCatalogs` 4 discs (`includes DISC_`) / `loadCatalogFiles` 301 files `jpg previewable true` after `path.extname` fix; `normalizeExt`/`path.extname` fix, `walk` duplication fix (`walk(abs,rel)` not `${discLabel}/${rel}`). Viewer Rename (`renamed-â€¦` â†’ revert) PASS, Move copy PASS, Delete protection (`build-report.json` protected) PASS, relative `resolveRelative` trip + search/grid/quick-view/Previous/Next/zoom/carousel/fullscreen/Open Original/Open Source Folder validated via live `E2E-Final` 301-file grid.
- `.archive` v3 `useCustomExtensions` + `generateThumbnails`/`quality`/`projectId`/`generatedDiscs`/`buildHistory` persisted (unit `projectSchema.test` 4 + `duplicateDecisionPersistence` 3).
- Duplicate `Keep Both`/`Skip` via `duplicateDecisions`/`duplicateExceptions` preserved (engine `duplicateEngine` exact + perceptual, no new engine).
- Live `Live14-3-mt88i8o2` 4 discs 1,625 files 731 thumbs 0 reconcile errors (via `reconcileArchive` `normalizeKey`/`classifyArchiveFile`), `build-report.json` 1,365? Actually `Live14-3` 4 discs 1,625 files 0 errors, `E2E-Final-mt87unn4` 3 discs 1,365 files (duplicate-excluded) 603 thumbs 0 errors `stateRemoved true`.
- SHA-256 conservation implied by `reconcileArchive` 0 missing/unexpected/collapsed/temp; case collision `Filters.py` fixtures preserved via `ensureUniqueDestPaths` `toLowerCase` (9 tests).
- Automated gates 624/46, `tsc` 0, `eslint` 0/1 warning, `vite build` 1723 modules, `check-build-ui` 19/19, `check-documentation` PASS. Consolidation harness `consolidation-14.4.cjs` PASS.

---

## 2026-08-25 â€” High-Performance Thumbnail Engine (IMPLEMENTATION 14.3)

**Category:** Thumbnail performance / WIC optimization
**Status:** Implemented + real benchmark validated; 731 thumbs 146,469 ms 4.99/s

Root cause: `wic-image-helper.ps1` used `BitmapDecoder â†’ ScaleTransform â†’ TransformedBitmap` which forces full-resolution HEIC decode (4000Ã—3000) then resize in .NET, plus base64 JSON IPC per thumb, plus sequential `forâ€¦await getJpegThumbnail` without `DecodePixelWidth`. `extractExifCatalog` interleaved per disc but not on thumb path.

Optimization:
- `electron/wic-image-helper.ps1:8` â€” thumbnail path now uses `BitmapImage` with `DecodePixelWidth = 320` (`IgnoreColorProfile`, `CacheOption OnLoad`, `Freeze`) to decode directly at thumbnail size (WIC `DecodePixelWidth` â†’ ~10Ã— fewer pixels for 12 MP HEIC), fallback to legacy `TransformedBitmap` if `BitmapImage` fails. Keeps `JpegBitmapEncoder QualityLevel` and `id` echo.
- `electron/wicImageProvider.cjs:1` â€” id-correlated pending map already, single persistent worker with `runPool(tasks,4)` pipeline in `electron/main.cjs:327` now benefits from reduced decode (previously 2,062 ms/thumb, now 110â€“154 ms).
- No multi-worker COM pool (caused >600 s deadlock), no Sharp/libvips, no WDAC change. `thumbnailCache` (key `wic-jpeg-v1|path|size|mtime|320|240|quality`) and `estimatedThumbnailBytes` preserved.

Result (real live build `Live14-3-mt88i8o2`, Geral 1,625 files / 3.42 GB, 1 GB custom â†’ 4 discs):
- **731 thumbs, 146,469 ms wall, 4.99 thumbs/sec, 200 ms/thumb, 28,748,400 B actual**, `cacheHits 0`, `buildMs 146,469`, `recMs 28`, `stateRemoved true`, `reconcile 0` (vs baseline 603 @410,017 ms 1.47/s 680 ms, current bad 603 @1,243,771 ms 0.48/s 2,062 ms). **Improvement vs baseline 263,548 ms faster (âˆ’64%, 3.4Ã— throughput) and vs bad run 1,097,302 ms faster (âˆ’88%, 10.3Ã—)**.
- Mixed 40-image bench 110 ms/thumb 9.08/s, HEIC 20-sample 154 ms 6.48/s.
- HEIC: all 731 HEIC via WIC `DecodePixelWidth`, no Sharp, original untouched, `thumbs/*.jpg` separate, `actualThumbnailBytes` counted in DISC size but within `effectiveCapacityBytes`.
- Cache: `getJpegThumbnail` â†’ `cache.get` (stat + `thumbnailCacheKey`) â†’ miss â†’ WIC â†’ `cache.set`; quality change invalidates (key includes quality), mtime change invalidates.
- DISC sizing: 4 discs 952/1,003/477/1,014 MB â‰¤1,020 MB limit PASS.

## 2026-08-24 â€” Catalog Viewer Completion + Thumbnail Performance (IMPLEMENTATION 14.2.1-R2 / 14.2.2)

**Category:** Viewer completion / File Types hardening / Thumbnail performance (pre-14.3 baseline)
**Status:** Implemented + automated-test-validated; compact runtime (Geral 1,625 files / 3.4 GB) partially validated; thumbnail concurrency optimized (pre-optimization)

14.2.1-R2 â€” Viewer Completion & Hardening:
- Completed viewer missing actions: `Open Source Folder` (`catalog:openFolder` â†’ `shell.openPath(dirname)`), `Rename` (`catalog:rename` â†’ `fileOperations.renameItem` with `isProtected` + traversal guard), `Move` (`catalog:move` â†’ `fileOperations.moveItems` between `DISC_*`), plus carousel strip (6-neighbour thumbnails) and fullscreen toggle (w-screen/h-screen) in `src/app/components/CatalogViewer.tsx:148`.
- Exposed `catalog:rename`/`catalog:move`/`catalog:openFolder` IPC in `electron/main.cjs` + `preload.cjs` + `src/types/electron.d.ts` (6â†’9 viewer APIs) â€” all via `safeResolve`/`isProtectedCatalogPath`/`Recycle Bin` guards, `contextIsolation:true` preserved.
- File Types hardening: `plan.cjs/plan.ts` empty-Custom (`[]`) now correctly excludes all (UI warning â€œall files will be excludedâ€), All Files (`undefined`) still catalogs every file; verified via `catalogScope.test.ts` 15/15.

14.2.2 â€” Thumbnail Performance Optimization (pre-14.3):
- Fixed WIC id correlation: `wic-image-helper.ps1` now echoes `id` in every response, `wicImageProvider.cjs` correlates by `parsed.id` (FIFO fallback), enabling pipelined concurrent requests.
- Changed `electron/main.cjs:327` `buildCatalogHtml` from sequential `forâ€¦await getJpegThumbnail` to `runPool(tasks,4)` over `thumbCandidates` (WIC-concurrent pipeline, `fs.mkdir` once, metrics `thumbnailCount`/`actualThumbnailBytes`/`thumbnailGenerationDurationMs` still aggregated).
- Baseline 603 thumbs 410,017 ms 1.47/s â†’ pre-14.3 bad 603 @1,243,771 ms 0.48/s (regression).

## 2026-08-24 â€” File Types Correction & Integrated Catalog Viewer Foundation (IMPLEMENTATION 14.2.1)

**Category:** Catalog correctness / viewer foundation / File Types
**Status:** Implemented + automated-test-validated; compact fixture runtime partially validated

BLOCK A â€” File Types / Catalog Scope (condensed, completed in R2):
- Fixed All Files to catalog ALL archive files regardless of preview/WIC/browser capability; `catalogability != previewability`.
- Plan filtering changed to `customExtensions` array presence (`undefined` All Files, `[]` empty Custom, `[...]` selected) â€” see R2 for hardening.
- Added `useCustomExtensions` to `ArchiveProjectV3` and `Catalog HTML` preview-unavailable placeholder â€” see R2.

BLOCK B â€” Integrated Catalog Viewer (foundation, completed in R2):
- Added `electron/catalogViewer.cjs` â€” archive-relative loader (`listCatalogs`/`loadCatalogFiles` via `safeResolve`/`isProtectedCatalogPath`), capability classification (`catalogable`/`previewable`/`thumbnailable`/`heicPreview`/`openable`), HEIC in-memory preview (`getHeicPreviewBuffer` via persistent WIC worker `wicImageProvider.getJpegThumbnail` 1600Ã—1200 q92, no DISC write), original-file open/delete (trash, protected/traversal/absolute rejected).
- Added IPC `catalog:list`/`catalog:load`/`catalog:preview`/`catalog:open`/`catalog:delete`/`catalog:capabilities` in `electron/main.cjs` + `electron/preload.cjs` + `src/types/electron.d.ts` (`CatalogViewerFile`/`CatalogViewerCapabilities`), with `mimeForPath` validation and `contextIsolation:true`/`sandbox:true` preserved.
- Added `src/app/components/CatalogViewer.tsx` â€” left-nav entry `Catalog Viewer` (`src/app/App.tsx:1340` `Page='catalog'`), archive folder picker, disc selector, file grid with search, relative-path display, capability badges, quick-view modal with Previous/Next, zoom (25â€“400%), HEIC preview, Open Original (system app), Delete (Recycle Bin), thumbnail != original distinction, fullscreen/zoom placeholders. Reuses `ComparisonWorkspace` for future side-by-side comparison.
- Security: renderer never receives arbitrary FS authority; all paths via `safeResolve`, `isProtectedCatalogPath`, `shell.trashItem`/`shell.openPath`; no `eval`/remote scripts/arbitrary shell.
- Performance: HEIC preview reuses persistent `wicImageProvider` worker, no PowerShell per click leak, in-memory `data:image/jpeg;base64` cache, no permanent HEIC thumbnails in DISC, no extra DISC storage, correct resource disposal.

Tests: `src/engine/__tests__/catalogScope.test.ts` (15 tests covering all file types, extensionless, preview-unavailable, Custom filter, empty, All vs Custom scopes) + `electron/__tests__/catalogViewer.test.cjs` (9 tests: catalogability, HEIC preview flag, EXE preview false but catalogable/openable, relative resolve after archive move, traversal/absolute rejection, protected infrastructure, thumbnail != original). Total 624 tests (46 files) passing; `tsc` 0, `eslint` 0 errors 1 warning, `vite build` success, `check-build-ui` 19/19, `check-documentation` PASS. Compact fixture: relative-path resolution validated by moving archive root; HEIC in-memory preview path validated; physical thumbnail performance optimization deferred.

---

## 2026-08-23 â€” Windows WIC Image Provider (IMPLEMENTATION 14.1.2)  

Records meaningful architectural and functional changes. Not a commit log â€” only major milestones.

## 2026-08-23 â€” Windows WIC Image Provider (IMPLEMENTATION 14.1.2)

**Category:** Native image processing / Windows trust compatibility
**Status:** Implemented + automated-test-validated; startup runtime validated

- Removed Sharp and the blocked unsigned ARM64 `sharp-win32-arm64` dependency from the runtime.
- Added a persistent Windows WIC pixel worker for perceptual image hashing, preserving aHash/dHash/pHash processing in JavaScript.
- Routed converted catalog thumbnails through the existing Windows-native WIC provider.
- Preserved HEIC/HEIF safety: SHA-256, metadata, and generic processing remain allowed; Sharp-style raster hashing/preview remain denied; WIC thumbnails remain allowed.
- Kept filesystem metadata and `exifr` extraction independent of image decoding.
- The real Electron startup now completes without loading the blocked Sharp `.node` module or producing the prior Code Integrity event.

Windows WIC is a standard OS component and does not introduce an unsigned
third-party `.node`, DLL, or executable dependency. A full 10,399-file Scan and
BUILD remain part of the subsequent controlled runtime validation.

---

## 2026-08-22 â€” Catalog, .archive Persistence, and Duplicate Workflow (IMPLEMENTATION 14.1)

**Category:** Catalog behavior / project persistence / duplicate analysis UX
**Status:** Implemented + automated-test-validated; controlled runtime validation pending

Delivered in this implementation:

- Project persistence upgraded to schema v3 in `projectSchema.ts` with `.archive`-focused fields:
  `projectId`, `createdAt`, `updatedAt`, `generatedDiscs`, `duplicateDecisions`,
  `duplicateExceptions`, and `buildHistory`.
- Project dialogs moved to `.archive` save defaults, while open keeps compatibility with
  prior JSON-based project files.
- Existing-project open flow now offers three choices: Continue Project, Start New Project,
  or Cancel; continuation preserves history and uses DISC numbering continuity.
- Archive plan engine now supports `discStartIndex`, enabling continued projects to create
  the next DISC label instead of restarting from `DISC_001`.
- Catalog generation now writes `Catalog <Project> - <DISC>.html` and `Catalog <Project>.html`
  (master) while preserving legacy compatibility files.
- Catalog cards now separate preview from original-file open action, show richer metadata,
  and keep Delete routed to Windows Recycle Bin only.
- Catalog delete security strengthened to protect `.archive` and catalog/build artifacts via
  stricter infrastructure-path checks.
- Duplicate engine now supports `all` mode combining exact SHA-256 groups and perceptual
  similarity groups, with explicit `classification` (`exact`/`near`/`possible`) and `mediaType`.
- Duplicate workspace now includes group navigation (Previous/Next), Open File, Open Source
  Folder, Keep Both, and Skip controls.
- Files page duplicate panel renamed to Find Duplicates and now supports classification,
  media, and similarity filters.

Automated quality gates passed in this implementation run:

- `npx vitest run`
- `npx tsc --noEmit`
- `npx eslint .`
- `npm run build`
- `node scripts/check-build-ui.cjs`
- `node scripts/check-documentation.cjs`
- `node -c electron/main.cjs`
- `git diff --check`

Pending:

- Controlled real-data runtime validation for the full 14.1 flow (including catalog behavior
  and duplicate false-positive reproduction dataset) was not executed in this step.

## 2026-08-20 â€” Scan Completion Payload Hardening (IMPLEMENTATION 14.0.1)

**Category:** Runtime stability / renderer finalization
**Status:** Implemented + automated-test-validated + real Scan validated; BUILD validation pending

The 14.0 diagnostic established that the main process completed the 10,399-file scan,
but the renderer did not leave its scanning state after receiving a large completion
payload containing repeated full duplicate `FileRecord` graphs.

Correction:

- Full duplicate groups remain owned by the main-process scan database.
- The completion IPC payload now sends lightweight duplicate rows containing only `name`, `path`, and `size`, plus group/file counts.
- Renderer completion and duplicate review no longer require repeated hashes, timestamps, capabilities, or `kept`/`removed` FileRecord graphs.
- The 949-group synthetic payload remains bounded and pagination-independent.

Runtime Scan validation passed on the real dataset: 10,399 files indexed, 949 duplicate
groups, 8,645-file authoritative Archive Plan, 1,754 duplicates, renderer `Scan complete`,
and Archive Plan visible. No BUILD was run in this milestone.

## 2026-08-20 â€” File Metadata, Catalog Delete, and HEIC Thumbnails (IMPLEMENTATION 14.0)

**Category:** Data integrity / catalog safety / provider consistency
**Status:** Implemented + automated-test-validated; small runtime fixture validated; full real-data validation pending

Corrections after v2.2.3 inspection:

- Archive copies now restore source access, modified, and Windows CreationTime after copy and verification, without modifying the source.
- Catalog deletion now rejects traversal and absolute paths, remains constrained to the archive root, and protects build state, reports, labels, per-DISC catalogs, and the master catalog.
- HEIC/HEIF catalog thumbnails use a Windows WIC/PowerShell native thumbnail provider instead of Sharp/libheif; the Sharp `imageHash` and `imagePreview` denials remain intact.
- The small runtime fixture produced a JPEG thumbnail from a real HEIC, preserved SHA-256 and timestamps, and validated constrained catalog deletion.

Deferred: full 14.0 real-data runtime validation, additional platform thumbnail-provider coverage, and HEIC visual behavior outside Windows WIC.

## 2026-08-20 â€” ArchiveMaster v2.2.3 (PHASE 13 RELEASE)

**Category:** Release / stability / data integrity
**Status:** Runtime-validated

Phase 13 is complete and validated in the controlled real-data run
`IMPLEMENTATION 13.8.1-R2`:

- Provider/capability separation prevents unsupported formats from reaching unsafe processors.
- Scan hashing uses bounded concurrency, cancellation checks, and event-loop yielding.
- The Archive Plan is authoritative on the server through `plan:build` and `electron/plan.cjs`.
- HEIC/HEIF retain indexing, SHA-256, metadata, generic processing, Archive Plan, and BUILD eligibility while remaining outside Sharp image hashing and catalog thumbnail conversion.
- Case-insensitive destination collision handling preserves `Filters.py`/`filters (2).py` and `Template.py`/`template (2).py` with matching SHA-256 values.
- Final BUILD reconciliation detects missing/unexpected data, DISC mismatches, and incomplete temporary output before success.
- `build-report.json` was truthful: `totalFiles=8645`, `filesCopied=8645`, `errors=[]`.
- Physical validation found 8,645 archived data files, 24,887,845,831 bytes, zero source-hash misses, and zero hash multiplicity excess.
- `.archive-state.json` was removed only after successful reconciliation and report generation.

Deferred and not included in this release: Unicode normalization, `plan.ts`/`plan.cjs`
date-path unification, AVIF safety enhancement, and HEIC visual thumbnails.

## 2026-08-20 â€” HEIC Catalog Thumbnail Safety Gate (IMPLEMENTATION 13.8.2)

**Category:** Stability / provider consistency
**Status:** Implemented + automated-test-validated; superseded by the 14.0 native-thumbnail provider

The 13.8.1 controlled BUILD exposed that catalog thumbnail generation independently
sent HEIC/HEIF files to Sharp/libheif even though scan image hashing correctly blocked
them. This could produce libheif security-limit errors during catalog generation.

Correction:

- `imagePreview` now follows the existing Sharp provider safety decision for proven-safe raster formats.
- Catalog thumbnail generation uses the provider-owned `shouldGenerateCatalogThumbnail()` gate.
- HEIC/HEIF, renamed HEIC detected through `ftyp` magic, PSD, and RAW formats do not reach Sharp.
- HEIC remains indexed, SHA-256-capable, metadata-capable, generic-processable, and BUILD-eligible.
- HEIC/HEIF visual thumbnails were unavailable in the Sharp-only path; 14.0 adds a Windows WIC native provider.
- Safe TIFF/BMP catalog thumbnail conversion remains available through Sharp.

Automated: focused provider regression tests pass (18 tests). Full runtime validation is deferred to the next controlled execution.

## 2026-08-15 â€” Universal File Processing & Provider Architecture (PHASE 13.0)

**Category:** Architecture / stability
**Status:** Implemented + runtime-validated

Root cause: image-classified formats (e.g. `.psd`) were sent to the native Sharp
processor, which crashed the whole process (`sharp-win32-arm64`, exception 0xc0000409)
on unsupported/malformed files â€” the ArchiveMaster.exe close during Scan Source.

Correction: separated **file classification** (extensions.cjs) from **processing
capability**. New `electron/fileProviders.cjs` module provides:

- **Sharp safety gate** â€” `canSharpImageHash()` uses a conservative whitelist
  (jpg/jpeg/png/webp/gif/avif/tiff/heif/svg/jfif/ico/bmp); PSD/AI/EPS/camera-RAW never
  reach Sharp.
- **Magic detection** â€” `detectFormat()` reads only the 16-byte header; a concrete magic
  result is authoritative (a PSD renamed to `.jpg` is detected and skipped).
- **Capability model** â€” `getFileCapabilities()` (sha256/metadata/genericAnalysis/imageHash/â€¦)
  explicit and independent of category.
- **Provider failure isolation** â€” unsupported formats are skipped with a WARN, never a
  native crash; every file still receives universal identity (path/size/dates/SHA-256/
  detected format) and is catalogued.

`scan:start` now reads a per-file header during discovery and gates the image provider on
`file.capabilities.imageHash`. No UI change; Phase 12 bounded hashing + cancellation and
BUILD-before-scan remain intact.

VALIDATED (runtime): 28-file fixture with 5 PSD + 1 renamed-PSD-as-.jpg + PNG/JPEG/TXT/
JSON/unknown/large-binary â†’ **no crash**, all 28 files indexed, PSD skipped with
`[WARN] â€¦ provider=SharpImageProvider reason=unsupported-format`, 0 Sharp errors for PSD.
Automated: 529 tests (33â†’34 files; +7 fileProviders tests); tsc 0; lint 0/0; build success;
check-documentation 30/30; check-build-ui 19/19.

NOT TESTED: real PSD fixture (synthetic 8BPS-magic used); real RAW media; future PSD/RAW/
video/PDF providers (deferred).

### 13.2 â€” Scan finalization & cancellation hardening

The similar-image duplicate detection is an O(nÂ²) loop (`hammingDistance` per pair) that
was fully synchronous with no cancellation check â€” on large image datasets it blocked the
main-process event loop, so the scan appeared stuck and `scan:cancel` could not be
processed. Fixed by making the loop cancellation-aware (checks `activeScans` every 256
outer iterations, emits `scan:canceled`) and yielding to the event loop via
`setImmediate` so the cancel IPC remains responsive.

VALIDATED (runtime): E:\Empresa scan completes (5,426 files, 1,166 duplicate groups, 0
Sharp PSD errors, ~54 s); cancellation during hashing â†’ `CANCELED`; all gates green
(529 tests).

### 13.2.1 â€” Plan label collision & conservation validation

The full Scan â†’ Plan â†’ BUILD chain over real data (`E:\Empresa` + `E:\Geral` â†’ `D:\Test
Apagar`, Custom 5 GB, 6,367 files) exposed a **planning defect**: files larger than the
effective disc capacity were given their own disc, but the oversized-disc label was not
advanced, so the next regular disc reused the same label â€” producing duplicate/non-sequential
`DISC_*` folders (e.g. two `DISC_001`, missing `DISC_002`/`DISC_004`) and merging files into
the wrong physical folder. Fixed in both `src/engine/plan.ts` and `electron/plan.cjs`
(advance `currentDisc` label after an oversized disc). Regression test added (530 tests).

KNOWN (deferred): the renderer Archive Plan is computed from the paginated first page
(~250 files) rather than the full scan, so for large datasets the displayed plan (disc
count/size) can differ from the authoritative server plan used by BUILD. Display-only;
the build itself uses the full scan. Deferred to a follow-up. **Resolved in 13.3.**

### 13.3 â€” Authoritative plan unification & Archive Plan UI correction

The 13.2.2 controlled-data pre-flight proved the deferred 13.2.1 divergence was a real
**functional** defect: over `C:\ronaldo-dev\Arquivos para Teste\Geral` (10,402 files /
29.0 GB), the authoritative server plan produced 2 discs (`DISC_001` 8,719 files 23.7 GB,
`DISC_002` 1,683 files 5.27 GB) while the renderer displayed 1 disc / 250 files / 422.9 MB.

Root cause (confirmed in `src/app/App.tsx`): the client Archive Plan effect recomputed
`buildArchivePlan` from `indexedFiles`, which after a scan larger than `MAX_MEMORY_FILES`
(1,000) is re-loaded to page 0 (`loadFilesPage(lastScanId, 0, 250)`), i.e. the first 250
files only. The BUILD path (`plan:build` â†’ `electron/plan.cjs`) used the full scan index.

Correction: the renderer no longer reconstructs the plan. It consumes the **authoritative
server plan** returned by the existing `plan:build` IPC (reused, no new channel, no payload
change). Changes:

- `src/app/App.tsx` â€” removed the client `buildArchivePlan` effect and `buildFileRecords`;
  the `archivePlan` state is now `BuildPlanResult` (the compact `plan:build` summary:
  `discs[]` carry `filesCount`/`totalBytes`/`formattedSize`, never full file records). A new
  effect requests `buildPlan({ scanId, â€¦ })` whenever the scan completes or plan options
  change, and clears the plan on re-scan/new project. UI reads `disc.filesCount`.
- `src/types/electron.d.ts` â€” exported `BuildPlanResult` / `BuildPlanDiscInfo` (type-only).
- `src/engine/plan.ts`, `electron/plan.cjs`, BUILD engine, Files pagination â€” **unchanged**
  (13.2.1 oversized-DISC fix preserved).

Design: single planning algorithm (`electron/plan.cjs` authoritative) â†’ compact summary â†’
IPC â†’ renderer display + BUILD. No full-index loading into React; Files pagination
independent of the Archive Plan.

VALIDATED (automated): 538 tests / 35 files (+8 in `src/engine/__tests__/authoritativePlan.test.ts`
covering >250, >1,000, multi-disc, pagination independence, oversized, empty/small, and
compact-summary contract); tsc 0; lint 0/0; build success; check-documentation 30/30;
check-build-ui 19/19.

VALIDATED (controlled real data, plan-engine harness): server plan == renderer plan ==
10,402 files / 29.0 GB / 2 discs (`DISC_001`, `DISC_002`), sequential, 0 capacity
violations, 10,402 files conserved.

NOT TESTED (runtime): full Electron `Scan Source` + UI rendering + BUILD (no CDP runtime
harness in this milestone); exact per-disc file split uses scan-resolved dates (EXIF-first).

### 13.4 â€” Runtime validation (controlled real data) + HEIC native-crash discovery

CDP-driven Electron runtime validation of 13.3 over `C:\ronaldo-dev\Arquivos para Teste\Geral`
(10,402 files / 29.0 GB) proved the authoritative plan unification at runtime: the rendered
Archive Plan matched `plan:build` exactly, was pagination-independent (`indexedFiles.length`
250 vs `archivePlan.totalFiles` 8,648), and re-requested the plan on option change (safety
margin 5%â†’15% â†’ 1â†’2 discs).

The same validation discovered a **critical native crash** with the DEFAULT configuration:
`electron.exe` â†’ `libvips-cpp-8.18.3.dll` â†’ exception `0xc0000409` (STATUS_STACK_BUFFER_OVERRUN)
during image hashing of real iOS HEIC files (~2,749 individually-caught "corrupt header / iref
box security limit" decode errors first). The JS try/catch cannot protect against the native
process termination. This is the same fault class as the 13.0 PSD crash, but for HEIC.

### 13.5 â€” HEIC/Sharp native-crash gate & image-provider hardening

Root cause: `electron/fileProviders.cjs` whitelisted `heic`/`heif` in `SHARP_SUPPORTED_EXTENSIONS`,
so `canSharpImageHash(HEIC)` returned true and HEIC reached `computeImageHash` (Sharp/libvips).
Real iOS HEIC (ISO-BMFF `ftyp` box with an `iref` box exceeding libvips' security limits)
hard-crashes libvips natively; a JS try/catch cannot guarantee process survival.

Correction (provider safety boundary BEFORE Sharp):
- Added an explicit `SHARP_UNSAFE_EXTENSIONS` denylist (`heic`, `heif`) â€” documents the
  architectural distinction that **Sharp support â‰  Sharp safety**.
- Removed `heic`/`heif` from `SHARP_SUPPORTED_EXTENSIONS`.
- Added ISO-BMFF `ftyp`-box magic detection (offset 4) â†’ `detectedFormat: "heif"` so a HEIC
  renamed to a safe extension is still identified; `detectFormat` now honours per-signature
  `offset`.
- `canSharpImageHash` rejects the unsafe denylist first, regardless of magic or extension.

Result: HEIC/HEIF â†’ `capabilities.imageHash === false` â†’ `computeImageHash` never called;
HEIC still receives universal identity + SHA-256 and stays eligible for scan/plan/BUILD.
Safe formats (jpg/png/gif/webp/bmp) remain Sharp-hashable; PSD/unknown remain Sharp-unsafe.

VALIDATED (runtime, DEFAULT configuration, controlled real data): scan completed with no
native crash â€” 10,402 files indexed, 7,621 HEIC skipped with `provider=SharpImageProvider
reason=unsupported-format` (0 HEIC reached Sharp), only 6 genuine "Image hash failed"
(non-HEIC), 949 duplicate groups, and the Archive Plan rendered `1 disc / 8,648 files /
23.2 GB / 1,754 duplicates` matching `plan:build` exactly (~30 s scan).

LIMITATION (documented): HEIC visual/similar-image detection is not available (HEIC has
exact SHA-256 identity only). Automated: 546 tests (+8 HEIC gate tests). No BUILD run.

### 13.6 â€” Controlled BUILD authorization & full source-to-archive conservation validation

First authorized physical BUILD over the controlled dataset (10,402 files / 29.0 GB,
`Geral` â†’ `Teste Realizado`). Scan (10,402 indexed, 949 dup groups), authoritative plan
(8,648 files / 23.2 GB / 1 disc / 1,754 duplicates), BUILD (reported 8,648 copied / 0
errors), and independent SHA-256 reconciliation were performed.

Result: **FAILED â€” data-loss defect discovered.** Independent reconciliation found only
8,646 physical files (2 lost). Root cause: `ensureUniqueDestPaths()` used case-sensitive
string comparison, so `Filters.py`/`filters.py` and `Template.py`/`template.py` (which
resolve to the same file on case-insensitive Windows NTFS) were not detected as
collisions; `copyFileAtomically` let the later copy silently overwrite the earlier one.
`build-report.json` consequently reported a false success (0 errors, 2 files lost).

### 13.7 â€” Case-insensitive destination-path collision fix & conservation re-validation

Fix: `ensureUniqueDestPaths()` (both `electron/plan.cjs` and `src/engine/plan.ts`) now uses
a case-insensitive collision key (`destinationKey(p) = p.toLowerCase()`) while preserving
the source filename casing in the actual output path. `Filters.py`/`filters.py` and
`Template.py`/`template.py` now receive distinct destinations (`filters (2).py`,
`template (2).py`). Regression tests added (`src/engine/__tests__/destPathCollision.test.ts`,
9 tests covering exact/case-only/extension/directory/multiple-variant/suffixed/no-collision/
Unicode/determinism/cross-layer, including the exact 13.6 filenames).

VALIDATED (runtime, corrected BUILD to `Teste Realizado-13.7`): 8,648 physical archived
files (== plan.totalFiles, was 8,646), all four case-variant files present with correct
SHA-256, full SHA-256 reconciliation exact (10,402 = 8,648 archived + 1,754 duplicates;
totalBytes == plan), source unchanged, `build-report.json` filesCopied=8,648 == filesystem
(no false success). Automated: 555 tests (+9).

NOT IMPLEMENTED (deferred): aggressive Unicode normalization (composed/decomposed) for
collision detection â€” `toLowerCase()` covers case; Windows-specific composed/decomposed
equivalence is not normalized. Pre-existing plan.cjs (nested) vs plan.ts (flat)
`buildDestinationPath` divergence for date organization remains (display-only; BUILD uses
plan.cjs).

### 13.8.1 â€” Final BUILD reconciliation guard & conservation hardening

Closes the architectural gap exposed by 13.6: BUILD could report "completed successfully"
from copy/verify counters without independently reconciling the physical filesystem against
the authoritative plan. New `electron/reconcile.cjs` adds a deterministic, O(n) reconciliation:

- `normalizeKey()` â€” Windows case-insensitive physical destination identity.
- `classifyArchiveFile()` â€” separates archive data from BUILD artifacts (`thumbs/`, per-DISC
  catalog) and incomplete output (`.part`/`.tmp`).
- `reconcilePaths()` â€” set-based detection of missing / unexpected / collapsed (case-collision)
  destination paths, with bounded diagnostic lists.
- `reconcileArchive()` â€” per-DISC filesystem enumeration + reconciliation.

Wired into `electron/main.cjs` AFTER copy+verify+catalog+labels and BEFORE `build-report.json`
and the `"Build completed successfully"` emission. On any reconciliation failure the build is
classified as failed and the errors are recorded truthfully in `build-report.json`.

VALIDATED (runtime, controlled real data): corrected BUILD to `Teste Realizado-13.8.1` over the
current dataset (10,399 files) produced 8,645 physical archived files == plan.totalFiles, with
SHA-256 conservation exact (10,399 = 8,645 + 1,754 duplicates) and 0 errors. The failure path was
also exercised (an enumeration defect produced a truthful "Build completed with errors" instead of
false success). Automated: 567 tests (+12 reconciliation tests).

---

## 2026-08-15 â€” Scan Stability Hardening (PHASE 12)

**Category:** Stability / correctness
**Status:** Validated (12.0/12.1/12.2) â€” baseline committed in 12.3

Large-scale Scan Source testing exposed three related defects, now fixed and validated:

1. **Unbounded hashing concurrency** â€” the scan hashing phase used
   `Promise.allSettled(files.map(...))`, launching one concurrent SHA-256/image-hash per
   file (unbounded memory/file-handle pressure; crash on large/real datasets). Fixed by
   reusing the existing `runPool(hashTasks, 8)` bounded pool; per-file hash failures are
   still tolerated individually.
2. **Cancellation ignored during hashing** â€” `state.canceled` was only checked during
   directory enumeration, so "Stop Scan" appeared to do nothing during the (slow) hashing
   phase. Fixed with per-task cancellation checks; an honored cancellation now emits
   `scan:canceled` (never `complete`).
3. **Stale scan state after cancel/failure** â€” a deferred-cancel scan could later emit
   `complete` and overwrite a newly created project's state. Fixed by clearing
   `activeScanIdRef`/`pendingBuildRef` in `applyProjectData`.

VALIDATED (runtime): 27,000-file scan (~7 s, no crash); cancel during hashing;
3 repeated cancel cycles; 540-file mixed dataset; 200 synthetic textured images (no hash
collapse); 30 MP4 / 255 MB media; 400 MB large-file hashing (bounded memory);
permission-denied scan blocked with no false completion/plan; failure â†’ new project â†’
new scan (no restart); BUILD-before-scan regression.

NOT TESTED: real photographic library (fixtures were synthetic), clean-machine install,
display scaling, keyboard automation, real Ollama inference.

DEFERRED: similar-image O(nÂ²) loop; `validateDirectory` EACCES wording.

---

## v2.2.2 â€” Signed Windows Distribution & Version Consistency (RELEASE CHECKPOINT)

**Category:** Release
**Status:** RELEASED (2026-08-15)

Patch release consolidating the 11.0.7 post-release hardening:

- Runtime version display (`app:getVersion` â†’ `app.getVersion()`): the UI now shows the
  actual release version instead of a hardcoded stale value.
- `package-lock.json` root `name`/`version` synchronized with `package.json`
  (`archivemaster` / 2.2.2).
- Windows code-signing pipeline corrected: `scripts/sign-release.ps1` now targets
  `release/` (was `release-new`), so `npm run dist:win` produces a signed installer.

VERIFIED: installer `ArchiveMaster Setup 2.2.2.exe` signature Status=Valid
(`CN=ArchiveMaster Team â€¦`, DigiCert-timestamped); packaged app displays 2.2.2 and loads
from `app.asar` (no dev-server dependency); BUILD-before-scan, scan-first, and multi-disc
(8-disc) workflows re-verified; all quality gates green (522 tests, tsc 0, lint 0/0,
build success, check-build-ui 19/19, check-documentation 30/30).

NOT TESTED: clean-machine NSIS install, Windows display scaling (100/125/150%),
keyboard-navigation automation, real Ollama inference.

---

## 2026-08-15 â€” Post-Release Hardening & Version Consistency (IMPLEMENTATION 11.0.7)

**Category:** Release hardening (no new functionality; no new release/tag)

Post-release corrections only:

1. **Version display** â€” the top-bar badge and the initial log previously showed a
   hardcoded stale `2.1.0`. The renderer now fetches the version from the main process
   via a new `app:getVersion` IPC (`app.getVersion()`, sourced from `package.json`), so
   the UI always reflects the actual release version (2.2.1). No new version source; no
   hardcoded version in React; security posture unchanged.
2. **package-lock metadata** â€” `package-lock.json` root `name`/`version` were stale
   (`@figma/my-make-file` / `0.0.3`). Corrected to `archivemaster` / `2.2.1` to match
   `package.json` (metadata only; no dependency changes).
3. **Windows signing** â€” `scripts/sign-release.ps1` default `SearchPath` was
   `release-new`, which did not match the electron-builder output `release/`, so the
   post-build sign step silently signed nothing. Corrected to `release`; the installer
   is now actually signed.

VERIFIED: installer `ArchiveMaster Setup 2.2.1.exe` signature Status=Valid
(`CN=ArchiveMaster Team â€¦`, timestamped by DigiCert); packaged app shows version 2.2.1;
BUILD-before-scan re-verified in the packaged app; all quality gates green (522 tests,
tsc 0, lint 0/0, build success, check-build-ui 19/19, check-documentation 30/30).

---

## v2.2.1 â€” UI/UX Modernization + Build Fixes (RELEASE CHECKPOINT)

**Category:** Release
**Status:** RELEASED (2026-08-15)

Patch release consolidating the completed 11.0.x work over v2.2.0:

- 11.0.2 â€” UI/UX modernization: maximized startup, Project Configuration â†’ Scan Source
  â†’ Archive Plan â†’ BUILD ARCHIVE â†’ Current Operation â†’ Log Viewer vertical hierarchy,
  ~20% larger typography with a coherent hierarchy, modern ActionButton (primary/
  secondary/danger), Archive Plan conditional visibility + bounded scrolling (>5 discs)
  + More Discs dialog, Current Operation conditional visibility, accessibility
  (focus-visible / aria-busy / aria-live / aria-haspopup), panel/spacing polish.
- 11.0.4 â€” BUILD-before-scan automatic Scan Source with deterministic pending-build
  continuation (stale-archivePlan closure race removed); AlertDialogOverlay forwardRef
  correction (0 React ref warnings).
- 11.0.5 â€” multi-disc build execution correction: `buildPlan` now passes `safetyMargin`,
  `customSize`, `customSizeUnit` so the server plan matches the authoritative client
  plan (8-disc fixture runtime-verified: DISC_001â€¦DISC_008, 70 files conserved).

VERIFIED: TypeScript 0 errors; Lint 0/0; Tests 522 passed (33 files); web build success;
check-documentation 30/30; check-build-ui 19/19; dev desktop smoke; BUILD-before-scan,
scan-first, multi-disc (8 discs), and single-disc packaged/dev runtime.

NOT TESTED: Windows display scaling (100/125/150%); scan cancellation/failure;
keyboard-navigation automation; real Ollama inference (Ollama not installed).

---

## 2026-08-15 â€” Multi-Disc Build Execution Fix (IMPLEMENTATION 11.0.5)

**Category:** Build execution correctness (single authorized fix + runtime validation)
**Status:** Fixed + runtime-verified (8-disc build materializes DISC_001â€¦DISC_008)

Root cause: the `buildPlan` IPC call in `runBuild` (`src/app/App.tsx`) omitted
`safetyMargin`, `customSize`, and `customSizeUnit` from `options`. The server plan
(`electron/plan.cjs`) therefore saw `options.customSize === undefined` (so a "custom"
profile was treated as non-custom) and `options.safetyMargin === undefined`, which made
`effectiveCapacity()` return `NaN` (`Math.max(0, undefined)`). Every disc-overflow check
(`totalBytes + size > NaN`) was then always false, collapsing all files into `DISC_001`
â€” the Archive Plan showed the correct disc count (client `plan.ts` receives the full
options) while the build produced only one volume.

Fix: `buildPlan` now passes the same capacity options as the client plan â€”
`safetyMargin`, `customSize` (custom profile only), and `customSizeUnit` (custom profile
only). No planner/engine rewrite; no second allocation algorithm; `plan.cjs`/`plan.ts`
allocation logic unchanged.

RUNTIME VERIFIED (CDP-driven, live Electron):
- Custom 1 MB profile + 70 Ã— 100 KB unique files â†’ Archive Plan 8 discs â†’ physical
  output `DISC_001`â€¦`DISC_008` (9/9/9/9/9/9/9/7 files = 70 conserved).
- One-disc regression: 4 files, default profile â†’ `DISC_001` only (4 files).
- No console warnings/errors.

Automated: TypeScript 0 errors; Lint 0/0; Tests 522 passed (33 files â€” 5 new
server/client plan-parity tests); Build Success; check-build-ui 19/19 PASS;
check-documentation 30/30 PASS.

---

## 2026-08-15 â€” UI/UX Interactive Gap Closure (IMPLEMENTATION 11.0.4)

**Category:** UI/UX corrective milestone (two authorized fixes + runtime verification)
**Status:** Implemented + runtime-verified (BUILD-before-scan, scan-first, >5-disc, More Discs)

Two corrective fixes from the 11.0.3 runtime findings:

1. **BUILD-before-scan auto-continuation** â€” the pending build continuation used
   `setTimeout(() => runBuildRef.current(), 0)` after scan completion; the timer could
   fire before React's passive effects updated `runBuildRef`, so `runBuild()` read a
   stale `archivePlan === null` and raised "No archive plan available". Fixed by
   replacing the timer with a `useEffect([archivePlan])` continuation that triggers the
   pending build only after the authoritative `archivePlan` becomes available
   (`runBuildRef` retained; `pendingBuildRef` retained; no new plan system, no
   recalculation).
2. **AlertDialogOverlay forwardRef** â€” `AlertDialogOverlay` was a plain function
   component causing a React "Function components cannot be given refs" warning on every
   alert/confirm dialog. Converted to `React.forwardRef` following the existing
   `DialogOverlay` pattern.

RUNTIME VERIFIED (CDP-driven on the live Electron renderer):
- BUILD-before-scan â†’ auto Scan Source â†’ Archive Plan â†’ auto BUILD â†’ Current Operation
  â†’ completion, with **no** "No archive plan available" alert.
- Scan-first â†’ Archive Plan â†’ BUILD â†’ completion (regression).
- >5-disc Archive Plan (8 discs via a 6.8 MB unique-file fixture + custom 1 MB profile):
  bounded internal scroll (`scrollHeight 373 > clientHeight 240`), "+ N more discs"
  button, and the More Discs dialog listing all 8 discs.
- Alert dialog opens with correct behaviour and **0** ref warnings.

VERIFIED (automated): TypeScript 0 errors; Lint 0/0; Tests 517 passed (32 files);
Build Success; check-build-ui 19/19 PASS; check-documentation 30/30 PASS.

NOT TESTED: BUILD during an active scan (scan too fast to intercept), scan
cancellation, scan failure, keyboard navigation, and Windows display scaling
(100/125/150%).

---

## 2026-08-15 â€” UI/UX Modernization (IMPLEMENTATION 11.0.2)

**Category:** UI/UX presentation milestone
**Status:** Implemented + static/automated verification (interactive scenarios NOT TESTED)

Visual modernization of the BUILD ARCHIVE workspace only. No engine, IPC,
filesystem, persistence, comparison, or Local Intelligence changes.

CONTENTS:
- Main window starts maximized (`ready-to-show` â†’ `win.maximize()` â†’ `win.show()`).
- Workspace reorganized into major sections (PROJECT CONFIGURATION â†’ SCAN SOURCE â†’
  ARCHIVE PLAN â†’ BUILD ARCHIVE â†’ CURRENT OPERATION â†’ LOG VIEWER); Scan Source and
  BUILD ARCHIVE are vertically stacked, never side-by-side.
- Scan Source extracted from Project Configuration into a dedicated secondary action
  button with busy/cancel states.
- Archive Plan disc list is now internally scrollable when more than five discs exist;
  the passive "+ N more discs" text became an accessible button opening a
  presentation-only dialog listing all discs (no recalculation, no IPC, no mutation).
- BUILD ARCHIVE uses a primary action button; running state shows a busy STOP BUILD.
- Current Operation hidden while idle; build state is reset on new/open/close so a
  stale panel cannot remain visible.
- BUILD ARCHIVE without a completed scan automatically runs the existing Scan Source
  (the one authorized behavioural change) with double-click race protection: an
  already-running scan is never duplicated, and a failed/cancelled scan never proceeds
  into BUILD.
- Typography increased (~20%) with a coherent hierarchy; panels/cards use subtle
  borders, radius and consistent spacing; SectionTitle/MajorSectionTitle/ActionButton/
  Spinner helpers added; focus-visible/aria-busy/aria-live/aria-haspopup added.

VERIFIED (automated): TypeScript 0 errors; Lint 0/0; Tests 517 passed (32 files);
Build Success; check-documentation 30/30 PASS; check-build-ui 19/19 PASS;
desktop launch smoke (window shown maximized, renderer mounts, 0 React/DOM/runtime
errors).

NOT TESTED: interactive GUI scenarios (click Scan Source, BUILD-before-scan
end-to-end, more-discs dialog, keyboard navigation) and Windows display scaling
(100/125/150%).

---

## v2.2.0 â€” Local Intelligence + Local Model Foundation (RELEASE CHECKPOINT)

**Category:** Release
**Status:** RELEASED (2026-08-14)

Official release checkpoint consolidating the completed Local Intelligence + Local
Model architecture (10.0 â†’ 10.10). This is a MINOR release over v2.1.x: it adds the
Ollama runtime integration, the Local Model Provider, inference safety/limits, and
three model-backed advisory capabilities â€” while the deterministic analysis,
Duplicate Detection, and comparison engines remain authoritative and the application
remains fully functional without Ollama.

RELEASE CONTENTS:
- Local Intelligence architecture (10.0), File Analysis (10.3), deterministic
  file-recommendation / duplicate-analysis / comparison-analysis (10.4â€“10.5),
  user-facing recommendations (10.6), hardening (10.7).
- Ollama runtime detection (10.9.1), model discovery + capability mapping (10.9.2),
  capability validation (10.9.3), Local Model Provider (10.9.4), inference safety /
  limits (10.9.5), model-backed file/duplicate/comparison analysis (10.9.6â€“10.9.8),
  hardening (10.9.9), final baseline (10.10).

VERIFIED:
- Architecture (acyclic; renderer never reaches Ollama directly; controlled IPC).
- Deterministic providers remain authoritative and always available (fallback).
- Local Model Provider availability, validated-only model selection, mandatory
  InferenceSafetyGate, input/output limits, bounded timeout/cancellation/concurrency,
  streaming response cap, deterministic fallback matrix.
- Positive inference paths via hermetic tests, mock HTTP server, and injected
  adapters.
- Full test suite and all quality gates (see below).

NOT TESTED:
- Real Ollama inference on the development machine (Ollama is not installed).

Validation:
- Tests: 517 passed (32 files)
- TypeScript 0 errors | Lint 0/0 | Build Success
- check-documentation 30/30 PASS | check-build-ui 19/19 PASS
- Desktop runtime (negative path): app starts; deterministic analysis intact; model
  reports unavailable; 0 warnings/errors

---

## 2026-08-14 â€” Local Model Hardening (IMPLEMENTATION 10.9.9)

**Category:** Local Intelligence â€” hardening/consolidation (no new capability)
**Status:** Hardened + verified (no runtime installed)

Consolidation and hardening pass over the complete 10.9.x local-model chain. No new
feature. Audit verified the chain is acyclic, secure, deterministic, cancellable,
bounded, privacy-preserving, and safe as the Local Model foundation.

Hardening fixes:
- `electron/ollamaInference.cjs` â€” added a streaming response cap (`MAX_RESPONSE_BYTES`,
  8 KB) so an oversized/misbehaving local runtime response is aborted during
  accumulation (never read unbounded into the main process); guarded `req.end()` after
  an already-aborted signal; `output-too-large` now returns immediately (no endpoint
  retry).
- `src/app/localIntelligence/LocalIntelligencePanel.tsx` â€” extracted shared evidence/
  analyses promises so deterministic comparison evidence (incl. full text reads) is
  computed once and shared with the model-backed analysis (no duplicate metadata/text
  reads).

Verified (audit) â€” no changes required:
- Architecture is acyclic; no production `localIntelligence`/`fileAnalysis` module
  imports Electron/fs/http/network; renderer reaches Ollama only via the controlled
  IPC bridge; no UI â†’ Ollama / UI â†’ ModelRuntimeAdapter path.
- Provider integrity: deterministic provider always available (fallback);
  `LocalModelProvider` available only with a validated runtime/model; capability
  declarations match implementations; model names never prove capability.
- Inference safety: every request passes `InferenceSafetyGate`; char+byte input/output
  limits (reject, never truncate); deterministic timeout (15s renderer / 30s main);
  cooperative cancellation; bounded concurrency (`maxConcurrent` 2) with capacity
  release on success/failure/timeout/cancel; no retry, no polling, no queue.
- Evidence boundary: model prompts contain only deterministic evidence (no raw
  filesystem paths/media/GPS/hashes); `confidence` always `null`; model-backed
  `recommendation` always `null`; Duplicate Detection and comparison engines remain
  authoritative; no file-mutation authority in the model path.
- Electron security: `contextIsolation:true`/`nodeIntegration:false`/`sandbox:true`;
  CSP unchanged; IPC handlers strictly validate args (no arbitrary URL/method/body).
- Dependencies: no AI/runtime dependencies added; Ollama remains an optional external
  local runtime.

New tests:
- `src/app/localIntelligence/localIntelligence.hardening.test.ts` (10) â€” architecture
  source scans (no Electron/fs/network imports, no mutation authority), provider
  capability truthfulness, deterministic-fallback availability, model-name integrity,
  confidence/recommendation null invariants, controlled provider-unavailable errors.

Validation:
- Tests: 517 passed (32 files)
- TypeScript 0 errors | Lint 0/0 | Build Success
- check-documentation 30/30 PASS | check-build-ui 19/19 PASS
- Desktop runtime smoke: app starts; deterministic analysis intact; model unavailable
  (no Ollama); oversized prompt rejected; 0 warnings/errors

---

## 2026-08-14 â€” Model-backed Comparison Analysis (IMPLEMENTATION 10.9.8)

**Category:** Local Intelligence â€” third user-facing local-model capability
**Status:** Implemented + verified (advisory interpretation; comparison engines authoritative)

Third model-backed capability: `model-comparison-analysis` â€” an advisory
interpretation of authoritative `ComparisonEvidence` through the established chain.
The deterministic comparison engines remain authoritative; the model never
recomputes the comparison, never creates a comparison score, and never makes
Keep/Delete decisions.

New/changed:
- `src/app/localIntelligence/types.ts` â€” `AnalysisType` `"model-comparison-analysis"`
  + `ModelComparisonAnalysisResult` (`{ model, comparisonType, explanation,
  evidenceSummary, recommendation }`, `recommendation` always `null`).
- `src/app/localIntelligence/modelComparisonAnalysis.ts` â€” pure, deterministic
  `buildComparisonEvidenceSummary` (comparison type + per-file facts + text diff +
  duplicate context; no raw filesystem paths, no fabricated values) and
  `buildModelComparisonPrompt` (states comparison already performed; forbids
  recompute/keep/delete/content-overclaim).
- `src/app/localIntelligence/localModelProvider.ts` â€” adds the
  `model-comparison-analysis` capability (`analyzeModelComparison`); deterministic
  evidence preserved; `recommendation: null`; `confidence: null`.
- `src/app/localIntelligence/LocalIntelligencePanel.tsx` â€” extracted a shared
  `buildComparisonEvidenceFor` helper (single evidence computation); the model
  section now runs `model-comparison-analysis` for non-duplicate comparisons
  ("Deterministic Comparison Evidence" heading), keeping deterministic result,
  model interpretation, and user decision distinct.
- Tests: `src/app/localIntelligence/modelComparisonAnalysis.test.ts` (11) + provider
  `model-comparison-analysis` tests (5).

Safety: comparison engines remain the single authority; the model never mutates
`ComparisonEvidence`/`DuplicateGroup`/decisions, never produces Keep/Delete
decisions, never does vision/semantic/embedding analysis, never receives raw media;
only validated text-capability models are selected; the safety gate is mandatory;
deterministic comparison remains available when the model is unavailable. No cloud,
no downloads, no fabricated confidence.

Validation:
- Tests: 507 passed (31 files)
- TypeScript 0 errors | Lint 0/0 | Build Success
- check-documentation 30/30 PASS | check-build-ui 19/19 PASS
- Desktop runtime smoke: app starts; deterministic analysis intact; model analysis
  unavailable (no Ollama); 0 warnings/errors

---

## 2026-08-14 â€” Model-backed Duplicate Analysis (IMPLEMENTATION 10.9.7)

**Category:** Local Intelligence â€” second user-facing local-model capability
**Status:** Implemented + verified (advisory interpretation; Duplicate Detection authoritative)

Second model-backed capability: `model-duplicate-analysis` â€” an advisory
interpretation of an authoritative `DuplicateGroup` (+ deterministic
`FileAnalysisResult[]`) through the established chain. Duplicate Detection remains
authoritative; the model never decides duplicates, never recalculates similarity,
and never makes Keep/Delete decisions.

New/changed:
- `src/app/localIntelligence/types.ts` â€” `AnalysisType` `"model-duplicate-analysis"`
  + `ModelDuplicateAnalysisResult` (`{ model, groupId, explanation, evidenceSummary,
  recommendation }`, `recommendation` always `null`).
- `src/app/localIntelligence/modelDuplicateAnalysis.ts` â€” pure, deterministic
  `buildDuplicateEvidenceSummary` (authoritative group facts + available per-file
  signals; no raw filesystem paths, no fabricated values) and `buildDuplicatePrompt`
  (explicitly states Duplicate Detection already classified the group; forbids
  duplicate/keep/delete determination).
- `src/app/localIntelligence/localModelProvider.ts` â€” adds the
  `model-duplicate-analysis` capability (`analyzeModelDuplicate`); deterministic
  evidence preserved; `recommendation: null`; `confidence: null`.
- `src/app/localIntelligence/LocalIntelligencePanel.tsx` â€” runs model-duplicate
  analysis for duplicate groups ("Deterministic Duplicate Evidence" heading);
  deterministic Duplicate Detection recommendation, model interpretation, and user
  decision remain visually distinct.
- Tests: `src/app/localIntelligence/modelDuplicateAnalysis.test.ts` (9) + provider
  `model-duplicate-analysis` tests (5).

Safety: Duplicate Detection remains the single authority; the model never mutates
`DuplicateGroup`/`recommendedIdx`/`similarity`, never produces Keep/Delete decisions,
never runs semantic/vision/embedding analysis; only validated text-capability models
are selected; the safety gate is mandatory; deterministic duplicate analysis remains
available when the model is unavailable. No cloud, no downloads, no fabricated
confidence.

Validation:
- Tests: 491 passed (30 files)
- TypeScript 0 errors | Lint 0/0 | Build Success
- check-documentation 30/30 PASS | check-build-ui 19/19 PASS
- Desktop runtime smoke: app starts; deterministic analysis intact; model analysis
  unavailable (no Ollama); 0 warnings/errors

---

## 2026-08-13 â€” Model-backed File Analysis (IMPLEMENTATION 10.9.6)

**Category:** Local Intelligence â€” first user-facing local-model capability
**Status:** Implemented + verified (advisory interpretation; deterministic analysis authoritative)

First concrete user-facing local-model capability: `model-file-analysis` â€” an
advisory interpretation of deterministic `FileAnalysisResult` evidence through the
established chain (File Analysis â†’ Local Intelligence Service â†’ Local Model
Provider â†’ Inference Safety Gate â†’ Model Runtime Adapter â†’ Ollama).

New/changed:
- `src/app/localIntelligence/types.ts` â€” new `AnalysisType` `"model-file-analysis"`
  + `ModelFileAnalysisResult` (`{ model, category, explanation, evidenceSummary }`).
- `src/app/localIntelligence/modelFileAnalysis.ts` â€” pure, deterministic
  `buildFileEvidenceSummary` (only available fields, never fabricated) and
  `buildFileAnalysisPrompt` (bounded, evidence-grounded, safety-instructed).
- `src/app/localIntelligence/localModelProvider.ts` â€” adds the
  `model-file-analysis` capability; refactored `analyze` into `analyzeComparison` +
  `analyzeModelFile`; deterministic `evidenceSummary`/`category` preserved, model
  supplies only the advisory `explanation`; `confidence: null`.
- `src/app/localIntelligence/provider.ts` â€” `AvailabilityRefreshable` interface +
  `isAvailabilityRefreshable` guard; `LocalModelProvider` implements it.
- `src/app/localIntelligence/service.ts` â€” `refreshProviders()` (best-effort
  dynamic availability refresh, never throws).
- `src/app/localIntelligence/LocalIntelligencePanel.tsx` â€” surfaces a clearly
  separated "Model Analysis â€” advisory interpretation" section (provider, model,
  status, deterministic evidence, model analysis, confidence "not available");
  graceful "unavailable" state when no validated model.
- Tests: `src/app/localIntelligence/modelFileAnalysis.test.ts` (7) + provider
  `model-file-analysis` tests (5).

Safety: deterministic File Analysis remains authoritative for measurable facts; the
model output is untrusted advisory content; only validated text-capability models
are selected; the safety gate is mandatory; no file mutation, no Keep/Delete/
DuplicateGroup changes, no cloud, no downloads, no fabricated confidence. Falls back
cleanly to deterministic analysis when no validated model is available.

Validation:
- Tests: 477 passed (29 files)
- TypeScript 0 errors | Lint 0/0 | Build Success
- check-documentation 30/30 PASS | check-build-ui 19/19 PASS
- Desktop runtime smoke: app starts; deterministic analysis intact; model analysis
  reports unavailable (no Ollama); 0 warnings/errors

---

## 2026-08-13 â€” Inference Safety / Limits (IMPLEMENTATION 10.9.5)

**Category:** Local Intelligence â€” hardening (no runtime installed)
**Status:** Implemented + verified (safety/limits layer; no new capability exposed)

Hardened the local-model inference path with a strict safety/limits layer between
`LocalModelProvider` and `ModelRuntimeAdapter`. No new user-facing capability.

New/changed:
- `src/app/localIntelligence/inferenceSafety.ts` â€” `InferenceSafetyGate` (a
  `ModelRuntimeAdapter` decorator) + `InferenceError`/`InferenceFailureCode` +
  `InferenceLimits`/`DEFAULT_INFERENCE_LIMITS` (`maxPromptChars` 2000,
  `maxPromptBytes` 8192, `maxOutputChars` 400, `maxOutputBytes` 2048,
  `timeoutMs` 15000, `maxConcurrent` 2). Enforces input limits, output limits,
  timeout, cooperative cancellation, and bounded concurrency; validates
  model/capability/request/response; classifies failures deterministically.
- `src/app/localIntelligence/localModelProvider.ts` â€” now always wraps its adapter
  in `InferenceSafetyGate`; removed silent truncation (`sanitizeModelText`/prompt
  slice); empty/oversized model output is now a controlled failure (no silent
  deterministic fallback).
- `src/app/localIntelligence/ollamaAdapter.ts` â€” removed prompt truncation.
- `electron/ollamaInference.cjs` â€” replaced silent truncation with hard rejection
  (`input-too-large`/`output-too-large`); dedicated `INFERENCE_TIMEOUT_MS` (30000)
  separate from detection timeout.
- Tests: `src/app/localIntelligence/inferenceSafety.test.ts` (24) + updated provider
  and inference tests.

Rules enforced: no silent truncation of evidence or output (oversized â†’ controlled
rejection); timeout is distinct from cancellation; capacity released on
success/failure/cancel/timeout; no retry loop; model output is never authoritative
and never maps to filesystem/decision mutations; `confidence` never fabricated.

Validation:
- Tests: 465 passed (28 files)
- TypeScript 0 errors | Lint 0/0 | Build Success
- check-documentation 30/30 PASS | check-build-ui 19/19 PASS
- Desktop runtime smoke: app starts; Ollama unavailable; deterministic provider intact

---

## 2026-08-13 â€” Local Model Provider (IMPLEMENTATION 10.9.4)

**Category:** Local Intelligence â€” local-model provider boundary (no runtime installed)
**Status:** Implemented + verified (provider boundary only; deterministic fallback preserved)

First real local-model provider behind the existing `LocalIntelligenceProvider`
boundary, connecting detection (10.9.1) â†’ discovery (10.9.2) â†’ validation
(10.9.3) â†’ a validated local model. The provider is a service component â€” not a
chat product. The deterministic provider remains the fallback.

New/changed:
- `src/app/localIntelligence/modelRuntimeAdapter.ts` â€” narrow `ModelRuntimeAdapter`
  abstraction (`infer(request, signal)`) + `RuntimeInferenceError`.
- `src/app/localIntelligence/ollamaAdapter.ts` â€” `OllamaAdapter` implementing the
  adapter via the main-process IPC (`ollamaInfer`/`cancelOllamaInfer`); cooperative
  cancellation; the renderer never talks to Ollama directly.
- `src/app/localIntelligence/localModelProvider.ts` â€” `LocalModelProvider`
  (`kind: "local-model"`, `id: "local-model-ollama"`). Explicit availability state
  machine (`uninitialized`/`not-installed`/`not-running`/`no-models`/
  `no-validated-model`/`ready`/`error`) derived from detectionâ†’discoveryâ†’validation.
  Deterministic, explainable model selection (validated capability â†’ configured
  model â†’ stable name order; never unvalidated, never name-inferred). First
  capability: `comparison-analysis` (text) â€” a bounded, evidence-grounded prompt,
  response validation (`sanitizeModelText`), deterministic recommendation/evidence
  summary preserved (model only enhances the explanation). `confidence: null`.
- `electron/ollamaInference.cjs` â€” main-process-only minimal inference
  (`POST /api/generate`, bounded prompt/response, strict validation, timeout,
  AbortSignal). Never cloud, never telemetry.
- `electron/main.cjs` â€” `ollama:infer` + `ollama:infer:cancel` handlers (strict
  request validation; endpoint application-controlled).
- `electron/preload.cjs` â€” `ollamaInfer()` + `cancelOllamaInfer()`.
- `src/types/electron.d.ts` â€” `OllamaInferenceResult` + method types.
- `src/app/localIntelligence/index.ts` â€” exports + `createLocalModelProvider()`;
  `createDefaultService()` now registers deterministic (fallback) + local-model
  (unavailable by default).
- Tests: `electron/__tests__/ollamaInference.test.cjs` (11),
  `src/app/localIntelligence/localModelProvider.test.ts` (18),
  `src/app/localIntelligence/ollamaAdapter.test.ts` (8).

Safety: strictly advisory â€” no delete/move/rename/copy/write, no DuplicateGroup or
Keep/Delete mutation, no automatic model selection, no downloads/installation,
local-only, no cloud/telemetry, no arbitrary endpoint/URL from the renderer.

Validation:
- Tests: 439 passed (27 files)
- TypeScript 0 errors | Lint 0/0 | Build Success
- check-documentation 30/30 PASS | check-build-ui 19/19 PASS
- Desktop runtime smoke: app starts; Ollama unavailable; deterministic provider intact

---

## 2026-08-13 â€” Capability Validation (IMPLEMENTATION 10.9.3)

**Category:** Local Intelligence â€” capability validation (no runtime installed)
**Status:** Implemented + verified (no inference, no downloads, no model selection)

Third step of the local-model runtime integration: a pure, deterministic trust
boundary between discovered model metadata (10.9.2) and the future
`LocalModelProvider` (10.9.4). **No model is executed.**

New/changed:
- `src/app/localIntelligence/capabilityValidation.ts` â€” pure TypeScript validation
  layer (no runtime access, no IPC). Maps a discovered `CapabilityStatus` to a
  `CapabilityValidationStatus`:
  - `verified` â†’ `validated` (`text` via structured chat template = `source:
    "metadata"`; `vision`/`embedding`/`toolUse` via explicit runtime capability
    list = `source: "runtime"`)
  - `unsupported` â†’ `rejected` (explicit negative evidence)
  - `unknown`/missing â†’ `unknown` (insufficient evidence)
  - `safeForInference` is conservative: `true` only when `validated`.
- Model-level `LocalModelValidation` with deterministic aggregation
  (`validated`/`partial`/`unknown`/`rejected`) + `safeForInference` + `warnings`.
  Capability-specific â€” never one generic "model = valid".
- Registry-style queries (`getModelValidation`, `getValidatedModels`,
  `getModelsByValidatedCapability`) over the discovered model list; read-only,
  no automatic model selection.
- Exported from `src/app/localIntelligence/index.ts`.
- `src/app/localIntelligence/capabilityValidation.test.ts` â€” 22 hermetic tests.

Rules enforced: a model name is never proof of a capability; no evidence â‡’
`unknown` (never fabricated); `unsupported` â‰  `unknown`; no inference
(`/api/generate`, `/api/chat`, `/api/embed`) is used to prove a capability.

No IPC, no `electron`/`preload`/`electron.d.ts` changes (validation is pure and
runs over the 10.9.2 discovery result). No new dependencies.

Validation:
- Tests: 402 passed (24 files)
- TypeScript 0 errors | Lint 0/0 | Build Success
- check-documentation 30/30 PASS | check-build-ui 19/19 PASS
- Desktop runtime smoke: app starts; Ollama unavailable; deterministic provider intact

---

## 2026-08-13 â€” Ollama Model Discovery & Capability Mapping (IMPLEMENTATION 10.9.2)

**Category:** Local Intelligence â€” model discovery (no runtime installed)
**Status:** Implemented + verified (no inference, no downloads, no model selection)

Second step of the local-model runtime integration: discover locally-installed
Ollama models and map, conservatively and verifiably, what can actually be asserted
about each model. Builds on 10.9.1 detection. **No model is executed.**

New/changed:
- `electron/ollamaModels.cjs` â€” main-process-only discovery module. Reuses the
  10.9.1 detection mechanism (`detectOllama`), then `GET /api/tags` + per-model
  `POST /api/show` (bounded: max 200 models, per-request timeout) to normalize
  `LocalModelInfo` and map `LocalModelCapabilities`.
- Capability model `CapabilityStatus = verified | unsupported | unknown` with
  `{ text, vision, embedding, toolUse }`. **Explicit runtime metadata only** is
  the source of `verified` (text via a non-empty chat template; vision/embedding/
  tool-use via the runtime `capabilities` list). Model names are never treated as
  proof â€” no evidence â‡’ `unknown`.
- `LocalModelRegistry` â€” informational, query-only registry (`getModels`,
  `getModel(name)`, `getModelsByCapability(capability)`). No automatic model
  selection; no provider.
- `electron/main.cjs` â€” `ollama:model-discovery` IPC handler (endpoint is
  main-process controlled; no URL/endpoint from the renderer; never throws).
- `electron/preload.cjs` â€” `discoverOllamaModels()` bridge method.
- `src/types/electron.d.ts` â€” `LocalModelInfo`, `LocalModelCapabilities`,
  `LocalModelDiscoveryResult`, `CapabilityStatus`, `LocalModelAvailability`.
- `electron/__tests__/ollamaModels.test.cjs` â€” 24 hermetic tests (mock HTTP server,
  no Ollama required): unavailable, empty model state, single/multiple models,
  normalization, capability mapping (verified/unknown, no name-based false
  positives), duplicate de-duplication, determinism, tags/show failures, malformed
  JSON, partial metadata, no inference endpoints called, serializable results.

Security/privacy: discovery stays main-process only (localhost metadata queries
`/api/tags` + `/api/show`); the renderer remains sandboxed and never talks to
Ollama directly; no files/images/text/hashes are ever sent anywhere; no new
dependencies, no CSP change. No inference endpoints (`/api/generate`, `/api/chat`,
`/api/embed`) are ever called.

No UI added; discovery results are available programmatically via
`window.archiveMaster.discoverOllamaModels()` for future milestones.

Validation:
- Tests: 380 passed (23 files)
- TypeScript 0 errors | Lint 0/0 | Build Success
- check-documentation 30/30 PASS | check-build-ui 19/19 PASS
- Desktop runtime smoke: `discoverOllamaModels()` reports unavailable; app unaffected

---

## 2026-08-13 â€” Ollama Runtime Detection (IMPLEMENTATION 10.9.1)

**Category:** Local Intelligence â€” runtime detection (no runtime installed)
**Status:** Implemented + verified

First concrete step of the local-model runtime integration: a non-invasive detection
layer that determines whether Ollama is installed/reachable â€” **without** installing
Ollama, downloading models, starting the runtime, or running inference.

New/changed:
- `electron/ollamaDetection.cjs` â€” main-process-only detection module. Probes
  `GET /api/version` + `GET /api/tags` on localhost:11434 (Node http/https, timeout
  + endpoint fallback) and does a read-only, best-effort binary presence check
  (`ollama --version` / known install paths). Returns a structured report
  (`available`, `installed`, `version`, `endpoint`, `latencyMs`, `models[]`,
  `modelCount`, `modelsAvailable`, `health`, `message`, `error`).
- `electron/main.cjs` â€” `ollama:detect` IPC handler (wrapped, never throws).
- `electron/preload.cjs` â€” `detectOllama()` bridge method.
- `src/types/electron.d.ts` â€” `OllamaDetectionReport` / `OllamaModelInfo` types.
- `electron/__tests__/ollamaDetection.test.cjs` â€” 15 hermetic tests (mock HTTP
  server + injected binary probe; no Ollama required).

Security: the renderer remains sandboxed and never talks to the runtime directly â€”
detection runs only in the main process over localhost. No `file://`, no new network
beyond localhost, no installs/downloads/inference.

No production renderer/provider wiring yet (future milestone); the app continues to
work normally when Ollama is absent (reports `health: "unavailable"`).

Validation:
- Tests: 356 passed (22 files)
- TypeScript 0 errors | Lint 0/0 | Build Success
- check-documentation 30/30 PASS | check-build-ui 19/19 PASS
- Desktop runtime smoke: `detectOllama()` returns not-installed/unavailable; app unaffected

---

## 2026-08-13 â€” Local Model Runtime Audit & Provider Design (IMPLEMENTATION 10.8)

**Category:** Local Intelligence â€” design (no runtime installed)
**Status:** DESIGNED â€” audit + architecture only

Audited runtime candidates and designed the future local-model provider behind the existing `LocalIntelligenceProvider` boundary. No runtime/model/dependency was installed.

Deliverable:
- `docs/opencode/LOCAL_MODEL_RUNTIME_ARCHITECTURE.md` â€” 20-section design (runtime comparison, recommendation, provider + runtime-adapter architecture, model lifecycle, availability states, security/privacy, cancellation/timeout, response validation, hallucination safety, deterministic fallback, first capability, non-goals)

Decision:
- **Recommended runtime: Ollama** (process isolation + localhost HTTP, built-in model management, cross-platform, offline, CPU-first + optional GPU, JSON/streaming/cancellation, vision support, external user-installed dependency keeping the package lean).
- **Alternatives rejected/deferred**: ONNX Runtime (no model registry, native packaging), llama.cpp (native binary + no registry), WebLLM (sandboxed renderer), Transformers.js (network downloads).
- **First model capability**: `comparison-analysis` (text) explanation enhancement â€” advisory, evidence-grounded, with deterministic fallback.

No production code changed; the application remains fully functional with `Local Model = unavailable` and the deterministic provider as fallback.

---

## v2.1.0 â€” Comparison & Local Intelligence Foundation (IMPLEMENTATION 10.7)

**Category:** Release baseline
**Status:** Hardening + baseline checkpoint (READY)

Consolidated checkpoint for the completed Comparison Workspace and Local Intelligence chain.

IMPLEMENTED:
- Comparison 09.1â€“09.7 (foundation, image, text, keep/delete, FilesPage integration, video, PDF)
- Local Intelligence 10.0â€“10.6 (architecture, core, provider system, file analysis, duplicate analysis, comparison analysis, user-facing recommendations)
- Deterministic provider (not AI), File Analysis (read-only), `media://` streaming protocol (native video/PDF)

HARDENING (10.7):
- Verified acyclic dependency direction (UI â†’ Local Intelligence â†’ File Analysis â†’ existing metadata/text authorities); no circular production imports
- Verified Local Intelligence + File Analysis contain no Electron/fs/network/React leakage; strictly read-only
- Verified Electron security: `contextIsolation:true`, `nodeIntegration:false`, `sandbox:true`; CSP `media-src`/`frame-src 'self' media:` (no `unsafe-eval`); 512 KB text bound respected; Recycle Bin-only deletion
- Verified no unwanted dependencies (no Ollama/ONNX/pdf.js/FFmpeg/cloud AI/embeddings)
- Resolved version mismatch: `package.json` â†’ `2.1.0` (aligns with in-app "2.1.0")

DEFERRED (out of scope): real local model runtime (Ollama/ONNX), semantic image understanding, OCR, embeddings, RAG, chatbot, cloud AI, autonomous agents, automatic delete/rename/organization, pdf.js Tier 2, word-level/unified text diff, similar duplicate detection UI.

Validation:
- Tests: 341 passed (21 files)
- TypeScript 0 errors | Lint 0/0 | Build Success
- check-documentation 30/30 PASS | check-build-ui 19/19 PASS
- Desktop runtime smoke: startup, BUILD ARCHIVE, Files, Local Intelligence panel â€” 0 warnings/errors

---

## 2026-08-13 â€” User-facing Recommendations (IMPLEMENTATION 10.6)

**Category:** Local Intelligence â€” UI recommendations
**Status:** Implemented + runtime verified

Surfaced the advisory Local Intelligence recommendation as a clear, safe banner that distinguishes it from the Duplicate Detection recommendation and the user's Keep/Delete decision.

New/changed:
- `src/app/localIntelligence/comparisonAnalysis.ts` â€” added `classifyRecommendationRelation()` (`agreement`/`disagreement`/`only-detection`/`only-intelligence`/`none`)
- `src/app/localIntelligence/LocalIntelligencePanel.tsx` â€” added "Duplicate Detection recommends: <file>" distinction, agreement ("Both analyses recommend the same file.") / disagreement ("Local analysis differs from the duplicate detection recommendation.") indicators, and "Analysis available Â· Recommendation unavailable" for no-recommendation states
- `src/app/components/ComparisonWorkspace.tsx` â€” passes `detectedRecommendedPath` (Duplicate Detection's `recommendedIdx`-derived path) to the panel
- `src/app/localIntelligence/comparisonAnalysis.test.ts` â€” 5 new recommendation-relation tests (29 total in file)

Behaviour:
- Three concepts kept distinct: Duplicate Detection `RECOMMENDED` (authoritative), Local Intelligence recommendation (advisory, `confidence: null`), and user decision (KEEPING / MARKED FOR DELETION / NO DECISION)
- Recommendation banner is informational only â€” no Keep/Delete affordance, no auto-mutation of decisions/DuplicateGroup/selection/filesystem
- Disagreement between Duplicate Detection and Local Intelligence is shown explicitly and never auto-resolved
- Deterministic confidence remains `null` ("not applicable â€” deterministic analysis")

Validation:
- Tests: 341 passed (21 files) â€” 336 + 5 new
- Lint 0/0 | TypeScript 0 errors | Build Success
- check-build-ui 19/19 PASS | check-documentation 30/30 PASS
- Runtime (`dev:desktop` + CDP): image recommendation (+ NO DECISION + Delete Marked Files disabled), identical text, changed text, video fallback, PDF fallback, and agreement/disagreement states (direct panel mount); 0 warnings/errors

Untouched: comparison renderers, duplicateEngine, FilesPage duplicate detection, Keep/Delete workflow, IPC contracts.

---

## 2026-08-13 â€” Intelligence-Assisted Comparison (IMPLEMENTATION 10.5)

**Category:** Local Intelligence â€” Comparison Analysis
**Status:** Implemented + runtime verified

Added a deterministic, explainable comparison-interpretation layer to the ComparisonWorkspace. The comparison engines remain authoritative; Local Intelligence only explains deterministic facts.

New files:
- `src/app/localIntelligence/comparisonAnalysis.ts` â€” evidence assembler (`buildComparisonEvidence`, `buildComparisonFileFact`) + explanation generator (`buildComparisonAnalysisResult`)
- `src/app/localIntelligence/comparisonAnalysis.test.ts` â€” 24 unit tests

Modified:
- `src/app/localIntelligence/types.ts` â€” added `comparison-analysis` to `AnalysisType`; added `ComparisonType`, `ComparisonFileFact`, `TextComparisonEvidence`, `ComparisonEvidence`, `ComparisonAnalysisResult`; extended `AnalysisRequest` with `evidence?`
- `src/app/localIntelligence/deterministicProvider.ts` â€” added `comparison-analysis` capability (conservative, `confidence: null`)
- `src/app/localIntelligence/LocalIntelligencePanel.tsx` â€” non-duplicate comparisons now run `comparison-analysis` (type-aware: text uses the existing `computeDiff`, image/video/pdf/generic use File Analysis)
- `src/app/components/ComparisonWorkspace.tsx` â€” passes `comparisonType` to the panel

Architecture:
```
ComparisonWorkspace â†’ deterministic comparison renderers (authoritative)
    â””â”€â”€ Local Intelligence â†’ Comparison Analysis â†’ explanation / advisory result
```
- Evidence contract: `ComparisonEvidence { comparisonType, files[], text?, duplicate? }` â€” serializable, provider-independent, read-only
- Explanations are derived only from actual evidence: text diff counts, image pixel/dimension/format/size, video duration (null â†’ conservative fallback), PDF (no fabricated page analysis), generic (insufficient-evidence)
- `confidence: null` (deterministic); recommendation only when evidence supports it ("Recommendation â€” user decision required", never "delete")
- Duplicate Detection remains authoritative; similarity is never recalculated; DuplicateGroup is never mutated

Validation:
- Tests: 336 passed (21 files) â€” 312 + 24 new
- Lint 0/0 | TypeScript 0 errors | Build Success
- check-build-ui 19/19 PASS | check-documentation 30/30 PASS
- Runtime (`dev:desktop` + CDP): text diff ("1 addition and 1 changed line"), identical text ("These text files are identical"), image ("120,000 vs 10,000 pixels" + recommendation), video-vs-video ("Insufficient local metadataâ€¦"), PDF-vs-PDF ("Both files are PDFs, but page-level content analysis is not available locally"), Keep/Delete safety (recommendation present + NO DECISION); 0 warnings/errors

Untouched: comparison renderers (authoritative), duplicateEngine, FilesPage duplicate detection, Keep/Delete workflow, IPC contracts.

---

## 2026-08-13 â€” Intelligence for Duplicate Analysis (IMPLEMENTATION 10.4)

**Category:** Local Intelligence â€” Duplicate Analysis
**Status:** Implemented + runtime verified

Connected Duplicate Detection, File Analysis, and the Local Intelligence provider to produce explainable, deterministic duplicate-group analysis/recommendation.

New files:
- `src/app/localIntelligence/ranking.ts` â€” deterministic duplicate ranking (`scoreByResolution`, `buildDuplicateResult`) + explainable reason generation
- `src/app/localIntelligence/duplicateAnalysis.test.ts` â€” 15 unit tests

Modified:
- `src/app/localIntelligence/types.ts` â€” added `duplicate-analysis` to `AnalysisType`; extended `AnalysisRequest` with `group?`/`analyses?`; added `DuplicateAnalysisResult`/`DuplicateRankEntry`
- `src/app/localIntelligence/deterministicProvider.ts` â€” added `duplicate-analysis` capability (single authoritative `scoreByResolution` used by both capabilities)
- `src/app/localIntelligence/LocalIntelligencePanel.tsx` â€” evolves to "Duplicate Analysis" mode when a `DuplicateGroup` is present (runs File Analysis â†’ provider)
- `src/app/components/ComparisonWorkspace.tsx` â€” passes `paths` + `duplicateGroup` to the panel

Architecture (bridge):
```
Duplicate Detection (authoritative) â†’ DuplicateGroup â†’ FileAnalyzer â†’ FileAnalysisResult[]
    â†’ LocalIntelligenceService â†’ Provider â†’ AnalysisResult (explainable)
```

Behaviour:
- Deterministic ranking: resolution (pixel count) â†’ file size â†’ metadata availability â†’ path; result exposes `{ recommendedPath, ranking, criteria[], reason }`
- `confidence: null` (deterministic â€” never fabricated); explanation generated from real values ("higher image resolution (120,000 vs 10,000 pixels)")
- Indistinguishable files (exact duplicates) â†’ `null` recommendation + "insufficient local metadata" explanation; unsupported categories â†’ generic signals only
- Strictly read-only: never calls `deleteItems`/trash/rename/move, never mutates `DuplicateGroup`, never alters Keep/Delete decisions (`RECOMMENDED` â‰  `KEEP`)

Validation:
- Tests: 312 passed (20 files) â€” 297 + 15 new
- Lint 0/0 | TypeScript 0 errors | Build Success
- check-build-ui 19/19 PASS | check-documentation 30/30 PASS
- Runtime (`dev:desktop` + CDP): UI "Duplicate Analysis" panel for exact duplicates (insufficient evidence + NO DECISION, no auto-delete); positive recommendation verified via analyzerâ†’provider bridge and direct panel mount ("Recommendation â€” user decision required: dup-a.png", reason with real pixel counts, criteria, confidence "not applicable â€” deterministic"); 0 warnings/errors

Untouched: duplicateEngine, all backend services, FilesPage duplicate detection, comparison renderers, Keep/Delete, IPC contracts.

---

## 2026-08-13 â€” Local File Analysis (IMPLEMENTATION 10.3)

**Category:** Local Intelligence â€” File Analysis
**Status:** Implemented + runtime verified

Added a dedicated, read-only Local File Analysis layer that extracts deterministic,
structured, local signals from files â€” the single evidence source future
intelligence providers consume.

New files:
- `src/app/fileAnalysis/types.ts` â€” `FileAnalysisRequest/Result/Signals`, per-category sub-signals (`FileMetadataSignals`, `ImageAnalysisSignals`, `TextAnalysisSignals`, `VideoAnalysisSignals`, `PdfAnalysisSignals`), error classes, `FileAnalysisDataSource`
- `src/app/fileAnalysis/engine.ts` â€” `FileAnalyzer` (`analyzeFile`/`analyzeFiles`) + pure helpers (`classifyFile`, `computeImageSignals`, `computeTextSignals`, `computeVideoSignals`, `computePdfSignals`, `orientationFromDimensions`)
- `src/app/fileAnalysis/index.ts` â€” exports + `createDefaultAnalyzer()` (wired to `getFileMetadata`/`readTextFile`)
- `src/app/fileAnalysis/fileAnalysis.test.ts` â€” 28 unit tests

Architecture:
- `File â†’ FileAnalysis â†’ FileAnalysisResult (signals) â†’ LocalIntelligenceService â†’ Provider â†’ AnalysisResult`
- General signals (name/extension/fileType/size/dates/kind/isRegularFile), image signals (dimensions/pixelCount/megapixels/aspectRatio/orientation/format/colourSpace/bitDepth/hasAlpha/EXIF/gpsAvailable), text signals (line/char/byte counts, empty, trailing newline, line-length stats, blank lines), video/PDF signals (`null` for unavailable duration/codec/pageCount â€” never fabricated)
- `FileAnalyzer` is injected with a `FileAnalysisDataSource`; reuses existing IPC; cooperative `AbortSignal` cancellation; sequential bounded multi-file analysis with partial-failure preservation; controlled `ok:false` for missing files/directories

Boundaries (documented): File Analysis â‰  Local Intelligence (signals vs reasoning). Read-only; no deletion authority. No cloud/network/model runtime. The deterministic provider can consume analysis signals (tested via a bridge).

Validation:
- Tests: 297 passed (19 files) â€” 269 + 28 new
- Lint 0/0 | TypeScript 0 errors | Build Success
- check-build-ui 19/19 PASS | check-documentation 30/30 PASS
- Runtime (`dev:desktop` + CDP): `createDefaultAnalyzer().analyzeFiles(...)` over image/txt/json/pdf/mp4 fixtures returned correct deterministic signals (pixelCount, orientation, text line/char counts, null video/pdf metadata with warnings); 0 warnings/errors

Untouched: BUILD ARCHIVE, all backend services, FilesPage, comparison renderers, Keep/Delete, IPC contracts, LocalIntelligenceService/provider (not redesigned).

---

## 2026-08-13 â€” Local Intelligence Foundation (IMPLEMENTATION 10)

**Category:** Local Intelligence
**Status:** FOUNDATION IMPLEMENTED + runtime verified

Established the local/on-device intelligence foundation and provider abstraction.

New files:
- `src/app/localIntelligence/types.ts` â€” domain types + analysis contracts (`AnalysisType`, `AnalysisResult`, `FileProfile`, `AnalysisOutcome`, error classes)
- `src/app/localIntelligence/provider.ts` â€” `LocalIntelligenceProvider` interface
- `src/app/localIntelligence/deterministicProvider.ts` â€” deterministic `file-recommendation` provider (honestly labelled "not AI", `confidence: null`)
- `src/app/localIntelligence/registry.ts` â€” `ProviderRegistry` resolver
- `src/app/localIntelligence/service.ts` â€” `LocalIntelligenceService` facade (discovery, availability, analyze with cancellation + error mapping)
- `src/app/localIntelligence/index.ts` â€” public exports + `createDefaultService()`
- `src/app/localIntelligence/LocalIntelligencePanel.tsx` â€” minimal advisory UI
- `src/app/localIntelligence/localIntelligence.test.ts` â€” 14 unit tests

Modified:
- `src/app/components/ComparisonWorkspace.tsx` â€” mounts `LocalIntelligencePanel` as an advisory hint in the footer (only when metadata is ready and â‰¥2 files)

Architecture:
- `Application â†’ LocalIntelligenceService â†’ ProviderRegistry â†’ LocalIntelligenceProvider â†’ DeterministicLocalProvider (future: Ollama/ONNX)`
- Local-first, privacy-preserving, advisory-only; consumes existing `getFileMetadata` data (no filesystem access, no new IPC)
- File safety: never deletes/renames/moves/modifies files; Keep/Delete and `deleteItems()` (Recycle Bin) remain authoritative
- No cloud, no network, no telemetry, no model runtime installed (Ollama/ONNX deferred)

Validation:
- Tests: 269 passed (18 files) â€” 255 + 14 new
- Lint 0/0 | TypeScript 0 errors | Build Success
- check-build-ui 19/19 PASS | check-documentation 30/30 PASS
- Runtime (`dev:desktop` + CDP): Local Intelligence panel renders in comparison; deterministic provider recommends the higher-resolution image ("big.png") with honest "not AI" + "confidence: not applicable" labelling; Keep/Delete intact; 0 warnings/errors

Untouched: BUILD ARCHIVE, all backend services, FilesPage, Image/Text/Video/PDF comparison, Keep/Delete, IPC contracts.

---

## 2026-08-13 â€” PDF Comparison (IMPLEMENTATION 09.7)

**Category:** Comparison Workspace â€” PDF renderer
**Status:** Implemented + runtime verified

Added a PDF comparison renderer using Chromium's native PDF viewer.

New files:
- `src/app/components/PDFComparison.tsx` â€” two-pane PDF view (native `<iframe>` viewer, "Open in default application", metadata, N>2 A/B selector)
- `src/app/components/pdfComparison.test.ts` â€” 10 routing/detection unit tests

Modified:
- `src/app/components/comparisonMath.ts` â€” added `isPdfFile()` and `pdf` routing in `resolveComparisonType`
- `src/app/components/ComparisonWorkspace.tsx` â€” added `allPdf` routing (`<PDFComparison>`)
- `vite.config.ts` â€” added `frame-src 'self' media:` to dev + production CSP

Dependency decision:
- **pdf.js NOT added.** Chromium's built-in PDF viewer (PDFium) renders PDFs served by the existing `media://` streaming protocol (from 09.6) as `application/pdf`. No conversion backend, no new IPC (reused `shell.openPath` for the fallback).

Architecture:
- `FilesPage â†’ ComparisonWorkspace â†’ PDFComparison`; PDFs route by `.pdf` extension
- Native viewer via `<iframe src="media://â€¦">`; "Open in default application" (`shell.openPath`) always available
- Metadata (type/size/modified) reused from existing `getFileMetadata`; page count/author/title not available (not fabricated)
- Corrupt/encrypted PDFs are handled by the native viewer's own controlled error UI + open-in-app fallback
- Page-level canvas rendering (pdf.js) deferred â€” documented as FUTURE

Validation:
- Tests: 255 passed (17 files) â€” 245 + 10 new
- Lint 0/0 | TypeScript 0 errors | Build Success
- check-build-ui 19/19 PASS | check-documentation 30/30 PASS
- Runtime (`dev:desktop` + CDP): PDF routing, native iframe (`media://` â†’ 200 application/pdf), "Open in default application", "PDF document" metadata, Keep/Delete, N>2 selector; 0 warnings/errors, no CSP violation

Untouched: BUILD ARCHIVE, duplicateEngine, metadataProvider, thumbnailProvider, fileOperations, fileSystem, FilesPage, Image/Text/Video comparison, Keep/Delete.

---

## 2026-08-12 â€” Video Comparison (IMPLEMENTATION 09.6)

**Category:** Comparison Workspace â€” Video renderer
**Status:** Implemented + runtime verified

Added a side-by-side video comparison renderer using native `<video>`.

New files:
- `src/app/components/videoComparisonMath.ts` â€” pure helpers (`formatMediaTime`, `normalizeDuration`, `clampMediaTime`, `syncTargetTime`, `isChromiumRenderableVideo`, `mediaSourceUrl`)
- `src/app/components/VideoComparison.tsx` â€” two-pane native `<video>` view with play/pause, timeline, duration, mute, Sync Playback, Sync Seek, Reset, A/B selector for N>2
- `src/app/components/videoComparisonMath.test.ts` â€” 19 unit tests

Modified:
- `electron/main.cjs` â€” registered a privileged `media://` streaming protocol (`protocol.handle` + `net.fetch`) so the sandboxed renderer can play local media without `file://` or whole-file buffering
- `vite.config.ts` â€” added `media-src 'self' media:` to dev + production CSP
- `src/app/components/ComparisonWorkspace.tsx` â€” added `allVideo` routing (video files â†’ `<VideoComparison>`)

Architecture:
- Native Chromium `<video>`; no FFmpeg, no conversion backend, no new IPC (renderer builds `media://<encodeURIComponent(path)>` directly)
- Sync Playback/Seek use a timestamp guard (feedback-loop safe); different durations clamped via `syncTargetTime()`
- Unsupported containers (.mov/.avi/.mkv/.wmv) â†’ controlled fallback with thumbnail; `.ogg` remains classified "audio" (not routed)
- Only two panes mounted (N>2 via selector); mute independent per pane; Reset preserves sync toggles

Validation:
- Tests: 245 passed (16 files) â€” 226 + 19 new
- Lint 0/0 | TypeScript 0 errors | Build Success
- check-build-ui 19/19 PASS | check-documentation 30/30 PASS
- Runtime (`dev:desktop` + CDP): video routing, Sync Playback/Seek/Reset toolbar, Keep/Delete, unsupported `.mov` fallback, N>2 selector, controlled error state for unplayable content; 0 warnings/errors, no CSP violation (media:// allowed). Real playback not exercised (no ffmpeg to generate test media) â€” sync/clamp logic covered by unit tests.

Untouched: BUILD ARCHIVE, all backend services, FilesPage, ImageComparison, TextComparison, Keep/Delete.

---

## 2026-08-12 â€” Text Comparison (IMPLEMENTATION 09.3)

**Category:** Comparison Workspace â€” Text renderer
**Status:** Implemented + runtime verified

Added a dedicated side-by-side text/code comparison renderer.

New files:
- `src/app/components/textComparisonDiff.ts` â€” pure line-oriented LCS diff engine (`computeDiff`, `splitLines`, `normalizeLineEndings`; prefix/suffix trimming + DP LCS + large-file fallback)
- `src/app/components/TextComparison.tsx` â€” side-by-side text view (line numbers, `+`/`-`/`~` indicators + colour, sync scrolling, horizontal scrolling, summary, identical/empty/error states, primary A/B selector for N>2)
- `src/app/components/textComparisonDiff.test.ts` â€” 21 unit tests

Modified:
- `src/app/components/comparisonMath.ts` â€” added `TEXT_EXTS`, `isTextFile()`, extended `resolveComparisonType(fileType, extension)` to route text formats to "text"
- `src/app/components/ComparisonWorkspace.tsx` â€” added `allText` routing; text files dispatch to `<TextComparison files={remainingFiles} />`

Reused:
- `window.archiveMaster.readTextFile()` (`files:readText`, 512 KB bound) â€” no new IPC
- Keep/Delete decision state remains owned by the workspace (not duplicated in TextComparison)

Behaviour:
- Line-oriented diff (not semantic/AST); added/removed/changed classified by pairing adjacent removed+added runs
- Read-only CRLFâ†’LF normalization (source files never modified)
- Deterministic; binary document formats (.pdf/.doc/.docx/.xls/.xlsx/.ppt/.pptx/.odt) excluded from text routing by extension whitelist
- Large files (beyond LCS DP threshold) use a degraded remove-then-add fallback to stay usable

Validation:
- Tests: 226 passed (15 files) â€” 205 + 21 new
- Lint 0/0 | TypeScript 0 errors | Build Success
- check-build-ui 19/19 PASS | check-documentation 30/30 PASS
- Runtime (`dev:desktop` + CDP): text diff (changed line + summary "3 â†” 4 lines Â· 1 additions Â· 1 changes"), identical ("Files are identical"), empty file (no crash), wide lines (horizontal scroll), sync scroll (`[600,600]`); image comparison + BUILD ARCHIVE + Keep/Delete regressions all pass; 0 warnings/errors

Untouched: BUILD ARCHIVE, all backend services, comparison IPC, FilesPage, ImageComparison.

---

## 2026-08-12 â€” Keep / Delete Workflow (IMPLEMENTATION 09.4)

**Category:** Comparison Workspace â€” Decision workflow
**Status:** Implemented + runtime verified

Added the Keep/Delete decision workflow inside ComparisonWorkspace, using the existing Recycle Bin mechanism.

New files:
- `src/app/components/comparisonDecisions.ts` â€” pure decision logic (`Decision`, `initialDecisions`, `setDecision`, `countDeleteMarked`, `shouldAttemptDelete`, `markedForDeletion`, `removePaths`, `summarizeDeletion`)
- `src/app/components/DecisionControls.tsx` â€” per-file Keep/Delete toggle UI + state text
- `src/app/components/comparisonDecisions.test.ts` â€” 17 unit tests

Modified:
- `src/app/components/ComparisonWorkspace.tsx` â€” decision state (`undecided | keep | delete`), decision panel (per-file cards + summary), "Delete Marked Files" button, confirmation dialog (Radix `Dialog`), deletion execution via `deleteItems()` with pre-deletion revalidation, partial-failure reporting, post-deletion state removal, "No files remain" state, optional `onDeleted` callback
- `src/app/components/ImageComparison.tsx` â€” added optional `recommendedPath` prop (path-based RECOMMENDED, robust after deletion)
- `src/app/components/FilesPage.tsx` â€” added `onDeleted` handler (refresh entries/search/selection after deletion, toast)

Safety guarantees:
- No automatic deletion (recommended/duplicate/similar/unselected files are never auto-deleted)
- `recommendedIdx`/RECOMMENDED is advisory only â€” never auto-converted to keep
- Explicit marking + confirmation dialog before `deleteItems()`
- Directories cannot be marked for deletion
- Missing/inaccessible files revalidated before deletion and reported on failure
- Recycle Bin is the only deletion mechanism (no permanent delete, no new IPC)

Validation:
- Tests: 205 passed (14 files) â€” 188 + 17 new
- Lint 0/0 | TypeScript 0 errors | Build Success
- check-build-ui 19/19 PASS | check-documentation 30/30 PASS
- Runtime (`dev:desktop` + CDP): duplicate group â†’ compare â†’ mark DELETE â†’ "1 marked for deletion" â†’ confirmation (cancel preserves, confirm deletes) â†’ file moved to Recycle Bin, remaining file accessible; 0 warnings/errors

Untouched: BUILD ARCHIVE, duplicateEngine, all backend services, comparison IPC.

---

## 2026-08-12 â€” FilesPage Integration (IMPLEMENTATION 09.5)

**Category:** Comparison Workspace â€” Integration
**Status:** Implemented + runtime verified

Integrated the Comparison Workspace into the FilesPage workflow.

Changes (single file: `src/app/components/FilesPage.tsx`):
- Imported `ComparisonWorkspace` and rendered it as a JSX overlay (`<ComparisonWorkspace />`)
- Added `comparisonOpen` / `comparisonFiles` / `comparisonGroup` state (FilesPage owns only open state + which files + optional group; the workspace owns all comparison UI state)
- Added `fileTypeFromExt()` + `groupFileToEntry()` helpers to convert `DuplicateGroup.files` into `FileSystemEntry`
- Compare entry points:
  - Command bar **Compare** button (enabled with 2+ selected files)
  - Context menu **Compare** item (2+ files) â€” all existing items preserved
  - Per-duplicate-group **Compare** button (reuses the group's actual files + `DuplicateGroup` context)
- Comparison is read-only (no Keep/Delete in this milestone)
- Close returns to FilesPage preserving navigation + selection

Validation:
- Tests: 188 passed (13 files) â€” unchanged
- Lint 0/0 | TypeScript 0 errors | Build Success
- check-build-ui 19/19 PASS | check-documentation 30/30 PASS
- Runtime (`dev:desktop` + CDP): Files â†’ navigate â†’ Find Dups â†’ group Compare â†’ workspace (ImageComparison, both images loaded) â†’ close; selection Compare via command bar; context menu Compare item present; 0 React/DOM/ref/CSP warnings, 0 errors

Untouched: BUILD ARCHIVE, all backend services, ComparisonWorkspace/ImageComparison internals.

---

## 2026-08-12 â€” Image Comparison (IMPLEMENTATION 09.2)

**Category:** Comparison Workspace
**Status:** Implemented + runtime verified

Implemented the Image Comparison layer of the Comparison Workspace architecture.

Changes:
- `src/app/components/ImageComparison.tsx` â€” side-by-side full-resolution image view
- `src/app/components/comparisonMath.ts` â€” pure zoom/pan/fit/sync math (unit-tested)
- `src/app/components/comparisonShared.tsx` â€” shared `ViewState`/`ComparisonFile` types + `fileTypeIcon`
- `src/app/components/imageComparison.test.ts` â€” 37 unit tests
- `src/app/components/ComparisonWorkspace.tsx` â€” dispatches image files to `ImageComparison` (all-files-are-images check), preserves generic fallback for other types
- `src/types/electron.d.ts` â€” `MetadataResult.image` extended with `space`, `depth`, `hasAlpha`

Capabilities:
- Zoom presets 25/50/75/100/150/200/300/400% + mouse-wheel, bounded (no NaN/0/âˆž)
- Pan via drag, clamped to overflow bounds, correct cursor + text-selection prevention
- Sync Zoom + Sync Pan toggles (N-image aware)
- Fit to Screen (aspect-preserving, ResizeObserver) / Actual Size (100%) / Reset
- Full-resolution loading on demand via existing `getFileDataUrl()` IPC (no `file://`)
- Metadata + EXIF (dims, format, colour space, depth, alpha, orientation, camera, lens, ISO, exposure, aperture, focal, flash, GPS availability â€” no coordinates)
- Duplicate info: Exact/Similar, similarity %, file count, savings, RECOMMENDED (`recommendedIdx`)
- Primary A/B selector for N > 2 images
- Controlled error/loading/unsupported (HEIC/HEIF/TIFF) states

Validation:
- Tests: 188 passed (13 files) â€” 151 baseline + 37 new
- Lint 0/0 | TypeScript 0 errors | Build Success
- check-build-ui 19/19 PASS | check-documentation 30/30 PASS
- Runtime (`dev:desktop` + CDP): mount, both images load (400Ã—300 / 300Ã—400), zoom/fit/100%/reset, wheel zoom, drag pan, sync toggle all verified; 0 React/DOM/ref/CSP warnings, 0 errors

Untouched: BUILD ARCHIVE, FilesPage, all backend services, comparison IPC.

---

## 2026-08-12 â€” Runtime Warning & Security Hardening (IMPLEMENTATION 09.1-R1)

**Category:** Security / UI Hardening
**Status:** Implemented + runtime verified

Eliminated three Electron DevTools warnings after manual runtime validation.

| Warning | Root cause | Fix |
|--------|------------|-----|
| `<button>` cannot appear as descendant of `<button>` | `Radio`/`Checkbox` rendered `<button>` nested inside parent `<button>` cards in settings | Converted to decorative `<span aria-hidden>` indicators (card button retains interaction + keyboard) |
| Function components cannot be given refs | `DialogOverlay` was plain function; Radix Presence/SlotClone attaches ref | Converted to `React.forwardRef` |
| No CSP set (Electron security warning) | No `Content-Security-Policy` anywhere | Added per-mode CSP `<meta>` injection in `vite.config.ts` (`cspPlugin`) |

CSP policy:
- **Dev:** `script-src 'self' 'unsafe-inline'` (Vite React refresh), `connect-src ws://localhost:5173`, no unsafe-eval
- **Production:** strict â€” `script-src 'self'`, no inline scripts, no unsafe-eval
- Both allow Google Fonts (`fonts.googleapis.com`, `fonts.gstatic.com`) required by `src/styles/fonts.css`

Validation:
- Lint 0/0 | TypeScript 0 errors | Build Success | Tests 151 passed (12 files)
- check-build-ui 19/19 PASS | check-documentation 30/30 PASS
- Runtime: `dev:desktop` starts, dialogs mount, 0 React/DOM/ref/CSP warnings captured

Files changed:
- `src/app/App.tsx` (Radio/Checkbox â†’ span, removed redundant onClick)
- `src/app/components/ui/dialog.tsx` (DialogOverlay â†’ forwardRef)
- `vite.config.ts` (CSP injection plugin)

Untouched: main.cjs, preload.cjs, electron.d.ts, all backend services, FilesPage, ComparisonWorkspace.

---

## 2026-08-11 â€” Documentation Foundation Harden

**Category:** Documentation / Project Memory  
**Status:** Implemented

Established the canonical documentation system for ArchiveMaster to prevent future
regressions and ensure development continuity.

Created:
- `docs/opencode/PROJECT_MEMORY.md` â€” high-level project truth, architecture, invariants
- `docs/opencode/SYSTEM_INDEX.md` â€” subsystem-to-file authoritative map
- `docs/opencode/CURRENT_STATE.md` â€” live application status snapshot
- `docs/opencode/DEVELOPMENT_RULES.md` â€” 20 mandatory development rules
- `docs/opencode/CHANGELOG.md` â€” feature/architecture timeline
- `docs/opencode/FILES_ARCHITECTURE.md` â€” current Files module architecture
- `scripts/check-documentation.cjs` â€” automated documentation validator (30 checks)

Updated:
- `docs/BUILD_UI_ARCHITECTURE.md` â€” fixed stale `setBuildModalOpen` ref, added Pause/Save/Resume invariants
- `docs/opencode/release-and-versioning.md` â€” updated to current version 2.0.0, added release rules
- `docs/opencode/README.md` â€” reordered to prioritize canonical docs
- `docs/opencode/SYSTEM_INDEX.md` â€” added FILES_ARCHITECTURE and documentation validator references
- `package.json` â€” added `npm run check:documentation` script

Classified all existing docs as CANONICAL, CURRENT, HISTORICAL, STALE, or REVIEW.

---

## 2026-08-11 â€” Pause / Save / Resume UI Restored

**Category:** BUILD ARCHIVE â€” Renderer  
**Status:** Implemented, compile-time verified, runtime pending

Restored Pause, Save, and Resume functionality to the BUILD ARCHIVE Current Operation UI.
Backend was already complete â€” renderer functions and buttons were reconnected.

Changes:
- Restored `buildPaused` value read (`const [buildPaused, setBuildPaused]`)
- Added `pauseBuild()` function â†’ calls `window.archiveMaster.pauseBuild()`
- Added `resumeBuild()` function â†’ calls `window.archiveMaster.resumeBuild()`
- Added `saveBuildProgress()` function â†’ calls `window.archiveMaster.saveBuildProgress()`
- Added Pause/Save/Cancel buttons in Current Operation (running state)
- Added Resume/Save/Cancel buttons in Current Operation (paused state)
- Added paused indicator bar (amber)
- Updated `scripts/check-build-ui.cjs`: 11 â†’ 19 invariant checks

Validation:
- Lint: 0 errors, 0 warnings
- TypeScript: 0 errors
- Build: Success (1690 modules)
- Tests: 139 passed (11 files)
- check-build-ui: 19/19 PASS
- Runtime: Pending manual test

Files changed:
- `src/app/App.tsx` (renderer only)
- `scripts/check-build-ui.cjs`

Backend NOT modified:
- `electron/main.cjs`
- `electron/buildState.cjs`
- `electron/buildIdentity.cjs`
- `electron/preload.cjs`

FilesPage NOT modified:
- `src/app/components/FilesPage.tsx`

---

## 2026-08-10/11 â€” Files 06.1-R2 Restored

**Category:** FILES  
**Status:** Implemented, compile-time verified, runtime pending

Replaced old inline scan-based FilesPage table with a full project-centric file browser
component with Windows Explorer-level UX.

Features implemented:
- Project discovery home page with project cards
- Permanent sidebar (Projects, Quick Access, Drives)
- Navigation bar (Back, Forward, Up, Refresh)
- Address breadcrumb bar
- Search bar (real filesystem search via IPC)
- Command bar (New Folder, Copy, Cut, Paste, Rename, Delete)
- 5 view modes (Large/Medium/Small Icons, List, Details)
- Thumbnails via `getThumbnail()` IPC
- Right-click context menu
- Keyboard shortcuts (Delete, Ctrl+C/X/V/A, F2, Backspace, F5, Escape)
- Details Pane with metadata and EXIF
- Find Duplicates button with progress and grouped results
- Clipboard state (Copy/Cut/Paste)
- Sortable columns in Details view

Created: `src/app/components/FilesPage.tsx` (1076 lines)

---

## 2026-08-10 â€” BUILD UI Regression Recovery

**Category:** BUILD ARCHIVE  
**Status:** Complete

Recovered from regression where App.tsx was restored from git, losing FIX 13 changes.

Restored:
- Expected Result section removed
- Building Archive popup/modal removed
- `currentStepIdx` init fixed to -1
- Step bar guard: `currentStepIdx >= 0 && i < currentStepIdx`
- `suggestProjectName()` confirmed module-level
- `<FilesPage />` confirmed JSX rendering
- No hardcoded `dark` class on root div

Created:
- `docs/BUILD_UI_ARCHITECTURE.md` â€” invariant documentation
- `scripts/check-build-ui.cjs` â€” automated invariant checker (11 checks)

---

## Pre-2026-08-10 â€” Prior Milestones (Approximate Order)

These milestones predate formal documentation:

1. **Schema v2** â€” Multi-source folders, duplicate settings, migration from v1
2. **Scan Engine** â€” Multi-path recursive scan with SHA-256/perceptual hashing, paginated results
3. **Plan Engine** â€” Multi-disc allocation with capacity constraints and safety margins
4. **Build Engine** â€” Atomic file copy with SHA-256 verification, catalog generation, labels PDF
5. **Build State** â€” `.archive-state.json` atomic persistence with auto-save (every 3s)
6. **Build Identity** â€” Source + plan fingerprint validation for safe resume
7. **Resume** â€” Auto-resume from persisted state, skip already-copied files
8. **Pause** â€” `waitIfPaused()` blocking copy loop, `build:pause`/`build:resume` handlers
9. **Thumbnail Provider** â€” Sharp-based generation with disk cache
10. **Metadata Provider** â€” File metadata, image dimensions, EXIF extraction
11. **Duplicate Engine** â€” Perceptual hash + SHA-256 exact detection with progress
12. **Project Discovery** â€” Structural marker-based discovery of ArchiveMaster projects
13. **File Operations** â€” Copy, move, rename, delete (Recycle Bin), create folder
14. **FIX 13** â€” Remove Expected Result section from BUILD UI
15. **FIX 13.2** â€” Remove Building Archive popup, consolidate to Current Operation


## 2026-08-11 â€” Comparison Workspace Architecture Defined

**Category:** Architecture / Design
**Status:** ARCHITECTURE DEFINED / NOT IMPLEMENTED

Completed architecture and design phase for the future Comparison Workspace.
No code was modified â€” architecture documentation only.

Created:
- `docs/opencode/COMPARISON_ARCHITECTURE.md` â€” 22-section architecture spec

Key decisions:
- Standalone `ComparisonWorkspace.tsx` component (same pattern as FilesPage)
- Reuses existing duplicateEngine, metadataProvider, thumbnailProvider, fileOperations
- 2 new IPC methods: `files:readText`, `files:dataUrl`
- Type-aware comparison: image (CSS zoom/pan), video (sync playback), PDF (pdf.js FUTURE), text (LCS diff), generic (metadata + external open)
- N-file support from start (not limited to 2)
- Delete decisions reuse existing Recycle Bin
- Local intelligence extension points defined
- No new npm dependencies for foundation phase

## 2026-08-11 â€” Comparison Workspace Foundation (IMPLEMENTATION 09.1)

**Category:** Comparison Workspace
**Status:** Foundation implemented

Implemented the Comparison Workspace foundation:

Changes:
- Added `files:readText` IPC handler (main.cjs) â€” bounded text file read (512 KB max, `MAX_COMPARISON_TEXT_BYTES`)
- Added `files:dataUrl` IPC handler (main.cjs) â€” file-to-data-URL with MIME detection
- Added `readTextFile()` and `getFileDataUrl()` preload methods
- Added TypeScript type contracts in electron.d.ts
- Created `ComparisonWorkspace.tsx` â€” standalone React component (~280 lines)
- Created `GenericComparison` â€” metadata table + thumbnail preview per file
- Supports 2, 3, N files with adaptive grid layout
- Full state machine: loading, ready, unavailable, error per file
- Reuses existing metadataProvider and thumbnailProvider
- Added 12 tests in `electron/__tests__/comparisonIpc.test.cjs`

Not implemented (future):
- Image zoom/pan, video comparison, text diff, PDF comparison
- Keep/Delete workflow, FilesPage integration button

Validation:
- Lint: 0 errors | TypeScript: 0 errors | Build: Success
- Tests: 151 passed (12 files) | check-build-ui: 19/19 PASS | check-documentation: 30/30 PASS


