const path = require('path');
const {
  normalizeExtension,
  getCategoryKey,
  matchesTypeFilter,
  inDateRange,
  filterCatalogFiles,
  enrichResult,
  searchIndexes,
} = require('../archiveSearch.cjs');

function rec(overrides = {}) {
  return {
    _key: 'k',
    sha256: 'abc',
    name: 'Rome_001.heic',
    ext: '.heic',
    type: 'image',
    sizeBytes: 1024 * 1024,
    sourcePath: 'C:\\src\\Rome_001.heic',
    archivedRelPath: 'Photos/Italy/Rome/Rome_001.heic',
    discNumber: 2,
    discLabel: 'DISC_002',
    destinationPath: 'D:\\Archives\\Project',
    mediaId: 'media-1',
    createdAt: '2025-06-01',
    modifiedAt: '2025-06-10',
    status: 'archived',
    ...overrides,
  };
}

function makeIndex(records, projectName = 'Italy 2025') {
  return {
    schemaVersion: 1,
    indexVersion: 1,
    indexHash: 'h',
    project: { projectId: 'p1', projectName, projectBaseName: 'Italy2025', status: 'complete' },
    discs: [{ number: 2, label: 'DISC_002', destinationPath: 'D:\\Archives\\Project', mediaId: 'media-1', fileCount: 1, totalBytes: 1 }],
    media: [{ mediaId: 'media-1', root: 'D:\\', volumeLabel: 'ARCHIVE-SSD-01', fsTypeLabel: 'NTFS', identityReliability: 'volume-serial', capacityBytes: 1e9, discs: [2] }],
    files: records,
  };
}

describe('archiveSearch — normalization + taxonomy reuse', () => {
  it('normalizes extensions and reuses the shared taxonomy', () => {
    expect(normalizeExtension('.Heic')).toBe('heic');
    expect(normalizeExtension('jpg')).toBe('jpg');
    expect(getCategoryKey('nef')).toBe('raw');
    expect(getCategoryKey('heic')).toBe('images');
  });

  it('matches type groups onto the existing taxonomy', () => {
    expect(matchesTypeFilter('images', rec())).toBe(true); // heic image, not raw
    expect(matchesTypeFilter('raw', rec({ ext: '.nef', type: 'image' }))).toBe(true);
    expect(matchesTypeFilter('raw', rec({ ext: '.heic' }))).toBe(false);
    expect(matchesTypeFilter('videos', rec({ ext: '.mp4', type: 'video' }))).toBe(true);
    expect(matchesTypeFilter('documents', rec({ ext: '.pdf', type: 'pdf' }))).toBe(true);
    expect(matchesTypeFilter('archives', rec({ ext: '.zip', type: 'archive' }))).toBe(true);
    expect(matchesTypeFilter('executables', rec({ ext: '.exe', type: 'executable' }))).toBe(true);
    expect(matchesTypeFilter('other', rec({ ext: '.xyz', type: 'file' }))).toBe(true);
    expect(matchesTypeFilter('all', rec())).toBe(true);
  });
});

describe('archiveSearch — date ranges', () => {
  it('filters by created and modified ranges (inclusive)', () => {
    expect(inDateRange('2025-06-01', '2025-01-01', '2025-12-31')).toBe(true);
    expect(inDateRange('2025-06-01', '2025-07-01', null)).toBe(false);
    expect(inDateRange('2025-06-01', null, '2025-05-01')).toBe(false);
    expect(inDateRange(null, '2025-01-01', null)).toBe(false);
  });

  it('applies created/modified date filters in filterCatalogFiles with strict semantics across both canonical and scan metadata formats', () => {
    const records = [
      // Format 1: Canonical .archive index schema (createdAt / modifiedAt)
      rec({ name: 'canonical.jpg', createdAt: '2024-01-15T12:00:00Z', modifiedAt: '2024-02-15T12:00:00Z', exifDate: '2010-05-05' }),
      // Format 2: Source scan / classification format (createdDate / modifiedDate fallback)
      rec({ name: 'scan_legacy.jpg', createdAt: null, modifiedAt: null, createdDate: '2024-01-20', modifiedDate: '2024-02-20', exifDate: '2011-06-06' }),
      // Control record outside range
      rec({ name: 'other_year.jpg', createdAt: '2025-01-01', modifiedAt: '2025-02-01', exifDate: '2024-01-15' }),
    ];

    // Creation date filters evaluate strictly against creation dates (both createdAt and createdDate)
    const createdMatches = filterCatalogFiles({ records, createdFrom: '2024-01-01', createdTo: '2024-01-31' });
    expect(createdMatches).toHaveLength(2);
    expect(createdMatches.map((r) => r.name).sort()).toEqual(['canonical.jpg', 'scan_legacy.jpg']);

    // exifDate matching '2024-01-15' on other_year.jpg MUST NOT match creation filter
    expect(filterCatalogFiles({ records: [records[2]], createdFrom: '2024-01-01', createdTo: '2024-01-31' })).toHaveLength(0);

    // Modification date filters evaluate strictly against modification dates (both modifiedAt and modifiedDate)
    const modifiedMatches = filterCatalogFiles({ records, modifiedFrom: '2024-02-01', modifiedTo: '2024-02-28' });
    expect(modifiedMatches).toHaveLength(2);
    expect(modifiedMatches.map((r) => r.name).sort()).toEqual(['canonical.jpg', 'scan_legacy.jpg']);

    // Negative modification filter check
    expect(filterCatalogFiles({ records, modifiedFrom: '2024-03-01', modifiedTo: '2024-12-31' })).toHaveLength(0);
  });
});

describe('archiveSearch — filtering', () => {
  const records = [
    rec({ name: 'Rome_001.heic', archivedRelPath: 'Photos/Italy/Rome/Rome_001.heic', ext: '.heic', type: 'image' }),
    rec({ name: 'IMG_0001.jpg', archivedRelPath: 'Photos/Italy/IMG_0001.jpg', ext: '.jpg', type: 'image', _key: 'k2', sha256: 'def' }),
    rec({ name: 'trip.mp4', archivedRelPath: 'Videos/trip.mp4', ext: '.mp4', type: 'video', _key: 'k3', sha256: 'ghi' }),
    rec({ name: 'doc.pdf', archivedRelPath: 'Docs/doc.pdf', ext: '.pdf', type: 'pdf', _key: 'k4', sha256: 'jkl' }),
  ];

  it('matches partial filename and full filename', () => {
    expect(filterCatalogFiles({ records, query: 'rome' })).toHaveLength(1);
    expect(filterCatalogFiles({ records, query: 'Rome_001.heic' })).toHaveLength(1);
    expect(filterCatalogFiles({ records, query: '.heic' })).toHaveLength(1);
  });

  it('matches folder and path substrings', () => {
    expect(filterCatalogFiles({ records, folder: 'Italy' })).toHaveLength(2);
    expect(filterCatalogFiles({ records, query: 'Photos/Italy/Rome' })).toHaveLength(1);
  });

  it('matches extension, type, disc, media and destination', () => {
    expect(filterCatalogFiles({ records, extension: '.mp4' })).toHaveLength(1);
    expect(filterCatalogFiles({ records, extension: 'jpg' })).toHaveLength(1);
    expect(filterCatalogFiles({ records, type: 'documents' })).toHaveLength(1);
    expect(filterCatalogFiles({ records, discLabel: 'DISC_002' })).toHaveLength(4);
    expect(filterCatalogFiles({ records, discLabel: 'DISC_001' })).toHaveLength(0);
    expect(filterCatalogFiles({ records, mediaId: 'media-1' })).toHaveLength(4);
    expect(filterCatalogFiles({ records, mediaId: 'media-x' })).toHaveLength(0);
    expect(filterCatalogFiles({ records, destinationPath: path.resolve('D:\\Archives\\Project') })).toHaveLength(4);
  });

  it('combines filters (AND)', () => {
    expect(filterCatalogFiles({ records, type: 'images', extension: '.jpg' })).toHaveLength(1);
    expect(filterCatalogFiles({ records, type: 'videos', extension: '.jpg' })).toHaveLength(0);
  });
});

describe('archiveSearch — enrich + global search', () => {
  it('enriches a result with project/disc/media/location', () => {
    const index = makeIndex([rec()]);
    const r = enrichResult(index, index.files[0]);
    expect(r.projectName).toBe('Italy 2025');
    expect(r.discLabel).toBe('DISC_002');
    expect(r.media.volumeLabel).toBe('ARCHIVE-SSD-01');
    expect(r.file.name).toBe('Rome_001.heic');
    expect(r.location).toContain('Italy 2025 - DISC_002');
    expect((r.location || '').replace(/\\/g, '/').toLowerCase()).toContain('photos/italy/rome/rome_001.heic');
    expect(r.indexed).toBe(true);
    expect(r.accessible).toBe(false); // status resolved separately
  });

  it('searches across multiple indexes and applies media status', () => {
    const a = makeIndex([rec({ name: 'x.jpg', _key: 'x', sha256: 'a1' })], 'Project A');
    const b = makeIndex([rec({ name: 'x.jpg', _key: 'y', sha256: 'a2' })], 'Project B');
    const results = searchIndexes({
      indexes: [a, b],
      filters: { query: 'x.jpg' },
      mediaStatusFn: () => ({ status: 'OFFLINE' }),
    });
    expect(results).toHaveLength(2);
    expect(results.every((r) => r.mediaStatus === 'OFFLINE' && r.accessible === false)).toBe(true);
  });

  it('searchIndexes is deterministic', () => {
    const index = makeIndex([rec()]);
    const r1 = searchIndexes({ indexes: [index], filters: { query: 'rome' }, mediaStatusFn: () => ({ status: 'CONNECTED' }) });
    const r2 = searchIndexes({ indexes: [index], filters: { query: 'rome' }, mediaStatusFn: () => ({ status: 'CONNECTED' }) });
    expect(JSON.stringify(r1)).toBe(JSON.stringify(r2));
  });
});