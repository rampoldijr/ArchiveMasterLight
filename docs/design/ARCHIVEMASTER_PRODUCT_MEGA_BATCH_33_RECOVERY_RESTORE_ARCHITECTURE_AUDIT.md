# PRODUCT MEGA BATCH 33 — DUPLICATE CLEANUP RECOVERY & RESTORE — ARCHITECTURE AUDIT — v1.0

**Document:** ARCHIVEMASTER_PRODUCT_MEGA_BATCH_33_RECOVERY_RESTORE_ARCHITECTURE_AUDIT.md
**Date:** 2026-08-30
**Type:** PHASE 0 — AUDIT ONLY. NO PRODUCT CODE CHANGES WERE MADE IN THIS BATCH.
**Baseline:** v2.3.0 / b496f13 / 14.10-R1 · Windows · Electron real (Electron 33.2.1, Node v24.18.0)

---

## 1. Baseline

| Field | Value |
|---|---|
| Product | ArchiveMaster |
| Version | 2.3.0 |
| Commit | `b496f13` (tag v2.3.0, 14.10-R1) |
| Platform / runtime | Windows / Electron real (33.2.1) |
| Node | v24.18.0 |
| Prior batches | MB25 engine hardening · MB26 Find Duplicates · MB27 hash cache/concurrency · MB28 reporting · MB29 Comparison Workspace · MB30 cleanup preview · MB31 safe execution · MB32 persistent history |

## 2. Documentation read

`CURRENT_STATE.md`, `CHANGELOG.md`, `BASELINE_14.10-R1.md`, `DESIGN_SYSTEM_v1.0`, MB25–MB32 design docs, `docs/audit/ARCHIVEMASTER_DUPLICATE_ANALYSIS_AUDIT.md`, `settingsContract.regression.test.cjs` (security contract), `package.json`.

## 3. Files investigated

`electron/duplicateCleanup.cjs`, `electron/cleanupHistory.cjs`, `electron/fileOperations.cjs`, `electron/duplicateEngine.cjs`, `electron/main.cjs`, `electron/preload.cjs`, `electron/fileMetadata.cjs`, `electron/nativeThumbnail.cjs`, `src/types/electron.d.ts`, `src/app/components/FindDuplicatesPage.tsx`, `src/app/components/cleanupPreview.ts`, `scripts/e2e/suite-m31-execution.cjs`, `scripts/e2e/suite-m32-history.cjs`, `package.json`.

## 4. Existing Recycle Bin architecture

**Every trash operation in ArchiveMaster uses Electron `shell.trashItem(path)`.** Confirmed call sites:

- `electron/fileOperations.cjs:32` → `deleteItems()` (used by MB31 `duplicateCleanup.executeCleanup` as the default `deletes`, and by the `files:delete` IPC handler at `main.cjs:1904`).
- `electron/main.cjs:938` → catalog HTTP server `/api/delete`.
- `electron/main.cjs:2787` → `catalog:delete` IPC.

**Facts confirmed by the official Electron docs** (`shell.trashItem`, Electron 33): it "moves a path to the OS-specific trash location (Recycle Bin on Windows)" and **returns `Promise<void>`** — it resolves on completion or rejects on error, and **returns nothing else**.

Consequences (all confirmed by repository trace):
- ArchiveMaster receives **no Recycle Bin identifier**, **no `$R`/`$I` file name**, **no deleted-item location**, and **no deletion timestamp** from the trash operation.
- The **original path is retained** by ArchiveMaster only because the history is written from the *request* (the engine already knew `candidate.path`), not from the OS.
- The Recycle Bin item cannot be uniquely identified from the `shell.trashItem` result alone.
- Windows stores enough metadata itself to associate an item with the original path — but only inside the OS Recycle Bin (`$I` files), not in anything ArchiveMaster currently reads (see §5).
- Behaviour for files vs directories: `shell.trashItem` handles both; the `$I`/`$R` mechanism is the same (the `$R` entry for a directory is a directory with a `desktop.ini` marker). ArchiveMaster's cleanup only ever moves **files** (the engine revalidates `stat().isFile()`), so Restore only needs the file case.
- Windows version differences: the modern `$I` format (Vista+) is stable and identical on Windows 7/8/10/11; the old pre-Vista `INFO2` format does not apply to any supported target. (Observed variance: some `$I` files begin with a `FF FE` BOM-like junk prefix before the header — a parser must tolerate it.)

## 5. Existing Recycle Bin metadata capability

**None exists in ArchiveMaster.** A repository-wide search for `$Recycle.Bin`, `$I`, `$R`, `SHQueryRecycleBin`, `IRecycleBin`, `FO_UNDELETE`, `Clear-RecycleBin`, and the Shell COM Recycle Bin namespace returned **zero matches** in product code. There is no code that reads Recycle Bin metadata, original paths, deletion timestamps, SID folders, `desktop.ini`, or `$I`/`$R` files.

The only Windows-specific subprocess precedent is `execFile('powershell.exe', …)` in `fileMetadata.cjs` (birth-time preservation) and `nativeThumbnail.cjs` (WIC thumbnails) — relevant as an established pattern, but nothing Recycle-Bin related.

The Windows Recycle Bin internals relevant to a future Restore (confirmed against documented sources):

- Each logical volume has its own Recycle Bin at `<Drive>:\$Recycle.Bin\<UserSID>\` (NTFS; the deleted file's data is not physically moved — a hardlink with the `$R` name is created in the bin and the original name is removed).
- Each deleted item has a **metadata file `$I<random>`** and the **payload entry `$R<random>`** with the same stem.
- `$I` binary format (Vista+; little-endian): header QWORD (value 2 on modern Windows; 1 = older Vista format without a length field), file size QWORD, deletion time QWORD (FILETIME, 100 ns ticks since 1601, **UTC**), path-length DWORD, then the **original path in UTF-16LE, null-terminated**.
- **Restore is possible without any third-party code**: the canonical (Explorer-equivalent) algorithm is to create a hardlink of the `$R` payload at the original path with the original name (same volume ⇒ valid on NTFS), then delete the `$R` and `$I` entries. This can be implemented in **pure Node** (`fs.link` + `fs.unlink`) with no native addon and no new dependency.

## 6. Existing Cleanup History architecture (MB32)

- Store: versioned JSON `cleanup-history.json` in userData, owned by main, atomic writes, corruption-tolerant, capped at 100 entries.
- Entry schema: `{ id, schemaVersion, timestamp, status, classificationPolicy:'exact', totalCandidates, movedCount, blockedCount, failedCount, recoverableBytes, groups[], auditRecords[] }`.
- `groups[]`: `{ groupId, classification, keeper{path,name,size,sha256}, candidates[{path,name,size,sha256,result,reason}] }`.
- `auditRecords[]`: engine per-file records `{ timestamp, operation:'MOVE_TO_RECYCLE_BIN', classification, keeper, candidate, originalPath, size, sha256, result:'MOVED'|'BLOCKED'|'FAILED', reason }` — **`originalPath` is present only on `MOVED` records** (blocked/failed records are not restorable anyway).
- IPC: `cleanup:history:list` / `cleanup:history:get` / `cleanup:history:clear` (main-owned; IDs validated; renderer gets structured objects only).

### Available recovery metadata table

| Field | Purpose | Available? | Reliable for Restore? | Limitations |
|---|---|---|---|---|
| `id` | operation identity | YES | Yes (referential) | Not a Recycle Bin identifier |
| `schemaVersion` | schema safety | YES | n/a | |
| `timestamp` | **operation** time (when execution ran) | YES | Approximate only | NOT the OS deletion FILETIME; differs from `$I` deletion time by the wall time of the `trashItem` call (ms), but not captured as FILETIME |
| `status` | completed/partial/blocked/… | YES | Gates restorability | Only `MOVED` candidates restorable |
| `classificationPolicy` | 'exact' | YES | n/a | Only exact ever executes |
| `movedCount/blockedCount/failedCount/recoverableBytes` | summary | YES | Display only | |
| `groups[].keeper` | preserved file identity | YES | Yes (safety) | Keeper must NEVER be a restore target |
| `groups[].candidates[].path` | original full path | YES | **Yes — primary match key** | Full path is unique in the common case; ambiguous when the same path was trashed multiple times |
| `candidates[].name` | filename | YES | Auxiliary | Collides across directories / repeated deletes |
| `candidates[].size` | bytes | YES | Yes — match key | `$I` stores size; useful to disambiguate |
| `candidates[].sha256` | content hash (exact groups) | YES | **Yes — verification key** | Only available for exact groups (all MB31-executed groups are exact) |
| `auditRecords[].result` | MOVED/BLOCKED/FAILED | YES | Gates restorability | Only `result === 'MOVED'` |
| `auditRecords[].originalPath` | original path | YES (MOVED) | Same as candidate path | |
| **`roots` (analysed folders)** | path-safety re-validation target | **NO** | Missing | Needed to re-assert the restore target is inside the original analysed scope |
| **deletion FILETIME** (`$I`) | disambiguate repeated deletes | **NO** | Missing | Windows stores it; ArchiveMaster does not capture it |
| **`$R` / `$I` file name + Recycle Bin item path** | unique item identity | **NO** | Missing | This is what uniquely ties history → OS item |
| **drive + SID** of the Recycle Bin | locate `$Recycle.Bin` | **NO (derivable)** | Derivable from candidate path drive + `whoami /user` | |

## 7. Is originalPath + filename + size + SHA-256 + timestamp enough?

**In the common case, yes; in the general case, no.**

- Match plan against the OS Recycle Bin: enumerate `$I` files on the candidate's drive, parse original path + size + deletion FILETIME; match on `originalPath` (case-insensitive) + `size`; then **verify content** by hashing the `$R` payload and comparing to the stored `sha256` (reusing the engine's `hashFileStream`). That is reliable when exactly one `$I` matches.
- **Not enough when** the same original path was trashed more than once (MB33 §17 scenario J): multiple `$I` entries share the original path, and the history `timestamp` is *operation* time, not the OS *deletion* FILETIME. Matching by size can still collide (same-size repeated deletes). The missing disambiguator is the **deletion FILETIME captured from the OS at delete time** (or the `$R`/`$I` names captured at delete time).

**Additional information that would make identification robust (to be added in a future implementation batch):** the `$I` deletion FILETIME (or `$R`/`$I` file names) captured when MB31 performs the trash, and the analysed `roots`. See §21/§23.

## 8. Conflict scenarios

| # | Scenario | Classification | Why |
|---|---|---|---|
| A | Original path does not exist | **SAFE** | This is the expected state for a trashed file; restoring recreates it (parent exists). |
| B | Original parent directory no longer exists | **SAFE with policy** (recreate parents) or **REQUIRES USER DECISION** | Windows Explorer recreates the folder chain on restore. Policy choice: recreating is the standard, but must be explicit/announced (never silent). |
| C | A different file now occupies originalPath | **BLOCKED** (never overwrite) | Overwriting would destroy user data; not acceptable. Could be **REQUIRES USER DECISION** if a non-destructive alternative (restore-as-renamed copy) is offered. |
| D | Same name exists but different SHA-256 | **BLOCKED / REQUIRES USER DECISION** | Content differs ⇒ not a duplicate; overwrite would lose the current file. Verify with the stored `sha256`. |
| E | Same name and identical SHA-256 exists | **ALREADY_RESTORED** (SAFE no-op) | The file is effectively already back; verify by hash, record, do nothing. |
| F | Recycle Bin item no longer exists | **NOT RECOVERABLE** | Nothing to restore; record failure with reason. |
| G | Recycle Bin was emptied | **NOT RECOVERABLE** | `$I`/`$R` gone; cannot restore. |
| H | User manually restored outside ArchiveMaster | **ALREADY_RESTORED** (if hash matches) / **BLOCKED** (if hash differs) | Detect by checking originalPath exists + SHA-256 match against history. |
| I | File moved somewhere else after cleanup | **REQUIRES USER DECISION** | The Recycle Bin item may still exist and restore-to-original is the standard, but user intent is unclear; present the original path and confirm. |
| J | Multiple cleanup operations contain the same original filename (same full path) | **REQUIRES USER DECISION** (today) / **SAFE** (after deletion-FILETIME/`$R` capture) | Without a delete-time identifier the `$I` candidates are ambiguous; with captured FILETIME each history entry maps to exactly one item. |
| K | Multiple files with identical names in different directories | **SAFE** | The full original path (stored per candidate) disambiguates. |

## 9. Keeper safety

The history represents keeper and candidates per group (`groups[].keeper` vs `groups[].candidates[]`), plus per-file `auditRecords[].keeper`/`candidate`. Safeguards a future Restore must enforce:

- Only candidates with `result === 'MOVED'` and `operation === 'MOVE_TO_RECYCLE_BIN'` are restorable.
- A history candidate whose `path` equals its group's `keeper.path` is **data corruption** → BLOCKED (never restore a keeper path).
- The keeper is never a restore source or target; restore cannot accidentally re-create a keeper over a candidate or vice-versa because each record is self-consistent (candidate path ≠ keeper path invariant is already enforced by the engine at cleanup time).
- UI must visually separate "restore candidates" from "keeper" (as MB32 details already do) so a restore action only ever applies to candidate rows.

## 10. SHA-256 verification strategy

Reuse the existing engine — **no new hashing implementation**:

- `duplicateEngine.hashFileStream(filePath, isCancelled)` is exported and streaming (memory-safe). `duplicateCleanup.cjs` already reuses it for stale-detection.
- Pre-restore: hash the `$R` payload (or, after a candidate-by-candidate resolve, the resolved bin file) and compare to `history candidate.sha256` before restoring → prevents restoring the wrong item.
- Post-restore: hash the file at the restored path and compare to the same `sha256` → **VERIFY_FAILED** if mismatch.
- Note: `sha256` is stored for exact groups (all executed groups), so post-restore verification is available for every restorable record.

## 11. Filesystem security strategy

- A future Restore target is always the **historical original path** (stored by ArchiveMaster at cleanup time) — never an arbitrary renderer-supplied path.
- Reuse existing validators where possible:
  - `duplicateCleanup.insideAllowedRoot(path, roots)` (normalize + case-insensitive prefix) — but `roots` are **not currently persisted** in the history entry; a future batch should persist them so the restore target can be re-asserted inside the analysed scope.
  - `catalogSecurity.safeResolve` / `isProtectedCatalogPath` exist but are catalog-specific; do not generalise them.
- Required validation at restore time (to be implemented, not present today): target is an absolute normalized path; parent chain exists or recreation is policy-approved; **junction/symlink/reparse-point re-check on the parent chain** (a now-junctioned parent could redirect the write outside the analysed roots); destination conflicts handled per §8 C/D; drive/SID scoping of the Recycle Bin enumeration to the candidate's volume.

## 12. IPC security strategy

A future Restore must follow the existing layered pattern:

```
renderer ──preload──▶ main ──▶ recovery service (main-owned) ──▶ Windows Recycle Bin
```

- Renderer passes only `{ entryId, candidatePath }` (or `entryId` + candidate index) — never a free-form destination.
- main validates: entryId exists in history; candidatePath belongs to that entry; candidate `result === 'MOVED'`; keeper-path guard; target inside persisted roots; then delegates to the recovery service.
- The renderer must never receive Recycle Bin read/write privileges; the recovery service is a main-process module. No new privileged surface (no shell-open of the bin, no PowerShell that accepts arbitrary paths).

## 13. Failure / state model

Per-candidate states actually necessary:

`NOT_AVAILABLE` (bin empty / item gone / wrong drive) → `AVAILABLE` (resolved) → `BLOCKED` (guard) / `CONFLICT` (target occupied with different content) → `RESTORING` → `RESTORED` | `FAILED` | `VERIFY_FAILED`, plus `ALREADY_RESTORED` (hash matches at target). Aggregate an operation from per-file states; there is no meaningful global atomic state (each candidate is restored independently, like MB31's per-file model).

## 14. Partial restore model

A cleanup with N candidates can end as `r restored / b blocked / u unavailable`. Never report "Restore complete" unless every candidate reached `RESTORED`. Recommended honest statuses (mirroring MB31's vocabulary): `completed` (all restored), `partial` (some restored, some not), `blocked` (none restored; all blocked), `failed` (none restored; errors), `cancelled`. Per-file reasons carried through. This is exactly the pattern MB31/MB32 already established.

## 15. History integration model

**Original Cleanup Operation + Recovery Events (append-only).** The MB32 cleanup entry must never be rewritten destructively. Recommended model:

- Keep the cleanup entry byte-for-byte as the audit of the move.
- Record separate **recovery events** referencing `{ cleanupId, candidatePath, status, restoredPath, timestamp, sha256verified }`, stored alongside (same versioned store or a sibling `recovery-` record set), preserving the full audit trail. This keeps "who/what/when" of the restore distinct from the cleanup, and survives Clear History of cleanup records if desired (or is cleared with them by explicit policy).

## 16. Undo vs Restore terminology

Recommendation: **"Restore"** for the action (e.g., "Restore from Recycle Bin") and **"Recovery"** for the records/history ("Recovery History").

- "Undo" overpromises: an OS-managed Recycle Bin does not guarantee a perfect single-step reversal (bin may be emptied, item manually moved, etc.).
- "Recover"/"Recovery" already collides with build-resume wording in the product ("Recover State", `restoredErrors`, "restore" of build timestamps) — using "Restore" for Recycle Bin files and "Recovery" for the event records keeps the two domains distinct.
- The Windows Recycle Bin is the actual recovery mechanism; the UI language should say so explicitly (already partially present in MB32's "Recovery is available through the Windows Recycle Bin").

## 17. Multiple operations / duplicates

Scenario: Operations 001/002/003 each trashed `C:\Photos\a.jpg`. Windows keeps three `$I`/`$R` pairs (same original path, different deletion FILETIMEs, possibly different sizes). **Today's history cannot distinguish them** — it stores operation time, not deletion FILETIME, and no `$R`/`$I` name. Matching would be ambiguous → **REQUIRES USER DECISION** (show the candidates and let the user pick), or prefer the newest `$I` by operation order. A delete-time capture (§19C/D, §23) removes the ambiguity entirely by persisting the exact `$R`/`$I` identity.

## 18. Windows-specific dependencies

Restore can be implemented with **Electron + pure Node `fs`** — **no native addon, no new npm dependency**:

- Enumerate `<Drive>:\$Recycle.Bin\<SID>` and parse `$I` metadata in pure Node (small binary reads; format documented in §5).
- Obtain the current user's SID via the **existing PowerShell subprocess precedent** (`execFile('powershell.exe', …, 'whoami /user')` — same pattern as `fileMetadata.cjs`), or by filtering `$Recycle.Bin` subfolders to the user's SID; alternatively enumerate all SID folders and match by original path (read access is typically restricted to the owner — filter accordingly).
- Restore via `fs.link($R, originalPath)` + `fs.unlink($R)` + `fs.unlink($I)` (hardlink semantics on the same NTFS volume = the canonical Explorer restore; no data copy, atomic), falling back to copy-then-delete if hardlinks are unavailable. **Verification must not be skipped.**
- A native Windows Shell API layer (e.g., `IRecycleBin::Restore`, `SHFileOperation FO_UNDELETE`) is **not required** and would force a native addon, which the project's security contract forbids (no `.node` binaries; see `settingsContract.regression.test.cjs`). It may be referenced as a possible future alternative but is not the recommended path.

## 19. Alternative architecture comparison

| Approach | Safety | Reliability | Persistence | Complexity | Windows compatibility | Risk of wrong-file restore |
|---|---|---|---|---|---|---|
| A. Restore using only `originalPath` | LOW | LOW | n/a | Very low | Universal | HIGH (no OS verification; ambiguous repeats) |
| B. Post-hoc search of `$I` metadata (match originalPath + size + FILETIME, verify SHA-256) | MEDIUM-HIGH | MEDIUM-HIGH | n/a (reads OS) | Medium | Vista+ (all modern) | MEDIUM (ambiguous only for repeated same-path deletes) |
| C. Capture unique Recycle Bin identifier at delete time (`$R`/`$I` name + FILETIME) | HIGH | HIGH | Requires extending MB31 delete + MB32 history | Medium | Vista+ | LOW |
| D. ArchiveMaster-owned recovery index (per-candidate `$R`/`$I` + FILETIME persisted at delete) | HIGH | HIGH | Highest (own metadata) | Medium | Vista+ | LOW |
| E. **Hybrid (recommended)**: B for pre-existing records + C/D for new records | HIGH | HIGH | Yes | Medium | Vista+ | LOW |

## 20. Recommended architecture

1. **New `electron/recycleBin.cjs`** (Windows-specific, pure Node, main-owned, testable with injected root): enumerate current-user Recycle Bin items (`$I` parser → `{ iPath, rPath, originalPath, size, deletedAt }`), resolve a candidate (`originalPath` + `size` + FILETIME proximity), restore an item (`fs.link`/copy → unlink `$R`/`$I`), all read/verify helpers.
2. **New `electron/recoveryService.cjs`** (main-owned): orchestrates validate → resolve → pre-verify (SHA-256 of `$R`) → restore → post-verify (SHA-256 of target) → per-file honest statuses (MB31 vocabulary) → append-only **recovery events**.
3. **Future MB34-style changes (deferred, NOT in this batch):**
   - `duplicateCleanup.cjs`: after `shell.trashItem` returns, capture the newly created `$I` (enumerate the bin for an item whose original path == candidate and deletion time ≈ now; or move to a manual `$R`/`$I` create) and return `recycleBin: { iPath, rPath, deletedAt }` in the per-file result.
   - `cleanupHistory.cjs` `buildEntry`: persist `recycleBin` per moved candidate + the analysed `roots`.
   - New IPC `cleanup:recovery:list` / `cleanup:recovery:restore` + preload + types.
   - FindDuplicatesPage "Restore" actions over the MB32 history details (read-only until confirmed; explicit confirmation; "Restore from Recycle Bin").
4. Validation boundaries: everything in main; renderer passes only entry/candidate references; keeper-path and root assertions; SHA-256 pre/post verification always.

## 21. Risks

- **Repeated same-path deletes** are ambiguous without delete-time capture (mitigation: hybrid B+C/D; always require user decision when >1 `$I` matches).
- `$I` format variance (Vista "header 1" without length field; `FF FE` junk prefix; rare corrupt size fields) — parser must be defensive and mark parse failures NOT_RECOVERABLE rather than guessing.
- Permission boundaries on `$Recycle.Bin` (other users' SIDs unreadable) — scope to current user.
- Junction/reparse-point parent chains at restore time could redirect writes — re-verify parents before writing.
- `shell.trashItem` may silently pick a different drive-level bin (e.g., files on an unsupported volume) — resolve by enumerating the correct drive's bin.
- Never auto-overwrite; never restore a keeper path; never report success without post-restore SHA-256.

## 22. Required future code changes (implementation batch — deferred)

- `electron/recycleBin.cjs` (new), `electron/recoveryService.cjs` (new).
- `duplicateCleanup.cjs` — add `recycleBin: { iPath, rPath, deletedAt }` capture to MOVED results (minimal, additive; engine behaviour preserved).
- `cleanupHistory.cjs` — persist `recycleBin` + `roots`; add recovery-event store (append-only, separate from the immutable cleanup entry).
- `main.cjs`/`preload.cjs`/`electron.d.ts` — `cleanup:recovery:*` IPC.
- `FindDuplicatesPage.tsx` — Restore controls + Recovery History (Design System).

## 23. Required tests

- Unit: `$I` parser (Vista header-2, header-1 legacy, `FF FE` prefix, truncated, corrupt size), resolver (single/repeated/absent item, wrong drive, wrong size), restore (hardlink path, copy fallback), pre/post SHA-256 verification, state machine (all states), conflict scenarios (§8), keeper guard, partial-restore aggregation.
- E2E (real Windows Electron + real Recycle Bin): full flow cleanup → history → restore → verify → recovery event; repeated-path ambiguity → user decision; empty bin → NOT_RECOVERABLE; overwrite protection; persistence across restart; Geral 909→909.

## 24. Definition of Done (future implementation)

CURRENT_STATE/CHANGELOG/MB docs read · recycleBin + recoveryService implemented · delete-time capture + history persistence (additive, MB31/32 intact) · recovery IPC + UI · unit tests PASS · real-Electron E2E PASS (incl. restart) · Recycle Bin verified · Geral 909→909 · regressions (MB25–32) PASS · docs updated · honest classification.

## 25. Explicit statement

**NO PRODUCT CODE WAS MODIFIED IN THIS BATCH.** This batch performed only read-only investigation, documentation reading, repository searches, and documentation writing. No tests, fixtures, application code, user dataset, or Recycle Bin contents were altered. The classification below is based on repository evidence plus documented Windows/Electron behaviour; no claim of runtime behaviour was made without evidence.

## 26. Final classification

**B — ARCHITECTURE READY WITH REQUIRED CHANGES.** Restore is technically feasible with **Electron + pure Node `fs`** (no native addon, no new dependency) by parsing the OS `$I`/`$R` Recycle Bin metadata and restoring via the canonical hardlink algorithm. The existing MB31/MB32 layers preserve the original path, size and SHA-256 for every moved file — enough to restore and verify in the common case. However, **two metadata additions are required in a future implementation batch** to make Restore safe and unambiguous: (1) capture and persist, at delete time, the Recycle Bin item identity (`$R`/`$I` names and/or the `$I` deletion FILETIME), and (2) persist the analysed `roots` in the history entry for path-safety re-validation. Repeated same-path deletions and junction/reparse-point parents are the principal correctness risks and must be handled explicitly (user decision / pre-write parent checks), never silently.