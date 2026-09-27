# ARCHIVEMASTER — DESIGN SPECIFICATION

## `SYS1.00 — SYSTEM SETTINGS FOUNDATION, UX MODERNIZATION & DIAGNOSTICS`

> **Status:** `CERTIFIED`
> **Milestone:** `SYS1.00`
> **Subsystem:** System Settings / Configuration / Themes / Localization / Diagnostics
> **Baseline:** ArchiveMaster `FD2.08` Certified Baseline

---

# 1. EXECUTIVE SUMMARY

The `SYS1.00` milestone delivers a comprehensive overhaul and architectural hardening of the ArchiveMaster system settings, interface configuration, theme tokens, multi-language localization, and runtime diagnostics.

Key accomplishments:
1. **Localization & Translation (`SYS1.01`)**:
   - Complete dictionary support for English (`en`), Portuguese (`pt`), Spanish (`es`), German (`de`), and French (`fr`).
   - Dynamic language switching without restart.
   - Robust fallback mechanism to English for any missing translation keys.
2. **Theme & Visual Accessibility (`SYS1.02`)**:
   - Soft, accessible Light Theme palette (`#F8FAFC` slate-50 background, `#FFFFFF` cards, `#0F172A` text, `#E2E8F0` borders) complying with WCAG contrast guidelines.
   - Automatic System OS theme tracking via `window.matchMedia('(prefers-color-scheme: dark)')` with real-time change listener.
   - Semantic token consistency across `theme.css` and `tokens.css`.
3. **Project Databases UX (`SYS1.03`)**:
   - Bounded container layout (`max-h-[360px] overflow-y-auto`) preventing infinite vertical growth.
   - Real-time search/filter for registered database names and paths.
   - Modernized database cards with status indicator badges, schema version, byte size, and non-destructive removal.
4. **Advanced Settings Rationalization (`SYS1.04`)**:
   - Clear categorized groupings: Storage & File Handling, Performance & Threads, Security & Integrity.
   - Authoritative, locked SHA-256 cryptographic duplicate verification badge.
   - Zero placebo or non-functional controls.
5. **Diagnostics & Structured Logging (`SYS1.05`)**:
   - Dedicated `electron/loggingService.cjs` rotating file log engine (`application.log`, max 2MB size cap, 5 backup generations).
   - Dedicated `error.log` mirror for instant forensic failure analysis.
   - Configurable log levels (`DEBUG`, `INFO`, `WARN`, `ERROR`).
   - Non-blocking failure isolation (logging disk errors never crash application operations).
   - Automated sensitive token and user home directory path redaction.
   - Diagnostics IPC surface: `getSummary`, `setLogLevel`, `openLogsFolder`, `clearLogs`, `exportDiagnostics`.
   - Live diagnostics status metrics and recent log feed in the Settings UI.

---

# 2. ARCHITECTURAL INVARIANTS PRESERVED

| Subsystem | Certified Invariant | Status |
| :--- | :--- | :--- |
| **Exact Duplicates** | 100% SHA-256 bitwise authoritative verification | **PRESERVED** |
| **Visual Duplicates** | `exact_visual`, `near`, `possible` blocked from automated deletion | **PRESERVED** |
| **MB50 Core Engine** | Archive build, plan, and disc distribution logic frozen | **PRESERVED** |
| **Reference Dataset** | Dataset `Geral` remains 100% read-only & intact (`2,845,997,942` bytes) | **PRESERVED** |
| **Settings Contract** | All security isolation flags and contract strings intact | **PRESERVED** |

---

# 3. VERIFICATION & CERTIFICATION SUMMARY

- **Vitest Suite**: 124 test files passed (1,880 tests, 0 failures).
- **TypeScript**: `tsc --noEmit` passed with 0 errors.
- **ESLint**: `npx eslint .` passed with 0 errors.
- **Vite Web Build**: `npm run build:web` built cleanly in 2.25s.
- **Dedicated E2E Suite**: `scripts/e2e/suite-sys1-00-settings.cjs` executed and certified.
