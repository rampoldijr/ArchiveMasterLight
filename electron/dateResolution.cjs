// Single authoritative Workspace date-resolution authority.
//
// One function (resolveDate) determines a file's effective ARCHIVAL DATE
// (YYYY-MM-DD). The resolved value (`file.date`) is the ONLY date consumed by
// the planner, "Never Split a Day", destination-path generation, reconciliation
// and reporting. Raw filesystem timestamps and embedded/filename capture metadata
// are inputs here — they must never be independently re-interpreted downstream.
//
// DEFINITIVE EVIDENCE POLICY (documented in
// docs/design/ARCHIVEMASTER_WORKSPACE_DATE_RESOLUTION_AND_RULES_CORRECTION.md):
//
//   RAW FILE
//      ↓
//   COLLECT DATE EVIDENCE (EXIF capture tags · unambiguous filename date ·
//                          filesystem Created · filesystem Modified)
//      ↓
//   VALIDATE EVIDENCE (unreadable/malformed/impossible/implausible → discarded)
//      ↓
//   DETECT CONFLICTS
//      ↓
//   RESOLVE PROBABLE ARCHIVAL DATE (hierarchy below)
//      ↓
//   file.date
//      ↓
//   NEVER SPLIT A DAY / PLAN / BUILD / CATALOG / DATABASE
//
// HIERARCHY (the "definitive" evidence-quality policy — NOT an "oldest wins" rule):
//   Level 1 — EXIF capture metadata (DateTimeOriginal/CreateDate/DateTimeDigitized/
//             ModifyDate/DateTime), when enabled and valid. Strongest historical
//             evidence of when an image was captured.
//   Level 2 — an unambiguous historical date encoded in the FILENAME
//             (YYYYMMDD · YYYY-MM-DD · YYYY_MM_DD · YYYY.MM.DD ·
//              DD-MM-YYYY · DD_MM_YYYY · DD.MM.YYYY). Evaluated for every file.
//   Level 3 — Modified, when Modified < Created (a strong filesystem-transfer
//             indicator: the content predates its creation on this filesystem).
//   Level 4 — Created (the filesystem fallback when no transfer signal exists).
//   Level 5 — unknown (never fabricated; never the current date; never Accessed).
//
// The configured `dateSources` array (default ['exif','creation','modified']) defines
// WHICH exif/creation/modified candidates are enabled; the hierarchy above decides
// HOW enabled evidence is weighted. `filename` is an implicit historical-evidence
// source evaluated for every file (it is not one of the togglable Workspace sources).
const path = require('path');
const fs = require('fs/promises');
const { isImageExtension } = require('./extensions.cjs');

let exifr = null;
try { exifr = require('exifr'); } catch { /* optional dependency */ }

// EXIF date tags, in capture-date trustworthiness order. exifr may expose the
// generic DateTime tag (0x0132) under the translated key 'ModifyDate', so both
// are included.
const EXIF_DATE_TAGS = ['DateTimeOriginal', 'CreateDate', 'DateTimeDigitized', 'ModifyDate', 'DateTime'];

function isImagePath(filePath) {
  return isImageExtension(path.extname(filePath));
}

function toIsoDate(date) {
  if (!date || Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

// Normalize an EXIF date value to a validated YYYY-MM-DD. Returns null when the
// value is missing, unparseable, or implausible (a capture date more than one
// year in the future is rejected — a camera clock cannot legitimately be there).
function normalizeExifDate(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  if (date.getFullYear() > new Date().getFullYear() + 1) return null;
  return toIsoDate(date);
}

function firstExifDate(exif) {
  if (!exif || typeof exif !== 'object') return null;
  for (const tag of EXIF_DATE_TAGS) {
    if (exif[tag]) return exif[tag];
  }
  return null;
}

// Parse an EXIF-bearing input (a file path or a raw EXIF/TIFF buffer) and return
// the first recognized capture-date value. Tries a picked parse first, then a
// full parse (some containers expose date tags only through a full parse).
async function parseExifDateValue(input) {
  try {
    let exif = await exifr.parse(input, { pick: EXIF_DATE_TAGS });
    if (!exif || !firstExifDate(exif)) {
      exif = await exifr.parse(input);
    }
    return firstExifDate(exif);
  } catch {
    return null;
  }
}

// Locate an embedded EXIF/TIFF blob inside an ISO-BMFF (HEIC/HEIF) file. exifr's
// container parser rejects some HEIC brand variants before reading the EXIF item;
// the EXIF/TIFF payload is still present inside the file. Returns a Buffer slice
// starting at the TIFF header, or null when the file is not ISO-BMFF or contains
// no TIFF header.
async function extractEmbeddedExifBlob(filePath) {
  let buf;
  try {
    buf = await fs.readFile(filePath);
  } catch {
    return null;
  }
  if (buf.length < 12) return null;
  if (buf.toString('latin1', 4, 8) !== 'ftyp') return null; // only ISO-BMFF containers
  for (let i = 0; i < buf.length - 4; i += 1) {
    // TIFF little-endian (II*\0) or big-endian (MM\0*)
    if (buf[i] === 0x49 && buf[i + 1] === 0x49 && buf[i + 2] === 0x2a && buf[i + 3] === 0x00) return buf.subarray(i);
    if (buf[i] === 0x4d && buf[i + 1] === 0x4d && buf[i + 2] === 0x00 && buf[i + 3] === 0x2a) return buf.subarray(i);
  }
  return null;
}

// Extract a trustworthy embedded capture date for an image.
// Two-tier container parse (picked, then full), then — when exifr rejects the
// container (e.g. heix/MiHB/MiHA HEIC variants) — an embedded EXIF/TIFF extraction
// fallback so a real capture date is not lost. `log` (optional) receives a WARN
// message only when an image container is unreadable AND no capture date could be
// recovered, so the deterministic fallback to filesystem dates is auditable.
async function extractExifDate(filePath, log) {
  if (!exifr) return null;
  const warn = typeof log === 'function' ? log : () => {};

  let containerFailed = false;
  let dateStr = await parseExifDateValue(filePath);
  if (!dateStr) {
    // Full-parse fallback also failed. Distinguish "container unreadable" from
    // "parsed fine but no date tag present".
    try {
      await exifr.parse(filePath, { pick: EXIF_DATE_TAGS });
    } catch {
      containerFailed = true;
    }
  }
  if (dateStr) return normalizeExifDate(dateStr);

  if (containerFailed) {
    // exifr rejected the container — recover the embedded EXIF/TIFF blob.
    try {
      const blob = await extractEmbeddedExifBlob(filePath);
      if (blob) {
        const embedded = await parseExifDateValue(blob);
        if (embedded) return normalizeExifDate(embedded);
      }
      warn(`EXIF date extraction failed for ${filePath} (unsupported image container); a filesystem date will be used as fallback.`);
    } catch {
      warn(`EXIF date extraction failed for ${filePath} (unsupported image container); a filesystem date will be used as fallback.`);
    }
  }
  return null;
}

// Build a validated canonical YYYY-MM-DD from year/month/day parts. Rejects
// impossible calendar dates (e.g. Feb 30) and implausible years (outside a broad
// 1900..(current year + 1) window, so future dates are never fabricated).
function buildDateFromParts(y, m, d) {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
  if (y < 1900 || y > new Date().getFullYear() + 1) return null;
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

// Detect an unambiguous historical date encoded in a filename.
// Supported patterns (delimited by non-digit boundaries):
//   YYYYMMDD · YYYY-MM-DD · YYYY_MM_DD · YYYY.MM.DD · DD-MM-YYYY · DD_MM_YYYY · DD.MM.YYYY
// Ambiguous numeric sequences are rejected (calendar validation + year window).
function extractFilenameDate(fileName) {
  if (!fileName || typeof fileName !== 'string') return null;
  const base = fileName.replace(/\\/g, '/').split('/').pop() || fileName;

  // YYYYMMDD (8 consecutive digits)
  const compact = base.match(/(?:^|[^0-9])(\d{4})(\d{2})(\d{2})(?:[^0-9]|$)/);
  if (compact) {
    const d = buildDateFromParts(Number(compact[1]), Number(compact[2]), Number(compact[3]));
    if (d) return d;
  }
  // YYYY-MM-DD / YYYY_MM_DD / YYYY.MM.DD
  const ymd = base.match(/(?:^|[^0-9])(\d{4})[-_.](\d{2})[-_.](\d{2})(?:[^0-9]|$)/);
  if (ymd) {
    const d = buildDateFromParts(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]));
    if (d) return d;
  }
  // DD-MM-YYYY / DD_MM_YYYY / DD.MM.YYYY
  const dmy = base.match(/(?:^|[^0-9])(\d{2})[-_.](\d{2})[-_.](\d{4})(?:[^0-9]|$)/);
  if (dmy) {
    const d = buildDateFromParts(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]));
    if (d) return d;
  }
  return null;
}

// Resolve a file's effective archival date using the definitive evidence hierarchy.
// @param stats        fs.Stats-like object (birthtime/mtime used; atime is never used).
// @param filePath     absolute path (extension + EXIF read for images; basename for filename dates).
// @param dateSources  ordered DateSource[] preference, e.g. ['exif','creation','modified'].
// @param extractExif  whether EXIF extraction is enabled for this file.
// @param log          optional logger for EXIF-reader warnings.
//
// MB50.04 — this is the SINGLE classification engine. `classifyDate` returns the
// full, auditable classification (resolved date + source + evidence + conflict +
// state). `resolveDate` is a thin view over the same engine that preserves the
// original `{ date, source }` contract for downstream consumers. There is exactly
// ONE hierarchy implementation — never a second date-resolution engine.
async function classifyDate(stats, filePath, dateSources, extractExif, log) {
  const isImage = isImagePath(filePath);
  const birthtime = toIsoDate(stats.birthtime);
  const mtime = toIsoDate(stats.mtime);
  // Accessed/atime is NEVER read or used as date evidence (frozen invariant).
  const accessedDate = null;
  const sources = Array.isArray(dateSources) ? dateSources : [];
  const useExif = sources.includes('exif');
  const useCreation = sources.includes('creation');
  const useModified = sources.includes('modified');
  const exifDate = isImage && extractExif ? await extractExifDate(filePath, log) : null;
  const filenameDate = extractFilenameDate(path.basename(filePath));
  // Evidence conflict: two or more distinct non-null evidence dates were present.
  const distinct = new Set([exifDate, filenameDate, birthtime, mtime].filter(Boolean));
  const evidenceConflict = distinct.size > 1;

  let resolved;
  // Level 1 — internal capture metadata (EXIF). Strongest historical evidence.
  if (useExif && exifDate) resolved = { date: exifDate, source: 'exif' };
  // Level 2 — unambiguous historical filename date (evaluated for every file).
  else if (filenameDate) resolved = { date: filenameDate, source: 'filename' };
  // Level 3/4 — filesystem, definitive transfer-aware rule.
  else if (useCreation && useModified && birthtime && mtime) {
    // Modified < Created strongly indicates the file was transferred/copied onto
    // this filesystem after its original creation → prefer Modified.
    if (mtime < birthtime) resolved = { date: mtime, source: 'modified' };
    // No transfer signal: respect the configured creation/modified order.
    else {
      for (const s of sources) {
        if (s === 'creation' && birthtime) { resolved = { date: birthtime, source: 'creation' }; break; }
        if (s === 'modified' && mtime) { resolved = { date: mtime, source: 'modified' }; break; }
      }
    }
  } else if (useCreation && birthtime) {
    resolved = { date: birthtime, source: 'creation' };
  } else if (useModified && mtime) {
    resolved = { date: mtime, source: 'modified' };
  }

  if (!resolved) resolved = { date: 'unknown', source: null };

  return {
    date: resolved.date,
    source: resolved.source,
    classification: resolved.date === 'unknown' ? 'unknown' : 'classified',
    // Full auditable evidence set (created/modified are historical inputs;
    // accessedDate is null as atime is never read or used in date resolution).
    exifDate,
    filenameDate,
    createdDate: birthtime,
    modifiedDate: mtime,
    accessedDate,
    evidenceConflict,
  };
}

// MB50.04 — compatibility view: the original `{ date, source }` contract. All
// downstream consumers (planner, Never Split a Day, destination paths, catalog,
// reports) continue to read ONLY `file.date` / `file.dateSourceUsed`.
async function resolveDate(stats, filePath, dateSources, extractExif, log) {
  const classification = await classifyDate(stats, filePath, dateSources, extractExif, log);
  return { date: classification.date, source: classification.source };
}

module.exports = {
  resolveDate,
  classifyDate,
  extractExifDate,
  extractEmbeddedExifBlob,
  extractFilenameDate,
  toIsoDate,
  isImagePath,
  normalizeExifDate,
  EXIF_DATE_TAGS,
};