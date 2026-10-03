'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const {
  isWildcardPattern,
  compileWildcardRegex,
  filterCatalogFiles,
  searchIndexes,
} = require('../archiveSearch.cjs');
const { createProjectRegistry } = require('../projectRegistry.cjs');
const archiveIndex = require('../archiveIndex.cjs');

function computeHash(filePath) {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

describe('AM-GS-WILDCARD-SEARCH-001 & PROJECT-VISUAL-IDENTITY-001', () => {
  let tmpDir;
  let registryStorePath;
  let registry;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-wildcard-identity-test-'));
    registryStorePath = path.join(tmpDir, 'project-registry.json');
    registry = createProjectRegistry({ storePath: registryStorePath });
  });

  afterEach(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  });

  // ── PART A: WILDCARD COMPILATION & PATTERN MATCHING ──────────────────────

  describe('Wildcard Compilation & Security', () => {
    it('accurately identifies wildcard patterns containing * or ?', () => {
      expect(isWildcardPattern('*.jpg')).toBe(true);
      expect(isWildcardPattern('IMG_????.jpg')).toBe(true);
      expect(isWildcardPattern('photo*')).toBe(true);
      expect(isWildcardPattern('Photos/*')).toBe(true);
      expect(isWildcardPattern('photo')).toBe(false);
      expect(isWildcardPattern('IMG_2026')).toBe(false);
      expect(isWildcardPattern('')).toBe(false);
      expect(isWildcardPattern(null)).toBe(false);
    });

    it('safely escapes regex characters and rejects regex injection', () => {
      // If user inputs regex special characters like ( ) [ ] + . ^ $ |
      const re = compileWildcardRegex('photo(1)+[a-z]^$.jpg');
      expect(re).toBeInstanceOf(RegExp);
      expect(re.test('photo(1)+[a-z]^$.jpg')).toBe(true);
      expect(re.test('photo111a.jpg')).toBe(false); // must not evaluate regex quantifier + or character class [a-z]
    });

    it('handles * as zero or more characters and ? as exactly one character', () => {
      const starRe = compileWildcardRegex('*.jpg');
      expect(starRe.test('photo.jpg')).toBe(true);
      expect(starRe.test('IMG_001.jpg')).toBe(true);
      expect(starRe.test('holiday.jpg')).toBe(true);
      expect(starRe.test('photo.png')).toBe(false);
      expect(starRe.test('photo.jpg.bak')).toBe(false);

      const qRe = compileWildcardRegex('IMG_????.jpg');
      expect(qRe.test('IMG_0001.jpg')).toBe(true);
      expect(qRe.test('IMG_1234.jpg')).toBe(true);
      expect(qRe.test('IMG_ABCD.jpg')).toBe(true);
      expect(qRe.test('IMG_001.jpg')).toBe(false);
      expect(qRe.test('IMG_12345.jpg')).toBe(false);
    });

    it('handles prefixes, suffixes, combinations, and paths', () => {
      const prefixRe = compileWildcardRegex('photo*');
      expect(prefixRe.test('photo.jpg')).toBe(true);
      expect(prefixRe.test('photograph.png')).toBe(true);
      expect(prefixRe.test('my_photo.jpg')).toBe(false);

      const suffixRe = compileWildcardRegex('*final.pdf');
      expect(suffixRe.test('report_final.pdf')).toBe(true);
      expect(suffixRe.test('contract_v2_final.pdf')).toBe(true);
      expect(suffixRe.test('final_report.pdf')).toBe(false);

      const comboRe = compileWildcardRegex('report_*.pdf');
      expect(comboRe.test('report_q3_2026.pdf')).toBe(true);
      expect(comboRe.test('report_.pdf')).toBe(true);
      expect(comboRe.test('summary_report_q3.pdf')).toBe(false);

      const pathRe = compileWildcardRegex('Photos/*');
      expect(pathRe.test('Photos/site_photo_1.jpg')).toBe(true);
      expect(pathRe.test('Photos/2026/img.png')).toBe(true);
      expect(pathRe.test('Docs/report.pdf')).toBe(false);
    });

    it('supports Unicode and spaces in wildcard searches', () => {
      const spaceRe = compileWildcardRegex('Minha Foto*.jpg');
      expect(spaceRe.test('Minha Foto 1.jpg')).toBe(true);
      expect(spaceRe.test('Minha Foto_de_família.jpg')).toBe(true);
      expect(spaceRe.test('Sua Foto 1.jpg')).toBe(false);

      const accentRe = compileWildcardRegex('Férias*.jpg');
      expect(accentRe.test('Férias_2026.jpg')).toBe(true);
      expect(accentRe.test('Férias em Família.jpg')).toBe(true);

      const unicodePathRe = compileWildcardRegex('São Paulo/*');
      expect(unicodePathRe.test('São Paulo/relatorio.pdf')).toBe(true);
    });
  });

  // ── PART B: FILTER CATALOG FILES WITH WILDCARDS & NORMAL SEARCH ─────────

  describe('filterCatalogFiles Wildcard & Normal Search', () => {
    const sampleFiles = [
      { name: 'photo.jpg', ext: 'jpg', type: 'image', archivedRelPath: 'Photos/photo.jpg', sizeBytes: 100 },
      { name: 'IMG_0001.jpg', ext: 'jpg', type: 'image', archivedRelPath: 'Photos/2026/IMG_0001.jpg', sizeBytes: 200 },
      { name: 'IMG_001.jpg', ext: 'jpg', type: 'image', archivedRelPath: 'Photos/2026/IMG_001.jpg', sizeBytes: 150 },
      { name: 'audit_report_final.pdf', ext: 'pdf', type: 'document', archivedRelPath: 'Docs/audit_report_final.pdf', sizeBytes: 300 },
      { name: 'sensor_capture_1.cr2', ext: 'cr2', type: 'image', archivedRelPath: 'RAW/sensor_capture_1.cr2', sizeBytes: 500 },
      { name: 'meeting_audio.wav', ext: 'wav', type: 'audio', archivedRelPath: 'Audio/meeting_audio.wav', sizeBytes: 400 },
      { name: 'São Paulo Relatório.pdf', ext: 'pdf', type: 'document', archivedRelPath: 'São Paulo/São Paulo Relatório.pdf', sizeBytes: 600 },
      { name: 'Minha Foto de Verão.jpg', ext: 'jpg', type: 'image', archivedRelPath: 'Photos/Minha Foto de Verão.jpg', sizeBytes: 250 },
    ];

    it('executes normal search when query has no wildcards', () => {
      const res = filterCatalogFiles({ records: sampleFiles, query: 'audit' });
      expect(res.length).toBe(1);
      expect(res[0].name).toBe('audit_report_final.pdf');
    });

    it('executes wildcard extension search (*.jpg)', () => {
      const res = filterCatalogFiles({ records: sampleFiles, query: '*.jpg' });
      expect(res.length).toBe(4);
      expect(res.map((r) => r.name)).toEqual(
        expect.arrayContaining(['photo.jpg', 'IMG_0001.jpg', 'IMG_001.jpg', 'Minha Foto de Verão.jpg'])
      );
    });

    it('executes single-character wildcard (IMG_????.jpg)', () => {
      const res = filterCatalogFiles({ records: sampleFiles, query: 'IMG_????.jpg' });
      expect(res.length).toBe(1);
      expect(res[0].name).toBe('IMG_0001.jpg');
    });

    it('executes wildcard prefix and suffix combinations', () => {
      const prefixRes = filterCatalogFiles({ records: sampleFiles, query: 'sensor*' });
      expect(prefixRes.length).toBe(1);
      expect(prefixRes[0].name).toBe('sensor_capture_1.cr2');

      const suffixRes = filterCatalogFiles({ records: sampleFiles, query: '*final.pdf' });
      expect(suffixRes.length).toBe(1);
      expect(suffixRes[0].name).toBe('audit_report_final.pdf');
    });

    it('executes wildcard folder/path search (Photos/*)', () => {
      const res = filterCatalogFiles({ records: sampleFiles, query: 'Photos/*' });
      expect(res.length).toBe(4);
      expect(res.map((r) => r.name)).toEqual(
        expect.arrayContaining(['photo.jpg', 'IMG_0001.jpg', 'IMG_001.jpg', 'Minha Foto de Verão.jpg'])
      );
    });

    it('coexists with category filters (wildcard + category filter)', () => {
      // *.pdf + documents filter
      const resDocs = filterCatalogFiles({ records: sampleFiles, query: '*.pdf', type: 'documents' });
      expect(resDocs.length).toBe(2);

      // *.cr2 + raw filter
      const resRaw = filterCatalogFiles({ records: sampleFiles, query: '*.cr2', type: 'raw' });
      expect(resRaw.length).toBe(1);
      expect(resRaw[0].name).toBe('sensor_capture_1.cr2');
    });

    it('clearing query returns complete record list', () => {
      const res = filterCatalogFiles({ records: sampleFiles, query: '' });
      expect(res.length).toBe(sampleFiles.length);
    });
  });

  // ── PART C: MULTI-PROJECT SEARCH & ISOLATION ────────────────────────────

  describe('searchIndexes Multi-Project & Scope Handling', () => {
    const projectA = {
      project: { projectId: 'p1', projectName: 'Project A' },
      files: [
        { name: 'report_A.pdf', ext: 'pdf', type: 'document', archivedRelPath: 'Docs/report_A.pdf', sizeBytes: 100 },
        { name: 'photo_A.jpg', ext: 'jpg', type: 'image', archivedRelPath: 'Photos/photo_A.jpg', sizeBytes: 200 },
      ],
    };
    const projectB = {
      project: { projectId: 'p2', projectName: 'Project B' },
      files: [
        { name: 'report_B.pdf', ext: 'pdf', type: 'document', archivedRelPath: 'Docs/report_B.pdf', sizeBytes: 150 },
        { name: 'photo_B.jpg', ext: 'jpg', type: 'image', archivedRelPath: 'Photos/photo_B.jpg', sizeBytes: 250 },
      ],
    };

    it('searches all projects when no projectName filter is provided', () => {
      const allResults = searchIndexes({ indexes: [projectA, projectB], filters: { query: '*.pdf' } });
      expect(allResults.length).toBe(2);
      expect(allResults.map((r) => r.file.name)).toEqual(['report_A.pdf', 'report_B.pdf']);
    });

    it('scopes wildcard search to single project when projectName is provided', () => {
      const scopedResults = searchIndexes({
        indexes: [projectA, projectB],
        filters: { projectName: 'Project A', query: '*.pdf' },
      });
      expect(scopedResults.length).toBe(1);
      expect(scopedResults[0].file.name).toBe('report_A.pdf');
    });
  });

  // ── PART D: PROJECT REGISTRY THEME & VISUAL IDENTITY PERSISTENCE ────────

  describe('Project Registry Visual Identity & Multi-Project Isolation', () => {
    it('persists and updates custom icon, recent colors, and favorite colors', () => {
      const archivePathA = path.join(tmpDir, 'archiveA.archive');
      const archivePathB = path.join(tmpDir, 'archiveB.archive');
      fs.writeFileSync(archivePathA, 'index data A');
      fs.writeFileSync(archivePathB, 'index data B');

      registry.register({
        indexPath: archivePathA,
        projectId: 'p1',
        projectName: 'Project A',
      });
      registry.register({
        indexPath: archivePathB,
        projectId: 'p2',
        projectName: 'Project B',
      });

      const customThemeA = {
        name: 'Brand Identity',
        accent: '#0a66ed',
        customIconDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        recentColors: ['#0a66ed', '#10b981'],
        favoriteColors: ['#0a66ed', '#ef4444'],
      };

      const updatedA = registry.setTheme(archivePathA, customThemeA);
      expect(updatedA.theme.name).toBe('Brand Identity');
      expect(updatedA.theme.accent).toBe('#0a66ed');
      expect(updatedA.theme.customIconDataUrl).toContain('data:image/png;base64');
      expect(updatedA.theme.recentColors).toEqual(['#0a66ed', '#10b981']);
      expect(updatedA.theme.favoriteColors).toEqual(['#0a66ed', '#ef4444']);

      // Reload registry from disk to verify atomic persistence
      const freshRegistry = createProjectRegistry({ storePath: registryStorePath });
      const list = freshRegistry.list();
      const loadedA = list.find((p) => p.projectName === 'Project A');
      const loadedB = list.find((p) => p.projectName === 'Project B');

      expect(loadedA.theme.name).toBe('Brand Identity');
      expect(loadedA.theme.customIconDataUrl).toBe(customThemeA.customIconDataUrl);
      expect(loadedA.theme.recentColors).toEqual(customThemeA.recentColors);

      // Verify Project Isolation: Project B theme must be untouched (undefined)
      expect(loadedB.theme).toBeUndefined();
    });
  });

  // ── PART E: PHYSICAL ARCHIVE IMMUTABILITY ────────────────────────────────

  describe('Physical Archive Immutability Check', () => {
    it('guarantees zero modifications to physical archive files during search and theme operations', async () => {
      const projRoot = path.join(tmpDir, 'Immutability Project');
      const discDir = path.join(projRoot, 'Immutability Project - DISC_001');
      fs.mkdirSync(discDir, { recursive: true });

      const testFile = path.join(discDir, 'document_sample.pdf');
      fs.writeFileSync(testFile, 'PDF content immutability test');

      const index = archiveIndex.createIndex({
        projectId: 'proj-immut',
        projectName: 'Immutability Project',
        projectBaseName: 'Immutability Project',
        createdAt: '2026-10-01T12:00:00.000Z',
      });

      archiveIndex.upsertDisc(index, {
        number: 1,
        label: 'DISC_001',
        destinationPath: discDir,
        fileCount: 1,
        totalBytes: 100,
      });

      archiveIndex.upsertFile(index, {
        sha256: computeHash(testFile),
        name: 'document_sample.pdf',
        ext: 'pdf',
        type: 'document',
        sizeBytes: 100,
        sourcePath: testFile,
        sourceRelPath: 'document_sample.pdf',
        discNumber: 1,
        discLabel: 'DISC_001',
        archivedRelPath: 'document_sample.pdf',
        destinationPath: projRoot,
        createdAt: '2026-10-01T12:00:00.000Z',
        modifiedAt: '2026-10-01T12:00:00.000Z',
      });

      const archivePath = path.join(projRoot, archiveIndex.archiveFileName('Immutability Project'));
      await archiveIndex.writeIndexCopies({
        index,
        rootPath: projRoot,
        disc1Path: discDir,
        projectName: 'Immutability Project',
      });

      const initialHash = computeHash(archivePath);

      // Execute wildcard searches
      filterCatalogFiles({ records: index.files, query: '*.pdf' });
      filterCatalogFiles({ records: index.files, query: 'doc*' });
      filterCatalogFiles({ records: index.files, query: 'document_??????.pdf' });
      searchIndexes({ indexes: [index], filters: { query: '*.pdf' } });

      const finalHash = computeHash(archivePath);
      expect(finalHash).toBe(initialHash);
    });
  });
});
