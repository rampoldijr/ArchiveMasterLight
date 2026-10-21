const path = require('path');
const fs = require('fs/promises');
const os = require('os');
const {
  normalizeDashes,
  compileWildcardRegex,
  filterCatalogFiles,
  enrichResult,
  searchIndexes,
} = require('../archiveSearch.cjs');
const archiveIndex = require('../archiveIndex.cjs');
const { createProjectRegistry } = require('../projectRegistry.cjs');

describe('Phase 2 — Global Search: Dash Normalization & Matching', () => {
  it('normalizes various Unicode dashes to standard ASCII hyphen', () => {
    // En-dash (\u2013), Em-dash (\u2014), Hyphen-minus (-), Minus sign (\u2212)
    expect(normalizeDashes('My Archive – 2026-10-17')).toBe('My Archive - 2026-10-17');
    expect(normalizeDashes('Project—Final')).toBe('Project-Final');
    expect(normalizeDashes('File\u2010Name')).toBe('File-Name');
    expect(normalizeDashes('Locus\u2212123')).toBe('Locus-123');
    expect(normalizeDashes('')).toBe('');
    expect(normalizeDashes(null)).toBe('');
    expect(normalizeDashes(undefined)).toBe('');
  });

  it('matches project names across En-dash and ASCII hyphen variations in searchIndexes', () => {
    const enDashProject = {
      schemaVersion: 1,
      indexVersion: 1,
      indexHash: 'hash-1',
      project: {
        projectId: 'proj-1',
        projectName: 'My Archive \u2013 17-10-2026',
        projectBaseName: 'My Archive \u2013 17-10-2026',
        status: 'complete',
      },
      discs: [{ number: 1, label: 'DISC_001', destinationPath: 'C:\\test\\dest', mediaId: 'm1', fileCount: 1, totalBytes: 100 }],
      media: [{ mediaId: 'm1', root: 'C:\\test', volumeLabel: 'VOL1', fsTypeLabel: 'NTFS', identityReliability: 'root-path-only', capacityBytes: 1000, discs: [1] }],
      files: [
        {
          _key: 'f1',
          name: 'report.pdf',
          ext: 'pdf',
          type: 'document',
          sizeBytes: 100,
          archivedRelPath: 'Docs/report.pdf',
          discNumber: 1,
          discLabel: 'DISC_001',
          destinationPath: 'C:\\test\\dest',
          mediaId: 'm1',
          createdAt: '2026-10-17T10:00:00Z',
          modifiedAt: '2026-10-17T10:00:00Z',
          status: 'archived',
        },
      ],
    };

    // User filters by ASCII hyphen: "My Archive - 17-10-2026"
    const resultsHyphen = searchIndexes({
      indexes: [enDashProject],
      filters: { projectName: 'My Archive - 17-10-2026' },
      mediaStatusFn: () => ({ status: 'CONNECTED' }),
    });
    expect(resultsHyphen).toHaveLength(1);
    expect(resultsHyphen[0].file.name).toBe('report.pdf');

    // User filters by exact en-dash: "My Archive \u2013 17-10-2026"
    const resultsEnDash = searchIndexes({
      indexes: [enDashProject],
      filters: { projectName: 'My Archive \u2013 17-10-2026' },
      mediaStatusFn: () => ({ status: 'CONNECTED' }),
    });
    expect(resultsEnDash).toHaveLength(1);

    // Mismatched project name should not match
    const resultsOther = searchIndexes({
      indexes: [enDashProject],
      filters: { projectName: 'Different Project - 2026' },
      mediaStatusFn: () => ({ status: 'CONNECTED' }),
    });
    expect(resultsOther).toHaveLength(0);
  });

  it('matches files when filenames or query contain en-dash or hyphen interchangeably', () => {
    const records = [
      {
        _key: 'f1',
        name: 'vacation\u2013photo\u201301.jpg',
        archivedRelPath: 'Photos/vacation\u2013photo\u201301.jpg',
        ext: 'jpg',
        type: 'image',
        createdAt: '2026-05-01',
        modifiedAt: '2026-05-01',
      },
      {
        _key: 'f2',
        name: 'other-file.jpg',
        archivedRelPath: 'Photos/other-file.jpg',
        ext: 'jpg',
        type: 'image',
        createdAt: '2026-05-01',
        modifiedAt: '2026-05-01',
      },
    ];

    // Query with standard ASCII hyphen: "vacation-photo"
    const match1 = filterCatalogFiles({ records, query: 'vacation-photo' });
    expect(match1).toHaveLength(1);
    expect(match1[0]._key).toBe('f1');

    // Query with en-dash against ASCII hyphen filename
    const match2 = filterCatalogFiles({ records, query: 'other\u2013file' });
    expect(match2).toHaveLength(1);
    expect(match2[0]._key).toBe('f2');
  });

  it('supports wildcard queries with dashes and case-insensitivity', () => {
    const records = [
      {
        _key: 'f1',
        name: 'Archive\u20132026_Part01.zip',
        archivedRelPath: 'Backups/Archive\u20132026_Part01.zip',
        ext: 'zip',
        type: 'archive',
      },
      {
        _key: 'f2',
        name: 'Archive-2026_Part02.zip',
        archivedRelPath: 'Backups/Archive-2026_Part02.zip',
        ext: 'zip',
        type: 'archive',
      },
    ];

    // Wildcard with ASCII hyphen: "Archive-2026_*"
    const match = filterCatalogFiles({ records, query: 'Archive-2026_*' });
    expect(match).toHaveLength(2);

    // Single character wildcard: "Archive-2026_Part??"
    const matchQ = filterCatalogFiles({ records, query: 'Archive-2026_Part??.zip' });
    expect(matchQ).toHaveLength(2);
  });
});

describe('Phase 2 — Global Search: Offline-First Index Caching & Recovery', () => {
  let tempDir;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'am-p2-test-'));
    process.env.ARCHIVEMASTER_INDEX_CACHE_PATH = path.join(tempDir, 'cache');
  });

  afterEach(async () => {
    delete process.env.ARCHIVEMASTER_INDEX_CACHE_PATH;
    try {
      await fs.rm(tempDir, { recursive: true, force: true });
    } catch {}
  });

  it('caches the canonical index on writeIndexCopies and falls back to cache when offline', async () => {
    const rootPath = path.join(tempDir, 'project-root');
    const disc1Path = path.join(tempDir, 'disc1');
    await fs.mkdir(rootPath, { recursive: true });
    await fs.mkdir(disc1Path, { recursive: true });

    const index = archiveIndex.createIndex({
      projectId: 'proj-offline-1',
      projectName: 'Offline Project \u2013 Test',
      projectBaseName: 'Offline Project',
    });

    archiveIndex.upsertFile(index, {
      sha256: 'hash-abc',
      name: 'document.pdf',
      ext: 'pdf',
      type: 'document',
      sizeBytes: 2048,
      sourcePath: 'C:\\docs\\document.pdf',
      discNumber: 1,
      discLabel: 'DISC_001',
      archivedRelPath: 'document.pdf',
      destinationPath: rootPath,
      createdAt: '2026-10-01T00:00:00Z',
      modifiedAt: '2026-10-01T00:00:00Z',
    });

    const writeResult = await archiveIndex.writeIndexCopies({
      index,
      rootPath,
      disc1Path,
      projectName: 'Offline Project \u2013 Test',
    });

    expect(writeResult.ok).toBe(true);
    expect(writeResult.rootWritten).toBe(true);

    const archivePath = path.join(rootPath, archiveIndex.archiveFileName('Offline Project \u2013 Test'));

    // Step 1: Normal load from disk
    const loadedOnline = await archiveIndex.loadIndex(archivePath);
    expect(loadedOnline.project.projectName).toBe('Offline Project \u2013 Test');
    expect(loadedOnline.files).toHaveLength(1);

    // Step 2: Simulate physical drive unplug / detachment by deleting the physical file
    await fs.rm(archivePath, { force: true });

    // Step 3: loadIndex should gracefully fall back to local user cache
    const loadedOffline = await archiveIndex.loadIndex(archivePath);
    expect(loadedOffline).toBeDefined();
    expect(loadedOffline._loadedFromCache).toBe(true);
    expect(loadedOffline.project.projectName).toBe('Offline Project \u2013 Test');
    expect(loadedOffline.files).toHaveLength(1);
    expect(loadedOffline.files[0].name).toBe('document.pdf');

    // Step 4: search across loaded offline index confirms searchability and offline status
    const searchRes = searchIndexes({
      indexes: [loadedOffline],
      filters: { query: 'document.pdf' },
      mediaStatusFn: () => ({ status: 'NOT CONNECTED' }),
    });
    expect(searchRes).toHaveLength(1);
    expect(searchRes[0].mediaStatus).toBe('NOT CONNECTED');
    expect(searchRes[0].accessible).toBe(false);
    expect(searchRes[0].file.name).toBe('document.pdf');
  });

  it('manages projectRegistry idempotently and survives unregistering', async () => {
    const regDir = path.join(tempDir, 'registry');
    await fs.mkdir(regDir, { recursive: true });
    const regFile = path.join(regDir, 'projects.json');
    const registry = createProjectRegistry({ storePath: regFile });

    const p1Path = path.join(tempDir, 'p1', 'archivemaster-Italy – 2026.archive');
    await fs.mkdir(path.dirname(p1Path), { recursive: true });
    await fs.writeFile(p1Path, JSON.stringify({ kind: 'ArchiveMaster Project Index' }), 'utf8');

    const entry = registry.register({
      indexPath: p1Path,
      projectId: 'id-1',
      projectName: 'Italy \u2013 2026',
      schemaVersion: 1,
      projectStatus: 'complete',
      sizeBytes: 1234,
    });

    expect(entry.projectName).toBe('Italy \u2013 2026');
    expect(registry.list()).toHaveLength(1);

    // Re-registering is idempotent
    registry.register({
      indexPath: p1Path,
      projectId: 'id-1',
      projectName: 'Italy \u2013 2026',
      schemaVersion: 1,
      projectStatus: 'complete',
      sizeBytes: 1234,
    });
    expect(registry.list()).toHaveLength(1);

    // Unregistering removes entry
    registry.unregister(p1Path);
    expect(registry.list()).toHaveLength(0);
  });
});
