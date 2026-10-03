'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const archiveIndex = require('../archiveIndex.cjs');
const archiveSearch = require('../archiveSearch.cjs');
const { createProjectRegistry } = require('../projectRegistry.cjs');

function computeHash(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

describe('AM-GLOBAL-SEARCH-FILE-INDEX-RECOVERY-001: File Index & Offline Discovery Pipeline', () => {
  let tmpRoot;
  let registryStorePath;
  let registry;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'am-idx-recovery-test-'));
    process.env.ARCHIVEMASTER_INDEX_CACHE_PATH = path.join(tmpRoot, 'index-cache');
    registryStorePath = path.join(tmpRoot, 'project-registry.json');
    registry = createProjectRegistry({ storePath: registryStorePath });
  });

  afterEach(() => {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {}
  });

  it('populates and parses full file records with metadata, disc associations, and categories', async () => {
    const projectDir = path.join(tmpRoot, 'Project_Alpha');
    const discDir = path.join(projectDir, 'Project Alpha - DISC_001');
    fs.mkdirSync(discDir, { recursive: true });

    const photoFile = path.join(discDir, 'landscape.jpg');
    const rawFile = path.join(discDir, 'capture.cr2');
    const docFile = path.join(discDir, 'contract.pdf');
    const videoFile = path.join(discDir, 'footage.mp4');
    const audioFile = path.join(discDir, 'interview.wav');
    const zipFile = path.join(discDir, 'archive.zip');

    fs.writeFileSync(photoFile, 'photo content data 123');
    fs.writeFileSync(rawFile, 'raw capture sensor bytes');
    fs.writeFileSync(docFile, 'legal agreement document text');
    fs.writeFileSync(videoFile, 'mp4 video stream binary data');
    fs.writeFileSync(audioFile, 'wav audio sound sample data');
    fs.writeFileSync(zipFile, 'zip archive container bytes');

    const index = archiveIndex.createIndex({
      projectId: 'proj-alpha-123',
      projectName: 'Project Alpha',
      projectBaseName: 'Project Alpha',
      createdAt: '2026-10-01T10:00:00.000Z',
    });

    archiveIndex.upsertDisc(index, {
      number: 1,
      label: 'DISC_001',
      destinationPath: discDir,
      fileCount: 6,
      totalBytes: 1500,
    });

    const fileList = [
      { name: 'landscape.jpg', ext: 'jpg', type: 'image', file: photoFile, rel: 'Photos/2026/landscape.jpg' },
      { name: 'capture.cr2', ext: 'cr2', type: 'image', file: rawFile, rel: 'RAW/2026/capture.cr2' },
      { name: 'contract.pdf', ext: 'pdf', type: 'document', file: docFile, rel: 'Documents/contract.pdf' },
      { name: 'footage.mp4', ext: 'mp4', type: 'video', file: videoFile, rel: 'Videos/footage.mp4' },
      { name: 'interview.wav', ext: 'wav', type: 'audio', file: audioFile, rel: 'Audio/interview.wav' },
      { name: 'archive.zip', ext: 'zip', type: 'archive', file: zipFile, rel: 'Archives/archive.zip' },
    ];

    for (const item of fileList) {
      const st = fs.statSync(item.file);
      archiveIndex.upsertFile(index, {
        sha256: computeHash(fs.readFileSync(item.file)),
        name: item.name,
        ext: item.ext,
        type: item.type,
        sizeBytes: st.size,
        sourcePath: item.file,
        sourceRelPath: item.rel,
        discNumber: 1,
        discLabel: 'DISC_001',
        archivedRelPath: item.rel,
        destinationPath: projectDir,
        createdAt: '2026-10-01T10:00:00.000Z',
        modifiedAt: '2026-10-01T10:00:00.000Z',
      });
    }

    const archivePath = path.join(projectDir, archiveIndex.archiveFileName('Project Alpha'));
    await archiveIndex.writeIndexCopies({
      index,
      rootPath: projectDir,
      disc1Path: discDir,
      projectName: 'Project Alpha',
    });

    // Verify index structure
    const loaded = await archiveIndex.loadIndex(archivePath);
    expect(loaded.files.length).toBe(6);
    expect(loaded.discs.length).toBe(1);
    expect(loaded.discs[0].label).toBe('DISC_001');

    // Register project
    registry.register({
      indexPath: archivePath,
      projectId: loaded.project.projectId,
      projectName: loaded.project.projectName,
      schemaVersion: loaded.schemaVersion,
      projectStatus: loaded.project.status,
      sizeBytes: fs.statSync(archivePath).size,
    });

    // Test search by filename
    const searchName = archiveSearch.filterCatalogFiles({ records: loaded.files, query: 'landscape' });
    expect(searchName.length).toBe(1);
    expect(searchName[0].name).toBe('landscape.jpg');

    // Test search by folder
    const searchFolder = archiveSearch.filterCatalogFiles({ records: loaded.files, folder: 'photos' });
    expect(searchFolder.length).toBe(1);
    expect(searchFolder[0].name).toBe('landscape.jpg');

    // Test search by extension
    const searchExt = archiveSearch.filterCatalogFiles({ records: loaded.files, extension: 'pdf' });
    expect(searchExt.length).toBe(1);
    expect(searchExt[0].name).toBe('contract.pdf');

    // Test type filters
    expect(archiveSearch.filterCatalogFiles({ records: loaded.files, type: 'images' }).length).toBe(1); // landscape.jpg (not cr2)
    expect(archiveSearch.filterCatalogFiles({ records: loaded.files, type: 'raw' }).length).toBe(1); // capture.cr2
    expect(archiveSearch.filterCatalogFiles({ records: loaded.files, type: 'documents' }).length).toBe(1); // contract.pdf
    expect(archiveSearch.filterCatalogFiles({ records: loaded.files, type: 'videos' }).length).toBe(1); // footage.mp4
    expect(archiveSearch.filterCatalogFiles({ records: loaded.files, type: 'audio' }).length).toBe(1); // interview.wav
    expect(archiveSearch.filterCatalogFiles({ records: loaded.files, type: 'archives' }).length).toBe(1); // archive.zip
    expect(archiveSearch.filterCatalogFiles({ records: loaded.files, type: 'all' }).length).toBe(6);
  });

  it('self-heals an incomplete .archive with 0 files from existing Master Catalog HTML without data loss', async () => {
    const projectDir = path.join(tmpRoot, 'Project_Beta');
    const discDir = path.join(projectDir, 'Project Beta - DISC_001');
    fs.mkdirSync(discDir, { recursive: true });

    const photo1 = path.join(discDir, 'family_portrait.jpg');
    fs.writeFileSync(photo1, 'Family portrait image content');

    // Create an incomplete index with 0 files and 0 discs (simulating the defect)
    const emptyIndex = archiveIndex.createIndex({
      projectId: 'proj-beta-999',
      projectName: 'Project Beta',
      projectBaseName: 'Project Beta',
      createdAt: '2026-10-02T12:00:00.000Z',
    });
    emptyIndex.project.status = 'complete';

    const archivePath = path.join(projectDir, archiveIndex.archiveFileName('Project Beta'));
    fs.writeFileSync(archivePath, JSON.stringify(emptyIndex, null, 2), 'utf8');

    // Create Master Catalog HTML with embedded JSON file records
    const catalogHtml = `<!DOCTYPE html>
<html>
<head><title>Project Beta — Master Catalog</title></head>
<body>
<h1>Project Beta</h1>
<script>
  const files = [
    {
      "name": "family_portrait.jpg",
      "path": "C:\\\\Source\\\\family_portrait.jpg",
      "type": "image",
      "category": "Photos",
      "size": "500 B",
      "disc": "DISC_001",
      "relPath": "Photos/family_portrait.jpg",
      "exif": "Sony A7IV · 50mm",
      "createdAt": "2026-10-02",
      "modifiedAt": "2026-10-02T12:00:00.000Z"
    },
    {
      "name": "annual_summary.pdf",
      "path": "C:\\\\Source\\\\annual_summary.pdf",
      "type": "document",
      "category": "Documents",
      "size": "1.2 MB",
      "disc": "DISC_001",
      "relPath": "Docs/annual_summary.pdf",
      "exif": null,
      "createdAt": "2026-10-02",
      "modifiedAt": "2026-10-02T12:00:00.000Z"
    }
  ];
</script>
</body>
</html>`;

    fs.writeFileSync(path.join(projectDir, 'Catalog Project Beta.html'), catalogHtml, 'utf8');

    const initialContent = fs.readFileSync(archivePath, 'utf8');
    const beforeHash = computeHash(initialContent);

    // Load index — safe in-memory recovery should trigger automatically without modifying disk
    const recovered = await archiveIndex.loadIndex(archivePath);
    expect(recovered.files.length).toBe(2);
    expect(recovered.discs.length).toBe(1);
    expect(recovered.discs[0].label).toBe('DISC_001');
    expect(recovered.discs[0].fileCount).toBe(2);
    expect(recovered.files[0].name).toBe('family_portrait.jpg');
    expect(recovered.files[1].name).toBe('annual_summary.pdf');

    // STRICT SAFETY INVARIANT: Verify on-disk .archive was NOT mutated (byte-for-byte SHA-256 identical)
    const textOnDisk = fs.readFileSync(archivePath, 'utf8');
    const afterHash = computeHash(textOnDisk);
    expect(afterHash).toBe(beforeHash);
    const parsedOnDisk = JSON.parse(textOnDisk);
    expect(parsedOnDisk.files.length).toBe(0); // On-disk remains untouched

    // Verify the derived recovered index was safely stored in local user cache
    const cached = await archiveIndex.loadIndexFromCache(archivePath);
    expect(cached).not.toBeNull();
    expect(cached.files.length).toBe(2);
  });

  it('supports 100% offline search when external drive is unmounted', async () => {
    const projectDir = path.join(tmpRoot, 'ExternalDrive', 'My Vacation Archive');
    const discDir = path.join(projectDir, 'My Vacation Archive - DISC_001');
    fs.mkdirSync(discDir, { recursive: true });

    const photoFile = path.join(discDir, 'beach_sunset.jpg');
    fs.writeFileSync(photoFile, 'Sunset photo raw buffer');

    const index = archiveIndex.createIndex({
      projectId: 'proj-vacation-777',
      projectName: 'My Vacation Archive',
      projectBaseName: 'My Vacation Archive',
      createdAt: '2026-10-03T08:00:00.000Z',
    });

    archiveIndex.upsertDisc(index, {
      number: 1,
      label: 'DISC_001',
      destinationPath: discDir,
      fileCount: 1,
      totalBytes: fs.statSync(photoFile).size,
    });

    archiveIndex.upsertFile(index, {
      sha256: computeHash(fs.readFileSync(photoFile)),
      name: 'beach_sunset.jpg',
      ext: 'jpg',
      type: 'image',
      sizeBytes: fs.statSync(photoFile).size,
      sourcePath: photoFile,
      sourceRelPath: '2026/07/beach_sunset.jpg',
      discNumber: 1,
      discLabel: 'DISC_001',
      archivedRelPath: '2026/07/beach_sunset.jpg',
      destinationPath: projectDir,
      createdAt: '2026-10-03T08:00:00.000Z',
      modifiedAt: '2026-10-03T08:00:00.000Z',
    });

    const archivePath = path.join(projectDir, archiveIndex.archiveFileName('My Vacation Archive'));
    await archiveIndex.writeIndexCopies({
      index,
      rootPath: projectDir,
      disc1Path: discDir,
      projectName: 'My Vacation Archive',
    });

    // Initial load (caches index in local userData cache)
    const initial = await archiveIndex.loadIndex(archivePath);
    expect(initial.files.length).toBe(1);

    // Register in project registry
    registry.register({
      indexPath: archivePath,
      projectId: initial.project.projectId,
      projectName: initial.project.projectName,
      schemaVersion: initial.schemaVersion,
      projectStatus: initial.project.status,
      sizeBytes: fs.statSync(archivePath).size,
    });

    // SIMULATE DISCONNECT: delete the physical drive folder entirely
    fs.rmSync(path.join(tmpRoot, 'ExternalDrive'), { recursive: true, force: true });
    expect(fs.existsSync(archivePath)).toBe(false);

    // 1. Load index when offline — must return cached index without throwing
    const offlineLoaded = await archiveIndex.loadIndex(archivePath);
    expect(offlineLoaded).not.toBeNull();
    expect(offlineLoaded.files.length).toBe(1);
    expect(offlineLoaded.files[0].name).toBe('beach_sunset.jpg');

    // 2. Search against offline index
    const results = archiveSearch.filterCatalogFiles({ records: offlineLoaded.files, query: 'beach' });
    expect(results.length).toBe(1);

    // 3. Enrich result and verify physical availability is accurately marked as offline
    const enriched = archiveSearch.enrichResult(offlineLoaded, results[0]);
    expect(enriched.file.name).toBe('beach_sunset.jpg');
    expect(enriched.discLabel).toBe('DISC_001');
    expect(enriched.location).not.toBeNull();

    // Physical accessibility check
    const physicallyAvailable = fs.existsSync(enriched.location);
    expect(physicallyAvailable).toBe(false);
  });

  it('guarantees 100% SHA-256 physical archive file immutability across all search, filtering & unregistration operations', async () => {
    const projectDir = path.join(tmpRoot, 'Project_Gamma');
    const discDir = path.join(projectDir, 'Project Gamma - DISC_001');
    fs.mkdirSync(discDir, { recursive: true });

    const sampleFile = path.join(discDir, 'sample.txt');
    fs.writeFileSync(sampleFile, 'Immutable content test payload');

    const index = archiveIndex.createIndex({
      projectId: 'proj-gamma-888',
      projectName: 'Project Gamma',
      projectBaseName: 'Project Gamma',
      createdAt: '2026-10-03T14:00:00.000Z',
    });

    archiveIndex.upsertDisc(index, {
      number: 1,
      label: 'DISC_001',
      destinationPath: discDir,
      fileCount: 1,
      totalBytes: fs.statSync(sampleFile).size,
    });

    archiveIndex.upsertFile(index, {
      sha256: computeHash(fs.readFileSync(sampleFile)),
      name: 'sample.txt',
      ext: 'txt',
      type: 'document',
      sizeBytes: fs.statSync(sampleFile).size,
      sourcePath: sampleFile,
      sourceRelPath: 'Docs/sample.txt',
      discNumber: 1,
      discLabel: 'DISC_001',
      archivedRelPath: 'Docs/sample.txt',
      destinationPath: projectDir,
      createdAt: '2026-10-03T14:00:00.000Z',
      modifiedAt: '2026-10-03T14:00:00.000Z',
    });

    const archivePath = path.join(projectDir, archiveIndex.archiveFileName('Project Gamma'));
    await archiveIndex.writeIndexCopies({
      index,
      rootPath: projectDir,
      disc1Path: discDir,
      projectName: 'Project Gamma',
    });

    // Record baseline SHA-256 of the physical archive file
    const initialContent = fs.readFileSync(archivePath);
    const beforeHash = computeHash(initialContent);

    // Perform multiple operations: load, search, filter, register, unregister, re-register
    const loaded = await archiveIndex.loadIndex(archivePath);
    archiveSearch.filterCatalogFiles({ records: loaded.files, query: 'sample' });
    archiveSearch.filterCatalogFiles({ records: loaded.files, type: 'documents' });
    archiveSearch.enrichResult(loaded, loaded.files[0]);

    registry.register({
      indexPath: archivePath,
      projectId: loaded.project.projectId,
      projectName: loaded.project.projectName,
      schemaVersion: loaded.schemaVersion,
      projectStatus: loaded.project.status,
      sizeBytes: fs.statSync(archivePath).size,
    });

    registry.unregister(loaded.project.projectId);

    registry.register({
      indexPath: archivePath,
      projectId: loaded.project.projectId,
      projectName: loaded.project.projectName,
      schemaVersion: loaded.schemaVersion,
      projectStatus: loaded.project.status,
      sizeBytes: fs.statSync(archivePath).size,
    });

    // Verify SHA-256 after all operations is byte-for-byte identical
    const afterContent = fs.readFileSync(archivePath);
    const afterHash = computeHash(afterContent);

    expect(afterHash).toBe(beforeHash);
    expect(afterContent.equals(initialContent)).toBe(true);
  });
});
