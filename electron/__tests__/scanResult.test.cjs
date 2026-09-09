const path = require('path');
const {
  deterministicSort,
  duplicateStatusByPath,
  buildDateGroups,
  buildStatistics,
  reconcile,
  buildCapacityPreview,
  buildScanResult,
} = require('../scanResult.cjs');

function file(pathName, date, sizeBytes, extra = {}) {
  return { path: pathName, name: path.basename(pathName), date, sizeBytes, dateSourceUsed: extra.dateSourceUsed || 'creation', sha256: extra.sha256 || null, ...extra };
}

describe('scanResult — deterministicSort (MB50.03 §16)', () => {
  it('sorts by date asc, UNKNOWN last, then name asc, then path asc', () => {
    const files = [
      file('C:\\x\\b.jpg', '2026-06-23', 1),
      file('C:\\x\\unknown1.bin', 'unknown', 1),
      file('C:\\x\\a.jpg', '2026-06-21', 1),
      file('C:\\x\\c.jpg', '2026-06-23', 1),
      file('C:\\x\\a.jpg', '2026-06-22', 1),
      file('C:\\x\\unknown2.bin', 'unknown', 1),
    ];
    const ordered = deterministicSort(files);
    const dates = ordered.map((f) => f.date);
    expect(dates).toEqual(['2026-06-21', '2026-06-22', '2026-06-23', '2026-06-23', 'unknown', 'unknown']);
    // tie-breaker: same date + same name → path asc
    const dup = deterministicSort([
      file('C:\\y\\a.jpg', '2026-06-21', 1),
      file('C:\\x\\a.jpg', '2026-06-21', 1),
    ]);
    expect(dup.map((f) => f.path)).toEqual(['C:\\x\\a.jpg', 'C:\\y\\a.jpg']);
  });
});

describe('scanResult — duplicateStatusByPath', () => {
  it('marks removed files duplicate and kept files unique', () => {
    const groups = [{ kept: { path: 'C:\\k.jpg' }, removed: [{ path: 'C:\\r1.jpg' }, { path: 'C:\\r2.jpg' }] }];
    const { statusMap, removedPaths } = duplicateStatusByPath(groups);
    expect(statusMap.get('C:\\k.jpg')).toBe('unique');
    expect(statusMap.get('C:\\r1.jpg')).toBe('duplicate');
    expect(removedPaths.size).toBe(2);
  });
});

describe('scanResult — buildDateGroups (MB50.03 §15/§17)', () => {
  it('groups files per date with bytes, chronologically, unknown last', () => {
    const files = [
      file('C:\\b.jpg', '2026-06-23', 300),
      file('C:\\a.jpg', '2026-06-21', 100),
      file('C:\\c.jpg', '2026-06-23', 200),
      file('C:\\u.bin', 'unknown', 50),
    ];
    const groups = buildDateGroups(files);
    expect(groups).toEqual([
      { date: '2026-06-21', fileCount: 1, totalBytes: 100 },
      { date: '2026-06-23', fileCount: 2, totalBytes: 500 },
      { date: 'unknown', fileCount: 1, totalBytes: 50 },
    ]);
  });
});

describe('scanResult — buildStatistics (MB50.03 §14)', () => {
  it('computes totals, eligible, duplicates and unknown counts', () => {
    const files = [
      file('C:\\k.jpg', '2026-06-21', 100),
      file('C:\\r1.jpg', '2026-06-21', 100),
      file('C:\\u.bin', 'unknown', 50),
    ];
    const removed = new Set(['C:\\r1.jpg']);
    const stats = buildStatistics(files, removed);
    expect(stats.totalFiles).toBe(3);
    expect(stats.totalBytes).toBe(250);
    expect(stats.eligibleFiles).toBe(2);
    expect(stats.eligibleBytes).toBe(150);
    expect(stats.duplicateFiles).toBe(1);
    expect(stats.unknownDateFiles).toBe(1);
    expect(stats.unknownDateBytes).toBe(50);
  });
});

describe('scanResult — reconcile (MB50.03 §28)', () => {
  it('passes when sums agree', () => {
    const files = [file('C:\\a.jpg', '2026-06-21', 100), file('C:\\b.jpg', 'unknown', 50)];
    const stats = buildStatistics(files, new Set());
    const groups = buildDateGroups(files);
    const r = reconcile(stats, groups);
    expect(r.ok).toBe(true);
  });

  it('fails loudly on silent divergence', () => {
    const stats = { totalFiles: 3, totalBytes: 300, eligibleFiles: 3, eligibleBytes: 300, duplicateFiles: 0, unknownDateFiles: 0, unknownDateBytes: 0 };
    const groups = [{ date: '2026-06-21', fileCount: 2, totalBytes: 100 }];
    const r = reconcile(stats, groups);
    expect(r.ok).toBe(false);
    expect(r.checks.some((c) => !c.ok)).toBe(true);
  });
});

describe('scanResult — buildCapacityPreview (MB50.03 §20/§21/§22)', () => {
  it('computes surplus when capacity is enough', () => {
    const p = buildCapacityPreview({ totalBytes: 100, destinations: [{ status: 'validated', usableBytes: 150 }] });
    expect(p.sufficient).toBe(true);
    expect(p.insufficient).toBe(false);
    expect(p.surplusBytes).toBe(50);
    expect(p.warning).toBeNull();
    expect(p.authoritative).toBe(false);
  });

  it('produces a warning (never a block) when insufficient', () => {
    const p = buildCapacityPreview({
      totalBytes: 500,
      destinations: [
        { status: 'validated', usableBytes: 100 },
        { status: 'full', usableBytes: 200 }, // only validated/active count
      ],
    });
    expect(p.insufficient).toBe(true);
    expect(p.totalUsableCapacity).toBe(100);
    expect(p.deficitBytes).toBe(400);
    expect(p.warning).toMatch(/do not have enough (?:usable )?space for the entire project/i);
  });
});

describe('scanResult — buildScanResult', () => {
  it('assembles the complete MB50.03 contract', () => {
    const files = [file('C:\\k.jpg', '2026-06-21', 100), file('C:\\r.jpg', '2026-06-21', 100), file('C:\\u.bin', 'unknown', 50)];
    const duplicateGroups = [{ kept: { path: 'C:\\k.jpg' }, removed: [{ path: 'C:\\r.jpg' }] }];
    const sources = [{ sourceId: 'src_x', rootPath: 'C:\\', displayName: '', status: 'valid', fileCount: 3, totalBytes: 250, scanStatus: 'complete' }];
    const destinations = [{ destinationId: 'd1', status: 'validated', usableBytes: 1000, order: 0 }];
    const capacityPreview = buildCapacityPreview({ totalBytes: 250, destinations });
    const result = buildScanResult({ sources, files, duplicateGroups, destinations, capacityPreview });

    expect(result.complete).toBe(true);
    expect(result.sources).toEqual(sources);
    expect(result.dates).toEqual([
      { date: '2026-06-21', fileCount: 2, totalBytes: 200 },
      { date: 'unknown', fileCount: 1, totalBytes: 50 },
    ]);
    expect(result.statistics.totalFiles).toBe(3);
    expect(result.statistics.duplicateFiles).toBe(1);
    expect(result.statistics.unknownDateFiles).toBe(1);
    expect(result.reconciliation.ok).toBe(true);
    expect(result.files.find((f) => f.path === 'C:\\r.jpg').duplicateStatus).toBe('duplicate');
    expect(result.files.find((f) => f.path === 'C:\\k.jpg').duplicateStatus).toBe('unique');
    expect(result.capacityPreview.sufficient).toBe(true);
    expect(result.destinations).toEqual(destinations);
  });
});

describe('scanResult — MB50.04 classification reconciliation (§18)', () => {
  it('breaks the total down by date source and counts each file exactly once', () => {
    const files = [
      file('C:\\a.jpg', '2026-06-23', 10, { dateSourceUsed: 'exif', exifDate: '2026-06-23', evidenceConflict: true }),
      file('C:\\b.jpg', '2026-06-23', 10, { dateSourceUsed: 'exif' }),
      file('C:\\c.txt', '2026-06-21', 10, { dateSourceUsed: 'filename', filenameDate: '2026-06-21' }),
      file('C:\\d.txt', '2026-06-22', 10, { dateSourceUsed: 'modified' }),
      file('C:\\e.txt', '2026-06-20', 10, { dateSourceUsed: 'creation' }),
      file('C:\\f.bin', 'unknown', 10, { dateSourceUsed: 'unknown' }),
    ];
    const stats = buildStatistics(files, new Set());
    expect(stats.totalFiles).toBe(6);
    expect(stats.dateSourceCounts).toEqual({ exif: 2, filename: 1, modified: 1, creation: 1, unknown: 1 });
    expect(stats.conflictFiles).toBe(1);
    expect(stats.unknownDateFiles).toBe(1);
    const r = reconcile(stats, buildDateGroups(files));
    expect(r.ok).toBe(true);
    expect(r.checks.find((c) => c.name === 'classification-reconciled').actual).toBe(6);
  });

  it('buildScanResult exposes the per-file evidence in the contract', () => {
    const files = [file('C:\\a.jpg', '2026-06-23', 10, { dateSourceUsed: 'exif', exifDate: '2026-06-23', evidenceConflict: true })];
    const result = buildScanResult({ sources: [], files, duplicateGroups: [], destinations: [], capacityPreview: null });
    const f = result.files[0];
    expect(f.classification).toBe('classified');
    expect(f.evidenceConflict).toBe(true);
    expect(f.exifDate).toBe('2026-06-23');
    expect(f.dateSource).toBe('exif');
  });
});