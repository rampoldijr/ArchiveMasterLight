# ArchiveMaster — SYS1.04 Security & Trust Boundary Hardening Certification

## Milestone Overview
- **Milestone ID**: `SYS1.04`
- **Milestone Name**: Security & Trust Boundary Hardening
- **Architecture Role**: Electron Trust Boundary Hardening, IPC Payload Sanitization, WebContents Security, Media Protocol Containment, Destructive Operation Authority.
- **Status**: Certified & Production Ready

---

## 1. Security Architecture & Threat Model

ArchiveMaster operates across three distinct security tiers:
1. **Untrusted Renderer Tier**:
   - React application executed in Chromium renderer process.
   - Zero access to Node.js APIs (`nodeIntegration: false`).
   - Context isolation strictly active (`contextIsolation: true`).
   - Sandboxing enabled (`sandbox: true`).
   - Intercepted window opening policy (all `window.open` popups denied).
   - Navigation boundary enforcement (strictly bounded to Vite dev origin in development or `file://.../dist/` in production).
   - Unsolicited permission denial (`setPermissionRequestHandler` unconditionally rejects all device/web permission requests).

2. **Controlled Preload Bridge**:
   - Explicit `contextBridge.exposeInMainWorld('archiveMaster', ...)` API surface.
   - Zero arbitrary IPC proxies (`ipcRenderer.send` / `ipcRenderer.invoke` are never exposed raw).
   - Only validated, typed function channels.

3. **Authoritative Main Process Tier**:
   - All filesystem mutations, file reading, child process spawning, hashing, and shell operations execute with server-side validation.
   - IPC inputs validated for type correctness, absolute paths, traversal indicators, and prototype pollution defenses.
   - Destructive operations (Recycle Bin duplicate deletion) execute exclusively under **FD2.08 Bitwise Exact** duplicate rules with main-process live SHA-256 verification and allowed-roots containment; visual duplicate deletion is hard blocked.
   - Media streaming protocol (`media://`) strictly validates absolute paths, regular file types, avoids executable/script extensions, and ensures safe file URLs.
   - Catalog HTTP servers bind exclusively to `127.0.0.1:0` with path traversal defense (`safeResolve`) and protected catalog artifact checks (`isProtectedCatalogPath`).

---

## 2. Implemented Security Controls

### A. Window & Session Hardening (`electron/main.cjs` & `electron/securityPolicy.cjs`)
- **Window Open Interception**:
  ```js
  win.webContents.setWindowOpenHandler((details) => {
    logWarn(`Blocked window.open request: ${details?.url}`);
    return securityPolicy.handleWindowOpen(details); // { action: 'deny' }
  });
  ```
- **Navigation Bounding**:
  ```js
  win.webContents.on('will-navigate', (event, navigationUrl) => {
    const appDistDir = path.join(__dirname, '../dist');
    const allowed = securityPolicy.isAllowedNavigation(navigationUrl, isDev, devServerUrl, appDistDir);
    if (!allowed) {
      event.preventDefault();
      logWarn(`Blocked unauthorized navigation attempt to: ${navigationUrl}`);
    }
  });
  ```
- **Permission Requests**:
  ```js
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    logWarn(`Denied permission request: ${permission}`);
    securityPolicy.handlePermissionRequest(webContents, permission, callback, details);
  });
  ```

### B. Media Protocol Validation (`media://`)
- Validates `media://` URL format and percent decoding.
- Rejects relative paths, null bytes, and control characters.
- Rejects non-existent paths and directory targets.
- Rejects blocked binary/script extensions (`.exe`, `.bat`, `.cmd`, `.dll`, `.sys`, `.ps1`, `.vbs`, `.sh`, etc.).
- Safely converts normalized absolute paths to file URLs for `net.fetch`.

### C. IPC & Input Sanitization
- `validateSafePath`: Rejects non-strings, control chars, relative paths when absolute required.
- `sanitizeIpcPayload`: Strips `__proto__`, `constructor`, and `prototype` keys from input payloads.

### D. Destructive Operation Safety (Preserved & Re-certified)
- `duplicateCleanup.validateCandidate`:
  - Enforces `status: 'BLOCKED'` for visual, near, possible, or unknown duplicate classifications.
  - Enforces `status: 'BLOCKED'` if candidate or keeper is outside `allowedRoots`.
  - Re-computes live streaming SHA-256 in main process for candidate and keeper; bitwise match required.
  - Deletion uses OS Recycle Bin (`shell.trashItem`), never unrecoverable permanent deletion.

---

## 3. Verification & Test Evidence

### A. Unit Tests (`electron/__tests__/securityTrustBoundary.test.cjs`)
- **28 tests covering 7 security domains**:
  1. Navigation Containment (dev & prod origins, foreign origins, dangerous schemes).
  2. Window Open & Permission Interception (popup denial, device permission denial).
  3. Media Protocol Validation (valid media, bad schemes, malformed percent encoding, traversal, control chars, blocked extensions, non-existent files, directories).
  4. IPC Validation & Prototype Pollution Defense (`validateSafePath`, `sanitizeIpcPayload`).
  5. Catalog Security & Path Containment (`safeResolve`, `isProtectedCatalogPath`).
  6. File Actions Shell Authority (`validateOpenTarget`).
  7. Destructive Operation Authority (visual duplicate block, keeper-less block, same-path block, outside root block, bitwise exact allow).

### B. E2E Test Suite (`scripts/e2e/suite-sys1-04-security-trust-boundary.cjs`)
- **8 comprehensive end-to-end security checks**:
  1. Preload isolation and window security config.
  2. Navigation origin containment in dev and prod modes.
  3. Media protocol traversal and executable rejection.
  4. IPC payload prototype pollution defense and safe path validation.
  5. Catalog HTTP server directory traversal resistance.
  6. Shell open target validation.
  7. Destructive operation safety policy enforcement.
  8. Reference test dataset (`Geral`) immutability confirmation.

### C. Full Repository Regression Gate
- **129 test files, 2,022 unit/regression tests**: 100% PASS.
- **5 E2E regression suites**: 100% PASS (SYS1.04, SYS1.03, SYS1.02, BH1.00, SYS1.01).
- **TypeScript & Web Build**: `tsc --noEmit` clean (0 errors), `npm run build:web` clean (0 errors).
- **Reference Dataset `Geral`**: Exactly **1,468 files**, **151 dirs**, **2,845,997,942 bytes** (100% pristine).
- **Git Commit Governance**: 0 unauthorized commits.
