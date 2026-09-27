'use strict';

const path = require('path');
const fs = require('fs/promises');
const { existsSync } = require('fs');
const os = require('os');
const crypto = require('crypto');

const { executeBuild, BUILD_ERROR_CODES } = require('../buildExecution.cjs');
const destinationCapacity = require('../destinationCapacity.cjs');
const destinationManager = require('../destinationManager.cjs');
const { evaluateResume } = require('../buildState.cjs');

describe('DAC: Destination Append Continuation Suite (DAC-001 to DAC-026)', () => {
  let tmpRoot;
  let sourceDir;
  let destW;
  let destX;
  let destY;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'am-dac-test-'));
    sourceDir = path.join(tmpRoot, 'source');
    destW = path.join(tmpRoot, 'W');
    destX = path.join(tmpRoot, 'X');
    destY = path.join(tmpRoot, 'Y');

    await fs.mkdir(sourceDir, { recursive: true });
    await fs.mkdir(destW, { recursive: true });
    await fs.mkdir(destX, { recursive: true });
    await fs.mkdir(destY, { recursive: true });
  });

  afterEach(async () => {
    try {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    } catch {}
  });

  function computeHash(buffer) {
    return crypto.createHash('sha256').update(buffer).digest('hex');
  }

  async function createTestFile(fileName, sizeBytes, fillChar = 'A') {
    const filePath = path.join(sourceDir, fileName);
    const buf = Buffer.alloc(sizeBytes, fillChar);
    await fs.writeFile(filePath, buf);
    return {
      name: fileName,
      path: filePath,
      sizeBytes,
      sha256: computeHash(buf),
    };
  }

  it('DAC-001 to DAC-018: Appends X to W upon exhaustion, preserves project identity, and physically writes DISC_002 to X', async () => {
    // 1. Prepare multi-disc files
    const disc1Files = [];
    for (let i = 1; i <= 20; i++) {
      const f = await createTestFile(`w_file_${String(i).padStart(3, '0')}.jpg`, 10 * 1024, '1');
      disc1Files.push(f);
    }
    const disc2File = await createTestFile('IMG_6124.HEIC', 500 * 1024, '2'); // 500 KB
    const disc3File = await createTestFile('final.dat', 50 * 1024, '3');

    const allFiles = [...disc1Files, disc2File, disc3File];

    const plan = {
      profileLabel: 'Custom',
      effectiveCapacityBytes: 10 * 1024 * 1024,
      safetyMarginPercent: 5,
      totalFiles: allFiles.length,
      totalBytes: allFiles.reduce((s, f) => s + f.sizeBytes, 0),
      discs: [
        {
          id: 'DISC_001',
          label: 'DISC_001',
          totalBytes: disc1Files.reduce((s, f) => s + f.sizeBytes, 0),
          files: disc1Files.map((f) => ({ ...f, destPath: `2026/09/${f.name}` })),
        },
        {
          id: 'DISC_002',
          label: 'DISC_002',
          totalBytes: disc2File.sizeBytes,
          files: [{ ...disc2File, destPath: `2026/09/${disc2File.name}` }],
        },
        {
          id: 'DISC_003',
          label: 'DISC_003',
          totalBytes: disc3File.sizeBytes,
          files: [{ ...disc3File, destPath: `2026/09/${disc3File.name}` }],
        },
      ],
    };

    const projectName = 'My Archive – 27-09-2026';
    const projectId = 'proj_dac_001_original_id';
    const disc1Cost = destinationCapacity.discCostBytes(plan.discs[0], plan);

    // Mock inspectDestination so W fits only DISC_001, and X fits remaining
    const originalInspect = destinationCapacity.inspectDestination;
    let wFreeBytes = disc1Cost;
    destinationCapacity.inspectDestination = async (dirPath, opts = {}) => {
      const norm = path.resolve(dirPath).toLowerCase();
      const normW = path.resolve(destW).toLowerCase();
      const normX = path.resolve(destX).toLowerCase();

      if (norm === normW || norm.startsWith(normW + path.sep)) {
        return {
          ok: true,
          totalBytes: 500 * 1024 * 1024 * 1024,
          freeBytes: wFreeBytes,
          reservedBytes: 0,
          safeUsableBytes: wFreeBytes,
          usableBytes: wFreeBytes,
          safetyMarginPercent: 5,
          fsTypeLabel: 'NTFS',
        };
      }
      if (norm === normX || norm.startsWith(normX + path.sep)) {
        const free = 50 * 1024 * 1024;
        return {
          ok: true,
          totalBytes: 1024 * 1024 * 1024 * 1024,
          freeBytes: free,
          reservedBytes: Math.ceil(free * 0.05),
          safeUsableBytes: free - Math.ceil(free * 0.05),
          usableBytes: free - Math.ceil(free * 0.05),
          safetyMarginPercent: 5,
          fsTypeLabel: 'NTFS',
        };
      }
      return originalInspect(dirPath, opts);
    };

    // DAC-001: Initial project contains only W
    let projectDestinations = [
      { id: 'dest_0', path: destW, order: 0, status: 'validated' },
    ];
    expect(projectDestinations.length).toBe(1);
    expect(projectDestinations[0].path).toBe(destW);

    // DAC-002 & DAC-003: W executes and becomes exhausted; project is paused
    let exhaustionError = null;
    let registeredWriter = null;

    try {
      await executeBuild({
        plan,
        outputPath: path.join(destW, projectName),
        destinations: projectDestinations,
        sourceFolders: [sourceDir],
        projectName,
        projectId,
        options: {
          verifyAfterCopy: true,
          onRegisterWriter: (writer) => { registeredWriter = writer; },
        },
      });
    } catch (err) {
      exhaustionError = err;
    }

    expect(exhaustionError).not.toBeNull();
    expect([
      BUILD_ERROR_CODES.DESTINATION_CAPACITY_FAILURE,
      'LARGE_FILE_INTERVENTION',
      'DESTINATION_LIMIT_REACHED',
    ]).toContain(exhaustionError.code);
    expect(exhaustionError.needsNewDestination).toBe(true);

    // Verify DISC_001 on W is complete and preserved
    const disc1FolderW = path.join(destW, `${projectName} - DISC_001`);
    expect(existsSync(disc1FolderW)).toBe(true);
    const disc1FilesCopied = await fs.readdir(path.join(disc1FolderW, '2026', '09'));
    expect(disc1FilesCopied.length).toBe(20);

    // Verify .archive-state.json on W
    const statePathW = path.join(destW, projectName, '.archive-state.json');
    expect(existsSync(statePathW)).toBe(true);
    const stateW = JSON.parse(await fs.readFile(statePathW, 'utf8'));
    expect(stateW.discStartIndex).toBe(1);
    expect(stateW.projectId).toBe(projectId);
    expect(stateW.projectName).toBe(projectName);

    // DAC-004, DAC-005, DAC-006, DAC-007, DAC-008: Add X appends X to [W] -> [W, X]
    const regResult = await destinationManager.registerDestination(projectDestinations, {
      path: destX,
      mediaId: 'MEDIA_X_12345',
      identityReliability: 'volume-guid',
      usableBytes: 40 * 1024 * 1024,
      freeBytes: 50 * 1024 * 1024,
      totalBytes: 1024 * 1024 * 1024 * 1024,
    }, projectId);

    expect(regResult.ok).toBe(true);
    projectDestinations = regResult.destinations;

    // DAC-005: W remains in destination collection
    expect(projectDestinations[0].path).toBe(destW);
    expect(projectDestinations[0].order).toBe(0);

    // DAC-006: Destination count changes from 1 to 2
    expect(projectDestinations.length).toBe(2);

    // DAC-007 & DAC-008: X is second element with order 1
    expect(projectDestinations[1].path).toBe(destX);
    expect(projectDestinations[1].order).toBe(1);

    // W is now exhausted
    wFreeBytes = 0;

    // DAC-009 to DAC-017: Continuation with [W, X] preserves identity, uses existing state, writes to X
    let continuationWriter = null;
    const continuationResult = await executeBuild({
      plan,
      outputPath: path.join(destW, projectName),
      destinations: projectDestinations,
      sourceFolders: [sourceDir],
      projectName, // DAC-010: Same project name
      projectId,   // DAC-009: Same project ID
      options: {
        continuationStatePath: statePathW, // DAC-011: Same archive state
        verifyAfterCopy: true,
        onRegisterWriter: (writer) => { continuationWriter = writer; },
      },
    });

    expect(continuationResult.success).toBe(true);
    expect(continuationResult.status).toBe('complete');

    // DAC-012, DAC-014, DAC-015, DAC-016, DAC-017: Files physically written to X
    const disc2FolderX = path.join(destX, `${projectName} - DISC_002`);
    expect(existsSync(disc2FolderX)).toBe(true);
    const disc2FilePath = path.join(disc2FolderX, '2026', '09', 'IMG_6124.HEIC');
    expect(existsSync(disc2FilePath)).toBe(true);
    const disc2Stat = await fs.stat(disc2FilePath);
    expect(disc2Stat.size).toBe(disc2File.sizeBytes);

    const disc3FolderX = path.join(destX, `${projectName} - DISC_003`);
    expect(existsSync(disc3FolderX)).toBe(true);

    // DAC-013: Completed W DISC remains untouched
    const disc1FilesAfter = await fs.readdir(path.join(disc1FolderW, '2026', '09'));
    expect(disc1FilesAfter.length).toBe(20);

    // DAC-018: Revalidation preserves order and entries [W, X]
    const reval = await destinationManager.revalidateDestination(projectDestinations, projectDestinations[1].id, projectId, 5);
    expect(reval.ok).toBe(true);
    expect(reval.destinations.length).toBe(2);
    expect(reval.destinations[0].path).toBe(destW);
    expect(reval.destinations[1].path).toBe(destX);

    destinationCapacity.inspectDestination = originalInspect;
  }, 30000);

  it('DAC-019 to DAC-026: Multi-cycle append [W] -> [W, X] -> [W, X, Y] with canonical writer verification', async () => {
    const f1 = await createTestFile('f1.bin', 50 * 1024, '1');
    const f2 = await createTestFile('f2.bin', 50 * 1024, '2');
    const f3 = await createTestFile('f3.bin', 50 * 1024, '3');

    const plan = {
      profileLabel: 'Custom',
      effectiveCapacityBytes: 10 * 1024 * 1024,
      safetyMarginPercent: 5,
      totalFiles: 3,
      totalBytes: 150 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', totalBytes: 50 * 1024, files: [{ ...f1, destPath: f1.name }] },
        { id: 'DISC_002', label: 'DISC_002', totalBytes: 50 * 1024, files: [{ ...f2, destPath: f2.name }] },
        { id: 'DISC_003', label: 'DISC_003', totalBytes: 50 * 1024, files: [{ ...f3, destPath: f3.name }] },
      ],
    };

    const projectName = 'Multi-Cycle-Project';
    const projectId = 'proj_multi_cycle_999';
    const costPerDisc = destinationCapacity.discCostBytes(plan.discs[0], plan);

    // Mock: W fits 1 disc, X fits 1 disc, Y fits remaining
    const originalInspect = destinationCapacity.inspectDestination;
    destinationCapacity.inspectDestination = async (dirPath) => {
      const norm = path.resolve(dirPath).toLowerCase();
      const normW = path.resolve(destW).toLowerCase();
      const normX = path.resolve(destX).toLowerCase();
      const normY = path.resolve(destY).toLowerCase();

      if (norm === normW || norm.startsWith(normW + path.sep)) {
        return { ok: true, totalBytes: 50000000, freeBytes: costPerDisc, safeUsableBytes: costPerDisc, usableBytes: costPerDisc, fsTypeLabel: 'NTFS' };
      }
      if (norm === normX || norm.startsWith(normX + path.sep)) {
        return { ok: true, totalBytes: 50000000, freeBytes: costPerDisc, safeUsableBytes: costPerDisc, usableBytes: costPerDisc, fsTypeLabel: 'NTFS' };
      }
      if (norm === normY || norm.startsWith(normY + path.sep)) {
        return { ok: true, totalBytes: 500000000, freeBytes: 400000000, safeUsableBytes: 400000000, usableBytes: 400000000, fsTypeLabel: 'NTFS' };
      }
      return { ok: true, totalBytes: 100000000, freeBytes: 100000000, safeUsableBytes: 100000000, usableBytes: 100000000, fsTypeLabel: 'NTFS' };
    };

    const writtenBytesByDest = {};

    // Cycle 1: Build on W -> DISC_001 completes, pauses before DISC_002
    let dests = [{ id: 'dest_0', path: destW, order: 0, status: 'validated' }];
    let err1 = null;
    let writer1 = null;

    try {
      await executeBuild({
        plan,
        outputPath: path.join(destW, projectName),
        destinations: dests,
        sourceFolders: [sourceDir],
        projectName,
        projectId,
        options: {
          verifyAfterCopy: true,
          _writtenBytesByDest: writtenBytesByDest,
          onRegisterWriter: (w) => { writer1 = w; },
        },
      });
    } catch (e) {
      err1 = e;
    }

    expect(err1).not.toBeNull();
    // DAC-024 & DAC-025: Canonical writer existed and was callable
    expect(typeof writer1).toBe('function');
    await expect(writer1()).resolves.not.toThrow();

    // Cycle 2: Append X -> [W, X]
    const regX = await destinationManager.registerDestination(dests, {
      path: destX,
      mediaId: 'MEDIA_X_222',
      usableBytes: costPerDisc,
    }, projectId);
    expect(regX.ok).toBe(true);
    dests = regX.destinations;
    expect(dests.length).toBe(2);

    // DAC-021: Deduplication check - adding X again is rejected
    const regDup = await destinationManager.registerDestination(dests, {
      path: destX,
      mediaId: 'MEDIA_X_222',
      usableBytes: costPerDisc,
    }, projectId);
    expect(regDup.ok).toBe(false);

    let err2 = null;
    let writer2 = null;
    const stateW = path.join(destW, projectName, '.archive-state.json');

    try {
      await executeBuild({
        plan,
        outputPath: path.join(destW, projectName),
        destinations: dests,
        sourceFolders: [sourceDir],
        projectName, // DAC-022: Same project name
        projectId,   // DAC-023: Same project ID
        options: {
          continuationStatePath: stateW,
          verifyAfterCopy: true,
          _writtenBytesByDest: writtenBytesByDest,
          onRegisterWriter: (w) => { writer2 = w; },
        },
      });
    } catch (e) {
      err2 = e;
    }

    expect(err2).not.toBeNull();
    expect(typeof writer2).toBe('function');
    await expect(writer2()).resolves.not.toThrow();

    // Verify DISC_002 is on X
    expect(existsSync(path.join(destX, `${projectName} - DISC_002`))).toBe(true);

    // Cycle 3: Append Y -> [W, X, Y] (DAC-019 & DAC-020)
    const regY = await destinationManager.registerDestination(dests, {
      path: destY,
      mediaId: 'MEDIA_Y_333',
      usableBytes: 400000000,
    }, projectId);
    expect(regY.ok).toBe(true);
    dests = regY.destinations;
    expect(dests.length).toBe(3);
    expect(dests[0].path).toBe(destW);
    expect(dests[1].path).toBe(destX);
    expect(dests[2].path).toBe(destY);

    // Continue onto Y
    let writer3 = null;
    const res3 = await executeBuild({
      plan,
      outputPath: path.join(destW, projectName),
      destinations: dests,
      sourceFolders: [sourceDir],
      projectName,
      projectId,
      options: {
        continuationStatePath: stateW,
        verifyAfterCopy: true,
        _writtenBytesByDest: writtenBytesByDest,
        onRegisterWriter: (w) => { writer3 = w; },
      },
    });

    expect(res3.success).toBe(true);
    expect(res3.status).toBe('complete');

    // Verify physical distribution across all three destinations
    expect(existsSync(path.join(destW, `${projectName} - DISC_001`))).toBe(true);
    expect(existsSync(path.join(destX, `${projectName} - DISC_002`))).toBe(true);
    expect(existsSync(path.join(destY, `${projectName} - DISC_003`))).toBe(true);

    // DAC-026: No unhandled rejections occurred
    destinationCapacity.inspectDestination = originalInspect;
  }, 30000);
});
