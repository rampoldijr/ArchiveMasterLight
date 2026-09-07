// Workspace date-resolution authority — unit tests.
//
// The scan resolves each file's effective ARCHIVAL DATE through a single
// authority (electron/dateResolution.cjs). These tests lock the definitive
// evidence policy (EXIF capture → unambiguous filename date → transfer-aware
// filesystem → unknown), the HEIC/HEIF container resilience, the strict-UNKNOWN
// behaviour, and the "Never Split a Day consumes the resolved date" contract.
// Uses global describe/it/expect (vitest.config.ts globals: true).
const { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync, statSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { writeExifFixture, buildHeicLike } = require('../../scripts/e2e/exifFixtures.cjs');
const { resolveDate, extractExifDate, extractFilenameDate, normalizeExifDate, EXIF_DATE_TAGS } = require('../../electron/dateResolution.cjs');

let dir;
let fx;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'am-dateres-'));
  fx = writeExifFixture(dir, ['dto.jpg', 'dt.jpg', 'future.jpg', 'plain.jpg', 'notes.txt', 'real-like.heic']);
  // Extra filename-evidence fixtures.
  fx['Report_2026-06-23.txt'] = (() => { const p = join(dir, 'Report_2026-06-23.txt'); writeFileSync(p, 'x'); return p; })();
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

// Stats object mirroring the scan's synthetic stats (birthtime/mtime only; the
// resolver needs no more than these). atime is never consulted.
function stats(created = '2026-08-16T15:23:05Z', modified = '2026-06-23T20:30:11Z') {
  return { birthtime: created ? new Date(created) : null, mtime: modified ? new Date(modified) : null };
}

const DEFAULT_SOURCES = ['exif', 'creation', 'modified'];

describe('dateResolution — definitive hierarchy', () => {
  it('Level 1 — EXIF capture date beats a conflicting filesystem Created (physical failure scenario)', async () => {
    // Created = 2026-08-16, Modified = 2026-06-23, Date Taken = 2026-06-23 → 2026-06-23 (exif).
    const r = await resolveDate(stats(), fx['dto.jpg'], DEFAULT_SOURCES, true);
    expect(r).toEqual({ date: '2026-06-23', source: 'exif' });
  });

  it('Level 1 — EXIF beats filename evidence (Case I)', async () => {
    const heic = join(dir, 'real-like.heic'); // name has no date; use a dated name to prove EXIF wins
    const dated = join(dir, 'IMG_2099_06_23.jpg');
    writeFileSync(dated, readFileSync(heic));
    const r = await resolveDate(stats(), dated, DEFAULT_SOURCES, true);
    // EXIF DateTimeOriginal 2026-06-23 is authoritative over the 2099 filename date.
    expect(r).toEqual({ date: '2026-06-23', source: 'exif' });
  });

  it('Level 2 — unambiguous filename date is used when EXIF is unavailable (Case C/H)', async () => {
    const r = await resolveDate(stats('2026-08-16T15:23:05Z', '2026-06-25T20:30:11Z'), fx['Report_2026-06-23.txt'], DEFAULT_SOURCES, true);
    expect(r).toEqual({ date: '2026-06-23', source: 'filename' });
  });

  it('Level 3 — Modified wins over Created when Modified < Created (filesystem transfer, Case D)', async () => {
    const r = await resolveDate(stats(), fx['notes.txt'], DEFAULT_SOURCES, true);
    expect(r).toEqual({ date: '2026-06-23', source: 'modified' });
  });

  it('Level 4 — Created is the fallback when no transfer signal exists (Case E)', async () => {
    const r = await resolveDate(stats('2026-08-16T15:23:05Z', '2026-08-16T20:30:11Z'), fx['notes.txt'], DEFAULT_SOURCES, true);
    expect(r).toEqual({ date: '2026-08-16', source: 'creation' });
  });

  it('Level 5 — unknown when no configured evidence is available (Case J)', async () => {
    const r = await resolveDate(stats(null, null), fx['notes.txt'], DEFAULT_SOURCES, true);
    expect(r).toEqual({ date: 'unknown', source: null });
  });

  it('is deterministic: same input always yields the same resolved date', async () => {
    const a = await resolveDate(stats(), fx['dto.jpg'], DEFAULT_SOURCES, true);
    const b = await resolveDate(stats(), fx['dto.jpg'], DEFAULT_SOURCES, true);
    expect(a).toEqual(b);
  });
});

describe('dateResolution — EXIF handling', () => {
  it('extracts DateTimeOriginal', async () => {
    const r = await resolveDate(stats(), fx['dto.jpg'], ['exif'], true);
    expect(r.date).toBe('2026-06-23');
    expect(r.source).toBe('exif');
  });

  it('extracts a generic DateTime tag (no DateTimeOriginal)', async () => {
    const r = await resolveDate(stats(), fx['dt.jpg'], ['exif'], true);
    expect(r.date).toBe('2026-06-23');
    expect(r.source).toBe('exif');
  });

  it('rejects an implausible (future) EXIF date and falls back to the transfer-aware filesystem (Case G)', async () => {
    const r = await resolveDate(stats(), fx['future.jpg'], DEFAULT_SOURCES, true);
    expect(r).toEqual({ date: '2026-06-23', source: 'modified' }); // Modified < Created
  });

  it('ignores EXIF when extractExif is disabled AND exif is not a requested source (transfer-aware)', async () => {
    const r = await resolveDate(stats(), fx['dto.jpg'], ['creation', 'modified'], false);
    expect(r).toEqual({ date: '2026-06-23', source: 'modified' }); // Modified < Created
  });
});

describe('dateResolution — filename date detection', () => {
  it('recognizes unambiguous patterns', () => {
    expect(extractFilenameDate('20260623_190605573_iOS.heic')).toBe('2026-06-23');
    expect(extractFilenameDate('IMG_20260623_190605.jpg')).toBe('2026-06-23');
    expect(extractFilenameDate('Photo_2026-06-23.jpg')).toBe('2026-06-23');
    expect(extractFilenameDate('Photo_2026_06_23.jpg')).toBe('2026-06-23');
    expect(extractFilenameDate('Photo_2026.06.23.jpg')).toBe('2026-06-23');
    expect(extractFilenameDate('Report_23-06-2026.pdf')).toBe('2026-06-23');
    expect(extractFilenameDate('Report_23_06_2026.pdf')).toBe('2026-06-23');
    expect(extractFilenameDate('Report_23.06.2026.pdf')).toBe('2026-06-23');
  });

  it('rejects ambiguous, invalid, impossible and implausible sequences', () => {
    expect(extractFilenameDate('12345678')).toBeNull();
    expect(extractFilenameDate('f000.bin')).toBeNull();
    expect(extractFilenameDate('DSC00123.jpg')).toBeNull();
    expect(extractFilenameDate('2099-01-01.pdf')).toBeNull(); // future
    expect(extractFilenameDate('30-02-2026.pdf')).toBeNull(); // impossible calendar
    expect(extractFilenameDate('2026-13-01.pdf')).toBeNull(); // invalid month
    expect(extractFilenameDate('version_2024.pdf')).toBeNull(); // year alone
  });

  it('is normalized to the canonical YYYY-MM-DD representation', () => {
    expect(extractFilenameDate('Report_23-06-2026.pdf')).toBe('2026-06-23');
    expect(extractFilenameDate('20260623_190605573_iOS.heic')).toBe('2026-06-23');
  });
});

describe('dateResolution — HEIC/HEIF container variants exifr rejects (real-world failure)', () => {
  it('extracts the embedded EXIF capture date from a heix/MiHB/MiHA ISO-BMFF container', async () => {
    expect(fx['real-like.heic']).toBeTruthy();
    const d = await extractExifDate(fx['real-like.heic']);
    expect(d).toBe('2026-06-23');
  });

  it('resolves the contradictory real-file scenario to the EXIF date (not Created)', async () => {
    const r = await resolveDate(stats(), fx['real-like.heic'], DEFAULT_SOURCES, true);
    expect(r).toEqual({ date: '2026-06-23', source: 'exif' });
  });

  it('resolves the exact real file from the canonical dataset (read-only copy) to 2026-06-23', async () => {
    const real = 'C:\\ronaldo-dev\\Arquivos para Teste\\Geral\\Organizado\\2026\\06\\23\\20260623_190605573_iOS.heic';
    if (!existsSync(real)) return; // dataset not present → skip
    const tmp = mkdtempSync(join(tmpdir(), 'am-dateres-real-'));
    const copy = join(tmp, 'real.heic');
    writeFileSync(copy, readFileSync(real));
    try {
      const d = await extractExifDate(copy);
      expect(d).toBe('2026-06-23');
      const st = statSync(copy);
      const r = await resolveDate({ birthtime: st.birthtime, mtime: st.mtime }, copy, DEFAULT_SOURCES, true);
      expect(r).toEqual({ date: '2026-06-23', source: 'exif' });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('dateResolution — strict UNKNOWN (no out-of-order fallback)', () => {
  it('uses only the configured sources in the configured order', async () => {
    const r = await resolveDate(stats(), fx['dto.jpg'], ['modified', 'creation'], true);
    expect(r.date).toBe('2026-06-23');
    expect(r.source).toBe('modified'); // transfer rule (Modified < Created) also applies
  });

  it('never falls back to a source that is not in the configured priority', async () => {
    const r = await resolveDate({ birthtime: new Date('2026-08-16T15:23:05Z'), mtime: null }, fx['dto.jpg'], ['modified'], true);
    expect(r).toEqual({ date: 'unknown', source: null });
  });

  it('never fabricates a date when no configured source is available', async () => {
    const r = await resolveDate({ birthtime: null, mtime: null }, fx['notes.txt'], DEFAULT_SOURCES, true);
    expect(r).toEqual({ date: 'unknown', source: null });
  });
});

describe('dateResolution — expose tags for EXIF reading', () => {
  it('exposes the EXIF capture-date tag set', () => {
    expect(EXIF_DATE_TAGS).toEqual(['DateTimeOriginal', 'CreateDate', 'DateTimeDigitized', 'ModifyDate', 'DateTime']);
  });

  it('normalizeExifDate validates and rejects implausible values', () => {
    expect(normalizeExifDate('2026-06-23T20:30:11Z')).toBe('2026-06-23');
    expect(normalizeExifDate('garbage')).toBeNull();
    expect(normalizeExifDate(null)).toBeNull();
    expect(normalizeExifDate('2099-01-01T00:00:00Z')).toBeNull();
  });
});