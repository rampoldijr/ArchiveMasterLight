# ARCHIVEMASTER — SYS1.02 DESIGN SPECIFICATION
## Application State, Lifecycle & Recovery Architecture

---

## 1. Overview & Objective

The **SYS1.02** milestone establishes deterministic, safe, observable, and testable application lifecycle management, state synchronization boundaries, persistence hardening, and interruption recovery across ArchiveMaster.

### Core Architectural Guarantees:
1. **Deterministic Lifecycle Transitions**:
   - `initializing` -> `ready` -> `shutting_down` -> `terminated`.
2. **Graceful App Shutdown Coordinator**:
   - Centralized `LifecycleManager` tracks all active background operations and executes timeout-protected shutdown hooks upon `before-quit` / `will-quit`.
   - Aborts active workspace scans, duplicate analyses, archive verifications, Ollama inferences, and builds cleanly.
   - Stops embedded catalog HTTP servers.
   - Reconciles active jobs: marks any job in `running` or `cancelling` state as `interrupted` with an explicit reason, ensuring interrupted tasks are never falsely represented as completed or silently dropped.
3. **Non-Destructive Corrupt State Recovery**:
   - Universal quarantine (`.corrupt-<timestamp>`) for corrupted or truncated JSON persistence files (`settings.json`, `build-history.json`, `scan-history.json`, `cleanup-history.json`, `job-state.json`).
   - Automatically initializes clean fallback state in memory and atomically writes a valid file on the next save without crashing the application.
4. **Atomic Persistence**:
   - All persistence writes use atomic temporary-file-and-rename mechanics (`.tmp-<pid>-<time>` -> rename) to eliminate corruption risks from process interruption or power loss.
5. **Idempotent Cancellation**:
   - All cancellation endpoints (`scan:cancel`, `files:duplicates:cancel`, `build:cancel`, `archive:verifyCancel`, `ollama:infer:cancel`) return `{ ok: true, alreadyCancelled: true }` on redundant calls, preventing crashes or race conditions.
6. **Authoritative Main State Probe**:
   - `app:getLifecycleState` IPC API allows the sandboxed renderer to probe main process lifecycle state, active operation counts, job statistics, uptime, and memory usage.

---

## 2. Subsystem Architecture

```
+-------------------------------------------------------------------------+
|                              MAIN PROCESS                               |
|                                                                         |
|  +-------------------------------------------------------------------+  |
|  |                     appLifecycle.cjs / Manager                    |  |
|  |  - State: initializing -> ready -> shutting_down -> terminated    |  |
|  |  - Operation Trackers: scans, builds, dups, verifications, servers |  |
|  |  - Graceful Shutdown Sequence (timeout-protected hooks)           |  |
|  |  - Safe Atomic Storage & Quarantine (.corrupt-<timestamp>)        |  |
|  +-------------------------------------------------------------------+  |
|                                     |                                   |
|       +-----------------------------+-----------------------------+     |
|       |                             |                             |     |
|       v                             v                             v     |
|  +----------+                +---------------+             +----------+ |
|  | Scans /  |                | Jobs Registry |             | Storage  | |
|  | Builds / |                | & Reconciler  |             | (Atomic) | |
|  | Servers  |                | (Interrupted) |             |          | |
|  +----------+                +---------------+             +----------+ |
+-------------------------------------------------------------------------+
                                      |
                     IPC Bridge (app:getLifecycleState)
                                      |
+-------------------------------------------------------------------------+
|                            RENDERER PROCESS                             |
|                                                                         |
|  +-------------------------------------------------------------------+  |
|  |                     App.tsx / React Subsystem                     |  |
|  |  - Boot State Hydration & Readiness Verification                  |  |
|  |  - Clean Event Listener Teardown (Zero Leaks on Hot Reload)       |  |
|  |  - Honest Status Presentation (Idle / Running / Interrupted)       |  |
|  +-------------------------------------------------------------------+  |
+-------------------------------------------------------------------------+
```

---

## 3. Verification & Compliance Matrix

| Test Suite | Scope | Result |
| :--- | :--- | :--- |
| `electron/__tests__/appLifecycleState.test.cjs` | Unit & State Transitions, Quarantine, Shutdown | **13/13 PASS** |
| `scripts/e2e/suite-sys1-02-state-lifecycle-recovery.cjs` | End-to-End State, Shutdown, Quarantine & Dataset | **100% PASS** |
| `scripts/e2e/suite-bh1-00-history.cjs` | BH1.00 Build History Regression | **100% PASS** |
| `scripts/e2e/suite-sys1-01-integration.cjs` | SYS1.01 System Integration Regression | **100% PASS** |
| Full Vitest Suite (127 files) | System-Wide Full Regression Gate | **1,983/1,983 PASS** |
| Reference Dataset (`Geral`) | Immutability Verification (1,468 files, 2.84 GB) | **100% UNTOUCHED** |
| Terminology Governance | Zero backup terminology verification | **100% COMPLIANT** |
| Unauthorized Commits | Git commit restriction | **0 COMMITS** |

---

## 4. Preservation of Certified Foundations

1. **MB50.01–MB50.20 Archive Engine**: 100% frozen and unmodified.
2. **FD2.01–FD2.08 Duplicate Detection & Safe Cleanup Engine**: 100% frozen and unmodified.
3. **SYS1.00 / SYS1.01 System Settings & Structured Diagnostics**: Fully integrated.
4. **BH1.00 Build History & Archive Lifecycle**: Fully integrated.
