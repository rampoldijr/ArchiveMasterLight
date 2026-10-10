// Regression and authority test for Destination Rollover, Resume,
// Completion Authority, Catalog & Global Search (AM-DESTINATION-ROLLOVER-COMPLETION-INTEGRITY-AUDIT-001).
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { executeBuild } = require('../buildExecution.cjs');
const { evaluateResume, computeSourceFingerprint, computePlanFingerprint } = require('../buildIdentity.cjs');
const { classifyDate } = require('../dateResolution.cjs');
const { createProjectRegistry } = require('../projectRegistry.cjs');
const archiveIndex = require('../archiveIndex.cjs');

describe('Destination Rollover, Resume & Completion Authority Suite', () => {
  let tempDir;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'am-rollover-test-'));
  });

  afterEach(async () => {
    try {
      await fs.rm(tempDir, { recursive: true, force: true });
    } catch {}
  });

  it('CT-Rollover-001: cumulative filesCopied matches total planned across resume sessions', async () => {
    const srcDir = path.join(tempDir, 'src');
    const dest1 = path.join(tempDir, 'dest1');
    const dest2 = path.join(tempDir, 'dest2');
    await fs.mkdir(srcDir, { recursive: true });
    await fs.mkdir(dest1, { recursive: true });
    await fs.mkdir(dest2, { recursive: true });

    // Create 10 source files
    const files = [];
    for (let i = 1; i <= 10; i++) {
      const p = path.join(srcDir, `file_${String(i).padStart(3, '0')}.txt`);
      await fs.writeFile(p, `content_${i}`);
      files.push({
        path: p,
        name: path.basename(p),
        sizeBytes: Buffer.byteLength(`content_${i}`),
        destPath: path.basename(p),
      });
    }

    const plan = {
      profileLabel: 'Test',
      effectiveCapacityBytes: 1000000,
      safetyMarginPercent: 5,
      totalFiles: 10,
      totalBytes: files.reduce((s, f) => s + f.sizeBytes, 0),
      discs: [
        {
          label: 'DISC_001',
          number: 1,
          totalBytes: files.slice(0, 5).reduce((s, f) => s + f.sizeBytes, 0),
          files: files.slice(0, 5),
        },
        {
          label: 'DISC_002',
          number: 2,
          totalBytes: files.slice(5).reduce((s, f) => s + f.sizeBytes, 0),
          files: files.slice(5),
        },
      ],
    };

    // Session 1: Pre-populate 4 files into DISC_001
    const disc1Dir = path.join(dest1, 'My Archive - DISC_001');
    await fs.mkdir(disc1Dir, { recursive: true });
    for (let i = 0; i < 4; i++) {
      await fs.writeFile(path.join(disc1Dir, files[i].destPath), `content_${i + 1}`);
    }

    const priorCopied = files.slice(0, 4).map((f) => path.join(disc1Dir, f.destPath));
    const stateObj = {
      buildId: 'build_prior_123',
      outputPath: path.join(dest1, 'My Archive'),
      projectId: 'proj_test_001',
      plan,
      copied: priorCopied,
      discStartIndex: 0,
      sourceFingerprint: computeSourceFingerprint(plan),
      planFingerprint: computePlanFingerprint(plan),
      status: 'PAUSED',
    };
    const statePath = path.join(dest1, 'My Archive', '.archive-state.json');
    await fs.mkdir(path.join(dest1, 'My Archive'), { recursive: true });
    await fs.writeFile(statePath, JSON.stringify(stateObj), 'utf8');

    const resResume = await executeBuild({
      plan,
      outputPath: path.join(dest1, 'My Archive'),
      sourceFolders: [srcDir],
      destinations: [{ id: 'd1', path: dest1 }],
      options: { checkCapacity: false },
      projectId: 'proj_test_001',
      projectName: 'My Archive',
      onProgress: () => {},
      onLog: () => {},
      shouldStop: () => false,
      waitIfPaused: async () => true,
    });

    assert.equal(resResume.success, true);
    assert.equal(resResume.filesArchived, 10);
    assert.equal(resResume.filesCopied, 6);
    assert.equal(resResume.sessionFilesCopied, 6);
  });

  it('CT-Rollover-002: evaluateResume allows resume when destination changes after exhaustion/pause', () => {
    const requestedPlan = {
      profileLabel: 'Test',
      effectiveCapacityBytes: 1000000,
      safetyMarginPercent: 5,
      totalFiles: 5,
      totalBytes: 500,
      discs: [
        {
          label: 'DISC_001',
          files: [{ path: 'C:\\test\\a.txt', sizeBytes: 100, destPath: 'a.txt' }],
        },
      ],
    };

    const sourceFp = computeSourceFingerprint(requestedPlan);
    const planFp = computePlanFingerprint(requestedPlan);

    const state = {
      buildId: 'build_abc_123',
      outputPath: 'D:\\My Archive',
      projectId: 'proj_1',
      plan: requestedPlan,
      sourceFingerprint: sourceFp,
      planFingerprint: planFp,
      status: 'needs-new-destination',
      paused: true,
      exhaustedDestinations: ['D:\\'],
      discStartIndex: 0,
    };

    // When resuming with a new output path (G:\My Archive) due to exhaustion on D:\
    const verdict = evaluateResume({
      state,
      outputPath: 'G:\\My Archive',
      requestedPlan,
      expectedProjectId: 'proj_1',
      allowOutputPathChange: true, // main.cjs supplies allowOutputPathChange when paused/needs-new-destination
    });

    assert.equal(verdict.allowed, true);
    assert.equal(verdict.reason, null);
  });

  it('CT-Rollover-003: Project Registry registers project database when canonical index is written', async () => {
    const regStore = path.join(tempDir, 'project-registry.json');
    const registry = createProjectRegistry({ storePath: regStore });

    const projectDir = path.join(tempDir, 'G_Drive', 'My Archive');
    await fs.mkdir(projectDir, { recursive: true });

    const idx = archiveIndex.createIndex({
      projectId: 'proj_register_test',
      projectName: 'My Archive',
      createdAt: new Date().toISOString(),
      projectBaseName: 'My Archive',
    });

    const writeResult = await archiveIndex.writeIndexCopies({
      index: idx,
      rootPath: projectDir,
      disc1Path: path.join(projectDir, 'My Archive - DISC_001'),
      projectName: 'My Archive',
    });

    assert.equal(writeResult.rootWritten, true);

    const archivePath = path.join(projectDir, archiveIndex.archiveFileName('My Archive'));
    const st = await fs.stat(archivePath);

    registry.register({
      indexPath: archivePath,
      projectId: idx.project.projectId,
      projectName: idx.project.projectName,
      schemaVersion: idx.schemaVersion,
      projectStatus: 'complete',
      sizeBytes: st.size,
    });

    const list = registry.list();
    assert.equal(list.length, 1);
    assert.equal(list[0].projectName, 'My Archive');
    assert.equal(list[0].projectStatus, 'complete');
  });

  it('CT-Rollover-004: date resolution distinguishes between matching and multi-source evidence', async () => {
    // Matching case
    const matchingStats = {
      birthtime: new Date('2020-05-10T12:00:00Z'),
      mtime: new Date('2020-05-10T12:00:00Z'),
    };
    const rMatch = await classifyDate(
      matchingStats,
      'C:\\photos\\IMG_20200510.jpg',
      ['exif', 'creation', 'modified'],
      false,
      null
    );
    assert.equal(rMatch.date, '2020-05-10');
    assert.equal(rMatch.source, 'filename');
    assert.equal(rMatch.evidenceConflict, false);

    // Multi-source distinct timestamp case (e.g. downloaded to PC in 2026)
    const transferStats = {
      birthtime: new Date('2026-10-05T12:00:00Z'),
      mtime: new Date('2026-10-05T12:00:00Z'),
    };
    const rTransfer = await classifyDate(
      transferStats,
      'C:\\photos\\IMG_20200510.jpg',
      ['exif', 'creation', 'modified'],
      false,
      null
    );
    assert.equal(rTransfer.date, '2020-05-10');
    assert.equal(rTransfer.source, 'filename');
    assert.equal(rTransfer.evidenceConflict, true);
  });
});
