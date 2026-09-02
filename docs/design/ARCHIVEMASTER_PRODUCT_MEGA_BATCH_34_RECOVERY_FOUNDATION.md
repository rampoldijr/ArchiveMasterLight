# PRODUCT MEGA BATCH 34 — RECOVERY FOUNDATION — RECYCLE BIN IDENTITY & ROOT PERSISTENCE — v1.0

**Document:** ARCHIVEMASTER_PRODUCT_MEGA_BATCH_34_RECOVERY_FOUNDATION.md
**Date:** 2026-08-30
**Baseline:** v2.3.0 / b496f13 / 14.10-R1 · Windows · Electron real (Electron 33.2.1, Node v24.18.0)
**Immediate baseline:** MB32 persistent cleanup history; MB33 recovery/restore architecture audit (classification B — READY WITH REQUIRED CHANGES).
**Protected subsystems:** MB31 execution engine, MB32 history, MB25–30 duplicate analysis, Comparison Workspace, Catalog, Build — unchanged.

## 1. Objective
Prepare the existing MB31/MB32 cleanup pipeline with the two additive metadata pieces the MB33 audit identified as mandatory for a safe future Recovery/Restore:

1. **Recycle Bin item identity** captured at delete time (`$R` path, `$I` path, deletion FILETIME / deletedAt, volume, size).
2. **Analysed roots** persisted in the cleanup history entry.

No Restore UI, no Recovery History UI, no recovery execution, no restore IPC, no recovery service, no native addon, no new dependency.

## 2. Architecture
```
MB31 executeCleanup (after shell.trashItem)
        │  best-effort, never fails the move
        ▼
recycleBin.captureAfterTrash({ originalPath, size })
        │  enumerates <Drive>:\$Recycle.Bin\<SID> (whoami SID, injectable roots)
        ▼
resolveRecycleBinItem(...)  →  resolved | unresolved | not_available
        │
        ▼
MOVED result + audit record carry `recycleBin` metadata
        ▼
cleanupHistory.buildEntry persists `roots` + per-candidate `recycleBin`
```

## 3. recycleBin module (`electron/recycleBin.cjs`)
Pure Node/CommonJS, **main-process only**, no `require('electron')`, no `ipcRenderer`, no native addon, no npm dependency. All filesystem access is parameter-driven (`binRoots`) so unit tests run against synthetic `%TEMP%` bins.

Functions:
- `parseRecycleBinBuffer(buf)` / `parseRecycleBinMetadata(iPath)` — defensive `$I` parser.
- `listRecycleBinItems(binRoot)` — parseable `$I`/`$R` pairs in one bin root.
- `findRecycleBinItemForOriginalPath({ originalPath, binRoots })` — path matches (case-insensitive).
- `resolveRecycleBinItem({ originalPath, size, deletedAfterMs, binRoots, windowMs })` — conservative resolution.
- `getCurrentUserSid()` — `whoami.exe /user` (locale-independent SID regex), `ARCHIVEMASTER_CURRENT_USER_SID` override.
- `getRecycleBinRootsForVolume(volumeOrPath)`, `getCurrentUserRecycleBinRoots()` — root discovery.
- `captureAfterTrash({ originalPath, size, deletedAt, binRoots, windowMs })` — delete-time capture entry point.
- `msToFiletime` / `filetimeToMs` / `normalizeVolume` — helpers (exported for tests/forward use).

## 4. `$I` parser
Modern (Vista+) layout: header QWORD (2 = modern, 1 = early Vista without a length field), size QWORD, deletion time QWORD (FILETIME, 100ns since 1601-01-01 UTC), path length DWORD (UTF-16 code units incl. trailing null), original path UTF-16LE null-terminated. Defensive handling:
- `FF FE` BOM-like junk prefix before the header is tolerated.
- Truncated / corrupt / unsupported header → controlled `{ valid:false, reason:'truncated'|'invalid'|'unsupported'|'empty'|'unreadable' }`, never a crash.
- Header-1 legacy path is read to end, split on the first U+0000.

## 5. `$R` resolution & identity capture
Resolution rules (conservative, never guesses):
- No path match → `not_available` (reason).
- Size provided and no match on size → `unresolved` (size mismatch) — never resolves a wrong-size item.
- Matches but no `$R` payload → `unresolved` (payload missing).
- Exactly one usable match → `resolved` (iPath, rPath, deletedAt, volume, size).
- Several usable matches → disambiguate by deletion-time recency (`deletedAfterMs ± windowMs`, default 120 s) only when that yields exactly one item; otherwise → `unresolved` (ambiguous).

`captureAfterTrash` runs immediately after a successful `shell.trashItem`; `deletedAt` defaults to now. In `duplicateCleanup.cjs` capture is the 4th (injectable) parameter; the default performs no OS inspection (used by hermetic unit tests); `main.cjs` injects the real `recycleBin.captureAfterTrash`. A failed/unresolved capture **never** changes the MOVED outcome.

## 6. Roots persistence
`cleanupHistory.buildEntry` reads `request.roots` (the actual analysed folders sent by the Find Duplicates run) and persists them normalized (`path.normalize`). Roots are never reconstructed from candidate paths or the UI.

## 7. History compatibility
- New entries may carry `roots` and per-candidate `recycleBin`; both are optional.
- Old MB32 entries without them still load (`isValidEntry` is version-agnostic; structurally invalid entries still dropped; anomalous optional values on otherwise-valid entries are preserved, not a crash).
- 100-entry cap, atomic tmp+rename writes, corruption renaming, ordering and clear behaviour are unchanged.

## 8. Security
Renderer gains nothing: `recycleBin.cjs` has no electron/IPC surface; preload exposes no recycleBin/recovery API; main adds no recovery/restore IPC. No permanent delete, no empty Recycle Bin, no overwrite, no restore. All bin inspection happens in the main process.

## 9. Tests
- Unit `recycleBin.test.cjs` 21/21 (synthetic bins): modern + UTF-16LE + FF FE prefix + truncated + corrupt + unsupported-header parsing, legacy header-1, deletedAt extraction, exact resolve, missing `$I`/`$R`, size mismatch, repeated-path recency (resolve/unresolved), ambiguous → unresolved, same-name-different-dir, malformed `$I` skipped, normalizeVolume, renderer-access contract (no electron in recycleBin.cjs, no preload surface, no recovery IPC in main).
- Unit additions: `cleanupHistory` roots persist / roots absent / per-candidate recycleBin / audit recycleBin / old entries without roots / without recycleBin / malformed new fields safe; `duplicateCleanup` capture throws → MOVED+unresolved, capture resolved → MOVED+resolved, default capture → MOVED+not_available/unresolved.
- Vitest **889/59 PASS**.
- E2E `suite-m34-recovery-metadata.cjs` 17/17 (real Electron + real Recycle Bin): MOVED preserved, keeper + unrelated remain, candidates in Recycle Bin, history has `roots` (fixture path) + per-candidate `recycleBin` (**both resolved** to real `$I`/`$R`) + originalPath/size/SHA-256, audit carries recycleBin, unresolved never fabricates identifiers, no crash, Geral 909→909.

## 10. Regression
tsc 0 · Vitest 889/59 · vite build PASS · check-build-ui PASS · check-documentation PASS · `node -c` PASS. MB25–MB32 E2E suites all PASS.

## 11. Limitations
- Capture is best-effort: if the OS Recycle Bin is not enumerable (permissions, non-NTFS volume, whoami unavailable) the metadata is `unresolved`/`not_available` with a documented reason — the cleanup still succeeds.
- `$I` size is matched exactly; the rare cluster-rounded-size case yields `unresolved` (conservative) rather than a wrong match.
- Recency disambiguation uses a 120 s window; identical-path deletes within that window are reported `unresolved` (never guessed).

## 12. Next recommended batch (MB35 — Recovery Service)
`recycleBin.restoreItem` (hardlink/copy restore + `$R`/`$I` removal), `recoveryService.cjs` (validate → resolve → pre-verify SHA-256 → restore → post-verify → honest per-file statuses), append-only recovery events, `cleanup:recovery:*` IPC, and Restore/Recovery UI — built on the identity and roots this batch now persists.

## 13. Final statement
"This batch prepares recovery metadata only. It does not restore, delete permanently, or modify files beyond the existing MB31 Recycle Bin cleanup operation."

## 14. Classification
**A — FULLY VALIDATED** — the additive recovery-metadata foundation (defensive `$I`/`$R` parsing, conservative delete-time identity capture that never guesses and never breaks MOVED, roots persistence, full backward compatibility, no renderer/recovery surface) was implemented and physically verified on the real Windows Electron app; keepers preserved; Geral untouched; no regressions.