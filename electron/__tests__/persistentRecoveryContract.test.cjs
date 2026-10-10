const test = globalThis.it || globalThis.test || require('node:test').test;
const it = test;
const describe = globalThis.describe || require('node:test').describe;
const before = globalThis.beforeAll || globalThis.before || require('node:test').before;
const after = globalThis.afterAll || globalThis.after || require('node:test').after;
const assert = require('node:assert/strict');
const fs = require('fs/promises');
const { existsSync } = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const buildExecution = require('../buildExecution.cjs');
const { serializeBuildState, persistBuildState, loadBuildState } = require('../buildState.cjs');
const { generateFileId, computeSourceFingerprint, computePlanFingerprint } = require('../buildIdentity.cjs');
const recoveryEngine = require('../recoveryEngine.cjs');

describe('AM-PERSISTENT-RECOVERY-PHASE-3-IMPLEMENTATION-001 — Contract Verification', () => {
  let tmpRoot;
  let srcDir;
  let destDir;

  before(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'am-rec-test-'));
    srcDir = path.join(tmpRoot, 'source');
    destDir = path.join(tmpRoot, 'dest');
    await fs.mkdir(srcDir, { recursive: true });
    await fs.mkdir(destDir, { recursive: true });
  });

  after(async () => {
    if (tmpRoot) {
      await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
    }
  });

  it('generates consistent, deterministic cryptographic FileId independently of absolute drive letters', () => {
    const fileA = {
      path: 'C:\\Users\\Test\\Data\\image.png',
      relPath: 'Data/image.png',
      sizeBytes: 2048,
      modifiedAt: '2026-05-10T12:00:00.000Z',
    };
    const fileB = {
      path: 'D:\\Mounted\\Data\\image.png',
      relPath: 'Data/image.png',
      sizeBytes: 2048,
      modifiedAt: '2026-05-10T12:00:00.000Z',
    };
    const idA = generateFileId(fileA);
    const idB = generateFileId(fileB);
    assert.equal(idA.length, 64);
    assert.equal(idA, idB, 'FileId must match across different drive letters');
  });

  it('detects and cleans up leftover .part files during physical reconciliation (Rule 1)', async () => {
    const discFolder = path.join(destDir, 'MyProj - DISC_001');
    await fs.mkdir(discFolder, { recursive: true });
    const partPath = path.join(discFolder, 'incomplete.dat.part');
    await fs.writeFile(partPath, Buffer.alloc(512, 0xaa));
    assert.equal(existsSync(partPath), true);

    const plannedFile = {
      name: 'incomplete.dat',
      destPath: 'incomplete.dat',
      path: path.join(srcDir, 'incomplete.dat'),
      sizeBytes: 1024,
      modifiedAt: new Date().toISOString(),
    };
    await fs.writeFile(plannedFile.path, Buffer.alloc(1024, 0xbb));

    const result = await recoveryEngine.reconcileVolumeState({
      discIndex: 1,
      discPlan: { label: 'DISC_001', files: [plannedFile] },
      discDestinationRoot: destDir,
      projectName: 'MyProj',
    });

    assert.equal(existsSync(partPath), false, 'Orphan .part file must be cleaned up');
    assert.equal(result.partialCount, 1);
    assert.equal(result.verifiedFilesCount, 0);
    assert.equal(result.pendingFilesCount, 1);
  });

  it('promotes physically existing & matching files to VERIFIED even if checkpoint is missing (Truth Hierarchy Level 1)', async () => {
    const discFolder = path.join(destDir, 'MyProj - DISC_001');
    await fs.mkdir(discFolder, { recursive: true });
    const finalPath = path.join(discFolder, 'valid.dat');
    await fs.writeFile(finalPath, Buffer.alloc(2048, 0x55));

    const plannedFile = {
      name: 'valid.dat',
      destPath: 'valid.dat',
      path: path.join(srcDir, 'valid.dat'),
      sizeBytes: 2048,
      modifiedAt: new Date().toISOString(),
    };
    await fs.writeFile(plannedFile.path, Buffer.alloc(2048, 0x55));

    const result = await recoveryEngine.reconcileVolumeState({
      discIndex: 1,
      discPlan: { label: 'DISC_001', files: [plannedFile] },
      discDestinationRoot: destDir,
      projectName: 'MyProj',
    });

    assert.equal(result.verifiedFilesCount, 1, 'Physically valid file must be promoted to VERIFIED');
    assert.equal(result.isFullyVerified, true);
  });

  it('demotes logical VERIFIED state when physical file is missing or corrupted', async () => {
    const plannedFile = {
      name: 'missing_physically.dat',
      destPath: 'missing_physically.dat',
      path: path.join(srcDir, 'missing_physically.dat'),
      sizeBytes: 1024,
      modifiedAt: new Date().toISOString(),
    };
    await fs.writeFile(plannedFile.path, Buffer.alloc(1024, 0x11));

    const fileId = generateFileId(plannedFile);
    const staleState = {
      files: {
        [fileId]: {
          fileId,
          state: 'VERIFIED',
          sizeBytes: 1024,
        },
      },
      copied: ['missing_physically.dat'],
    };

    const result = await recoveryEngine.reconcileVolumeState({
      discIndex: 1,
      discPlan: { label: 'DISC_001', files: [plannedFile] },
      discDestinationRoot: destDir,
      projectName: 'MyProj',
      persistedState: staleState,
    });

    assert.equal(result.verifiedFilesCount, 0, 'Missing physical file cannot be VERIFIED');
    assert.equal(result.pendingFilesCount, 1);
    assert.equal(result.files[fileId].state, 'PLANNED', 'Demoted to PLANNED');
  });

  it('generates a deterministic Delta Plan skipping verified files and continuing from incomplete disc', async () => {
    const file1 = { name: 'f1.dat', destPath: 'f1.dat', path: path.join(srcDir, 'f1.dat'), sizeBytes: 100 };
    const file2 = { name: 'f2.dat', destPath: 'f2.dat', path: path.join(srcDir, 'f2.dat'), sizeBytes: 200 };
    const file3 = { name: 'f3.dat', destPath: 'f3.dat', path: path.join(srcDir, 'f3.dat'), sizeBytes: 300 };

    await fs.writeFile(file1.path, Buffer.alloc(100));
    await fs.writeFile(file2.path, Buffer.alloc(200));
    await fs.writeFile(file3.path, Buffer.alloc(300));

    // Disc 1 has file1 (verified on disk)
    const disc1Folder = path.join(destDir, 'DeltaTest - DISC_001');
    await fs.mkdir(disc1Folder, { recursive: true });
    await fs.writeFile(path.join(disc1Folder, 'f1.dat'), Buffer.alloc(100));

    // Disc 2 has file2 and file3 (only file2 is copied)
    const disc2Folder = path.join(destDir, 'DeltaTest - DISC_002');
    await fs.mkdir(disc2Folder, { recursive: true });
    await fs.writeFile(path.join(disc2Folder, 'f2.dat'), Buffer.alloc(200));

    const plan = {
      planId: 'plan_delta_01',
      totalFiles: 3,
      totalBytes: 600,
      discs: [
        { label: 'DISC_001', number: 1, files: [file1], totalBytes: 100 },
        { label: 'DISC_002', number: 2, files: [file2, file3], totalBytes: 500 },
      ],
    };

    const recon = await recoveryEngine.reconstructExecutionState({
      plan,
      outputPath: destDir,
      projectName: 'DeltaTest',
    });

    assert.equal(recon.stats.verifiedFiles, 2, 'Files 1 and 2 are verified');
    assert.equal(recon.stats.pendingFiles, 1, 'File 3 is pending');

    const delta = recoveryEngine.generateDeltaPlan({
      plan,
      executionState: recon,
    });

    assert.equal(delta.discStartIndex, 1, 'Continues from Disc 2 (index 1)');
    assert.equal(delta.deltaTotalFiles, 1, 'Only 1 file remains to copy');
    assert.equal(delta.deltaTotalBytes, 300);
    assert.equal(delta.deltaDiscs[1].files.length, 1);
    assert.equal(delta.deltaDiscs[1].files[0].name, 'f3.dat');
  });

  it('prevents false completion when planned files are physically missing', async () => {
    const fA = { name: 'a.dat', destPath: 'a.dat', path: path.join(srcDir, 'a.dat'), sizeBytes: 500 };
    const fB = { name: 'b.dat', destPath: 'b.dat', path: path.join(srcDir, 'b.dat'), sizeBytes: 500 };
    await fs.writeFile(fA.path, Buffer.alloc(500));
    await fs.writeFile(fB.path, Buffer.alloc(500));

    const testDest = path.join(tmpRoot, 'false-comp-test');
    await fs.mkdir(testDest, { recursive: true });

    const plan = {
      planId: 'plan_fc_01',
      totalFiles: 2,
      totalBytes: 1000,
      discs: [
        { label: 'DISC_001', number: 1, files: [fA], totalBytes: 500 },
        { label: 'DISC_002', number: 2, files: [fB], totalBytes: 500 },
      ],
    };

    // Execute build stopping after disc 1
    const res = await buildExecution.executeBuild({
      plan,
      outputPath: testDest,
      destinations: [{ id: 'd1', path: testDest }],
      sourceFolders: [srcDir],
      options: {
        checkCapacity: false,
        parallelCopies: 1,
        shouldStop: (state) => {
          return (state && state.cumulativeCopied >= 1);
        },
      },
    });

    assert.equal(res.success, false, 'Incomplete build must NOT declare success');
    assert.notEqual(res.status, 'complete', 'Status must not be complete');

    // Run recovery engine on the target
    const recon = await recoveryEngine.reconstructExecutionState({
      plan,
      outputPath: testDest,
      projectName: path.basename(testDest),
    });

    assert.equal(recon.isComplete, false, 'Physical evidence confirms build is not complete');
    assert.equal(recon.stats.verifiedFiles, 1);
    assert.equal(recon.stats.pendingFiles, 1);
  });
});
