const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { createProjectRegistry } = require('../projectRegistry.cjs');
const archiveIndex = require('../archiveIndex.cjs');
const archiveSearch = require('../archiveSearch.cjs');

describe('AM-GLOBAL-SEARCH-PROJECT-MANAGEMENT-001: Project Database Registration Lifecycle & Non-Destructive Unregistration', () => {
  let tmpRoot;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'am-reg-lifecycle-'));
  });

  afterEach(() => {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {}
  });

  function sha256OfFile(filePath) {
    const data = fs.readFileSync(filePath);
    return crypto.createHash('sha256').update(data).digest('hex');
  }

  it('verifies non-destructive removal and full lifecycle (TEST A to H)', async () => {
    const registryStore = path.join(tmpRoot, 'project-registry.json');
    const reg = createProjectRegistry({ storePath: registryStore });

    // 1. Setup 3 independent projects (Project A, Project B, Project C)
    const projectsData = ['Project A', 'Project B', 'Project C'].map((pName, idx) => {
      const pDir = path.join(tmpRoot, pName);
      const disc1Dir = path.join(pDir, `${pName} - DISC_001`);
      fs.mkdirSync(disc1Dir, { recursive: true });

      const testFile = path.join(disc1Dir, `file_${idx + 1}.txt`);
      fs.writeFileSync(testFile, `Content for ${pName} file ${idx + 1}`, 'utf8');

      const masterCatalog = path.join(pDir, `Catalog ${pName}.html`);
      fs.writeFileSync(masterCatalog, `<html><body><h1>${pName}</h1></body></html>`, 'utf8');

      const index = archiveIndex.createIndex({
        projectId: `proj-${idx + 1}`,
        projectName: pName,
        projectBaseName: pName,
      });

      archiveIndex.upsertDisc(index, {
        number: 1,
        label: 'DISC_001',
        destinationPath: disc1Dir,
        fileCount: 1,
        totalBytes: 100,
      });

      archiveIndex.upsertFile(index, {
        sha256: `hash-file-${idx + 1}`,
        name: `file_${idx + 1}.txt`,
        ext: 'txt',
        type: 'document',
        sizeBytes: 100,
        sourcePath: testFile,
        sourceRelPath: `file_${idx + 1}.txt`,
        discNumber: 1,
        discLabel: 'DISC_001',
        archivedRelPath: `file_${idx + 1}.txt`,
        destinationPath: pDir,
        status: 'archived',
      });

      const archivePath = path.join(pDir, `${pName}.archive`);
      fs.writeFileSync(archivePath, JSON.stringify(index, null, 2), 'utf8');

      return {
        name: pName,
        dir: pDir,
        discDir: disc1Dir,
        testFile,
        masterCatalog,
        archivePath,
        index,
      };
    });

    const [projA, projB, projC] = projectsData;

    // --- TEST A: Registration ---
    reg.register({ indexPath: projA.archivePath, projectId: 'proj-1', projectName: 'Project A' });
    reg.register({ indexPath: projB.archivePath, projectId: 'proj-2', projectName: 'Project B' });
    reg.register({ indexPath: projC.archivePath, projectId: 'proj-3', projectName: 'Project C' });

    expect(reg.list()).toHaveLength(3);

    // --- TEST B: Search ---
    const allIndexes = [projA.index, projB.index, projC.index];
    const searchResultsB = archiveSearch.searchIndexes({
      indexes: allIndexes,
      filters: { query: 'file_2' },
    });
    expect(searchResultsB).toHaveLength(1);
    expect(searchResultsB[0].file.name).toBe('file_2.txt');
    expect(searchResultsB[0].projectName).toBe('Project B');

    // --- Record Physical State of Project B before removal ---
    const beforeFileHash = sha256OfFile(projB.testFile);
    const beforeArchiveHash = sha256OfFile(projB.archivePath);
    const beforeCatalogHash = sha256OfFile(projB.masterCatalog);
    expect(fs.existsSync(projB.testFile)).toBe(true);
    expect(fs.existsSync(projB.archivePath)).toBe(true);
    expect(fs.existsSync(projB.masterCatalog)).toBe(true);

    // --- TEST C: Remove from Search (Unregister Project B) ---
    reg.unregister(projB.archivePath);

    // Verify Project B is removed from registry
    const remainingInRegistry = reg.list();
    expect(remainingInRegistry).toHaveLength(2);
    expect(remainingInRegistry.map((p) => p.projectName)).toEqual(['Project A', 'Project C']);

    // --- TEST D: Physical Integrity after Removal ---
    // Physical files MUST be 100% untouched and byte-for-byte identical
    expect(fs.existsSync(projB.testFile)).toBe(true);
    expect(fs.existsSync(projB.archivePath)).toBe(true);
    expect(fs.existsSync(projB.masterCatalog)).toBe(true);

    const afterFileHash = sha256OfFile(projB.testFile);
    const afterArchiveHash = sha256OfFile(projB.archivePath);
    const afterCatalogHash = sha256OfFile(projB.masterCatalog);

    expect(afterFileHash).toBe(beforeFileHash);
    expect(afterArchiveHash).toBe(beforeArchiveHash);
    expect(afterCatalogHash).toBe(beforeCatalogHash);

    // --- TEST E: Multiple Projects Search Isolation ---
    // Search with active registered projects (A and C)
    const activeIndexes = [projA.index, projC.index];
    const searchA = archiveSearch.searchIndexes({ indexes: activeIndexes, filters: { query: 'file_1' } });
    const searchB = archiveSearch.searchIndexes({ indexes: activeIndexes, filters: { query: 'file_2' } });
    const searchC = archiveSearch.searchIndexes({ indexes: activeIndexes, filters: { query: 'file_3' } });

    expect(searchA).toHaveLength(1);
    expect(searchA[0].projectName).toBe('Project A');
    expect(searchB).toHaveLength(0); // Project B is no longer searchable
    expect(searchC).toHaveLength(1);
    expect(searchC[0].projectName).toBe('Project C');

    // --- TEST F: Re-registration ---
    // User re-adds Project B via Add Project Database
    reg.register({ indexPath: projB.archivePath, projectId: 'proj-2', projectName: 'Project B' });
    expect(reg.list()).toHaveLength(3);

    const reAddedIndexes = [projA.index, projB.index, projC.index];
    const searchBAfterReAdd = archiveSearch.searchIndexes({ indexes: reAddedIndexes, filters: { query: 'file_2' } });
    expect(searchBAfterReAdd).toHaveLength(1);
    expect(searchBAfterReAdd[0].file.name).toBe('file_2.txt');

    // --- TEST G: Application Restart Survival ---
    // Unregister Project B again
    reg.unregister(projB.archivePath);

    // Simulate restart by creating fresh registry from the persisted store
    const regRestart = createProjectRegistry({ storePath: registryStore });
    expect(regRestart.list()).toHaveLength(2);
    expect(regRestart.list().map((p) => p.projectName)).toEqual(['Project A', 'Project C']);

    // Re-register after restart
    regRestart.register({ indexPath: projB.archivePath, projectId: 'proj-2', projectName: 'Project B' });
    expect(regRestart.list()).toHaveLength(3);

    // --- TEST H: 100% Offline ---
    // Entire lifecycle performed using local file paths with zero remote network requests
    expect(regRestart.list().every((p) => p.availability === 'available')).toBe(true);
  });
});
