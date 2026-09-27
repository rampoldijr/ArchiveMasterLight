# ARCHIVEMASTER — AUTOMATIC DESTINATION ROLLOVER SPECIFICATION & CERTIFICATION

## 1. Overview & Objective
This specification formalizes the **Automatic Destination Rollover** workflow in ArchiveMaster during active archive builds.

When a project is configured with multiple destinations (e.g. `W:`, `X:`, `Y:`, `Z:`, `E:\...`), physical capacity exhaustion on an active destination is treated first as an **automatic destination rollover event**, NOT an immediate build pause.

---

## 2. Root Cause Analysis of Previous Failure
During multi-destination builds, when a destination (e.g. `W:`) reached its capacity limit (or when a planned disc exceeded `safeUsableBytes` on that destination), the executor:
1. Checked only the single active disc destination root (`discDestRoot`).
2. Evaluated `safe <= 0 || writtenThisDest + discCost > safe`.
3. Immediately triggered `needs-new-destination` and terminated the build process without checking whether additional configured destinations (`X:`, `Y:`, `Z:`, `E:`) existed in the project.

---

## 3. Architecture & State Machine

```text
                ARCHIVE BUILD
                     │
                     ▼
               Current Destination (e.g. W:)
                     │
              capacity available?
                 /         \
               YES          NO
                │             │
                ▼             ▼
             Continue     More configured
             writing      destinations? (X:, Y:, Z:, E:)
                              /    \
                            YES      NO
                             │        │
                             ▼        ▼
                       Switch       Pause
                       automatically
                             │
                             ▼
                       Continue build on next dest
                             │
                             ▼
                      More work?
                       /       \
                     YES        NO
                      │          │
                      ▼          ▼
                 next disc     COMPLETE
```

### Invariants & Guarantees
1. **Zero Unnecessary User Intervention**: Pre-configured and pre-validated destinations are consumed in order without prompting the user.
2. **Deterministic Rollover Sequence**: Destinations are consumed in their configured `order` index.
3. **Atomic State & Resume**: Progress on completed destinations (`W:`) is persisted atomically to `.archive-state.json`; no discs are duplicated or re-written.
4. **Canonical .archive Index**: Each disc record in the canonical index records the exact physical `destinationPath` and `mediaId` where it resides.
5. **Legitimate Pause Gate**: `needs-new-destination` status is ONLY emitted when all configured destinations have been exhausted or are physically unavailable.

---

## 4. Certification & Verification Results

| Layer / Test | Scope | Result |
| :--- | :--- | :--- |
| **CT-AutoDestinationSwitch-001** | Multi-dest automatic rollover from W to X without pause | **PASS** |
| **CT-AutoDestinationSwitch-002** | 5-destination sequence (`W -> X -> Y -> Z -> E`) without user interaction | **PASS** |
| **CT-AutoDestinationSwitch-003** | Skip unavailable destination and roll over to next valid | **PASS** |
| **CT-AutoDestinationSwitch-004** | Safe pause when all destinations exhausted | **PASS** |
| **CT-AutoDestinationSwitch-005** | Adding new destinations after pause and resuming | **PASS** |
| **CT-AutoDestinationSwitch-006** | App restart/resume after automatic rollover hydrates state | **PASS** |
| **CT-AutoDestinationSwitch-007** | Zero duplication and verified SHA-256 hash invariance | **PASS** |
| **E2E Integration Suite** | Live Electron multi-destination rollover across 5 destinations | **8/8 PASS** |
| **Reference Dataset Invariant** | `C:\ronaldo-dev\Arquivos para Teste\Geral` | **1,468 files, 2,845,997,942 bytes (100% pristine)** |
