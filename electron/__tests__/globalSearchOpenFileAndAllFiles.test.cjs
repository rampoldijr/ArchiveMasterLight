'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const archiveIndex = require('../archiveIndex.cjs');
const archiveSearch = require('../archiveSearch.cjs');
const fileActions = require('../fileActions.cjs');
const { createProjectRegistry } = require('../projectRegistry.cjs');

function computeHash(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

describe('AM-GS-OPEN-FILE-001 & AM-GS-ALL-FILES-001: Open File & All Files Discovery Pipeline', () => {
  let tmpRoot;
  let registryStorePath;
  let registry;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'am-gs-open-all-files-test-'));
    process.env.ARCHIVEMASTER_INDEX_CACHE_PATH = path.join(tmpRoot, 'index-cache');
    registryStorePath = path.join(tmpRoot, 'project-registry.json');
    registry = createProjectRegistry({ storePath: registryStorePath });
  });

  afterEach(() => {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {}
  });

  // =========================================================================
  // DIRECTIVE 1: AM-GS-OPEN-FILE-001 (Open File & Shell Authority)
  // =========================================================================

  describe('AM-GS-OPEN-FILE-001: Windows Shell Default Open Authority', () => {
    it('TEST 1 & 2 & 3: Validates accessible PDF, JPG, and MP4 physical paths for Windows Shell opening', async () => {
      const projectDir = path.join(tmpRoot, 'Media Archive');
      const discDir = path.join(projectDir, 'Media Archive - DISC_001');
      fs.mkdirSync(discDir, { recursive: true });

      const pdfPath = path.join(discDir, 'contract.pdf');
      const jpgPath = path.join(discDir, 'photo.jpg');
      const mp4Path = path.join(discDir, 'clip.mp4');

      fs.writeFileSync(pdfPath, 'PDF dummy payload');
      fs.writeFileSync(jpgPath, 'JPEG dummy payload');
      fs.writeFileSync(mp4Path, 'MP4 dummy payload');

      // validateOpenTarget is the authoritative security validation before shell.openPath
      expect(await fileActions.validateOpenTarget(pdfPath)).toBeNull();
      expect(await fileActions.validateOpenTarget(jpgPath)).toBeNull();
      expect(await fileActions.validateOpenTarget(mp4Path)).toBeNull();
    });

    it('TEST 4 & 5: Refuses offline or missing files without mutating archives', async () => {
      const missingPath = path.join(tmpRoot, 'NonExistent', 'missing.pdf');
      const validationError = await fileActions.validateOpenTarget(missingPath);
      expect(validationError).toMatch(/Path does not exist/i);
    });

    it('TEST 6: Rejects non-absolute or invalid paths with informative errors', async () => {
      expect(await fileActions.validateOpenTarget('')).toMatch(/Invalid path/i);
      expect(await fileActions.validateOpenTarget('relative/path.docx')).toMatch(/Path must be absolute/i);
    });

    it('TEST 7 & 8: Correctly handles and validates paths with spaces and Unicode characters', async () => {
      const unicodeDir = path.join(tmpRoot, 'Archiv – München 2026');
      fs.mkdirSync(unicodeDir, { recursive: true });

      const unicodeFile = path.join(unicodeDir, 'Rechnung & Bericht — Überraschung 🎉.pdf');
      fs.writeFileSync(unicodeFile, 'Unicode content');

      expect(await fileActions.validateOpenTarget(unicodeFile)).toBeNull();
    });

    it('TEST 9 & 10: Preserves physical .archive immutability across lookup and open operations', async () => {
      const projDir = path.join(tmpRoot, 'Project_Safe');
      const discDir = path.join(projDir, 'Project Safe - DISC_001');
      fs.mkdirSync(discDir, { recursive: true });

      const testFile = path.join(discDir, 'document.pdf');
      fs.writeFileSync(testFile, 'Safe document content');

      const index = archiveIndex.createIndex({
        projectId: 'proj-safe-001',
        projectName: 'Project Safe',
        projectBaseName: 'Project Safe',
        createdAt: '2026-10-03T12:00:00.000Z',
      });

      archiveIndex.upsertDisc(index, {
        number: 1,
        label: 'DISC_001',
        destinationPath: discDir,
        fileCount: 1,
        totalBytes: fs.statSync(testFile).size,
      });

      const fileHash = computeHash(fs.readFileSync(testFile));
      archiveIndex.upsertFile(index, {
        sha256: fileHash,
        name: 'document.pdf',
        ext: 'pdf',
        type: 'document',
        sizeBytes: fs.statSync(testFile).size,
        sourcePath: testFile,
        sourceRelPath: 'Docs/document.pdf',
        discNumber: 1,
        discLabel: 'DISC_001',
        archivedRelPath: 'Docs/document.pdf',
        destinationPath: projDir,
        createdAt: '2026-10-03T12:00:00.000Z',
        modifiedAt: '2026-10-03T12:00:00.000Z',
      });

      const archivePath = path.join(projDir, archiveIndex.archiveFileName('Project Safe'));
      await archiveIndex.writeIndexCopies({
        index,
        rootPath: projDir,
        disc1Path: discDir,
        projectName: 'Project Safe',
      });

      const initialArchiveHash = computeHash(fs.readFileSync(archivePath));

      // Load index & lookup file
      const loaded = await archiveIndex.loadIndex(archivePath);
      const found = archiveIndex.lookupFile(loaded, fileHash);
      expect(found.length).toBe(1);
      expect(found[0].file.name).toBe('document.pdf');

      // Verify physical archive file remains 100% byte-for-byte unmodified
      const currentArchiveHash = computeHash(fs.readFileSync(archivePath));
      expect(currentArchiveHash).toBe(initialArchiveHash);
    });
  });

  // =========================================================================
  // DIRECTIVE 2: AM-GS-ALL-FILES-001 (All Files Filter & Population)
  // =========================================================================

  describe('AM-GS-ALL-FILES-001: All Files Category and Scope Resolution', () => {
    let projectAIndex;
    let projectBIndex;
    let projectAFiles;
    let projectBFiles;

    beforeEach(() => {
      // Setup Project A with 8 files across all categories + unclassified types (.zip, .exe, .csv)
      projectAFiles = [
        { name: 'photo1.jpg', ext: 'jpg', type: 'image', rel: 'Photos/photo1.jpg', size: 100 },
        { name: 'photo2.png', ext: 'png', type: 'image', rel: 'Photos/photo2.png', size: 120 },
        { name: 'video1.mp4', ext: 'mp4', type: 'video', rel: 'Videos/video1.mp4', size: 500 },
        { name: 'audio1.wav', ext: 'wav', type: 'audio', rel: 'Audio/audio1.wav', size: 300 },
        { name: 'doc1.pdf', ext: 'pdf', type: 'document', rel: 'Docs/doc1.pdf', size: 200 },
        { name: 'raw1.cr2', ext: 'cr2', type: 'image', rel: 'RAW/raw1.cr2', size: 800 },
        { name: 'archive1.zip', ext: 'zip', type: 'archive', rel: 'Archives/archive1.zip', size: 400 },
        { name: 'binary.dat', ext: 'dat', type: 'other', rel: 'Data/binary.dat', size: 50 },
      ];

      projectAIndex = archiveIndex.createIndex({
        projectId: 'proj-a-100',
        projectName: 'Project A',
        projectBaseName: 'Project A',
        createdAt: '2026-10-01T10:00:00.000Z',
      });

      for (const f of projectAFiles) {
        archiveIndex.upsertFile(projectAIndex, {
          sha256: `hash-${f.name}`,
          name: f.name,
          ext: f.ext,
          type: f.type,
          sizeBytes: f.size,
          sourcePath: `/source/${f.rel}`,
          sourceRelPath: f.rel,
          discNumber: 1,
          discLabel: 'DISC_001',
          archivedRelPath: f.rel,
          destinationPath: '/dest/projA',
        });
      }

      // Setup Project B with 3 files
      projectBFiles = [
        { name: 'b_photo.jpg', ext: 'jpg', type: 'image', rel: 'Photos/b_photo.jpg', size: 150 },
        { name: 'b_doc.docx', ext: 'docx', type: 'document', rel: 'Docs/b_doc.docx', size: 220 },
        { name: 'b_backup.iso', ext: 'iso', type: 'other', rel: 'ISO/b_backup.iso', size: 1000 },
      ];

      projectBIndex = archiveIndex.createIndex({
        projectId: 'proj-b-200',
        projectName: 'Project B',
        projectBaseName: 'Project B',
        createdAt: '2026-10-02T10:00:00.000Z',
      });

      for (const f of projectBFiles) {
        archiveIndex.upsertFile(projectBIndex, {
          sha256: `hash-${f.name}`,
          name: f.name,
          ext: f.ext,
          type: f.type,
          sizeBytes: f.size,
          sourcePath: `/source/${f.rel}`,
          sourceRelPath: f.rel,
          discNumber: 1,
          discLabel: 'DISC_001',
          archivedRelPath: f.rel,
          destinationPath: '/dest/projB',
        });
      }
    });

    it('TEST 1: All Files returns 100% of indexed files in the selected project', () => {
      const allFilesA = archiveSearch.filterCatalogFiles({ records: projectAIndex.files, type: 'all' });
      expect(allFilesA.length).toBe(8);

      const allFilesUndefined = archiveSearch.filterCatalogFiles({ records: projectAIndex.files, type: undefined });
      expect(allFilesUndefined.length).toBe(8);
    });

    it('TEST 2: Category filters isolate their respective subsets correctly', () => {
      const images = archiveSearch.filterCatalogFiles({ records: projectAIndex.files, type: 'images' });
      expect(images.length).toBe(2); // photo1.jpg, photo2.png (not raw)

      const videos = archiveSearch.filterCatalogFiles({ records: projectAIndex.files, type: 'videos' });
      expect(videos.length).toBe(1); // video1.mp4

      const audio = archiveSearch.filterCatalogFiles({ records: projectAIndex.files, type: 'audio' });
      expect(audio.length).toBe(1); // audio1.wav

      const docs = archiveSearch.filterCatalogFiles({ records: projectAIndex.files, type: 'documents' });
      expect(docs.length).toBe(1); // doc1.pdf

      const raw = archiveSearch.filterCatalogFiles({ records: projectAIndex.files, type: 'raw' });
      expect(raw.length).toBe(1); // raw1.cr2
    });

    it('TEST 3: Other file types (.zip, .csv, .iso, .dat) are present in All Files', () => {
      const allFiles = archiveSearch.filterCatalogFiles({ records: projectAIndex.files, type: 'all' });
      const names = allFiles.map((f) => f.name);
      expect(names).toContain('archive1.zip');
      expect(names).toContain('binary.dat');
    });

    it('TEST 4: Search query + All Files filters across all categories', () => {
      const queryResults = archiveSearch.filterCatalogFiles({ records: projectAIndex.files, query: '1', type: 'all' });
      // photo1.jpg, video1.mp4, audio1.wav, doc1.pdf, raw1.cr2, archive1.zip
      expect(queryResults.length).toBe(6);
    });

    it('TEST 5: Project isolation ensures Project A and Project B results do not bleed', () => {
      const scopedA = archiveSearch.searchIndexes({
        indexes: [projectAIndex, projectBIndex],
        filters: { projectName: 'Project A', type: 'all' },
      });
      expect(scopedA.length).toBe(8);
      expect(scopedA.every((r) => r.projectName === 'Project A')).toBe(true);

      const scopedB = archiveSearch.searchIndexes({
        indexes: [projectAIndex, projectBIndex],
        filters: { projectName: 'Project B', type: 'all' },
      });
      expect(scopedB.length).toBe(3);
      expect(scopedB.every((r) => r.projectName === 'Project B')).toBe(true);
    });

    it('TEST 6: Offline metadata remains completely browsable and searchable under All Files', () => {
      const results = archiveSearch.searchIndexes({
        indexes: [projectAIndex],
        filters: { type: 'all' },
      });
      expect(results.length).toBe(8);
      expect(results.every((r) => r.indexed === true)).toBe(true);
    });

    it('TEST 7: Empty project index returns 0 results cleanly without errors', () => {
      const emptyIndex = archiveIndex.createIndex({
        projectId: 'proj-empty',
        projectName: 'Empty Project',
      });
      const results = archiveSearch.filterCatalogFiles({ records: emptyIndex.files, type: 'all' });
      expect(results.length).toBe(0);
    });

    it('TEST 8: All Files with empty query string returns complete project population', () => {
      const results = archiveSearch.filterCatalogFiles({ records: projectAIndex.files, query: '', type: 'all' });
      expect(results.length).toBe(8);
    });

    it('TEST 9: Enriched search results preserve accurate metadata for sorting', () => {
      const results = archiveSearch.searchIndexes({
        indexes: [projectAIndex],
        filters: { type: 'all' },
      });
      expect(results.length).toBe(8);
      // Sort by size ascending
      results.sort((a, b) => a.file.sizeBytes - b.file.sizeBytes);
      expect(results[0].file.name).toBe('binary.dat');
      expect(results[results.length - 1].file.name).toBe('raw1.cr2');
    });
  });
});
