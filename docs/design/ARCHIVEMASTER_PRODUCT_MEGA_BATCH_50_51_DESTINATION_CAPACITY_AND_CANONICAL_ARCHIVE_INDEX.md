# PRODUCT MEGA BATCH 50+51 — DESTINATION CAPACITY MANAGEMENT & CANONICAL ARCHIVE INDEX — v1.0

**Document:** ARCHIVEMASTER_PRODUCT_MEGA_BATCH_50_51_DESTINATION_CAPACITY_AND_CANONICAL_ARCHIVE_INDEX.md
**Date:** 2026-09-02
**Baseline:** v2.3.0 / b496f13 / master · Windows · Electron 33.2.1 · Node v24.18.0. Immediate baseline: MB49-E. Provider: SiliconFlow.

## 1. Architecture
Two previously-planned batches implemented as ONE coherent increment: MB50 (destination capacity management) and MB51 (canonical `.archive` project index + media identity). Everything reuses the existing build pipeline, plan engine, SHA-256 authority, project-save lifecycle and design system. No second engine, registry, persistence layer or cancellation mechanism.

## 2. Capacity model (MB50)
- **Authority**: main process only. `electron/destinationCapacity.cjs` inspects real destination capacity via `fs.statfs` (`bavail * bsize` free, `blocks * bsize` total) and the destination is validated writable + inspectable BEFORE any copy.
- **Mandatory 5% reserve**: `safeUsableBytes = max(0, freeBytes − ceil(0.05 × totalBytes))`. The build never writes when it would consume the final 5%.
- **Conservative estimation**: `estimateProjectBytes` = plan data bytes + thumbnail estimate + root metadata overhead (8 MB) + per-disc metadata overhead (2 MB each: catalogs, thumbs dir, Disc_1 index copy, allocation slack).
- **Continuous guard (not a one-time check)**: the destination is re-inspected before EVERY disc; `writtenBytesThisDest + discCost ≤ safeUsableBytes` must hold or the build stops safely. The destination's live free space is used so external writes also shrink the budget.

## 3. 5% safety rule
`safeUsableBytes` is computed from the 5% reserve of TOTAL capacity, never `free − free×5%`. The reserve is enforced both at build start (a destination with `safeUsableBytes ≤ 0` is rejected) and in the per-disc loop. Unit tests verify discs stop before consuming the final 5%.

## 4. Disc_ continuation
- Disc numbering comes from the plan (`DISC_001…`) and never restarts. `discStartIndex` (number of discs already archived) is persisted in the canonical build state (`serializeBuildState`).
- On continuation, discs `< discStartIndex` are skipped (`continue`) — never re-written, never re-numbered, never overwritten.
- `writtenDiscCount` is tracked per run and persisted, so the next destination continues from the first unarchived disc.
- `reconcileArchive` receives `discStartIndex` and validates only the discs physically present on the current destination.

## 5. Multi-media support
- `build:start` accepts `continuationStatePath` pointing at the PRIOR destination's state file; `evaluateResume` allows an output-path change ONLY when the persisted state has `discStartIndex > 0` (explicit continuation) AND source/plan fingerprints + projectId still match.
- The canonical `.archive` copies live in the **project home** (first destination) and its Disc_1; continuation updates the same canonical copies regardless of which destination is being written.
- `fs:buildStateProbe` (read-only) lets the renderer detect a pending continuation after a capacity stop or app restart; `lastBuildOutputPath` is persisted in the project file so continuation survives restarts.
- A new destination that already contains this project's folder is refused (no overwrite).

## 6. Media identity (MB51)
`electron/mediaIdentity.cjs`:
- `inspectMedia(root)` → `mediaId = media-<sha256(device|fsType|root).slice(0,16)>` where `device` is the Windows volume serial number exposed by libuv (`stat.dev`) and `fsType` is the raw `statfs.type` constant. Identity is stable across drive-letter/path changes; when a stable device id is unavailable, `identityReliability: 'root-path-only'` is recorded.
- `fsTypeLabel` maps known constants (NTFS/exFAT) and otherwise reports `FS-0x…` (never fabricated).
- `probeVolumeLabel(root)` is best-effort CIM-based (Windows volume label), cached, timeout-bounded, never blocks/fails a build.
- The media record carries: mediaId, root, volumeLabel, fsType/fsTypeLabel, device, identityReliability, capacityBytes, discs, registeredAt.

## 7. Canonical .archive schema (MB51)
`electron/archiveIndex.cjs`, schema version 1. Structure:
- meta: `kind: 'ArchiveMaster Project Index'`, `schemaVersion: 1`, `indexVersion`, `indexHash` (deterministic SHA-256 over the canonical payload).
- `project`: projectId, projectName, projectBaseName, createdAt, updatedAt, **status** (`in-progress` / `complete`), lastStatePath.
- `discs`: number, label, destinationPath, mediaId, fileCount, totalBytes.
- `files`: sha256 (existing identity authority), name, ext, type, sizeBytes, sourcePath, sourceRelPath, discNumber, discLabel, archivedRelPath, destinationPath, mediaId, archivedAt, status `'archived'`.
- `media`: mediaId, root, volumeLabel, fsType/fsTypeLabel, device, identityReliability, capacityBytes, discs, registeredAt.
- `sync`: `{ disc1CopyOutOfSync, lastSyncAt, authority: 'project-root' }`.

Idempotency: `upsertDisc`/`upsertMedia`/`upsertFile` merge by key (`sha256::discLabel::archivedRelPath`); the index is deterministic — reopening, restarting, or changing drive letters never creates duplicate records.

## 8. Root + Disc_1 copies
- The same canonical body (identical `indexVersion` + `indexHash`) is written atomically (temp+rename) to BOTH the project root and Disc_1.
- `writeIndexCopies` reports `rootWritten`/`disc1Written`; if the Disc_1 copy cannot be updated, `sync.disc1CopyOutOfSync` is set and a warning is logged — the app never claims both are synchronized.
- Authority is the **project root** copy; Disc_1 copy is a self-describing duplicate so the media remains useful when separated from the main computer.

## 9. Offline index behaviour
- `loadIndex` validates the file; `lookupFile(index, sha256)` answers "where is this file?" from the index alone (project → Disc_ → media → relative path → location) WITHOUT the media connected.
- `mediaStatus(index, mediaId)` returns CONNECTED / NOT CONNECTED / UNKNOWN by probing the recorded root's current identity.
- The index clearly distinguishes **found in index** from **currently accessible** (each lookup returns `accessible` + `mediaStatus`; offline media shows NOT CONNECTED with the recorded volume label for "connect media X").
- Foundation IPC: `index:mediaStatus`, `index:lookupFile` (read-only). Global Search UI is MB53 and was NOT implemented.

## 10. Failure handling
- Unexpected destination loss/insufficiency → the per-disc guard stops before writing, persists state, emits `needs-new-destination`; no partial file (atomic copy already), no corrupt project, no false completion, completed files + index preserved.
- Never skips/overwrites files silently; files with copy/verify errors stay out of the index (status remains absent) and the reconcile/finalize reports them.

## 11. Continuation behaviour
- Resume reuses the existing `build:start` resume path (`copied` set, plan/state fingerprints) extended with `discStartIndex`, `continuationStatePath`, `indexRootPath`/`indexDisc1Path` and index-preservation (the canonical index is loaded and extended, never rebuilt from scratch).
- After continuation completes, the project status becomes `complete` and the index reflects all media/discs/files.

## 12. Save Project & Close (MB49-E follow-up, incorporated)
Now saves the project, stops the running build safely, then RESETS the workspace to a clean new-project state WITHOUT closing the application: scan/build/plan/selection/log state cleared, capacity + needs-new-destination state cleared, scroll to top, user stays inside ArchiveMaster ready for a new project. Reuses `newProject` reset; the project data remains saved.

## 13. Tests
- **Unit — Vitest 1225/67** (+29 new): destinationCapacity (inspection, 5% margin, fit, fromIndex continuation, estimation), archiveIndex (schema, idempotent upserts, root+Disc_1 copies with identical versions, disc1CopyOutOfSync, offline lookup, media status, project status), mediaIdentity (stable deterministic id, reliability, label probe), buildIdentity (multi-media continuation allowed only with `discStartIndex > 0`, source/plan changes still reject).
- **Physical Electron E2E `suite-m50.cjs` 25/25 PASS** (isolated %TEMP% fixtures, distinct-content files): capacity summary; multi-disc plan; real build driven to a safe capacity stop (`needs-new-destination`); index v1 in project root + Disc_1 with identical version/hash + media identity + `in-progress` status; offline `index:lookupFile` + `indexMediaStatus` CONNECTED; continuation on a second destination (skipping Disc_1, writing DISC_002, Disc numbering continuing); final index `complete` with 2 destinations/2 discs/60 files; banner cleared; Geral unchanged (918→918).
- `suite-m49e.cjs` (Save Project & Close reset) still green.

## 14. Physical validation
The real Electron application was run. The E2E-only capacity simulation (`ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES`, with `ARCHIVEMASTER_E2E_FULL_CAPACITY_PATHS` exemption for the continuation destination) drove the REAL build pipeline through the full flow: SCAN SOURCE → plan → Build → safe stop at the simulated limit → index creation → continuation on a second destination → completion. All write/guard/index logic is the production path.

## 15. Known limitations
- Both test destinations were on the same physical volume, so `mediaId` is shared (verified via distinct destinationPaths instead). True cross-volume testing requires physically separate drives in the user's audit.
- Scan results (`scanDatabases`) remain in-memory; completed-scan data still requires a fresh scan after restart (honest, from MB49-D).
- The `.archive` is the canonical build-produced index; the renderer's editable project state file remains the separate project configuration.
- `column resizing`, `global Search`, `database manager`, `multi-operation` are explicitly deferred (MB52–MB55).

## 16. Final status
**IMPLEMENTATION COMPLETE — AWAITING MANUAL USER AUDIT** — no MB52+, stop after this batch.