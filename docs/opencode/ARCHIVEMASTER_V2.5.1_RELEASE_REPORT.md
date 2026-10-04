# ARCHIVEMASTER — v2.5.1 PATCH RELEASE REPORT

**Directive:** `AM-V2.5.1-FIRST-RUN-ISOLATION-PATCH-001`  
**Repository:** `C:\ronaldo-dev\ArchiveMaster`  
**Branch:** `main`  
**Previous Release:** `v2.5.0` (`cb7fdf3123996b45923425345baf0bd18c1d3692`)  
**New Release:** `v2.5.1`  
**Patch Commit Message:** `Fix v2.5.1 — Isolate Development and Production User Data`  
**Timestamp:** 2026-10-04T02:23:00+01:00  

---

## 1. RELEASE EXECUTIVE SUMMARY

ArchiveMaster v2.5.1 is an official patch release that establishes complete runtime and storage isolation between development sessions and packaged production installations.

### Release Invariants:
1. **v2.5.0 Release Immutability**:
   - The historical `v2.5.0` commit (`cb7fdf3123996b45923425345baf0bd18c1d3692`) and annotated tag `v2.5.0` remain 100% immutable and unchanged.
2. **First-Run Clean State Guarantee**:
   - A clean installation of ArchiveMaster on a new machine starts with zero projects, zero scan records, empty histories, and clean default settings.
3. **Upgrade Non-Destructive Preservation**:
   - An upgrade installation or relaunch of an existing production setup preserves all existing user projects (`project-registry.json`), build history (`build-history.json`), scan history (`scan-history.json`), settings, and index caches intact without any automatic startup deletion.
4. **Development State Containment**:
   - Development desktop runs (`npm run dev:desktop`, `electron .`) write exclusively to `%APPDATA%\ArchiveMaster-Dev`.

---

## 2. ROOT CAUSE & ARCHITECTURAL RESOLUTION

### 2.1 The Case-Insensitive Filesystem Collision
On Windows, Electron resolves `app.getPath('userData')` based on application metadata:
- **Development Runtime (`!app.isPackaged`)**: Defaulted to `%APPDATA%\archivemaster` (from `package.json` `"name": "archivemaster"`).
- **Packaged Production Runtime (`app.isPackaged`)**: Defaulted to `%APPDATA%\ArchiveMaster` (from `electron-builder` `productName: "ArchiveMaster"`).

Because NTFS is case-insensitive, both paths resolved to `C:\Users\<user>\AppData\Roaming\ArchiveMaster`. Development test runs, mock scans, and sample projects populated the production directory on developer machines.

### 2.2 The Isolation Architecture
In `electron/main.cjs`, runtime path isolation is configured at the earliest stage before any subsystem or store initializes:

```javascript
if (app && typeof app.getPath === 'function' && typeof app.setPath === 'function') {
  if (process.env.ARCHIVEMASTER_USER_DATA) {
    try {
      app.setPath('userData', process.env.ARCHIVEMASTER_USER_DATA);
    } catch {}
  } else if (!app.isPackaged) {
    try {
      const devUserData = path.join(app.getPath('appData'), 'ArchiveMaster-Dev');
      app.setPath('userData', devUserData);
    } catch {}
  }
}
```

### 2.3 Runtime Path Resolution Summary

| Mode | `app.isPackaged` | Physical `userData` Path |
| :--- | :--- | :--- |
| **Packaged Production** | `true` | `%APPDATA%\ArchiveMaster` |
| **Development** | `false` | `%APPDATA%\ArchiveMaster-Dev` |
| **Test / CI Override** | any | `process.env.ARCHIVEMASTER_USER_DATA` |

---

## 3. EXACT CHANGED FILES IN v2.5.1 PATCH

1. `electron/main.cjs` — Configured early `userData` isolation (`ArchiveMaster-Dev` in dev vs `ArchiveMaster` in production) and added `ARCHIVEMASTER_BUILD_HISTORY_PATH` override support.
2. `electron/archiveIndex.cjs` — Hardened `getIndexCacheDir` to query `app.getPath('userData')` and `ARCHIVEMASTER_USER_DATA` safely, and exported `getIndexCacheDir`.
3. `electron/duplicateEngine.cjs` — Hardened visual signature and perceptual hash caches to respect `ARCHIVEMASTER_USER_DATA` and isolated `userData`.
4. `electron/thumbnailProvider.cjs` — Hardened thumbnail disk cache directory to respect `ARCHIVEMASTER_USER_DATA` and isolated `userData`.
5. `electron/__tests__/userDataIsolation.test.cjs` — Added dedicated regression test suite for development isolation, clean first-run, and upgrade preservation.
6. `package.json` — Bumped version from `2.5.0` to `2.5.1`.
7. `src/app/App.tsx` — Updated fallback version reference to `2.5.1`.
8. `docs/opencode/CHANGELOG.md` — Added v2.5.1 patch release entry.
9. `docs/opencode/ARCHIVEMASTER_RELEASE_FIRST_RUN_USERDATA_AUDIT_REPORT.md` — Detailed audit findings report.
10. `docs/opencode/ARCHIVEMASTER_V2.5.1_RELEASE_REPORT.md` — Official v2.5.1 patch release documentation.

---

## 4. QUALITY GATES & VERIFICATION RESULTS

| Verification Gate | Command | Result | Details |
| :--- | :--- | :--- | :--- |
| **Targeted Isolation Test** | `npx vitest run electron/__tests__/userDataIsolation.test.cjs` | **PASS** | 3 / 3 tests passed |
| **Full Vitest Suite** | `npx vitest run` | **PASS** | 177 / 177 test files passed, 2,376 / 2,376 tests passed, 0 failures |
| **TypeScript Typecheck** | `npm run typecheck` | **PASS** | `tsc --noEmit` exited with code 0 |
| **Production Build** | `npm run build` | **PASS** | `vite build` completed in 2.57s |
| **Documentation Check** | `node scripts/check-documentation.cjs` | **PASS** | All canonical docs validated |
| **Git Diff Check** | `git diff --check` | **PASS** | Clean diff with zero whitespace/line errors |

---

## 5. RELEASE STATE & IMMUTABILITY CONFIRMATION

- **v2.5.0 Release Commit**: `cb7fdf3123996b45923425345baf0bd18c1d3692` (Preserved intact)
- **v2.5.0 Tag**: Points to `cb7fdf3123996b45923425345baf0bd18c1d3692`
- **v2.5.1 Tag**: Points to the new v2.5.1 patch commit
- **Remote Push Status**: No git push was performed (local release state certified).
