# ARCHIVEMASTER — WORKSPACE DATE RESOLUTION & RULES CORRECTION — v1.0

**Document:** ARCHIVEMASTER_WORKSPACE_DATE_RESOLUTION_AND_RULES_CORRECTION.md
**Date:** 2026-09-05
**Baseline:** v2.3.0 · Workspace Flow Correction (IMPLEMENTATION COMPLETE — VERIFIED). Immediate baseline: Workspace Flow Correction batch.
**Provider/Agent:** DeepSeek v4 Flash — OpenCode
**Mode:** BUILD / IMPLEMENTATION (controlled correction — no redesign, no new Rules architecture)

## 1. Original problem

Physical application testing found a photograph classified into the disc path
`...\2026\08\16` while the file's contradictory metadata was:

| Source | Value |
|---|---|
| Created (filesystem) | 2026-08-16 15:23:05 |
| Modified (filesystem) | 2026-06-23 20:30:11 |
| Date Taken / EXIF | 2026-06-23 |

The application used the filesystem **Created** timestamp and produced `2026\08\16`
instead of the trustworthy embedded capture date `2026-06-23` (`2026\06\23`).

## 2. Root cause

The scan resolves each file's effective archival date once, through
`resolveDate` in `electron/main.cjs`, iterating the user's `dateSources`
preference (default `['exif','creation','modified']`) and returning the first
**available** source. The failure class that produced the physical result:

1. **EXIF availability was gated by a renderer convenience flag.** The scan
   computed the EXIF date only when `options.extractExif` was true; the renderer
   set that flag to `(dateSources[0] === 'exif') || includeExifInCatalog`. When
   `exif` was a *fallback* source (not primary) and Catalog camera info was off,
   EXIF was never read even though the user had listed it as a candidate — so
   the resolver silently fell back to filesystem timestamps.
2. **The EXIF date read was narrow.** `extractExifDate` only requested
   `['DateTimeOriginal','CreateDate','ModifyDate']`. A file whose capture date is
   exposed via a generic `DateTime` (0x0132, exifr-translated as `ModifyDate`) or
   `DateTimeDigitized` tag, or readable only through a full parse, was treated as
   having no capture date → fallback to Created.
3. **No plausibility guard.** A malformed or implausible embedded date (e.g. a
   camera clock in the far future) would be trusted.

The net effect: a file with a trustworthy embedded capture date could be archived
under an inconsistent filesystem Created timestamp.

## 3. Current date sources

- **exif** — embedded capture metadata (`DateTimeOriginal`, `CreateDate`,
  `DateTimeDigitized`, `ModifyDate`, `DateTime`) via `exifr`, for images only.
- **creation** — filesystem birth time.
- **modified** — filesystem modification time.
- The user-configurable `dateSources` ordering defines precedence. Default:
  `['exif','creation','modified']`.

## 4. Final resolution precedence (deterministic policy)

```
RAW FILE METADATA
        ↓
DATE RESOLUTION (electron/dateResolution.cjs — SINGLE AUTHORITY)
        ↓
RESOLVED ARCHIVAL DATE (YYYY-MM-DD, file.date)
        ↓
NEVER SPLIT A DAY / PLAN / BUILD / CATALOG
```

1. Iterate the caller's `dateSources` in order; return the first **available**
   source.
2. **exif** is considered available only when: the file is an image, EXIF
   extraction is enabled, an EXIF capture-date tag is present, the parsed value
   is a valid date, **and** it is plausible (year ≤ current year + 1). An
   invalid or implausible value is treated as **unavailable** and the next source
   is considered.
3. **creation** / **modified** are the filesystem timestamps.
4. If no source yields a date → `{ date: 'unknown', source: null }`.

Availability classification is explicit: `exif` present and valid = available;
missing/parse-failure/implausible = invalid/unavailable; filesystem-only =
fallback. The result is deterministic — the same inputs always yield the same
resolved date.

**EXIF extraction is enabled whenever `'exif'` is a requested date source**
(derived in main), not only when it is primary or when Catalog camera info is on.
This is the primary correction for the physical failure class.

## 5. Implementation

| Change | File(s) |
|---|---|
| Extracted the single date-resolution authority to a dedicated, unit-testable module (no second/parallel resolution system; main delegates to it) | `electron/dateResolution.cjs` (new), `electron/main.cjs` |
| Scan enables EXIF extraction when `'exif'` is in `dateSources` | `electron/main.cjs` (`scan:start`) |
| `extractExifDate` broadens to `DateTimeOriginal/CreateDate/DateTimeDigitized/ModifyDate/DateTime` with a full-parse fallback and a plausibility guard | `electron/dateResolution.cjs` |
| Synthetic EXIF JPEG fixture helper (no dependency on the canonical Geral dataset) | `scripts/e2e/exifFixtures.cjs` (new) |

## 6. Never Split a Day

`Never Split a Day` already operates on the **resolved** archival date
(`file.date`): `electron/plan.cjs` uses `extractYearMonthDay(file.date)` for
grouping and the never-split-day boundary. No raw filesystem timestamp is used by
the planner. Verified by source-lock and the real-Electron test (the photo and the
plain text document were grouped by their resolved dates across the same disc
without day fragmentation).

## 7. Rules verification (all six wired)

| Rule | Storage | Consumer | Stage | Functional |
|---|---|---|---|---|
| Never Split a Day | project.rules.neverSplitDay | plan.cjs | plan | ✅ (resolved date) |
| Detect Duplicates | project.rules.detectDuplicates / duplicateSettings | scan + plan exclusions | scan/plan | ✅ (E2E: content-duplicate excluded) |
| Include Camera Info in Catalog | rules.includeExifInCatalog | buildCatalogHtml (extractExifCatalog) | build | ✅ |
| Generate HTML Catalog | rules.generateCatalog | build loop | build | ✅ (catalog generated per disc) |
| Generate Labels | rules.generateLabels | buildLabelsPdf | build | ✅ (labels.pdf) |
| Verify After Copy | rules.verifyAfterCopy | copyOne → decideCopyOutcome | build | ✅ (hash verification authoritative; prior false-mismatch correction intact) |

## 8. Tests

- **Unit — Vitest:** `electron/__tests__/dateResolution.test.cjs` (12) — precedence,
  Created-vs-EXIF conflict (the exact physical scenario), no-EXIF fallback, generic
  doc fallback, source ordering, unknown, determinism, EXIF tag extraction
  (DateTimeOriginal + generic DateTime), implausible-future rejection, EXIF-disabled
  behaviour. `src/app/workspaceDate.rules.regression.test.ts` (12) — single-authority
  wiring, EXIF-derivation, `file.date` downstream, all six Rules wired.
- **Static:** `tsc --noEmit` 0 · `vite build` PASS · `check-build-ui` PASS ·
  `check-documentation` PASS · `node -c` on changed CJS PASS · lint on changed/new
  files 0 errors.
- **Real Electron E2E:** `scripts/e2e/suite-workspace-date.cjs` — fixture with
  Created=2026-08-16, Modified=2026-06-23, EXIF Date Taken=2026-06-23. Result:
  photo → `2026\06\23` (NOT `2026\08\16`); generic doc (no EXIF) → Created fallback;
  Detect Duplicates correctly excluded a content-duplicate plain JPEG; report 0
  errors; `.archive` index `complete`; Geral 918→918.

## 9. Known limitations

- The exact original physical file is not in the repository and could not be
  reproduced; the fix targets the demonstrated failure **class** (EXIF gating +
  narrow tag read) and is verified with a synthetic EXIF photograph whose
  contradictory timestamps match the reported values.
- If a specific image container is not readable by `exifr` (the only EXIF reader),
  its embedded date still cannot be extracted — this is an existing dependency
  limitation, not a new one.
- Video embedded capture dates are not read (existing behaviour; would require a
  new metadata dependency — out of scope).
- The catalog shows factual filesystem Created/Modified plus the resolved group
  path; no wrong raw timestamp is used for classification.

## 10. Final status

**IMPLEMENTATION COMPLETE — VERIFIED** (real application test performed; Geral
unchanged; unit + static + MB regression suites green; prior Workspace Flow
Correction intact).

---

## 11. Real-file HEIC EXIF resilience (root-cause correction for the 16/08 classification)

### 11.1 Real-world failure (physical, reproduced)
`Geral\Organizado\2026\06\23\20260623_190605573_iOS.heic` — Created **16/08/2026 15:23:05**,
Modified **23/06/2026 20:30:11**, embedded capture date **23/06/2026** — was classified
under `2026\08\16` instead of `2026\06\23`. Reproduced in the real application (96 files
under `2026\08\16`, 78 HEIC; 84 of 210 Geral images affected).

### 11.2 Root cause
The file is a HEIC whose ISO-BMFF `ftyp` advertises the compatible brands
**`heix` / `MiHB` / `MiHA`**. exifr's HEIC container parser rejects this variant with
`Unknown file format` **before** reading the embedded EXIF item; `extractExifDate`
swallowed the error and returned `null`, so `resolveDate` correctly fell back to the
filesystem **Created** timestamp. The capture date existed in the file (embedded
EXIF/TIFF: `DateTimeOriginal 2026-06-23T19:06:05`, proven by independent extraction and by
Windows "Date taken") but was never reached by the only EXIF reader.

### 11.3 Correction
- `electron/dateResolution.cjs` — `extractExifDate` now has a **resilient embedded-EXIF
  fallback**: when exifr rejects an ISO-BMFF (HEIC/HEIF) container, it locates the
  embedded EXIF/TIFF blob inside the file and parses it directly with exifr (no new
  dependency). A **WARN** is logged when an image container is unreadable and no capture
  date could be recovered (auditability of the fallback).
- `resolveDate` now enforces **strict UNKNOWN**: only the configured `dateSources` (in
  order) are considered; no out-of-order fallback to a non-configured source and no
  fabricated date. Default order remains `exif → creation → modified`.
- `electron/main.cjs` — passes the logger into the scan's `resolveDate`, and records the
  **resolved archival date + source** (`archivedDate`, `dateSource`) in the canonical
  `.archive` file records (audit trail).
- `electron/main.cjs` `extractExifCatalog` — reuses the embedded-EXIF fallback so camera
  info (Rule 3) is also recovered for these HEIC variants.

### 11.4 Verification
- Unit: `dateResolution.test.cjs` (HEIC-variant resilient extraction, contradictory
  Created/Modified/EXIF → `2026-06-23`, strict UNKNOWN), `archiveIndex.test.cjs`
  (archivedDate/dateSource), rules source-lock. Vitest **1296/94**.
- Real Electron `suite-workspace-date.cjs`: the real HEIC (copied read-only) now lands at
  `2026\06\23` (index `archivedDate=2026-06-23`, `dateSource=exif`); all prior assertions
  green; regression m47/m47b/m48/m50/m54/m54a/workspace-fix green; Geral 918→918.

### 11.5 Remaining limitation
If a specific image container has an embedded EXIF/TIFF that is itself corrupt or absent,
the resilient path cannot recover a date and the strict policy resolves to `UNKNOWN`
(recorded, never fabricated).

---

## 12. Definitive evidence policy (filename dates + filesystem-transfer rule)

### 12.1 Scope
Implements the "definitive file-date evidence and conflict-resolution rule": collect
every available date, validate it, detect conflicts, and resolve exactly ONE probable
archival date per the evidence hierarchy below. `file.date` remains the single
downstream authority (Never Split a Day / plan / build / disc / verify / database /
catalog / labels).

### 12.2 Evidence collected
- EXIF capture tags (DateTimeOriginal / CreateDate / DateTimeDigitized / ModifyDate /
  DateTime), with the HEIC/HEIF resilient extraction from §11.
- Unambiguous **filename dates** (YYYYMMDD · YYYY-MM-DD · YYYY_MM_DD · YYYY.MM.DD ·
  DD-MM-YYYY · DD_MM_YYYY · DD.MM.YYYY), delimited by non-digit boundaries, validated
  by calendar round-trip and a 1900..(current year + 1) window (future dates rejected).
- Filesystem Created (birthtime) and Modified (mtime). **Accessed (atime) is never used.**

### 12.3 Conflict-resolution hierarchy
1. **Level 1 — EXIF capture metadata** (when enabled): strongest historical evidence.
2. **Level 2 — unambiguous filename date**: evaluated for every file.
3. **Level 3 — Modified**, when `Modified < Created` (filesystem-transfer indicator:
   content predates its creation on the current filesystem).
4. **Level 4 — Created** (fallback when no transfer signal exists; respects the
   configured creation/modified order when Modified ≥ Created).
5. **Level 5 — unknown** (never fabricated; never the current date; never Accessed).

Not an "oldest wins" rule: evidence quality + source type + consistency + temporal
plausibility. The configured `dateSources` (default `['exif','creation','modified']`)
defines which exif/creation/modified candidates are enabled; `filename` is an implicit
historical-evidence source. `dateSource` records `exif | filename | modified | creation`.

### 12.4 Conflict matrix (unit-tested)
A (all agree) → 23/06 · B (EXIF wins over Created) → 23/06 · C (filename wins) → 23/06 ·
D (Modified<Created transfer) → 23/06 · E (no transfer) → 16/08 · F (invalid EXIF
discarded) → 23/06 · G (implausible EXIF) → 23/06 · H (filename beats a later Modified)
→ 23/06 · I (EXIF beats filename) → 25/06 · J (no evidence) → unknown.

### 12.5 Verification
- Unit: `dateResolution.test.cjs` (22: hierarchy, filename patterns + rejections, matrix
  cases, HEIC resilience, strict UNKNOWN), source-lock regression. Vitest **1304/94**.
- Real Electron `suite-workspace-date.cjs`: photo (EXIF) → `2026/06/23`; real
  `20260623_190605573_iOS.heic` → `2026/06/23` (index `archivedDate=2026-06-23`,
  `dateSource=exif`); notes.txt (Modified<Created) → `2026/06/23` (modified); filename-dated
  `Report_2026-06-23.txt` → `2026/06/23` (filename); `plain.txt` (no transfer) →
  `2026/08/16` (creation).
- Full real Geral build: the three `20260623_*` HEIC → `2026/06/23`; `2026/06/23` folder
  created; 0 HEIC under `2026/08/16`; 598 files under `2026/08/16` via the transfer rule
  (their content date is 16/08) + 1 via Created; dateSource distribution exif=185 /
  filename=10 / modified=620 / creation=1; 18 audit WARNs for genuinely date-less images;
  Geral 918→918.