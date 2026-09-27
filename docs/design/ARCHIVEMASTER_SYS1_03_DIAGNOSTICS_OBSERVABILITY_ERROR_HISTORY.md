# ARCHIVEMASTER — SYS1.03 SYSTEM DESIGN DOCUMENT
## Diagnostics, Observability & Error History

**Status**: Certified & Integrated  
**Milestone**: `SYS1.03`  
**Preceding Milestones**: `SYS1.00`, `SYS1.01`, `SYS1.02`, `BH1.00`, `MB50.01`–`MB50.20`, `FD1.00`–`FD2.08`  
**Date**: September 2026  

---

## 1. Executive Summary & Architectural Mission

Milestone `SYS1.03` elevates ArchiveMaster's system diagnostic infrastructure from basic text logging into an enterprise-grade, structured observability layer and queryable persistent error history store.

The implementation unifies all operational telemetry around:
1. **Canonical Diagnostic Pipeline**: Single source of truth for all telemetry in `electron/loggingService.cjs`, eliminating duplicate loggers and competing pipelines.
2. **Structured Metadata & Subsystems**: Every diagnostic event carries standard context (`timestamp`, `level`, `subsystem`, `operationId`, `errorCode`, `durationMs`, `details`).
3. **Persistent Error History Store**: Dedicated, bounded (default 100 entries), atomically persisted (`error-history.json`) store for critical errors, warnings, and unhandled exceptions with automatic deduplication within 60s windows.
4. **Zero-Crash Resilience & Auto-Quarantine**: Automatic detection and quarantining of corrupt error histories (`.corrupt-<timestamp>`) with zero process termination.
5. **Global Exception & Renderer Telemetry Capture**: Canonical handlers for `uncaughtException`, `unhandledRejection`, and renderer-side window errors via secure IPC (`diagnostics:reportRendererError`).
6. **Privacy-Preserving Sanitization**: Active scrubbing of Bearer tokens, API keys, passwords, credentials, and user home paths across logs, error records, and export bundles.
7. **Observability UI in Settings**: Dual-tab diagnostics interface (Live Logs & Error History) with real-time level and subsystem filtering, search, expandable error details, and one-click diagnostics bundle export.

---

## 2. Subsystem Taxonomy & Normalization

ArchiveMaster diagnostic events are categorized into standardized uppercase subsystem identifiers:

| Subsystem | Description & Scope |
|:---|:---|
| `CORE` | Main application lifecycle, bootstrap, system environment, memory metrics |
| `SCAN` | Directory scanning, EXIF/metadata extraction, classification, date resolution |
| `BUILD` | Multi-disc plan compilation, disk burning/staging, copy threads, resume tokens |
| `VERIFY` | SHA-256 integrity verification, checksum comparison, post-build checks |
| `LIFECYCLE` | State transitions (`INITIALIZING` -> `READY` -> `SHUTTING_DOWN`), shutdown hooks |
| `PERSISTENCE` | Atomic file writes, state stores, quarantine handling, disk sync operations |
| `FILESYSTEM` | Low-level IO, folder creation, disk space queries, destination inspect |
| `SERVER` | Local HTML catalog server, static asset streaming, HTTP routes |
| `IPC` | Inter-process communication validation, channel dispatch, argument clamping |
| `SECURITY` | Authority locks (SHA-256), permission barriers, token scrubbing |
| `DUPLICATE_FINDER` | Exact duplicate and visual similarity analysis, thumbnail cache |
| `UI` | Frontend UI interactions, state sync, modals, notifications |
| `RENDERER` | Unhandled renderer exceptions, React error boundaries, UI crashes |
| `RECOVERY` | Session recovery, interrupted build reconciliation, backup restores |
| `APPLICATION` | General high-level application events |

---

## 3. Persistent Error History (`electron/errorHistory.cjs`)

### Schema Specification (Version 1)
```json
{
  "schemaVersion": 1,
  "updatedAt": "2026-09-10T13:30:00.000Z",
  "entries": [
    {
      "id": "err_1725975000000_a1b2c3",
      "errorId": "err_1725975000000_a1b2c3",
      "timestamp": "2026-09-10T13:30:00.000Z",
      "lastSeen": "2026-09-10T13:30:45.000Z",
      "severity": "error",
      "subsystem": "BUILD",
      "message": "Destination drive disconnected",
      "errorCode": "ERR_DEST_DISCONNECTED",
      "operationId": "op-build-102",
      "details": { "driveLetter": "E:" },
      "stack": "Error: Destination drive disconnected\n    at buildEngine.cjs:42",
      "occurrences": 2
    }
  ]
}
```

### Key Capabilities
- **Bounded Retention**: Fixed maximum capacity (default 100 records) prevents disk bloat.
- **Deduplication**: High-frequency repeated errors within a 60-second window update `occurrences` and `lastSeen` without polluting the history table.
- **Atomic Persistence**: Uses `writeJsonAtomicSync` (tmp file + atomic rename) ensuring corruption-free disk writes.
- **Auto-Quarantine & Healing**: Corrupted files are moved to `error-history.json.corrupt-<timestamp>` and a fresh store is automatically initialized.

---

## 4. IPC Channels & Preload Exposure

| IPC Channel | Request Payload | Response Contract |
|:---|:---|:---|
| `diagnostics:getSummary` | `None` | `{ ok: true, summary: DiagnosticsSummary }` |
| `diagnostics:setLogLevel` | `level: string` | `{ ok: true, currentLevel: string }` |
| `diagnostics:openLogsFolder` | `None` | `{ ok: true }` |
| `diagnostics:clearLogs` | `None` | `{ success: true, count: number }` |
| `diagnostics:export` | `appMetadata: object` | `{ ok: true, report: object }` |
| `diagnostics:getErrorHistory` | `filters?: { subsystem, severity, search, limit }` | `{ ok: true, entries: ErrorHistoryRecord[] }` |
| `diagnostics:clearErrorHistory` | `None` | `{ ok: true }` |
| `diagnostics:reportRendererError`| `{ message, stack, subsystem }` | `{ ok: true }` |

---

## 5. UI Implementation (`src/app/components/SettingsPage.tsx`)

- **Dual-Tab Interface**: Seamless switching between 'Application Logs' and 'Error History'.
- **Live Filtering**: Filter by Level (`ALL`, `DEBUG`, `INFO`, `WARN`, `ERROR`), Subsystem (`ALL`, `SCAN`, `BUILD`, `VERIFY`, etc.), and Instant Text Search.
- **Expandable Error Details**: Click to expand structured JSON error metadata and stack traces.
- **Diagnostics Bundle Export**: Generates a redacted JSON diagnostic bundle containing environment specs, lifecycle state, ring-buffer logs, and error history.

---

## 6. Verification & Certification Evidence

- **Unit Test Suite**: `electron/__tests__/diagnosticsObservability.test.cjs` — 11/11 tests passing (100% green).
- **Dedicated E2E Suite**: `scripts/e2e/suite-sys1-03-diagnostics-observability.cjs` — 7/7 verification steps passing.
- **Full Vitest Suite**: 128 test files, 1,994 tests passing (100% green).
- **TypeScript Typecheck**: `npx tsc --noEmit` — 0 errors.
- **Web Production Build**: `npm run build:web` — 0 errors (built in 2.35s).
- **Certified Test Dataset Geral**: 1,468 files, 151 dirs, 2,845,997,942 bytes 100% untouched and intact.
