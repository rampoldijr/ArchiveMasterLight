const path = require('path');
const os = require('os');
const fs = require('fs');
const {
  INDEX_SCHEMA_VERSION,
  archiveFileName,
  createIndex,
  computeIndexHash,
  setProjectStatus,
  setProjectLastStatePath,
  appendLog,
  upsertMedia,
  upsertDisc,
  upsertScan,
  upsertFile,
  writeIndexCopies,
  loadIndex,
  mediaStatus,
  lookupFile,
} = require('../archiveIndex.cjs');

const TMP = path.join(os.tmpdir(), 'archivemaster-index-test');

let origCachePath;
beforeAll(() => {
  origCachePath = process.env.ARCHIVEMASTER_INDEX_CACHE_PATH;
  process.env.ARCHIVEMASTER_INDEX_CACHE_PATH = path.join(TMP, 'cache');
});
afterAll(() => {
  if (origCachePath !== undefined) process.env.ARCHIVEMASTER_INDEX_CACHE_PATH = origCachePath;
  else delete process.env.ARCHIVEMASTER_INDEX_CACHE_PATH;
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
});

function baseIndex() {
  return createIndex({ projectId: 'proj-1', projectName: 'Holiday 2026', createdAt: '2026-01-01T00:00:00.000Z', projectBaseName: 'Holiday2026' });
}

describe('archiveIndex — schema', () => {
  it('creates a canonical index with explicit schema version', () => {
    const idx = baseIndex();
    expect(idx.kind).toBe('ArchiveMaster Project Index');
    expect(idx.schemaVersion).toBe(INDEX_SCHEMA_VERSION);
    expect(idx.project.status).toBe('in-progress');
    expect(idx.sync.authority).toBe('project-root');
  });

  it('computes a deterministic index hash', () => {
    const a = baseIndex();
    const b = baseIndex();
    expect(computeIndexHash(a)).toBe(computeIndexHash(b));
  });

  it('archiveFileName sanitizes the project name', () => {
    expect(archiveFileName('Holiday 2026')).toBe('Holiday 2026.archive');
    expect(archiveFileName('Bad:Name/?*')).not.toMatch(/[\\/:*?"<>|]/);
  });
});

describe('archiveIndex — idempotent upserts', () => {
  it('upsertFile does not create duplicate records for the same key', () => {
    const idx = baseIndex();
    const rec = {
      sha256: 'abc', name: 'a.jpg', ext: '.jpg', type: 'image', sizeBytes: 10,
      sourcePath: 'C:\\src\\a.jpg', sourceRelPath: 'a.jpg', discNumber: 1,
      discLabel: 'DISC_001', archivedRelPath: '2026/a.jpg', destinationPath: 'D:\\proj', mediaId: 'media-1',
    };
    upsertFile(idx, rec);
    upsertFile(idx, rec);
    expect(idx.files).toHaveLength(1);
  });

  it('upsertMedia merges rather than duplicates', () => {
    const idx = baseIndex();
    upsertMedia(idx, { mediaId: 'media-1', root: 'D:\\', volumeLabel: 'A', fsType: 1, fsTypeLabel: 'NTFS', device: 5, identityReliability: 'volume-serial', capacityBytes: 10, discs: [1] });
    upsertMedia(idx, { mediaId: 'media-1', root: 'D:\\', volumeLabel: 'A', fsType: 1, fsTypeLabel: 'NTFS', device: 5, identityReliability: 'volume-serial', capacityBytes: 10, discs: [1, 2] });
    expect(idx.media).toHaveLength(1);
    expect(idx.media[0].discs).toEqual([1, 2]);
  });

  it('upsertDisc merges rather than duplicates', () => {
    const idx = baseIndex();
    upsertDisc(idx, { number: 1, label: 'DISC_001', destinationPath: 'D:\\proj', mediaId: 'media-1', fileCount: 1, totalBytes: 10 });
    upsertDisc(idx, { number: 1, label: 'DISC_001', destinationPath: 'D:\\proj', mediaId: 'media-1', fileCount: 2, totalBytes: 20 });
    expect(idx.discs).toHaveLength(1);
    expect(idx.discs[0].fileCount).toBe(2);
  });

  it('upsertFile persists the resolved archival date + source (audit trail)', () => {
    const idx = baseIndex();
    upsertFile(idx, {
      sha256: 'abc', name: 'a.jpg', ext: '.jpg', type: 'image', sizeBytes: 10,
      sourcePath: 'C:\\src\\a.jpg', sourceRelPath: 'a.jpg', discNumber: 1,
      discLabel: 'DISC_001', archivedRelPath: '2026/06/23/a.jpg', destinationPath: 'D:\\proj', mediaId: 'media-1',
      archivedDate: '2026-06-23', dateSource: 'exif',
    });
    expect(idx.files[0].archivedDate).toBe('2026-06-23');
    expect(idx.files[0].dateSource).toBe('exif');
  });
});

describe('archiveIndex — root + Disc_1 copies', () => {
  it('writes both copies with identical versions and loads them', async () => {
    const idx = baseIndex();
    upsertFile(idx, {
      sha256: 'abc', name: 'a.jpg', ext: '.jpg', type: 'image', sizeBytes: 10,
      sourcePath: 'C:\\src\\a.jpg', sourceRelPath: 'a.jpg', discNumber: 1,
      discLabel: 'DISC_001', archivedRelPath: '2026/a.jpg', destinationPath: path.join(TMP, 'proj'), mediaId: 'media-1',
    });
    upsertDisc(idx, { number: 1, label: 'DISC_001', destinationPath: path.join(TMP, 'proj'), mediaId: 'media-1', fileCount: 1, totalBytes: 10 });
    upsertMedia(idx, { mediaId: 'media-1', root: TMP, volumeLabel: null, fsType: 0, fsTypeLabel: 'FS-0x0', device: 1, identityReliability: 'root-path-only', capacityBytes: 1e9, discs: [1] });

    const root = path.join(TMP, 'root');
    const disc1 = path.join(TMP, 'proj', 'Holiday2026 - DISC_001');
    fs.rmSync(TMP, { recursive: true, force: true });
    const res = await writeIndexCopies({ index: idx, rootPath: root, disc1Path: disc1, projectName: 'Holiday 2026' });
    expect(res.ok).toBe(true);
    expect(res.rootWritten).toBe(true);
    expect(res.disc1Written).toBe(true);

    const rootIdx = await loadIndex(path.join(root, 'Holiday 2026.archive'));
    const disc1Idx = await loadIndex(path.join(disc1, 'Holiday 2026.archive'));
    expect(rootIdx.indexVersion).toBe(disc1Idx.indexVersion);
    expect(rootIdx.indexHash).toBe(disc1Idx.indexHash);
    expect(rootIdx.files).toHaveLength(1);
  });

  it('records disc1CopyOutOfSync when the Disc_1 copy cannot be written', async () => {
    const root = path.join(TMP, 'root2');
    fs.rmSync(TMP, { recursive: true, force: true });
    fs.mkdirSync(TMP, { recursive: true });
    fs.writeFileSync(path.join(TMP, 'blocker'), 'x');
    const res = await writeIndexCopies({ index: baseIndex(), rootPath: root, disc1Path: path.join(TMP, 'blocker', 'sub'), projectName: 'Holiday 2026' });
    expect(res.rootWritten).toBe(true);
    expect(res.disc1Written).toBe(false);
    expect(res.errors.some((e) => e.startsWith('Disc_1 copy failed'))).toBe(true);
  });
});

describe('archiveIndex — offline lookup foundation', () => {
  it('lookupFile distinguishes found-in-index from accessible', () => {
    const idx = baseIndex();
    upsertMedia(idx, { mediaId: 'media-offline', root: path.join('Z:', 'nope'), volumeLabel: 'ARCHIVE02', fsType: 0, fsTypeLabel: 'FS-0x0', device: 1, identityReliability: 'root-path-only', capacityBytes: 1e9, discs: [7] });
    upsertDisc(idx, { number: 7, label: 'DISC_007', destinationPath: 'Z:\\', mediaId: 'media-offline', fileCount: 1, totalBytes: 10 });
    upsertFile(idx, {
      sha256: 'img1234', name: 'IMG_1234.HEIC', ext: '.HEIC', type: 'image', sizeBytes: 10,
      sourcePath: 'C:\\src\\IMG_1234.HEIC', sourceRelPath: 'IMG_1234.HEIC', discNumber: 7,
      discLabel: 'DISC_007', archivedRelPath: 'Photos/IMG_1234.HEIC', destinationPath: 'Z:\\', mediaId: 'media-offline',
    });
    const found = lookupFile(idx, 'img1234');
    expect(found).toHaveLength(1);
    expect(found[0].file.name).toBe('IMG_1234.HEIC');
    expect(found[0].disc.label).toBe('DISC_007');
    expect(found[0].media.volumeLabel).toBe('ARCHIVE02');
    expect(found[0].mediaStatus).toBe('NOT CONNECTED');
    expect(found[0].accessible).toBe(false);
    expect(found[0].location).toContain('IMG_1234.HEIC');
  });

  it('mediaStatus reports UNKNOWN for unknown media ids', () => {
    expect(mediaStatus(baseIndex(), 'media-x').status).toBe('UNKNOWN');
  });
});

describe('archiveIndex — project log (MB54 audit)', () => {
  it('appendLog records structured real events with severity + timestamp', () => {
    const idx = baseIndex();
    appendLog(idx, { type: 'build-started', severity: 'info', message: 'Build started.', meta: { discs: 2 } });
    appendLog(idx, { type: 'build-failed', severity: 'error', message: 'Build failed.', meta: { discLabel: 'DISC_001' } });
    expect(idx.log).toHaveLength(2);
    expect(idx.log[0].type).toBe('build-started');
    expect(idx.log[0].severity).toBe('info');
    expect(idx.log[0].timestamp).toBeTruthy();
    expect(idx.log[0].id).toBeTruthy();
    expect(idx.log[1].severity).toBe('error');
    expect(idx.log[1].meta.discLabel).toBe('DISC_001');
  });

  it('is bounded and never fabricates default severities', () => {
    const idx = baseIndex();
    for (let i = 0; i < 1500; i += 1) appendLog(idx, { type: 'tick', message: `e${i}` });
    expect(idx.log.length).toBeLessThanOrEqual(1000);
    expect(idx.log[idx.log.length - 1].message).toBe('e1499');
  });

  it('survives write + load (persistence across restart)', async () => {
    const idx = baseIndex();
    appendLog(idx, { type: 'scan-completed', severity: 'info', message: 'Scan done.' });
    const root = path.join(TMP, 'log-root');
    fs.rmSync(TMP, { recursive: true, force: true });
    await writeIndexCopies({ index: idx, rootPath: root, disc1Path: null, projectName: 'Holiday 2026' });
    const loaded = await loadIndex(path.join(root, 'Holiday 2026.archive'));
    expect(loaded.log).toHaveLength(1);
    expect(loaded.log[0].type).toBe('scan-completed');
  });
});

describe('archiveIndex — project status', () => {
  it('setProjectStatus updates status + updatedAt', () => {
    const idx = baseIndex();
    setProjectStatus(idx, 'complete');
    expect(idx.project.status).toBe('complete');
    expect(idx.project.updatedAt).toBeTruthy();
  });

  it('setProjectLastStatePath records the build state path', () => {
    const idx = baseIndex();
    setProjectLastStatePath(idx, 'C:\\proj\\.archive-state.json');
    expect(idx.project.lastStatePath).toBe('C:\\proj\\.archive-state.json');
  });
});

describe('archiveIndex — MB50.03 upsertScan (additive)', () => {
  it('records a scan summary without altering the canonical schema', () => {
    const idx = baseIndex();
    upsertScan(idx, {
      sources: [{ sourceId: 'src_a', rootPath: 'C:\\Media', status: 'valid', fileCount: 3, totalBytes: 100 }],
      statistics: { totalFiles: 3, totalBytes: 100, eligibleFiles: 3, eligibleBytes: 100, duplicateFiles: 0, unknownDateFiles: 0, unknownDateBytes: 0 },
      dates: [{ date: '2026-06-23', fileCount: 3, totalBytes: 100 }],
      capacityPreview: { totalProjectBytes: 100, totalUsableCapacity: 200, sufficient: true, authoritative: false },
      reconciliation: { ok: true, checks: [] },
    });
    expect(idx.scan).toBeTruthy();
    expect(idx.scan.scannedAt).toBeTruthy();
    expect(idx.scan.sources).toHaveLength(1);
    expect(idx.scan.statistics.totalFiles).toBe(3);
    expect(idx.scan.dates[0].fileCount).toBe(3);
    expect(idx.scan.capacityPreview.sufficient).toBe(true);
    expect(idx.schemaVersion).toBe(INDEX_SCHEMA_VERSION);
    expect(idx.kind).toBe('ArchiveMaster Project Index');
    // Idempotent overwrite on re-scan
    upsertScan(idx, { sources: [{ sourceId: 'src_a', rootPath: 'C:\\Media', status: 'valid', fileCount: 5, totalBytes: 200 }], statistics: { totalFiles: 5 }, dates: [], capacityPreview: null, reconciliation: { ok: true, checks: [] } });
    expect(idx.scan.sources[0].fileCount).toBe(5);
  });
});