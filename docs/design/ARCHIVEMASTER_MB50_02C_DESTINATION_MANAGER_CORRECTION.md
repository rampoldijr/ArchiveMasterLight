# ARCHIVEMASTER — MB50.02-C — DESTINATION MANAGER CORRECTION — FINAL ACCEPTANCE REPORT

**Document:** ARCHIVEMASTER_MB50_02C_DESTINATION_MANAGER_CORRECTION.md
**Status:** IMPLEMENTATION COMPLETE — VERIFIED
**Baseline:** MB50.00 FREEZE — `main` @ `09aed8c`; MB50.02/03/04 implemented and verified
**Contract:** MB50.02-C — DESTINATION MANAGER CORRECTION (§1–§32)

---

## 1. Baseline
MB50.00–MB50.04 verified. Git: `main`, HEAD `09aed8c`, working tree carries the MB50.02–04 changes + this correction (no commit). Canonical dataset Geral 918/119/659,684,034 (read-only). The DM was implemented in MB50.02-B with per-destination Safety Margin + "Size Cap" UI.

## 2. Discovery (root cause)
The MB50.02-B Destination Manager introduced a **per-destination Safety Margin** (`DestinationConfig.safetyMarginPercent`, the DM add-form "Safety Margin %", rows showing "margin", `.archive`/`destinationManager`/IPC/build all carrying it) **in addition to** the pre-existing **Archive Configuration Safety Margin** (`projectSchema.safetyMargin`, the single `safetyMargin` field). Two independent Safety Margin values existed — the architectural defect this batch corrects. The DM add-form also carried a **"Size Cap"** input duplicating the Archive Configuration Custom Size (planning) concept.

## 3. Why duplicate Safety Margin was incorrect
The frozen decision (§2/§9/§31): there must be **ONLY ONE user-configurable Safety Margin** — Archive Configuration. Safety Margin is a global archive-capacity concept, not a per-destination preference. Two margins would let the user configure conflicting safety levels silently; the DM must consume the single Archive value for capacity/usable/planning/monitoring/authoritative write protection.

## 4. Final single-source-of-truth model
```
Archive Configuration
        └── Safety Margin %            (the ONE user configuration)
                  │
                  ▼
          Destination Manager
                  ├── reads the Archive value (system-supplied)
                  ├── capacity inspection
                  ├── usable capacity calculation
                  ├── planning support
                  ├── monitoring support
                  └── authoritative write protection
```
Custom Size remains the Archive Configuration (profile) planning value; there is no per-destination Size Cap / Safety Margin configuration. Destination Manager remains the internal engine (registry, identity, validation, ordering, ownership, capacity, continuation).

## 5. UI changes
- The DM add form is **path-only**: `+ Add destination folder` (removed "Safety Margin %", "Size Cap", Unit inputs + their states).
- Destination rows show identity, usable capacity, and the Archive Config margin — no per-destination margin.
- Archive Configuration Safety Margin % remains the single configurable margin.

## 6. Internal Destination Manager behaviour
- `src/app/projectSchema.ts` — `DestinationConfig` no longer carries `customSize`/`customSizeUnit`/`safetyMarginPercent` (only id/path/order/status + internal snapshot). Normalisation drops legacy per-destination margin/size fields.
- `electron/destinationManager.cjs` — `inspectDestinationRegistration` keeps the system-supplied margin parameter (main passes the Archive value); `registerDestination` records **no** per-destination margin/size; `revalidateDestination` takes the system margin.
- `electron/main.cjs` — `destination:manager:inspect`/`destination:inspect` accept the system margin; `inspectScanDestinations` uses the scan's `options.safetyMargin` (Archive value) for live destination inspection; the **build authoritative guard** (`build:start` `capacityOpts` + per-disc `refreshDestinationState`) uses `options.destinationCapacity.safetyMarginPercent` = the Archive Config margin (no per-destination cap).
- `electron/scanResult.cjs` — scan destination records expose the applied margin (Archive value, audit); `.archive` `upsertDestination` records the applied margin + identity snapshot.
- `src/types/electron.d.ts` — scan options carry `safetyMargin`; destination types drop per-destination margin/size config.

## 7. Files changed
- `src/app/projectSchema.ts`, `src/app/projectSchema.test.ts`
- `electron/destinationManager.cjs`
- `electron/main.cjs` (build capacityOpts, inspectScanDestinations, scan margin)
- `electron/scanResult.cjs` (destinations records — removed customSize)
- `src/app/App.tsx` (DM add form path-only; rows; add/revalidate pass Archive margin; runBuild/startScan pass Archive margin)
- `src/types/electron.d.ts`
- `scripts/e2e/suite-mb50-03-source-discovery.cjs` (button label)
- `scripts/e2e/suite-mb50-02-destination-manager.cjs` (rewritten for MB50.02-C)
- `docs/opencode/CURRENT_STATE.md`, `docs/opencode/CHANGELOG.md`, this report

## 8. Tests / 9. real-Electron / 10. .archive / 11. log / 12. regression
- **Vitest 1372/95** (6 consecutive full-suite green; intermittent pre-existing timing flake noted). tsc 0, vite build 0, check-build-ui PASS, check-documentation PASS, node -c PASS; **lint 0 new** (5 pre-existing HEAD errors unchanged).
- **`suite-mb50-02-destination-manager.cjs` 23/23** (real Electron): DM UI has no Size Cap / independent Safety Margin; single Archive Config margin shown on rows; 2 destinations registered path-only + validated + physical identity; invalid destination rejected honestly; build stops at the **authoritative single-source-margin** usable limit; **continuation on DEST2 completes**; canonical `.archive` records **2 destination records** with identity + the **applied Archive margin (10)**; file-level `dayPart` preserved; Geral unchanged.
- Regression E2E: workspace-fix, workspace-date, m47, m47b, m48, MB50.03, MB50.04, m50, m54, m54a — **all green** (multi-destination continuation intact).
- App log: **0 ERROR/WARN** in the MB50.02-C run (no new destination/capacity/margin/IPC/archive errors).

## 13. Canonical dataset verification
Geral **918 files / 119 dirs / 659,684,034 bytes; BEFORE == AFTER**. Untouched.

## 14. Remaining limitations
- A real destination on a drive that is already too full for the configured (single) Safety Margin yields **zero usable capacity** — the authoritative guard correctly rejects it (honest, as designed; this was demonstrated in-test when a 30% margin made the 82%-full C: drive unavailable).
- Custom Size remains a planning/profile value; per-destination capacity constraints are represented via the Destination Manager engine consuming the Archive values (no per-destination cap).
- MB50.05+ (SHA/duplicate, capacity, plan, day splitting = MB50.08, build, dynamic change, persistence) remain future stages, not implemented.

## 15. Git state
Branch `main`, HEAD `09aed8c`. No commit/reset/clean/stash. MB50.02–04 changes preserved; MB50.02-C changes added (files above). No canonical dataset modification.

## 16. Final acceptance status
**MB50.02-C — DESTINATION MANAGER CORRECTION — IMPLEMENTATION COMPLETE — VERIFIED.** All §30 acceptance criteria met: single authoritative Safety Margin (Archive Configuration); DM has no independent margin/size-cap config; DM consumes the Archive value; UI no longer presents a duplicate Safety Margin; simple Destination Folder interaction; multiple destinations supported; physical identity protected; capacity authority intact; Custom Size behaviour preserved at Archive/profile level; margin applied correctly to usable capacity; dynamic destination infrastructure preserved; Save/Resume preserved; .archive destination records valid; MB50.03/04 green; workspace regressions green; real-Electron validation passes; no canonical dataset mutation; logs clean; static validation passes; documentation updated; no unrelated architecture introduced. MB50.05 NOT started.
