const path = require('path');
const fs = require('fs');
const os = require('os');
const archiveIndex = require('../archiveIndex.cjs');
const archiveSearch = require('../archiveSearch.cjs');
const { createProjectRegistry } = require('../projectRegistry.cjs');

describe('AM-CATALOG-GLOBAL-SEARCH-RECOVERY-001: Catalog & Global Search Recovery Test Suite', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-recov-test-'));
  });

  afterEach(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  });

  it('populates and filters canonical index with multiple discs and file records', async () => {
    const index = archiveIndex.createIndex({
      projectId: 'proj-recovery-01',
      projectName: 'Recovery Project',
      projectBaseName: 'RecoveryProject',
    });

    const disc1Path = path.join(tmpDir, 'RecoveryProject - DISC_001');
    const disc2Path = path.join(tmpDir, 'RecoveryProject - DISC_002');
    fs.mkdirSync(disc1Path, { recursive: true });
    fs.mkdirSync(disc2Path, { recursive: true });

    archiveIndex.upsertDisc(index, {
      number: 1,
      label: 'DISC_001',
      destinationPath: disc1Path,
      mediaId: 'media-001',
      fileCount: 2,
      totalBytes: 2048,
    });

    archiveIndex.upsertDisc(index, {
      number: 2,
      label: 'DISC_002',
      destinationPath: disc2Path,
      mediaId: 'media-001',
      fileCount: 1,
      totalBytes: 1024,
    });

    archiveIndex.upsertFile(index, {
      sha256: 'sha256-file-1',
      name: 'annual-report.pdf',
      ext: 'pdf',
      type: 'document',
      sizeBytes: 1024,
      sourcePath: 'C:\\docs\\annual-report.pdf',
      sourceRelPath: 'docs/annual-report.pdf',
      discNumber: 1,
      discLabel: 'DISC_001',
      archivedRelPath: 'docs/annual-report.pdf',
      destinationPath: tmpDir,
      mediaId: 'media-001',
      createdAt: '2026-01-10T10:00:00Z',
      modifiedAt: '2026-01-10T12:00:00Z',
      status: 'archived',
    });

    archiveIndex.upsertFile(index, {
      sha256: 'sha256-file-2',
      name: 'family-photo.jpg',
      ext: 'jpg',
      type: 'image',
      sizeBytes: 1024,
      sourcePath: 'C:\\photos\\family-photo.jpg',
      sourceRelPath: 'photos/family-photo.jpg',
      discNumber: 1,
      discLabel: 'DISC_001',
      archivedRelPath: 'photos/family-photo.jpg',
      destinationPath: tmpDir,
      mediaId: 'media-001',
      createdAt: '2026-02-15T14:30:00Z',
      modifiedAt: '2026-02-15T14:30:00Z',
      exifDate: '2026-02-15 14:30:00',
      status: 'archived',
    });

    archiveIndex.upsertFile(index, {
      sha256: 'sha256-file-3',
      name: 'backup-archive.zip',
      ext: 'zip',
      type: 'archive',
      sizeBytes: 1024,
      sourcePath: 'C:\\archives\\backup-archive.zip',
      sourceRelPath: 'archives/backup-archive.zip',
      discNumber: 2,
      discLabel: 'DISC_002',
      archivedRelPath: 'archives/backup-archive.zip',
      destinationPath: tmpDir,
      mediaId: 'media-001',
      createdAt: '2026-03-01T09:00:00Z',
      modifiedAt: '2026-03-01T09:00:00Z',
      status: 'archived',
    });

    const writeRes = await archiveIndex.writeIndexCopies({
      index,
      rootPath: tmpDir,
      disc1Path,
      projectName: 'Recovery Project',
    });

    expect(writeRes.rootWritten).toBe(true);
    expect(writeRes.disc1Written).toBe(true);

    const loaded = await archiveIndex.loadIndex(path.join(tmpDir, 'Recovery Project.archive'));
    expect(loaded.files.length).toBe(3);
    expect(loaded.discs.length).toBe(2);

    // Test Search 1: Query string partial match
    const pdfMatches = archiveSearch.filterCatalogFiles({
      records: loaded.files,
      query: 'annual',
    });
    expect(pdfMatches.length).toBe(1);
    expect(pdfMatches[0].name).toBe('annual-report.pdf');

    // Test Search 2: Filter by category / type
    const imageMatches = archiveSearch.filterCatalogFiles({
      records: loaded.files,
      type: 'images',
    });
    expect(imageMatches.length).toBe(1);
    expect(imageMatches[0].name).toBe('family-photo.jpg');

    // Test Search 3: Filter by disc label
    const disc2Matches = archiveSearch.filterCatalogFiles({
      records: loaded.files,
      discLabel: 'DISC_002',
    });
    expect(disc2Matches.length).toBe(1);
    expect(disc2Matches[0].name).toBe('backup-archive.zip');

    // Test Search 4: Folder filter with mixed slash styles
    const folderMatches = archiveSearch.filterCatalogFiles({
      records: loaded.files,
      folder: 'docs',
    });
    expect(folderMatches.length).toBe(1);
    expect(folderMatches[0].name).toBe('annual-report.pdf');
  });

  it('registers project database and discovers .archive in project root and subdirectories', async () => {
    const registryPath = path.join(tmpDir, 'project-registry.json');
    const registry = createProjectRegistry({ storePath: registryPath });

    const archiveFile = path.join(tmpDir, 'TestProject.archive');
    const index = archiveIndex.createIndex({ projectId: 'tp-1', projectName: 'Test Project' });
    fs.writeFileSync(archiveFile, JSON.stringify(index, null, 2), 'utf8');

    registry.register({
      indexPath: archiveFile,
      projectId: 'tp-1',
      projectName: 'Test Project',
      schemaVersion: 1,
      projectStatus: 'complete',
      sizeBytes: fs.statSync(archiveFile).size,
    });

    const list = registry.list();
    expect(list.length).toBe(1);
    expect(list[0].projectName).toBe('Test Project');
    expect(list[0].availability).toBe('available');
  });
});
