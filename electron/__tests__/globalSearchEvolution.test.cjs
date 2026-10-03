const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const { createProjectRegistry } = require('../projectRegistry.cjs');
const archiveIndex = require('../archiveIndex.cjs');
const archiveSearch = require('../archiveSearch.cjs');

function computeFileHash(filePath) {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

describe('AM-GLOBAL-SEARCH-EVOLUTION-001: Global Search Evolution & UX Test Suite', () => {
  let tempDir;
  let registryStorePath;
  let registry;
  let sampleProjects = [];

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archivemaster-gs-evol-'));
    registryStorePath = path.join(tempDir, 'project-registry.json');
    registry = createProjectRegistry({ storePath: registryStorePath });

    // Create 6 representative archive projects with physical files and .archive indexes
    const projectNames = [
      'Family Photos',
      'Work Documents',
      'Travel 2025',
      'Personal Projects',
      'Vacation Videos',
      'Tax Archive',
    ];

    sampleProjects = [];

    for (let i = 0; i < projectNames.length; i++) {
      const name = projectNames[i];
      const projDir = path.join(tempDir, `Project_${i + 1}_${name.replace(/\s+/g, '_')}`);
      const disc1Dir = path.join(projDir, `${name} - DISC_001`);
      const disc2Dir = path.join(projDir, `${name} - DISC_002`);
      fs.mkdirSync(disc1Dir, { recursive: true });
      fs.mkdirSync(disc2Dir, { recursive: true });

      // Create test files
      const f1Path = path.join(disc1Dir, `photo_${i + 1}_sample.jpg`);
      const f2Path = path.join(disc1Dir, `document_${i + 1}_notes.pdf`);
      const f3Path = path.join(disc2Dir, `video_${i + 1}_clip.mp4`);

      fs.writeFileSync(f1Path, `Photo ${i + 1} content bytes ${i * 100}`);
      fs.writeFileSync(f2Path, `Document ${i + 1} content text ${i * 200}`);
      fs.writeFileSync(f3Path, `Video ${i + 1} media stream data ${i * 300}`);

      // Create authoritative .archive
      const index = archiveIndex.createIndex({
        projectId: `proj-id-${i + 1}`,
        projectName: name,
        projectBaseName: name,
        createdAt: new Date(Date.now() - (6 - i) * 86400000).toISOString(),
      });

      archiveIndex.upsertDisc(index, {
        number: 1,
        label: 'DISC_001',
        destinationPath: disc1Dir,
        fileCount: 2,
        totalBytes: fs.statSync(f1Path).size + fs.statSync(f2Path).size,
      });

      archiveIndex.upsertDisc(index, {
        number: 2,
        label: 'DISC_002',
        destinationPath: disc2Dir,
        fileCount: 1,
        totalBytes: fs.statSync(f3Path).size,
      });

      archiveIndex.upsertFile(index, {
        sha256: computeFileHash(f1Path),
        name: `photo_${i + 1}_sample.jpg`,
        ext: 'jpg',
        type: 'image',
        sizeBytes: fs.statSync(f1Path).size,
        sourcePath: f1Path,
        discNumber: 1,
        discLabel: 'DISC_001',
        archivedRelPath: `Photos/photo_${i + 1}_sample.jpg`,
        destinationPath: projDir,
        createdAt: new Date().toISOString(),
        modifiedAt: new Date().toISOString(),
      });

      archiveIndex.upsertFile(index, {
        sha256: computeFileHash(f2Path),
        name: `document_${i + 1}_notes.pdf`,
        ext: 'pdf',
        type: 'document',
        sizeBytes: fs.statSync(f2Path).size,
        sourcePath: f2Path,
        discNumber: 1,
        discLabel: 'DISC_001',
        archivedRelPath: `Docs/document_${i + 1}_notes.pdf`,
        destinationPath: projDir,
        createdAt: new Date().toISOString(),
        modifiedAt: new Date().toISOString(),
      });

      archiveIndex.upsertFile(index, {
        sha256: computeFileHash(f3Path),
        name: `video_${i + 1}_clip.mp4`,
        ext: 'mp4',
        type: 'video',
        sizeBytes: fs.statSync(f3Path).size,
        sourcePath: f3Path,
        discNumber: 2,
        discLabel: 'DISC_002',
        archivedRelPath: `Videos/video_${i + 1}_clip.mp4`,
        destinationPath: projDir,
        createdAt: new Date().toISOString(),
        modifiedAt: new Date().toISOString(),
      });

      const archiveFileName = archiveIndex.archiveFileName(name);
      const archivePath = path.join(projDir, archiveFileName);
      await archiveIndex.writeIndexCopies({
        index,
        rootPath: projDir,
        disc1Path: disc1Dir,
        projectName: name,
      });

      // Register in Project Registry
      const regEntry = registry.register({
        indexPath: archivePath,
        projectId: `proj-id-${i + 1}`,
        projectName: name,
        schemaVersion: index.schemaVersion,
        projectStatus: 'healthy',
        sizeBytes: fs.statSync(archivePath).size,
      });

      sampleProjects.push({
        name,
        projDir,
        archivePath,
        index,
        files: [f1Path, f2Path, f3Path],
        regEntry,
      });
    }
  });

  afterEach(() => {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  });

  it('1. Load registered projects & verify 6 projects are present with real statistics', async () => {
    const list = registry.list();
    expect(list.length).toBe(6);

    for (let i = 0; i < sampleProjects.length; i++) {
      const p = sampleProjects[i];
      const entry = list.find((e) => e.projectName === p.name);
      expect(entry).toBeDefined();
      expect(entry.availability).toBe('available');

      // Load index to verify stats calculations
      const loaded = await archiveIndex.loadIndex(entry.indexPath);
      expect(loaded.discs.length).toBe(2);
      expect(loaded.files.length).toBe(3);
    }
  });

  it('2. Search across ALL registered projects returns aggregate matches', async () => {
    const loadedIndexes = [];
    for (const p of sampleProjects) {
      const idx = await archiveIndex.loadIndex(p.archivePath);
      loadedIndexes.push(idx);
    }

    // Search for "photo" across all 6 projects -> should find 6 photo files
    const results = archiveSearch.searchIndexes({
      indexes: loadedIndexes,
      filters: { query: 'photo' },
    });

    expect(results.length).toBe(6);
    const matchedProjects = new Set(results.map((r) => r.projectName));
    expect(matchedProjects.size).toBe(6);
  });

  it('3. Search in Selected Project restricts search scope to chosen project', async () => {
    const loadedIndexes = [];
    for (const p of sampleProjects) {
      const idx = await archiveIndex.loadIndex(p.archivePath);
      loadedIndexes.push(idx);
    }

    // Search within 'Family Photos' only
    const targetProject = sampleProjects[0];
    const filteredIndexes = loadedIndexes.filter((idx) => idx.project.projectName === targetProject.name);

    const results = archiveSearch.searchIndexes({
      indexes: filteredIndexes,
      filters: { query: 'photo' },
    });

    expect(results.length).toBe(1);
    expect(results[0].projectName).toBe('Family Photos');
    expect(results[0].file.name).toBe('photo_1_sample.jpg');
    expect(results[0].discLabel).toBe('DISC_001');
  });

  it('4. Progressive/incremental search updates results as query expands', async () => {
    const loadedIndexes = [];
    for (const p of sampleProjects) {
      const idx = await archiveIndex.loadIndex(p.archivePath);
      loadedIndexes.push(idx);
    }

    const q1 = archiveSearch.searchIndexes({ indexes: loadedIndexes, filters: { query: 'p' } });
    const q2 = archiveSearch.searchIndexes({ indexes: loadedIndexes, filters: { query: 'ph' } });
    const q3 = archiveSearch.searchIndexes({ indexes: loadedIndexes, filters: { query: 'pho' } });
    const q4 = archiveSearch.searchIndexes({ indexes: loadedIndexes, filters: { query: 'phot' } });
    const q5 = archiveSearch.searchIndexes({ indexes: loadedIndexes, filters: { query: 'photo' } });

    expect(q1.length).toBeGreaterThanOrEqual(q5.length);
    expect(q5.length).toBe(6);
    expect(q5.every((r) => r.file.name.includes('photo'))).toBe(true);
  });

  it('5. Filter by type (images, documents, videos)', async () => {
    const loadedIndexes = [];
    for (const p of sampleProjects) {
      const idx = await archiveIndex.loadIndex(p.archivePath);
      loadedIndexes.push(idx);
    }

    const images = archiveSearch.searchIndexes({ indexes: loadedIndexes, filters: { type: 'images' } });
    const docs = archiveSearch.searchIndexes({ indexes: loadedIndexes, filters: { type: 'documents' } });
    const videos = archiveSearch.searchIndexes({ indexes: loadedIndexes, filters: { type: 'videos' } });

    expect(images.length).toBe(6);
    expect(docs.length).toBe(6);
    expect(videos.length).toBe(6);
  });

  it('6. Theme presets and custom visual themes persist in project-registry.json without touching .archive', async () => {
    const target = sampleProjects[0];
    const initialArchiveHash = computeFileHash(target.archivePath);
    const initialFileHash = computeFileHash(target.files[0]);

    // Apply a theme preset: 'family'
    const updated1 = registry.setTheme(target.archivePath, {
      preset: 'family',
      name: 'Family Archive',
      icon: 'users',
      accent: '#ec4899',
    });

    expect(updated1).toBeDefined();
    expect(updated1.theme.preset).toBe('family');
    expect(updated1.theme.accent).toBe('#ec4899');

    // Reload registry from disk to verify cold-start persistence
    const reloadedRegistry = createProjectRegistry({ storePath: registryStorePath });
    const list = reloadedRegistry.list();
    const entry = list.find((e) => e.indexPath.toLowerCase() === target.archivePath.toLowerCase());
    expect(entry.theme).toBeDefined();
    expect(entry.theme.preset).toBe('family');
    expect(entry.theme.accent).toBe('#ec4899');

    // Verify physical archive immutability: .archive and physical files are 100% UNTOUCHED
    const finalArchiveHash = computeFileHash(target.archivePath);
    const finalFileHash = computeFileHash(target.files[0]);
    expect(finalArchiveHash).toBe(initialArchiveHash);
    expect(finalFileHash).toBe(initialFileHash);
  });

  it('7. Safe unregistration removes from registry while leaving physical archives bit-for-bit identical', async () => {
    const target = sampleProjects[2]; // 'Travel 2025'
    const beforeArchiveHash = computeFileHash(target.archivePath);
    const beforeFile0Hash = computeFileHash(target.files[0]);
    const beforeFile1Hash = computeFileHash(target.files[1]);

    // Remove from Global Search
    registry.unregister(target.archivePath);

    // Verify registry state
    const currentList = registry.list();
    expect(currentList.length).toBe(5);
    expect(currentList.find((e) => e.projectName === target.name)).toBeUndefined();

    // Verify physical files still exist and hashes are 100% identical
    expect(fs.existsSync(target.archivePath)).toBe(true);
    expect(fs.existsSync(target.files[0])).toBe(true);
    expect(fs.existsSync(target.files[1])).toBe(true);

    expect(computeFileHash(target.archivePath)).toBe(beforeArchiveHash);
    expect(computeFileHash(target.files[0])).toBe(beforeFile0Hash);
    expect(computeFileHash(target.files[1])).toBe(beforeFile1Hash);

    // Re-registration via Add Project Database
    registry.register({
      indexPath: target.archivePath,
      projectId: target.index.project.projectId,
      projectName: target.name,
      schemaVersion: target.index.schemaVersion,
      projectStatus: 'healthy',
      sizeBytes: fs.statSync(target.archivePath).size,
    });

    const refreshedList = registry.list();
    expect(refreshedList.length).toBe(6);
    expect(refreshedList.find((e) => e.projectName === target.name)).toBeDefined();
  });
});
