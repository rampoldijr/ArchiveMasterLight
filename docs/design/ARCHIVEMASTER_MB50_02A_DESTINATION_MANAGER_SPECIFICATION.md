# ARCHIVEMASTER — MB50.02-A — DESTINATION MANAGER SPECIFICATION FREEZE

**Document:** ARCHIVEMASTER_MB50_02A_DESTINATION_MANAGER_SPECIFICATION.md
**Status:** FROZEN SPECIFICATION — MB50.02-A FREEZE (contract before any code change)
**Baseline:** MB50.00 FREEZE — `main` @ `09aed8c`, clean tree
**Referenced documents:** `docs/design/ARCHIVEMASTER_MB50_BASELINE.md` · MB50.01 flow specification · MB50.02 flow specification & audit
**Phase policy:** No product implementation in MB50.02-A. MB50.02-B (Destination Manager IMPLEMENTATION) begins only after this contract is accepted, followed by testing and audit (MB50.02-C+).

---

## 01. OBJECTIVE

Define, without ambiguity, the definitive behavior of the ArchiveMaster **Destination Manager** and its integration into the existing Workspace pipeline (Scan → Date Resolution → SHA-256/Duplicates → Capacity Analysis → Plan/Distribution → Build → Dynamic Destination Change → Resume → Verify → Reconcile → Canonical `.archive`). The contract must be implementable in MB50.02-B without breaking the frozen mechanisms.

## 02. SCOPE

- **In scope:** multiple destinations; physical identity; registration/validation/revalidation; per-destination Custom Size and Safety Margin; usable capacity; destination ordering; allocation; dynamic destination change during Build; Save/Resume with confirmed state; day splitting with day-parts; `.archive` destination contract; destination error states; user actions; backward compatibility.
- **Out of scope (frozen, reused, never replaced/duplicated):** SHA-256 identity, Date Resolution (single authority `dateResolution.cjs`), Duplicate Engine, Verify After Copy, Workspace Jobs, Recovery, Reconcile (single-destination logic preserved and extended for multi-destination in a later stage), canonical `.archive` persistence, filesystem authority, single active workspace scan, all safety invariants.
- **Out of scope for MB50.02-A/B:** global multi-destination Reconcile and Verify across every destination (their contract is finalized in MB50.12/MB50.13; the Destination Manager records the data required by them).

## 03. CURRENT ARCHIVEMASTER BASELINE (frozen facts)

- Branch `main`, HEAD `09aed8c`, clean working tree; package 2.3.0; canonical dataset `Geral` 918 files / 119 dirs / 659,684,034 bytes (read-only).
- Single `destFolder` in `projectSchema` (ArchiveProjectV3) + `lastBuildOutputPath`.
- Physical identity: `electron/mediaIdentity.cjs` → `media-<sha256(device|fsType|root)>` (device = Windows volume serial via `stat.dev`), `identityReliability` (`volume-serial` | `root-path-only`), best-effort volume label. Already recorded in `.archive.media[]`.
- Capacity math: `electron/destinationCapacity.cjs` — `inspectDestination` (total/free, mandatory 5% reserve of total → `safeUsableBytes`), `discCostBytes`, `nextDiscFits`, `fitDiscsToCapacity`. **Custom Size is currently a plan-level profile, not per destination.**
- Validation IPC: `fs:validateDirectory(dir, mode)`, `destination:inspect`, `disk:checkSpace`.
- Build continuation: `build:start` (`continuationStatePath`, `indexRootPath`, `discStartIndex`, `needs-new-destination`), `buildState`/`buildIdentity` (`evaluateResume`, fingerprints, projectId), `buildTargetStatus` foreign-project isolation, `copied` set.
- `.archive` (schema v1): `media[]` (identity/capacity/discs), `discs[]` (destinationPath/mediaId), `files[]` (sha256/destinationPath/mediaId/archivedDate/dateSource/…), `log[]`, `sync`. Multi-destination identity already recorded per disc/media; continuation verified (m50/m54a).
- Automated baseline: Vitest 1304/94 PASS; tsc 0; build 0; check-build-ui/check-documentation PASS; node -c PASS; lint 0.

## 04. DESTINATION MODEL

- A project may have **N destinations** (`Destination 1 … Destination N`), each an independent **Destination record**.
- A destination is **not merely a folder/path**. It is: physical identity + path + capacity + free space + Custom Size + Safety Margin + usable capacity + project relationship + status + history.
- **User-defined order is preserved.** The PLAN uses this order unless the user explicitly changes it before execution (order is locked when the PLAN is produced).
- Destinations may be added **dynamically** (during Build, when a destination becomes full or unavailable).
- All destinations belong to the **same project**; each destination is not an independent project.

## 05. DESTINATION IDENTITY

Identity is the union of:
- **Project identity:** the canonical project (`projectId`), recorded in `.archive.project`.
- **Physical media identity:** `media-<sha256(device|fsType|root)>` from `mediaIdentity.inspectMedia(root)` (volume serial primary; `identityReliability` recorded). **Path may change; physical identity must not be lost.**
- **Volume identity:** `device` (Windows volume serial) and `fsType` where available.
- **Root path:** the normalized destination root (path is a **pointer**, not the identity).
- **Filesystem validation:** the destination must exist, be a directory, be readable, writable, and its capacity inspectable.
- **Path ≠ physical media:** the same drive letter with different physical media (e.g., `E:\` = Pendrive A removed, Pendrive B inserted) must be detected as a **different** destination; identity comparison uses `mediaId`.

## 06. DESTINATION REGISTRATION

Lifecycle: **Add → Validate → Inspect → Accept | Reject → (Revalidate)**.
- **Add:** user selects a destination path.
- **Validate:** existence → directory → readable → writable → capacity readable → physical identity obtainable. Any failure → **Reject** with the exact reason; a valid destination is **Accepted** and registered.
- **Inspect:** record physical identity, capacity (total/free), Custom Size, Safety Margin, usable capacity, project root, status, timestamp.
- **Revalidate:** every destination is re-validated before use (each Build start and before each destination transition); identity, accessibility and capacity are re-read from the physical media, never assumed.
- A destination whose identity cannot be established is **rejected for cross-session/resume use** (or accepted only with `identityReliability:'root-path-only'` marked and, where safe, a confirmation) — the policy from the MB50.02 audit is: **reject when identity cannot be established for a destination that must be resumed later; allow root-path-only for single-session best-effort** (explicit decision, documented).

## 07. DESTINATION CAPACITY

For each destination:
- **Real capacity** (physical total) and **current free space** (live read).
- **Custom Size:** optional per-destination cap. When configured, the usable planning ceiling is Custom Size, **not** the physical total.
- **Safety Margin:** applied **per destination**. Usable capacity = min(free space, Custom Size) − reserved Safety Margin.
- **Usable capacity:** the maximum bytes this destination may safely receive.
- **Reserved capacity:** the Safety Margin is never treated as available for files.

Capacity authority uses `destinationCapacity` math extended with per-destination Custom Size and Safety Margin parameters (additive; the 5% reserve and conservative overheads remain).

## 08. CAPACITY AUTHORITY — three distinct concepts (never confused)

1. **PLANNED CAPACITY** — what the PLAN predicts (prevision). Used for pre-build forecasts and distribution; **not** a write authorization.
2. **CURRENT REAL CAPACITY** — live free space / identity read from the physical destination (monitoring). Used for preventive updates; **not** a write authorization.
3. **AUTHORITATIVE WRITE CAPACITY** — a fresh, authoritative check **immediately before each write operation** (per-file/per-disc boundary). **Only this check authorizes a write.**

Monitoring cadence during Build:
- **Periodic monitoring ≈ every 2 minutes:** preventive re-read of current real capacity and identity of the active destination (advisory; updates the UI/state).
- **Before each critical operation:** re-read real capacity/identity before a disc boundary or a destination transition.
- **Before writing:** the authoritative pre-write check (identity matches, destination accessible, usable capacity sufficient, Safety Margin respected). If any fails → **PAUSE** before an unsafe write.

The authoritative pre-write guard is the final authority; periodic monitoring never overrides it.

## 09. MULTIPLE DESTINATIONS

- **Ordering:** destinations filled in user order.
- **Allocation:** each destination accepts bytes up to its **usable capacity** (per §07/§08).
- **Destination transitions:** when a destination is full/unavailable, the Build pauses safely, persists state, and requests/accepts another destination, then resumes.
- **Same DISC across destinations:** a logical DISC may be distributed across more than one destination (the DISC remains one logical unit; each physical piece is recorded). This is the MB50.01 DISC-spanning decision, carried into this contract.
- **Same day across destinations:** a day may be distributed across destinations (see §10).

## 10. DAY SPLITTING (approved change)

- **Rule 1 “Never Split a Day” is no longer an absolute rule.** The definitive behavior is:
  - **Preserve the whole day when it fits** the remaining usable capacity (preferred).
  - **Split the day only when required** to avoid wasting capacity (a day larger than the remaining usable capacity is split).
- Splitting produces **day parts**: `Part 01`, `Part 02`, … with a **continuation marker** on the part that continues onto another destination.
- **Chronological integrity:** files within a day keep a deterministic sequence; the split boundary never reorders files (e.g., `25-01` = A,B,C then `25-02` = D,E,F; never A,C,F).
- **Registration:** day parts are recorded in the canonical `.archive` **at file level** (each file record carries its `day` and `dayPart`), and the `.archive` knows `Part 01 + Part 02 = <YYYY-MM-DD>` (day continuity).
- This change affects the planner, the destination path builder (`YYYY/MM/DD[-NN]`), the `.archive`, catalogs, labels, Verify, and Reconcile; it is **an explicit, approved change to the frozen Rule 1 semantics** and must be reflected in the Rule UI/documentation.

## 11. DESTINATION CHANGE (dynamic)

- **Automatic pause** when the active destination becomes full, unsafe, inaccessible, or its physical identity changes.
- **Physical media removal/insertion:** the system never assumes the new media is valid; it re-identifies (physical identity), re-validates, re-inspects capacity, applies Custom Size and Safety Margin, validates the project structure, and only then registers the new destination.
- **Identity verification:** `inspectMedia(root).mediaId` compared against the recorded identity; same identity → same destination; different identity → **new** destination.
- **Safe continuation:** resume only from the **confirmed** state (§13); never repeat already-confirmed files; never create a duplicate DISC/archive record; never overwrite another project.
- Repeat the cycle (`Destination full → new destination → build → …`) until all files are archived.

## 12. SAVE PROJECT

`Save Project` represents the **confirmed** project state (not just the UI), preserving enough to:
- close the application; reopen; reload the project; validate state; continue.
It records: current destination (with physical identity), current DISC, current day, current day-part, next file, and the resume information (§13). Saving never destroys confirmed files or the `.archive`.

## 13. RESUME

Resume is **not** based on the last DISC number or last filename alone. It is based on the **confirmed state**, revalidated:
- **Project identity:** `projectId` match (existing `evaluateResume`).
- **Archive state:** the canonical `.archive` + build checkpoint.
- **Physical destination identity:** the current destination's `mediaId` compared against the recorded identity (a replaced same-letter drive is **not** silently accepted).
- **Filesystem state:** destination content revalidated (confirmed files present; unverified files handled per the existing recovery/state rules).
- **Stale-state protection:** foreign/stale state is rejected honestly.
- **Exact continuation point:** last verified file → next required file; no duplication of verified files (`copied`/confirmed set), no duplicate DISC/archive records.

## 14. `.ARCHIVE` CONTRACT

The canonical `.archive` (schema v1, extended **additively**) records:
- **Destination registry:** per-destination id, physical identity (`mediaId`), path, capacity snapshot, usable capacity, Custom Size, Safety Margin, project root, status.
- **DISC assignment:** which DISC(s) (and physical pieces) belong to which destination.
- **Day assignment and dayPart:** per-file `day` + `dayPart` (and day continuity).
- **File assignment:** per-file `destinationPath`/`mediaId`/`sha256`/`archivedDate`/`dateSource`/verification state (already present; extended with `dayPart`).
- **Confirmed execution state:** the checkpoint/resume data (§12/§13).

No new permanent database is introduced; `destinations` are recorded in the canonical `.archive` (and the user-editable destination configuration lives in the project config). `.archive-state.json` remains temporary build state; `build-report - <Project>.json` remains a derived report.

## 15. ERROR STATES

| Condition | Behaviour |
|---|---|
| Destination unavailable | PAUSE, persist state, request/select another destination; project not considered complete |
| Insufficient capacity | PAUSE before unsafe write; checkpoint; request destination (message: “Destination has insufficient usable space. Insert or select a new destination.”) |
| Identity mismatch | PAUSE; treat as a different destination; never resume from path alone |
| Destination belongs to another project | Reject; do not overwrite unrelated data |
| Filesystem changed | Revalidate; adapt distribution; never invalidate confirmed files |
| Stale state | Reject honestly; re-scan/replan where required |
| Unrecoverable condition | PAUSE + save state; report; never convert CANCELLED/PAUSED into ERROR/COMPLETE |

## 16. USER ACTIONS

- **Continue:** accept a new/selected destination, validate, and resume the Build.
- **Add Destination:** add/register a new destination (dynamic).
- **Save Project:** persist the confirmed state (§12).
- **Cancel:** confirmation → safe stop → persist state; never delete confirmed files; never destroy the `.archive`; never report CANCELLED as ERROR.

## 17. SAFETY INVARIANTS (frozen, never weakened)

SHA-256 identity · Duplicate Engine · Verify After Copy · Recycle Bin · no permanent delete · no destructive mutation of the source dataset · **single filesystem authority (main process; renderer never mutates files)** · single active workspace scan · single job registry · recovery/no-overwrite · stale revalidation · keeper/exact-only cleanup · archive-database integrity. The Destination Manager adds **no** new filesystem or destructive authority.

## 18. BACKWARD COMPATIBILITY

- **Existing `destFolder`:** retained as the first/primary destination for existing projects; migrated/normalised into `destinations[]` on open/save (schema-v3 compatible; a missing `destinations` array is derived from `destFolder`).
- **Existing projects:** remain openable; existing `.archive` (schema v1) remains valid; new fields are additive.
- **Existing `.archive`:** media/discs/files records are preserved; the destination registry and `dayPart` are additive fields.
- **Migration/normalisation rules:** documented and applied on load; no destructive migration.

## 19. ACCEPTANCE CRITERIA (MB50.02-B will be accepted only when)

1. Multiple destinations configurable and persisted per project.
2. Physical identity recorded and revalidated (same-letter/different-media detected as a different destination).
3. Per-destination Custom Size and Safety Margin applied; usable capacity correct.
4. Capacity authority model (Planned ≠ Current Real ≠ Authoritative Write) implemented; authoritative pre-write guard binding.
5. Periodic (~2 min) monitoring + pre-critical + pre-write checks behave as specified.
6. Destination order preserved and locked for the PLAN.
7. Day splitting (whole day when possible; split with deterministic parts + continuation marker + chronological integrity) implemented and recorded at file level in `.archive`.
8. Dynamic destination change (pause → new destination → validate → resume) works without duplicating files/DISC/archive records.
9. Save Project persists confirmed state; Resume revalidates identity/content and continues from the exact point.
10. `.archive` records destinations, capacity snapshot, DISC/day/dayPart/file assignment, confirmed state.
11. Error states behave per §15; Cancel/PAUSE are distinct from ERROR/COMPLETE.
12. Safety invariants and existing engines are preserved.
13. Backward compatibility (destFolder, existing projects, existing `.archive`) verified.
14. Real application test passes (controlled fixtures; `Geral` untouched; before==after).

## 20. AUDIT CHECKLIST (MB50.02-B validation)

- [ ] Destination add/validate/reject/revalidate flows (UI + IPC + main authority).
- [ ] Physical identity comparison across same-letter media replacement.
- [ ] Per-destination Custom Size/Margin/usable capacity correctness.
- [ ] Three-capacity model (Planned/Current Real/Authoritative Write) enforcement.
- [ ] Monitoring cadence (~2 min / pre-critical / pre-write).
- [ ] Destination order lock + allocation order.
- [ ] Day splitting: parts, continuation marker, chronological integrity, `.archive` dayPart.
- [ ] Dynamic change: pause → checkpoint → new destination → validate → resume; no duplication.
- [ ] Save/Resume: confirmed state, identity revalidation, exact continuation.
- [ ] `.archive` contract fields present and consistent (registry/DISC/day/dayPart/files/state).
- [ ] Error states (unavailable/insufficient/identity/project-owned/fs-changed/stale/unrecoverable).
- [ ] Cancel/PAUSE vs ERROR/COMPLETE distinction.
- [ ] Safety invariants + single filesystem authority.
- [ ] Backward compatibility (destFolder migration, existing projects, existing `.archive`).
- [ ] Automated gates (Vitest, tsc, build, check-build-ui, check-documentation, node -c, lint) + real-Electron run + `Geral` before==after.

## 21. FREEZE DECLARATION

This document is the **frozen contract** of the ArchiveMaster Destination Manager (MB50.02-A). No product code, configuration, test, or dataset change was made to produce it. It supersedes the MB50.02 flow-spec ambiguities by adopting: (a) the approved **day-splitting** change (Rule 1 is no longer absolute; day parts registered at file level in `.archive`; chronological order preserved), (b) the **three-capacity** model (Planned ≠ Current Real ≠ Authoritative Write), and (c) the **monitoring cadence** (~2 min preventive + pre-critical + authoritative pre-write).

**MB50.02-A DESTINATION MANAGER SPECIFICATION FREEZE COMPLETE.** MB50.02-B (Destination Manager IMPLEMENTATION) is the next stage, and will begin only when this contract is accepted.