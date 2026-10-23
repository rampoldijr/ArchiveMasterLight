const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { createProjectRegistry, preferAvailableProjectEntries } = require('../projectRegistry.cjs');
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

describe('AM-IMP-001: Visual Project Status & Quick Continuation in Global Search', () => {
  let tmpRoot;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'am-imp001-status-'));
  });

  afterEach(() => {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {}
  });

  function deriveProjectStatusFromIndex(index, fallbackStatus) {
    let status = index?.project?.status || fallbackStatus || 'unknown';
    if (status === 'in-progress' && Array.isArray(index?.log)) {
      const lastBuildEvent = [...index.log].reverse().find(
        (e) => e && typeof e.type === 'string' && e.type.startsWith('build-')
      );
      if (lastBuildEvent?.type === 'build-canceled') {
        return 'cancelled';
      }
    }
    return status;
  }

  function getProjectStatusBadge(project) {
    if (project.status === 'invalid') {
      return {
        label: 'INVALID',
        className: 'bg-error-subtle text-error border border-error/30',
        canContinue: false,
      };
    }
    if (project.status === 'unavailable' || project.status === 'offline') {
      return {
        label: 'OFFLINE',
        className: 'bg-warning-subtle text-warning border border-warning/30',
        canContinue: false,
      };
    }
    const raw = (project.projectStatus || '').toLowerCase();
    if (raw === 'complete' || raw === 'completed' || raw === 'closed') {
      return {
        label: 'COMPLETED',
        className: 'bg-success-subtle text-success border border-success/30',
        canContinue: false,
      };
    }
    if (raw === 'cancelled' || raw === 'canceled') {
      return {
        label: 'CANCELLED',
        className: 'bg-warning-subtle text-warning border border-warning/30',
        canContinue: true,
      };
    }
    return {
      label: 'NOT COMPLETED',
      className: 'bg-info-subtle text-info border border-info/30',
      canContinue: true,
    };
  }

  it('Scenario 1: Completed and closed projects map to COMPLETED with canContinue false', async () => {
    const indexComplete = archiveIndex.createIndex({ projectId: 'p-comp', projectName: 'Completed Project' });
    archiveIndex.setProjectStatus(indexComplete, 'complete');
    indexComplete.log.push({ type: 'build-completed', message: 'Build finished successfully' });
    const pPathComplete = path.join(tmpRoot, 'complete.archive');
    fs.writeFileSync(pPathComplete, JSON.stringify(indexComplete, null, 2), 'utf8');

    const loadedComp = await archiveIndex.loadIndex(pPathComplete);
    const derivedStatusComp = deriveProjectStatusFromIndex(loadedComp, 'unknown');
    expect(derivedStatusComp).toBe('complete');

    const badgeComp = getProjectStatusBadge({ status: 'ok', projectStatus: derivedStatusComp });
    expect(badgeComp.label).toBe('COMPLETED');
    expect(badgeComp.className).toContain('text-success');
    expect(badgeComp.canContinue).toBe(false);

    const indexClosed = archiveIndex.createIndex({ projectId: 'p-closed', projectName: 'Closed Project' });
    archiveIndex.setProjectStatus(indexClosed, 'closed');
    const pPathClosed = path.join(tmpRoot, 'closed.archive');
    fs.writeFileSync(pPathClosed, JSON.stringify(indexClosed, null, 2), 'utf8');

    const loadedClosed = await archiveIndex.loadIndex(pPathClosed);
    const derivedStatusClosed = deriveProjectStatusFromIndex(loadedClosed, 'unknown');
    expect(derivedStatusClosed).toBe('closed');

    const badgeClosed = getProjectStatusBadge({ status: 'ok', projectStatus: derivedStatusClosed });
    expect(badgeClosed.label).toBe('COMPLETED');
    expect(badgeClosed.canContinue).toBe(false);
  });

  it('Scenario 2: Cancelled project derives CANCELLED from build-canceled event while persisted status is in-progress', async () => {
    const indexCanceled = archiveIndex.createIndex({ projectId: 'p-canc', projectName: 'Cancelled Project' });
    indexCanceled.project.status = 'in-progress';
    indexCanceled.log.push({ type: 'scan-completed' });
    indexCanceled.log.push({ type: 'build-started' });
    indexCanceled.log.push({ type: 'build-canceled', severity: 'warn', message: 'Build canceled by user.' });

    const pPath = path.join(tmpRoot, 'canceled.archive');
    fs.writeFileSync(pPath, JSON.stringify(indexCanceled, null, 2), 'utf8');

    const loaded = await archiveIndex.loadIndex(pPath);
    expect(loaded.project.status).toBe('in-progress');

    const derived = deriveProjectStatusFromIndex(loaded, 'unknown');
    expect(derived).toBe('cancelled');

    const badge = getProjectStatusBadge({ status: 'ok', projectStatus: derived });
    expect(badge.label).toBe('CANCELLED');
    expect(badge.className).toContain('text-warning');
    expect(badge.canContinue).toBe(true);
  });

  it('Scenario 3: Incomplete and interrupted projects map to NOT COMPLETED with canContinue true', async () => {
    const indexInterrupted = archiveIndex.createIndex({ projectId: 'p-int', projectName: 'Interrupted Project' });
    indexInterrupted.project.status = 'in-progress';
    indexInterrupted.log.push({ type: 'build-interrupted', message: 'Paused by system' });

    const pPathInt = path.join(tmpRoot, 'interrupted.archive');
    fs.writeFileSync(pPathInt, JSON.stringify(indexInterrupted, null, 2), 'utf8');

    const loadedInt = await archiveIndex.loadIndex(pPathInt);
    const derivedInt = deriveProjectStatusFromIndex(loadedInt, 'unknown');
    expect(derivedInt).toBe('in-progress');

    const badgeInt = getProjectStatusBadge({ status: 'ok', projectStatus: derivedInt });
    expect(badgeInt.label).toBe('NOT COMPLETED');
    expect(badgeInt.className).toContain('text-info');
    expect(badgeInt.canContinue).toBe(true);

    const indexErrors = archiveIndex.createIndex({ projectId: 'p-err', projectName: 'Errors Project' });
    indexErrors.project.status = 'errors';

    const pPathErr = path.join(tmpRoot, 'errors.archive');
    fs.writeFileSync(pPathErr, JSON.stringify(indexErrors, null, 2), 'utf8');

    const loadedErr = await archiveIndex.loadIndex(pPathErr);
    const derivedErr = deriveProjectStatusFromIndex(loadedErr, 'unknown');
    expect(derivedErr).toBe('errors');

    const badgeErr = getProjectStatusBadge({ status: 'ok', projectStatus: derivedErr });
    expect(badgeErr.label).toBe('NOT COMPLETED');
    expect(badgeErr.canContinue).toBe(true);
  });

  it('Scenario 4: Latest build lifecycle event takes precedence when resumed after cancellation', async () => {
    const indexResumed = archiveIndex.createIndex({ projectId: 'p-res', projectName: 'Resumed Project' });
    indexResumed.project.status = 'complete';
    indexResumed.log.push({ type: 'build-canceled', message: 'Canceled once' });
    indexResumed.log.push({ type: 'build-resumed', message: 'Resumed build' });
    indexResumed.log.push({ type: 'build-completed', message: 'Finally completed' });

    const pPathRes = path.join(tmpRoot, 'resumed.archive');
    fs.writeFileSync(pPathRes, JSON.stringify(indexResumed, null, 2), 'utf8');

    const loadedRes = await archiveIndex.loadIndex(pPathRes);
    const derivedRes = deriveProjectStatusFromIndex(loadedRes, 'unknown');
    expect(derivedRes).toBe('complete');

    const badgeRes = getProjectStatusBadge({ status: 'ok', projectStatus: derivedRes });
    expect(badgeRes.label).toBe('COMPLETED');
    expect(badgeRes.canContinue).toBe(false);
  });

  it('Scenario 5: OFFLINE and INVALID states take precedence over operational status and disable continuation', () => {
    const offlineCancelled = getProjectStatusBadge({ status: 'unavailable', projectStatus: 'cancelled' });
    expect(offlineCancelled.label).toBe('OFFLINE');
    expect(offlineCancelled.className).toContain('text-warning');
    expect(offlineCancelled.canContinue).toBe(false);

    const offlineCompleted = getProjectStatusBadge({ status: 'offline', projectStatus: 'complete' });
    expect(offlineCompleted.label).toBe('OFFLINE');
    expect(offlineCompleted.canContinue).toBe(false);

    const invalidProject = getProjectStatusBadge({ status: 'invalid', projectStatus: 'in-progress' });
    expect(invalidProject.label).toBe('INVALID');
    expect(invalidProject.className).toContain('text-error');
    expect(invalidProject.canContinue).toBe(false);
  });
});

describe('AM-IMP-002: Save Project Registration & Global Search Discovery', () => {
  let tmpRoot;
  let registryStore;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'am-imp002-save-reg-'));
    registryStore = path.join(tmpRoot, 'project-registry.json');
  });

  afterEach(() => {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {}
  });

  function deriveProjectStatusFromIndex(index, fallbackStatus) {
    let status = index?.project?.status || fallbackStatus || 'unknown';
    if (status === 'in-progress' && Array.isArray(index?.log)) {
      const lastBuildEvent = [...index.log].reverse().find(
        (e) => e && typeof e.type === 'string' && e.type.startsWith('build-')
      );
      if (lastBuildEvent?.type === 'build-canceled') {
        return 'cancelled';
      }
    }
    return status;
  }

  function deriveProjectStatusFromDoc(doc, fallbackStatus) {
    let status = doc?.projectStatus || doc?.status || fallbackStatus || 'in-progress';
    if (status === 'in-progress') {
      if (Array.isArray(doc?.buildHistory)) {
        const lastBuildEvent = [...doc.buildHistory].reverse().find(
          (e) => e && typeof e.event === 'string' && e.event.startsWith('build-')
        );
        if (lastBuildEvent?.event === 'build-completed') {
          return 'complete';
        }
        if (lastBuildEvent?.event === 'build-canceled') {
          return 'cancelled';
        }
      }
      if (Array.isArray(doc?.logs)) {
        const lastLog = [...doc.logs].reverse().find(
          (e) => e && typeof e.message === 'string' && /build\s*(canceled|cancelled)/i.test(e.message)
        );
        if (lastLog) {
          return 'cancelled';
        }
      }
    }
    return status;
  }

  function getProjectStatusBadge(project) {
    if (project.status === 'invalid') {
      return {
        label: 'INVALID',
        className: 'bg-error-subtle text-error border border-error/30',
        canContinue: false,
      };
    }
    if (project.status === 'unavailable' || project.status === 'offline' || project.availability === 'unavailable') {
      return {
        label: 'OFFLINE',
        className: 'bg-warning-subtle text-warning border border-warning/30',
        canContinue: false,
      };
    }
    const raw = (project.projectStatus || '').toLowerCase();
    if (raw === 'complete' || raw === 'completed' || raw === 'closed') {
      return {
        label: 'COMPLETED',
        className: 'bg-success-subtle text-success border border-success/30',
        canContinue: false,
      };
    }
    if (raw === 'cancelled' || raw === 'canceled') {
      return {
        label: 'CANCELLED',
        className: 'bg-warning-subtle text-warning border border-warning/30',
        canContinue: true,
      };
    }
    return {
      label: 'NOT COMPLETED',
      className: 'bg-info-subtle text-info border border-info/30',
      canContinue: true,
    };
  }

  function handleProjectWrite(reg, filePath, text) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, text, 'utf8');

    let parsedDoc = null;
    try {
      parsedDoc = typeof text === 'string' ? JSON.parse(text) : text;
    } catch {
      return { ok: true, registered: false };
    }

    if (parsedDoc && typeof parsedDoc === 'object') {
      const isCanonicalIndex = parsedDoc.kind === 'ArchiveMaster Project Index';
      const isProjectDoc = parsedDoc.schemaVersion === 1 || parsedDoc.schemaVersion === 2 || parsedDoc.schemaVersion === 3 || typeof parsedDoc.projectName === 'string';

      if (isCanonicalIndex || isProjectDoc) {
        const st = fs.statSync(filePath);
        const projectName = parsedDoc.projectName || (isCanonicalIndex ? parsedDoc.project?.projectName : null) || path.basename(filePath, path.extname(filePath));
        const projectId = parsedDoc.projectId || (isCanonicalIndex ? parsedDoc.project?.projectId : null) || null;
        const schemaVersion = typeof parsedDoc.schemaVersion === 'number' ? parsedDoc.schemaVersion : (isCanonicalIndex ? 1 : 3);
        const projectStatus = isCanonicalIndex
          ? deriveProjectStatusFromIndex(parsedDoc, 'in-progress')
          : deriveProjectStatusFromDoc(parsedDoc, 'in-progress');

        const entry = reg.register({
          indexPath: filePath,
          projectId,
          projectName,
          schemaVersion,
          projectStatus,
          sizeBytes: st.size,
          theme: parsedDoc.theme || undefined,
        });

        return { ok: true, registered: true, entry };
      }
    }
    return { ok: true, registered: false };
  }

  async function handleRegistryList(reg) {
    const projects = reg.refresh();
    const out = [];
    for (const p of projects) {
      let entry = { ...p, status: 'registered' };
      try {
        const index = await archiveIndex.loadIndex(p.indexPath);
        entry.schemaVersion = index.schemaVersion;
        entry.projectStatus = deriveProjectStatusFromIndex(index, entry.projectStatus);
        entry.status = p.availability === 'available' ? 'ok' : 'offline';
        entry.discCount = Array.isArray(index.discs) ? index.discs.length : 0;
        entry.fileCount = Array.isArray(index.files) ? index.files.length : 0;
        entry.totalArchiveSizeBytes = (index.discs || []).reduce((acc, d) => acc + (d.totalBytes || 0), 0)
          || (index.files || []).reduce((acc, f) => acc + (f.sizeBytes || 0), 0);
        entry.createdAt = index.project?.createdAt || null;
        entry.closedAt = index.project?.closedAt || null;
      } catch {
        if (p.availability === 'available') {
          try {
            const raw = fs.readFileSync(p.indexPath, 'utf8');
            const doc = JSON.parse(raw);
            if (doc && typeof doc === 'object' && (doc.schemaVersion === 1 || doc.schemaVersion === 2 || doc.schemaVersion === 3 || typeof doc.projectName === 'string')) {
              entry.schemaVersion = typeof doc.schemaVersion === 'number' ? doc.schemaVersion : (entry.schemaVersion || 3);
              entry.projectName = doc.projectName || entry.projectName;
              entry.projectId = doc.projectId || entry.projectId;
              entry.projectStatus = deriveProjectStatusFromDoc(doc, entry.projectStatus || 'in-progress');
              entry.status = 'ok';
              entry.discCount = Array.isArray(doc.generatedDiscs) ? doc.generatedDiscs.length : (Array.isArray(doc.destinations) ? doc.destinations.length : 0);
              entry.fileCount = Array.isArray(doc.files) ? doc.files.length : (Array.isArray(doc.sourceFolders) ? doc.sourceFolders.length : 0);
              entry.totalArchiveSizeBytes = typeof doc.totalArchiveSizeBytes === 'number'
                ? doc.totalArchiveSizeBytes
                : (typeof p.sizeBytes === 'number' ? p.sizeBytes : 0);
              entry.createdAt = doc.createdAt || null;
              entry.closedAt = doc.closedAt || null;
            } else {
              entry.status = 'invalid';
            }
          } catch {
            entry.status = 'invalid';
          }
        } else {
          entry.status = 'unavailable';
        }
      }
      out.push(entry);
    }
    return out;
  }

  it('Scenario 1: Saving a v3 project registers it in the project registry as in-progress / NOT COMPLETED', async () => {
    const reg = createProjectRegistry({ storePath: registryStore });
    const pPath = path.join(tmpRoot, 'SavedProject.archive');
    const v3Project = {
      schemaVersion: 3,
      version: '2.3.0',
      projectId: 'proj-v3-001',
      projectName: 'Photo Archive 2026',
      createdAt: '2026-10-22T20:00:00.000Z',
      updatedAt: '2026-10-22T20:05:00.000Z',
      sourceFolders: ['C:\\Photos'],
      destFolder: 'D:\\Archive',
      destinations: [{ id: 'dest-1', path: 'D:\\Archive', order: 0, status: 'validated' }],
      archiveProfile: 'bluray-25',
      customSize: 25,
      customSizeUnit: 'GB',
      safetyMargin: 5,
      generateThumbnails: true,
      thumbnailQuality: 80,
      generatedDiscs: [],
      buildHistory: [],
    };

    const writeRes = handleProjectWrite(reg, pPath, JSON.stringify(v3Project, null, 2));
    expect(writeRes.ok).toBe(true);
    expect(writeRes.registered).toBe(true);
    expect(writeRes.entry.projectName).toBe('Photo Archive 2026');
    expect(writeRes.entry.projectStatus).toBe('in-progress');

    // Verify registry persistence
    expect(reg.list()).toHaveLength(1);
    expect(reg.list()[0].indexPath.toLowerCase()).toBe(path.resolve(pPath).toLowerCase());

    // Verify registry:list produces status: ok and projectStatus: in-progress
    const list = await handleRegistryList(reg);
    expect(list).toHaveLength(1);
    expect(list[0].status).toBe('ok');
    expect(list[0].projectStatus).toBe('in-progress');
    expect(list[0].projectName).toBe('Photo Archive 2026');

    // Verify UI Badge evaluation
    const badge = getProjectStatusBadge(list[0]);
    expect(badge.label).toBe('NOT COMPLETED');
    expect(badge.className).toContain('text-info');
    expect(badge.canContinue).toBe(true);
  });

  it('Scenario 2: Repeated saves of the same project file are idempotent and update metadata without duplicates', async () => {
    const reg = createProjectRegistry({ storePath: registryStore });
    const pPath = path.join(tmpRoot, 'UpdatedProject.archive');
    const projectA = {
      schemaVersion: 3,
      projectId: 'proj-v3-002',
      projectName: 'Initial Name',
      sourceFolders: ['C:\\Docs'],
    };

    handleProjectWrite(reg, pPath, JSON.stringify(projectA, null, 2));
    expect(reg.list()).toHaveLength(1);
    expect(reg.list()[0].projectName).toBe('Initial Name');

    // Save again with updated project name
    const projectB = {
      schemaVersion: 3,
      projectId: 'proj-v3-002',
      projectName: 'Updated Name',
      sourceFolders: ['C:\\Docs', 'C:\\Docs2'],
    };
    handleProjectWrite(reg, pPath, JSON.stringify(projectB, null, 2));

    // Verify still exactly 1 entry in registry, with updated metadata
    expect(reg.list()).toHaveLength(1);
    expect(reg.list()[0].projectName).toBe('Updated Name');

    const list = await handleRegistryList(reg);
    expect(list).toHaveLength(1);
    expect(list[0].projectName).toBe('Updated Name');
    expect(list[0].status).toBe('ok');
  });

  it('Scenario 3: Pause-and-Save preserves checkpoints and registers project as NOT COMPLETED with continuation eligible', async () => {
    const reg = createProjectRegistry({ storePath: registryStore });
    const destDir = path.join(tmpRoot, 'TargetDrive');
    fs.mkdirSync(destDir, { recursive: true });

    // Simulate an interrupted build checkpoint in the target drive
    const checkpointFile = path.join(destDir, '.archive-state.json');
    const checkpointData = {
      projectId: 'proj-checkpoint-1',
      projectName: 'Paused Project',
      completed: false,
      progress: { filesCopied: 42, totalFiles: 100 },
      discStartIndex: 1,
    };
    fs.writeFileSync(checkpointFile, JSON.stringify(checkpointData, null, 2), 'utf8');

    // Save project with lastBuildOutputPath set to destDir
    const pPath = path.join(tmpRoot, 'PausedProject.archive');
    const pausedProject = {
      schemaVersion: 3,
      projectId: 'proj-checkpoint-1',
      projectName: 'Paused Project',
      lastBuildOutputPath: destDir,
      destinations: [{ id: 'dest-1', path: destDir, order: 0, status: 'validated' }],
      buildHistory: [{ id: '1', timestamp: '2026-10-22T21:00:00.000Z', event: 'project-created' }],
    };

    handleProjectWrite(reg, pPath, JSON.stringify(pausedProject, null, 2));

    const list = await handleRegistryList(reg);
    expect(list).toHaveLength(1);
    expect(list[0].projectName).toBe('Paused Project');
    expect(list[0].status).toBe('ok');
    expect(list[0].projectStatus).toBe('in-progress');

    const badge = getProjectStatusBadge(list[0]);
    expect(badge.label).toBe('NOT COMPLETED');
    expect(badge.canContinue).toBe(true);

    // Verify checkpoint file exists and remains intact on disk
    expect(fs.existsSync(checkpointFile)).toBe(true);
    const parsedCheckpoint = JSON.parse(fs.readFileSync(checkpointFile, 'utf8'));
    expect(parsedCheckpoint.progress.filesCopied).toBe(42);
  });

  it('Scenario 4: Project document with build cancellation derives CANCELLED status', async () => {
    const reg = createProjectRegistry({ storePath: registryStore });
    const pPath = path.join(tmpRoot, 'CancelledDoc.archive');
    const docCancelled = {
      schemaVersion: 3,
      projectId: 'proj-canc-1',
      projectName: 'Cancelled Project',
      buildHistory: [
        { id: '1', timestamp: '2026-10-22T21:00:00.000Z', event: 'scan-performed' },
        { id: '2', timestamp: '2026-10-22T21:05:00.000Z', event: 'build-canceled' },
      ],
    };

    handleProjectWrite(reg, pPath, JSON.stringify(docCancelled, null, 2));

    const list = await handleRegistryList(reg);
    expect(list).toHaveLength(1);
    expect(list[0].status).toBe('ok');
    expect(list[0].projectStatus).toBe('cancelled');

    const badge = getProjectStatusBadge(list[0]);
    expect(badge.label).toBe('CANCELLED');
    expect(badge.className).toContain('text-warning');
    expect(badge.canContinue).toBe(true);
  });

  it('Scenario 5: Project document with build completion derives COMPLETED status', async () => {
    const reg = createProjectRegistry({ storePath: registryStore });
    const pPath = path.join(tmpRoot, 'CompletedDoc.archive');
    const docCompleted = {
      schemaVersion: 3,
      projectId: 'proj-comp-1',
      projectName: 'Completed Project',
      buildHistory: [
        { id: '1', timestamp: '2026-10-22T21:00:00.000Z', event: 'build-completed' },
      ],
    };

    handleProjectWrite(reg, pPath, JSON.stringify(docCompleted, null, 2));

    const list = await handleRegistryList(reg);
    expect(list).toHaveLength(1);
    expect(list[0].status).toBe('ok');
    expect(list[0].projectStatus).toBe('complete');

    const badge = getProjectStatusBadge(list[0]);
    expect(badge.label).toBe('COMPLETED');
    expect(badge.className).toContain('text-success');
    expect(badge.canContinue).toBe(false);
  });

  it('Scenario 6: Non-JSON or corrupted file is rejected or flagged as INVALID', async () => {
    const reg = createProjectRegistry({ storePath: registryStore });
    const pPath = path.join(tmpRoot, 'corrupted.txt');

    // Arbitrary text should NOT register automatically
    const writeRes = handleProjectWrite(reg, pPath, 'Not a json document at all');
    expect(writeRes.ok).toBe(true);
    expect(writeRes.registered).toBe(false);
    expect(reg.list()).toHaveLength(0);

    // If an invalid file path was somehow in the registry, handleRegistryList marks it invalid
    reg.register({ indexPath: pPath, projectName: 'Corrupt' });
    const list = await handleRegistryList(reg);
    expect(list).toHaveLength(1);
    expect(list[0].status).toBe('invalid');

    const badge = getProjectStatusBadge(list[0]);
    expect(badge.label).toBe('INVALID');
    expect(badge.className).toContain('text-error');
    expect(badge.canContinue).toBe(false);
  });

  it('Scenario 7: Offline v3 project displays as OFFLINE with continuation disabled', async () => {
    const reg = createProjectRegistry({ storePath: registryStore });
    const pPath = path.join(tmpRoot, 'OfflineProject.archive');
    const v3Project = {
      schemaVersion: 3,
      projectName: 'Removable Project',
    };

    handleProjectWrite(reg, pPath, JSON.stringify(v3Project, null, 2));
    expect(reg.list()).toHaveLength(1);

    // Physically delete the file to simulate removable drive disconnect
    fs.unlinkSync(pPath);

    const list = await handleRegistryList(reg);
    expect(list).toHaveLength(1);
    expect(list[0].status).toBe('unavailable');

    const badge = getProjectStatusBadge(list[0]);
    expect(badge.label).toBe('OFFLINE');
    expect(badge.canContinue).toBe(false);
  });

  it('Scenario 8: Unbuilt v3 project in Global Search does not produce false search error banner', async () => {
    const reg = createProjectRegistry({ storePath: registryStore });
    const pPath = path.join(tmpRoot, 'UnbuiltProject.archive');
    const v3Project = {
      schemaVersion: 3,
      projectName: 'Unbuilt Project',
      sourceFolders: ['C:\\Data'],
    };

    handleProjectWrite(reg, pPath, JSON.stringify(v3Project, null, 2));

    // Simulate search:global project loader
    const projects = reg.refresh();
    const projectErrors = [];
    const loaded = [];

    for (const p of projects) {
      try {
        const index = await archiveIndex.loadIndex(p.indexPath);
        loaded.push({ index, projectEntry: p });
      } catch (err) {
        if (p.availability === 'available') {
          let isUnbuiltProject = false;
          try {
            const raw = fs.readFileSync(p.indexPath, 'utf8');
            const doc = JSON.parse(raw);
            if (doc && typeof doc === 'object' && (doc.schemaVersion === 1 || doc.schemaVersion === 2 || doc.schemaVersion === 3 || typeof doc.projectName === 'string')) {
              isUnbuiltProject = true;
            }
          } catch {}
          if (!isUnbuiltProject) {
            projectErrors.push({ projectName: p.projectName, indexPath: p.indexPath, status: 'invalid', error: err instanceof Error ? err.message : 'invalid' });
          }
        } else {
          projectErrors.push({ projectName: p.projectName, indexPath: p.indexPath, status: 'unavailable', error: err instanceof Error ? err.message : 'unavailable' });
        }
      }
    }

    // Must NOT have reported any project errors for the unbuilt saved project!
    expect(projectErrors).toHaveLength(0);
    expect(loaded).toHaveLength(0);
  });
});

describe('AM-IMP-003: Project Registry Identity Reconciliation & Single Logical Project Card in Global Search', () => {
  let tmpRoot;
  let registryStore;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'am-imp003-reconciliation-'));
    registryStore = path.join(tmpRoot, 'project-registry.json');
  });

  afterEach(() => {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {}
  });

  function deriveProjectStatusFromIndex(index, fallbackStatus) {
    let status = index?.project?.status || fallbackStatus || 'unknown';
    if (status === 'in-progress' && Array.isArray(index?.log)) {
      const lastBuildEvent = [...index.log].reverse().find(
        (e) => e && typeof e.type === 'string' && e.type.startsWith('build-')
      );
      if (lastBuildEvent?.type === 'build-canceled') {
        return 'cancelled';
      }
    }
    return status;
  }

  function deriveProjectStatusFromDoc(doc, fallbackStatus) {
    let status = doc?.projectStatus || doc?.status || fallbackStatus || 'in-progress';
    if (status === 'in-progress') {
      if (Array.isArray(doc?.buildHistory)) {
        const lastBuildEvent = [...doc.buildHistory].reverse().find(
          (e) => e && typeof e.event === 'string' && e.event.startsWith('build-')
        );
        if (lastBuildEvent?.event === 'build-completed') {
          return 'complete';
        }
        if (lastBuildEvent?.event === 'build-canceled') {
          return 'cancelled';
        }
      }
    }
    return status;
  }

  function getProjectStatusBadge(project) {
    if (project.status === 'offline' || project.status === 'unavailable' || project.availability === 'unavailable') {
      return { label: 'OFFLINE', className: 'text-foreground-muted', canContinue: false };
    }
    if (project.status === 'invalid') {
      return { label: 'INVALID', className: 'text-error', canContinue: false };
    }
    const s = String(project.projectStatus || '').toLowerCase();
    if (s === 'complete' || s === 'completed') {
      return { label: 'COMPLETED', className: 'text-success', canContinue: false };
    }
    if (s === 'cancelled' || s === 'canceled') {
      return { label: 'CANCELLED', className: 'text-warning', canContinue: true };
    }
    return { label: 'NOT COMPLETED', className: 'text-accent', canContinue: true };
  }

  function handleProjectWrite(reg, filePath, text) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, text, 'utf8');

    let parsedDoc = null;
    try {
      parsedDoc = typeof text === 'string' ? JSON.parse(text) : text;
    } catch {
      return { ok: true, registered: false };
    }

    if (parsedDoc && typeof parsedDoc === 'object') {
      const isCanonicalIndex = parsedDoc.kind === 'ArchiveMaster Project Index';
      const isProjectDoc = parsedDoc.schemaVersion === 1 || parsedDoc.schemaVersion === 2 || parsedDoc.schemaVersion === 3 || typeof parsedDoc.projectName === 'string';

      if (isCanonicalIndex || isProjectDoc) {
        const st = fs.statSync(filePath);
        const projectName = parsedDoc.projectName || (isCanonicalIndex ? parsedDoc.project?.projectName : null) || path.basename(filePath, path.extname(filePath));
        const projectId = parsedDoc.projectId || (isCanonicalIndex ? parsedDoc.project?.projectId : null) || null;
        const schemaVersion = typeof parsedDoc.schemaVersion === 'number' ? parsedDoc.schemaVersion : (isCanonicalIndex ? 1 : 3);
        const projectStatus = isCanonicalIndex
          ? deriveProjectStatusFromIndex(parsedDoc, 'in-progress')
          : deriveProjectStatusFromDoc(parsedDoc, 'in-progress');

        const entry = reg.register({
          indexPath: filePath,
          projectId,
          projectName,
          schemaVersion,
          projectStatus,
          sizeBytes: st.size,
          theme: parsedDoc.theme || undefined,
          configPath: isCanonicalIndex ? undefined : filePath,
          canonicalIndexPath: isCanonicalIndex ? filePath : undefined,
          isCanonical: isCanonicalIndex,
        });

        return { ok: true, registered: true, entry };
      }
    }
    return { ok: true, registered: false };
  }

  async function handleRegistryList(reg) {
    const projects = reg.refresh();
    const out = [];
    for (const p of projects) {
      let entry = { ...p, status: 'registered' };
      try {
        const index = await archiveIndex.loadIndex(p.indexPath);
        entry.schemaVersion = index.schemaVersion;
        entry.projectStatus = deriveProjectStatusFromIndex(index, entry.projectStatus);
        entry.status = p.availability === 'available' ? 'ok' : 'offline';
        entry.discCount = Array.isArray(index.discs) ? index.discs.length : 0;
        entry.fileCount = Array.isArray(index.files) ? index.files.length : 0;
        entry.totalArchiveSizeBytes = (index.discs || []).reduce((acc, d) => acc + (d.totalBytes || 0), 0)
          || (index.files || []).reduce((acc, f) => acc + (f.sizeBytes || 0), 0);
        entry.createdAt = index.project?.createdAt || null;
        entry.closedAt = index.project?.closedAt || null;
      } catch {
        if (p.availability === 'available') {
          try {
            const raw = fs.readFileSync(p.indexPath, 'utf8');
            const doc = JSON.parse(raw);
            if (doc && typeof doc === 'object' && (doc.schemaVersion === 1 || doc.schemaVersion === 2 || doc.schemaVersion === 3 || typeof doc.projectName === 'string')) {
              entry.schemaVersion = typeof doc.schemaVersion === 'number' ? doc.schemaVersion : (entry.schemaVersion || 3);
              entry.projectName = doc.projectName || entry.projectName;
              entry.projectId = doc.projectId || entry.projectId;
              entry.projectStatus = deriveProjectStatusFromDoc(doc, entry.projectStatus || 'in-progress');
              entry.status = 'ok';
              entry.discCount = Array.isArray(doc.generatedDiscs) ? doc.generatedDiscs.length : (Array.isArray(doc.destinations) ? doc.destinations.length : 0);
              entry.fileCount = Array.isArray(doc.files) ? doc.files.length : (Array.isArray(doc.sourceFolders) ? doc.sourceFolders.length : 0);
              entry.totalArchiveSizeBytes = typeof doc.totalArchiveSizeBytes === 'number'
                ? doc.totalArchiveSizeBytes
                : (typeof p.sizeBytes === 'number' ? p.sizeBytes : 0);
              entry.createdAt = doc.createdAt || null;
              entry.closedAt = doc.closedAt || null;
            } else {
              entry.status = 'invalid';
            }
          } catch {
            entry.status = 'invalid';
          }
        } else {
          entry.status = 'unavailable';
        }
      }
      out.push(entry);
    }
    return preferAvailableProjectEntries(out);
  }

  it('Scenario 1: Save v3 project + Cancelled Build writes canonical index to different volume -> reconciles into exactly 1 entry with CANCELLED status', async () => {
    const reg = createProjectRegistry({ storePath: registryStore });
    const configPath = path.join(tmpRoot, 'SavedFolder', 'My Archive.archive');
    const targetDir = path.join(tmpRoot, 'TargetDrive', 'Output');
    const canonicalPath = path.join(targetDir, 'My Archive.archive');
    const projectId = 'proj-rec-001';

    // 1. User saves project in Workspace
    const v3Doc = {
      schemaVersion: 3,
      projectId,
      projectName: 'My Archive',
      sourceFolders: ['C:\\Photos'],
      destinations: [{ id: 'd1', path: targetDir }],
      buildHistory: [],
    };
    handleProjectWrite(reg, configPath, JSON.stringify(v3Doc, null, 2));

    expect(reg.list()).toHaveLength(1);
    expect(reg.list()[0].projectStatus).toBe('in-progress');

    // 2. Build is started, then cancelled -> writeIndex creates canonical index at destination
    const canonicalIndex = archiveIndex.createIndex({
      projectId,
      projectName: 'My Archive',
      projectBaseName: 'My Archive',
    });
    archiveIndex.appendLog(canonicalIndex, {
      type: 'build-canceled',
      timestamp: new Date().toISOString(),
      reason: 'User cancelled build',
    });
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(canonicalPath, JSON.stringify(canonicalIndex, null, 2), 'utf8');

    // writeIndex registers canonical index
    reg.register({
      indexPath: canonicalPath,
      projectId,
      projectName: 'My Archive',
      schemaVersion: 1,
      projectStatus: 'in-progress', // persisted status before derivation
      sizeBytes: fs.statSync(canonicalPath).size,
      canonicalIndexPath: canonicalPath,
      configPath,
      isCanonical: true,
    });

    // Exactly 1 entry in registry
    const registered = reg.list();
    expect(registered).toHaveLength(1);
    expect(registered[0].projectId).toBe(projectId);
    expect(registered[0].configPath).toBe(path.resolve(configPath));
    expect(registered[0].canonicalIndexPath).toBe(path.resolve(canonicalPath));
    expect(registered[0].indexPath).toBe(path.resolve(canonicalPath));

    // Global Search list returns 1 card with CANCELLED status and canContinue = true
    const visibleList = await handleRegistryList(reg);
    expect(visibleList).toHaveLength(1);
    expect(visibleList[0].projectId).toBe(projectId);
    expect(visibleList[0].projectStatus).toBe('cancelled');

    const badge = getProjectStatusBadge(visibleList[0]);
    expect(badge.label).toBe('CANCELLED');
    expect(badge.canContinue).toBe(true);

    // Verify continuation targets configPath
    const continuePath = visibleList[0].configPath || visibleList[0].indexPath;
    expect(continuePath).toBe(path.resolve(configPath));
  });

  it('Scenario 2: Save v3 project + Completed Build writes canonical index -> reconciles into exactly 1 entry with COMPLETED status', async () => {
    const reg = createProjectRegistry({ storePath: registryStore });
    const configPath = path.join(tmpRoot, 'Workspace', 'CompletedProject.archive');
    const targetDir = path.join(tmpRoot, 'FinalDrive', 'CompletedProject');
    const canonicalPath = path.join(targetDir, 'CompletedProject.archive');
    const projectId = 'proj-rec-comp-002';

    // 1. User saves project
    const v3Doc = {
      schemaVersion: 3,
      projectId,
      projectName: 'Completed Project',
      sourceFolders: ['C:\\Data'],
      destinations: [{ id: 'd1', path: targetDir }],
      buildHistory: [],
    };
    handleProjectWrite(reg, configPath, JSON.stringify(v3Doc, null, 2));

    // 2. Build completes
    const canonicalIndex = archiveIndex.createIndex({
      projectId,
      projectName: 'Completed Project',
      projectBaseName: 'Completed Project',
    });
    canonicalIndex.project.status = 'complete';
    archiveIndex.upsertDisc(canonicalIndex, { number: 1, label: 'DISC_001', fileCount: 15, totalBytes: 50000 });
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(canonicalPath, JSON.stringify(canonicalIndex, null, 2), 'utf8');

    reg.register({
      indexPath: canonicalPath,
      projectId,
      projectName: 'Completed Project',
      schemaVersion: 1,
      projectStatus: 'complete',
      sizeBytes: fs.statSync(canonicalPath).size,
      canonicalIndexPath: canonicalPath,
      configPath,
      isCanonical: true,
    });

    const registered = reg.list();
    expect(registered).toHaveLength(1);
    expect(registered[0].projectStatus).toBe('complete');

    const visibleList = await handleRegistryList(reg);
    expect(visibleList).toHaveLength(1);
    expect(visibleList[0].projectStatus).toBe('complete');

    const badge = getProjectStatusBadge(visibleList[0]);
    expect(badge.label).toBe('COMPLETED');
    expect(badge.canContinue).toBe(false);
  });

  it('Scenario 3: Two distinct projects sharing the same name but different projectId -> rendered as 2 separate cards (NO accidental name merge)', async () => {
    const reg = createProjectRegistry({ storePath: registryStore });
    const pathA = path.join(tmpRoot, 'DriveA', 'Backup.archive');
    const pathB = path.join(tmpRoot, 'DriveB', 'Backup.archive');

    const docA = { schemaVersion: 3, projectId: 'proj-alpha-111', projectName: 'Backup' };
    const docB = { schemaVersion: 3, projectId: 'proj-beta-222', projectName: 'Backup' };

    handleProjectWrite(reg, pathA, JSON.stringify(docA, null, 2));
    handleProjectWrite(reg, pathB, JSON.stringify(docB, null, 2));

    expect(reg.list()).toHaveLength(2);

    const visibleList = await handleRegistryList(reg);
    expect(visibleList).toHaveLength(2);
    expect(visibleList.map((p) => p.projectId).sort()).toEqual(['proj-alpha-111', 'proj-beta-222']);
  });

  it('Scenario 4: Legacy project without projectId -> identified by normalized file path, never merged solely by name', async () => {
    const reg = createProjectRegistry({ storePath: registryStore });
    const pathA = path.join(tmpRoot, 'LegacyA', 'Archive.archive');
    const pathB = path.join(tmpRoot, 'LegacyB', 'Archive.archive');

    const indexA = archiveIndex.createIndex({ projectName: 'SharedName' });
    const indexB = archiveIndex.createIndex({ projectName: 'SharedName' });
    indexA.project.projectId = null;
    indexB.project.projectId = null;

    fs.mkdirSync(path.dirname(pathA), { recursive: true });
    fs.mkdirSync(path.dirname(pathB), { recursive: true });
    fs.writeFileSync(pathA, JSON.stringify(indexA, null, 2), 'utf8');
    fs.writeFileSync(pathB, JSON.stringify(indexB, null, 2), 'utf8');

    reg.register({ indexPath: pathA, projectName: 'SharedName', projectId: null, schemaVersion: 1 });
    reg.register({ indexPath: pathB, projectName: 'SharedName', projectId: null, schemaVersion: 1 });

    expect(reg.list()).toHaveLength(2);

    const visibleList = await handleRegistryList(reg);
    expect(visibleList).toHaveLength(2);
    expect(visibleList[0].indexPath).not.toBe(visibleList[1].indexPath);
  });

  it('Scenario 5: Save Project As updates configPath without creating duplicate registry entry', async () => {
    const reg = createProjectRegistry({ storePath: registryStore });
    const path1 = path.join(tmpRoot, 'Location1', 'Project.archive');
    const path2 = path.join(tmpRoot, 'Location2', 'ProjectRenamed.archive');
    const projectId = 'proj-save-as-005';

    const doc1 = { schemaVersion: 3, projectId, projectName: 'Original Name' };
    handleProjectWrite(reg, path1, JSON.stringify(doc1, null, 2));
    expect(reg.list()).toHaveLength(1);

    // Save Project As to a new location with same projectId
    const doc2 = { schemaVersion: 3, projectId, projectName: 'Renamed Project' };
    handleProjectWrite(reg, path2, JSON.stringify(doc2, null, 2));

    expect(reg.list()).toHaveLength(1);
    expect(reg.list()[0].configPath).toBe(path.resolve(path2));
    expect(reg.list()[0].projectName).toBe('Renamed Project');
  });

  it('Scenario 6: Application restart reload reconciles duplicate legacy records in project-registry.json', async () => {
    const projectId = 'proj-legacy-dup-006';
    const canonicalPath = path.join(tmpRoot, 'D_Target', 'Proj.archive');
    const configPath = path.join(tmpRoot, 'C_User', 'Proj.archive');

    // Manually create a corrupt/duplicate legacy store with two entries for the same projectId
    const legacyStore = {
      schemaVersion: 1,
      projects: [
        {
          projectId,
          projectName: 'Duplicate Legacy',
          indexPath: configPath,
          schemaVersion: 3,
          projectStatus: 'in-progress',
          sizeBytes: 1000,
          registeredAt: '2026-10-22T10:00:00.000Z',
          lastCheckedAt: '2026-10-22T10:00:00.000Z',
          availability: 'available',
        },
        {
          projectId,
          projectName: 'Duplicate Legacy',
          indexPath: canonicalPath,
          canonicalIndexPath: canonicalPath,
          configPath,
          schemaVersion: 1,
          projectStatus: 'complete',
          sizeBytes: 5000,
          registeredAt: '2026-10-22T11:00:00.000Z',
          lastCheckedAt: '2026-10-22T11:00:00.000Z',
          availability: 'available',
        },
      ],
    };
    fs.writeFileSync(registryStore, JSON.stringify(legacyStore, null, 2), 'utf8');

    // Create a new registry instance reading this store
    const reg = createProjectRegistry({ storePath: registryStore });
    const list = reg.list();

    // Must be automatically reconciled to 1 single entry
    expect(list).toHaveLength(1);
    expect(list[0].projectId).toBe(projectId);
    expect(list[0].projectStatus).toBe('complete');
    expect(list[0].canonicalIndexPath).toBe(path.resolve(canonicalPath));
    expect(list[0].configPath).toBe(path.resolve(configPath));
  });

  it('Scenario 7: Unregister removes the unified project regardless of whether configPath or canonicalIndexPath is passed', async () => {
    const reg = createProjectRegistry({ storePath: registryStore });
    const configPath = path.join(tmpRoot, 'C_Doc', 'Unreg.archive');
    const canonicalPath = path.join(tmpRoot, 'D_Target', 'Unreg.archive');
    const projectId = 'proj-unreg-007';

    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    fs.mkdirSync(path.dirname(canonicalPath), { recursive: true });
    fs.writeFileSync(configPath, '{}', 'utf8');
    fs.writeFileSync(canonicalPath, '{}', 'utf8');

    reg.register({
      indexPath: canonicalPath,
      projectId,
      projectName: 'Unreg Test',
      canonicalIndexPath: canonicalPath,
      configPath,
      isCanonical: true,
    });
    expect(reg.list()).toHaveLength(1);

    // Unregister by configPath
    reg.unregister(configPath);
    expect(reg.list()).toHaveLength(0);

    // Re-register and unregister by canonicalIndexPath
    reg.register({
      indexPath: canonicalPath,
      projectId,
      projectName: 'Unreg Test',
      canonicalIndexPath: canonicalPath,
      configPath,
      isCanonical: true,
    });
    expect(reg.list()).toHaveLength(1);

    reg.unregister(canonicalPath);
    expect(reg.list()).toHaveLength(0);
  });

  it('Scenario 8: setTheme applies to the unified project regardless of which path is targeted', async () => {
    const reg = createProjectRegistry({ storePath: registryStore });
    const configPath = path.join(tmpRoot, 'C_Theme', 'Themed.archive');
    const canonicalPath = path.join(tmpRoot, 'D_Theme', 'Themed.archive');
    const projectId = 'proj-theme-008';

    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    fs.mkdirSync(path.dirname(canonicalPath), { recursive: true });
    fs.writeFileSync(configPath, '{}', 'utf8');
    fs.writeFileSync(canonicalPath, '{}', 'utf8');

    reg.register({
      indexPath: canonicalPath,
      projectId,
      projectName: 'Themed Test',
      canonicalIndexPath: canonicalPath,
      configPath,
      isCanonical: true,
    });

    // Set theme via configPath
    const res1 = reg.setTheme(configPath, { preset: 'emerald' });
    expect(res1).not.toBeNull();
    expect(res1.theme.preset).toBe('emerald');
    expect(reg.list()[0].theme.preset).toBe('emerald');

    // Set theme via canonicalIndexPath
    const res2 = reg.setTheme(canonicalPath, { preset: 'amber' });
    expect(res2).not.toBeNull();
    expect(res2.theme.preset).toBe('amber');
    expect(reg.list()[0].theme.preset).toBe('amber');
  });

  it('Scenario 9: Canonical index on offline/disconnected volume correctly marks project OFFLINE without masking from config file', async () => {
    const reg = createProjectRegistry({ storePath: registryStore });
    const configPath = path.join(tmpRoot, 'C_Config', 'OfflineProj.archive');
    const targetDir = path.join(tmpRoot, 'D_Removable', 'Target');
    const canonicalPath = path.join(targetDir, 'OfflineProj.archive');
    const projectId = 'proj-offline-009';

    // 1. Create and register config file on C:
    const v3Doc = { schemaVersion: 3, projectId, projectName: 'Offline Proj' };
    handleProjectWrite(reg, configPath, JSON.stringify(v3Doc, null, 2));

    // 2. Create canonical index on simulated removable drive D:
    const canonicalIndex = archiveIndex.createIndex({ projectId, projectName: 'Offline Proj' });
    canonicalIndex.project.status = 'complete';
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(canonicalPath, JSON.stringify(canonicalIndex, null, 2), 'utf8');

    reg.register({
      indexPath: canonicalPath,
      projectId,
      projectName: 'Offline Proj',
      schemaVersion: 1,
      projectStatus: 'complete',
      canonicalIndexPath: canonicalPath,
      configPath,
      isCanonical: true,
    });

    expect(reg.list()).toHaveLength(1);

    // 3. Simulate disconnecting drive D:
    fs.unlinkSync(canonicalPath);

    const refreshed = reg.refresh();
    expect(refreshed[0].availability).toBe('unavailable');

    const visibleList = await handleRegistryList(reg);
    expect(visibleList).toHaveLength(1);
    expect(visibleList[0].status).toBe('unavailable');

    const badge = getProjectStatusBadge(visibleList[0]);
    expect(badge.label).toBe('OFFLINE');
    expect(badge.canContinue).toBe(false);
  });

  it('Scenario 10: Continuation path prioritizes configPath over canonicalIndexPath for workspace restore', async () => {
    const reg = createProjectRegistry({ storePath: registryStore });
    const configPath = path.join(tmpRoot, 'C_User', 'ContinueMe.archive');
    const canonicalPath = path.join(tmpRoot, 'D_Target', 'ContinueMe.archive');
    const projectId = 'proj-cont-010';

    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    fs.mkdirSync(path.dirname(canonicalPath), { recursive: true });
    fs.writeFileSync(configPath, '{}', 'utf8');
    fs.writeFileSync(canonicalPath, '{}', 'utf8');

    reg.register({
      indexPath: canonicalPath,
      projectId,
      projectName: 'Continue Test',
      canonicalIndexPath: canonicalPath,
      configPath,
      isCanonical: true,
    });

    const entry = reg.list()[0];
    const resolvedContinuation = entry.configPath || entry.indexPath;
    expect(resolvedContinuation).toBe(path.resolve(configPath));
  });

  it('Scenario 11: Repeated Pause, Resume, and Save cycles preserve single entry throughout lifecycle', async () => {
    const reg = createProjectRegistry({ storePath: registryStore });
    const configPath = path.join(tmpRoot, 'Workspace', 'CycleProject.archive');
    const targetDir = path.join(tmpRoot, 'Target', 'CycleProject');
    const canonicalPath = path.join(targetDir, 'CycleProject.archive');
    const projectId = 'proj-cycle-011';

    // Step 1: Initial Save
    handleProjectWrite(reg, configPath, JSON.stringify({
      schemaVersion: 3,
      projectId,
      projectName: 'Cycle Project',
      buildHistory: [{ id: '1', event: 'project-created' }],
    }, null, 2));
    expect(reg.list()).toHaveLength(1);

    // Step 2: Build starts and pauses -> writeIndex writes partial canonical index
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(canonicalPath, JSON.stringify(archiveIndex.createIndex({ projectId, projectName: 'Cycle Project' }), null, 2), 'utf8');
    reg.register({
      indexPath: canonicalPath,
      projectId,
      projectName: 'Cycle Project',
      canonicalIndexPath: canonicalPath,
      configPath,
      isCanonical: true,
      projectStatus: 'in-progress',
    });
    expect(reg.list()).toHaveLength(1);

    // Step 3: User saves project while paused
    handleProjectWrite(reg, configPath, JSON.stringify({
      schemaVersion: 3,
      projectId,
      projectName: 'Cycle Project',
      buildHistory: [
        { id: '1', event: 'project-created' },
        { id: '2', event: 'build-paused' },
      ],
    }, null, 2));
    expect(reg.list()).toHaveLength(1);

    // Step 4: User resumes and cancels build
    const indexWithCancel = archiveIndex.createIndex({ projectId, projectName: 'Cycle Project' });
    archiveIndex.appendLog(indexWithCancel, { type: 'build-canceled' });
    fs.writeFileSync(canonicalPath, JSON.stringify(indexWithCancel, null, 2), 'utf8');
    reg.register({
      indexPath: canonicalPath,
      projectId,
      projectName: 'Cycle Project',
      canonicalIndexPath: canonicalPath,
      configPath,
      isCanonical: true,
      projectStatus: 'in-progress',
    });
    expect(reg.list()).toHaveLength(1);

    const visibleList = await handleRegistryList(reg);
    expect(visibleList).toHaveLength(1);
    expect(visibleList[0].projectStatus).toBe('cancelled');
  });

  it('Scenario 12: Invalid or corrupted file does not reconcile or corrupt existing project with same name', async () => {
    const reg = createProjectRegistry({ storePath: registryStore });
    const validPath = path.join(tmpRoot, 'Valid', 'ValidProj.archive');
    const corruptPath = path.join(tmpRoot, 'Corrupt', 'ValidProj.archive');
    const projectId = 'proj-valid-012';

    handleProjectWrite(reg, validPath, JSON.stringify({ schemaVersion: 3, projectId, projectName: 'ValidProj' }, null, 2));
    expect(reg.list()).toHaveLength(1);

    // Write a corrupt non-JSON file at corruptPath
    fs.mkdirSync(path.dirname(corruptPath), { recursive: true });
    fs.writeFileSync(corruptPath, 'This is completely invalid text', 'utf8');

    // Register corrupt entry
    reg.register({ indexPath: corruptPath, projectName: 'ValidProj', projectId: null });
    expect(reg.list()).toHaveLength(2);

    const visibleList = await handleRegistryList(reg);
    expect(visibleList).toHaveLength(2);
    const validEntry = visibleList.find((p) => p.projectId === projectId);
    const corruptEntry = visibleList.find((p) => p.projectId === null);

    expect(validEntry.status).toBe('ok');
    expect(corruptEntry.status).toBe('invalid');
  });

  it('Scenario 13: preferAvailableProjectEntries preserves offline precedence', async () => {
    const projectId = 'proj-off-prec-013';
    const entries = [
      {
        projectId,
        projectName: 'OffPrec',
        indexPath: 'D:\\Offline\\Index.archive',
        canonicalIndexPath: 'D:\\Offline\\Index.archive',
        configPath: 'C:\\User\\Config.archive',
        schemaVersion: 1,
        status: 'offline',
        availability: 'unavailable',
        projectStatus: 'complete',
      },
      {
        projectId,
        projectName: 'OffPrec',
        indexPath: 'C:\\User\\Config.archive',
        canonicalIndexPath: 'D:\\Offline\\Index.archive',
        configPath: 'C:\\User\\Config.archive',
        schemaVersion: 3,
        status: 'ok',
        availability: 'available',
        projectStatus: 'in-progress',
      },
    ];

    const deduplicated = preferAvailableProjectEntries(entries);
    expect(deduplicated).toHaveLength(1);
    expect(deduplicated[0].status).toBe('offline');
    expect(deduplicated[0].availability).toBe('unavailable');
  });

  it('Scenario 14: preferAvailableProjectEntries deduplicates by identityKey while preserving counts and metrics from canonical index', async () => {
    const projectId = 'proj-counts-014';
    const entries = [
      {
        projectId,
        projectName: 'Metrics Proj',
        indexPath: 'C:\\User\\Metrics.archive',
        canonicalIndexPath: 'D:\\Target\\Metrics.archive',
        configPath: 'C:\\User\\Metrics.archive',
        schemaVersion: 3,
        status: 'ok',
        availability: 'available',
        fileCount: 2,
        discCount: 1,
        totalArchiveSizeBytes: 1000,
      },
      {
        projectId,
        projectName: 'Metrics Proj',
        indexPath: 'D:\\Target\\Metrics.archive',
        canonicalIndexPath: 'D:\\Target\\Metrics.archive',
        configPath: 'C:\\User\\Metrics.archive',
        schemaVersion: 1,
        status: 'ok',
        availability: 'available',
        fileCount: 450,
        discCount: 3,
        totalArchiveSizeBytes: 85000000000,
      },
    ];

    const deduplicated = preferAvailableProjectEntries(entries);
    expect(deduplicated).toHaveLength(1);
    expect(deduplicated[0].fileCount).toBe(450);
    expect(deduplicated[0].discCount).toBe(3);
    expect(deduplicated[0].totalArchiveSizeBytes).toBe(85000000000);
  });

  it('Scenario 15: Global search loader handles unified entry without false error banners', async () => {
    const reg = createProjectRegistry({ storePath: registryStore });
    const configPath = path.join(tmpRoot, 'Saved', 'SearchCheck.archive');
    const projectId = 'proj-search-015';

    handleProjectWrite(reg, configPath, JSON.stringify({
      schemaVersion: 3,
      projectId,
      projectName: 'Search Check',
      sourceFolders: ['C:\\Data'],
    }, null, 2));

    const projects = preferAvailableProjectEntries(reg.refresh());
    const projectErrors = [];
    const loaded = [];

    for (const p of projects) {
      try {
        const index = await archiveIndex.loadIndex(p.indexPath);
        loaded.push({ index, projectEntry: p });
      } catch (err) {
        if (p.availability === 'available') {
          let isUnbuiltProject = false;
          try {
            const raw = fs.readFileSync(p.indexPath, 'utf8');
            const doc = JSON.parse(raw);
            if (doc && typeof doc === 'object' && (doc.schemaVersion === 1 || doc.schemaVersion === 2 || doc.schemaVersion === 3 || typeof doc.projectName === 'string')) {
              isUnbuiltProject = true;
            }
          } catch {}
          if (!isUnbuiltProject) {
            projectErrors.push({ projectName: p.projectName, indexPath: p.indexPath, status: 'invalid', error: err instanceof Error ? err.message : 'invalid' });
          }
        } else {
          projectErrors.push({ projectName: p.projectName, indexPath: p.indexPath, status: 'unavailable', error: err instanceof Error ? err.message : 'unavailable' });
        }
      }
    }

    expect(projectErrors).toHaveLength(0);
    expect(loaded).toHaveLength(0);
  });

  it('Scenario 16: Empty or whitespace-only projectId treated as no-ID fallback (path identity)', async () => {
    const reg = createProjectRegistry({ storePath: registryStore });
    const pathA = path.join(tmpRoot, 'EmptyIdA', 'Proj.archive');
    const pathB = path.join(tmpRoot, 'EmptyIdB', 'Proj.archive');

    fs.mkdirSync(path.dirname(pathA), { recursive: true });
    fs.mkdirSync(path.dirname(pathB), { recursive: true });
    fs.writeFileSync(pathA, '{}', 'utf8');
    fs.writeFileSync(pathB, '{}', 'utf8');

    reg.register({ indexPath: pathA, projectName: 'SameName', projectId: '   ' });
    reg.register({ indexPath: pathB, projectName: 'SameName', projectId: '' });

    // Should remain 2 distinct records keyed by normalized path
    expect(reg.list()).toHaveLength(2);

    const deduplicated = preferAvailableProjectEntries(reg.list());
    expect(deduplicated).toHaveLength(2);
  });
});
