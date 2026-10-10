'use strict';

const fs = require('fs/promises');
const { existsSync } = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const { executeBuild, BUILD_ERROR_CODES } = require('../buildExecution.cjs');
const destinationCapacity = require('../destinationCapacity.cjs');
const destinationManager = require('../destinationManager.cjs');
const planEngine = require('../plan.cjs');

function computeHash(content) {
  return crypto.createHash('sha256').update(content).digest('hex');
}

describe('ADC-CAP: Added Destination Continuation & Capacity Recognition Suite', () => {
  let tmpRoot;
  let sourceDir;
  let destW;
  let destX;
  let destY;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'am-adc-cap-'));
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

  // ADC-CAP-001..013: Full Multi-Stage Real-World Continuation Lifecycle
  it('ADC-CAP-001 to 013: W exhausts, X is added and inspected, continuation selects X and physically writes 5.61 MB file without re-writing W', async () => {
    // 1. Create dataset:
    // DISC_001 (81 files x 10 KB = 810 KB) -> fits on W
    // DISC_002 (including 5.61 MB IMG_6124.HEIC + small files) -> exceeds W, fits on X
    // DISC_003 (small file) -> fits on X
    const disc1Files = [];
    for (let i = 1; i <= 81; i++) {
      const f = await createTestFile(`photo_${String(i).padStart(3, '0')}.jpg`, 10 * 1024, '1');
      disc1Files.push(f);
    }

    const largeFile = await createTestFile('IMG_6124.HEIC', Math.round(5.61 * 1024 * 1024), '2'); // 5.61 MB
    const disc2Extra = await createTestFile('notes.txt', 50 * 1024, '3');
    const disc3File = await createTestFile('archive_summary.pdf', 100 * 1024, '4');

    const allFiles = [...disc1Files, largeFile, disc2Extra, disc3File];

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
          totalBytes: largeFile.sizeBytes + disc2Extra.sizeBytes,
          files: [
            { ...largeFile, destPath: `2026/09/${largeFile.name}` },
            { ...disc2Extra, destPath: `2026/09/${disc2Extra.name}` },
          ],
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
    const projectId = 'proj_adc_cap_001';
    const disc1Cost = destinationCapacity.discCostBytes(plan.discs[0], plan);

    // Mock inspectDestination:
    // W has capacity for DISC_001, but NOT DISC_002 (exhausts W)
    // X has 20 GB free (plenty of room for DISC_002 and DISC_003)
    const originalInspect = destinationCapacity.inspectDestination;
    destinationCapacity.inspectDestination = async (dirPath, opts = {}) => {
      const norm = path.resolve(dirPath).toLowerCase();
      const normW = path.resolve(destW).toLowerCase();
      const normX = path.resolve(destX).toLowerCase();

      if (norm === normW || norm.startsWith(normW + path.sep)) {
        const margin = opts.safetyMarginPercent ?? 5;
        return {
          ok: true,
          totalBytes: 500 * 1024 * 1024 * 1024, // 500 GB drive
          freeBytes: disc1Cost,
          reservedBytes: 0,
          safeUsableBytes: disc1Cost,
          usableBytes: disc1Cost,
          safetyMarginPercent: margin,
          fsTypeLabel: 'NTFS',
        };
      }
      if (norm === normX || norm.startsWith(normX + path.sep)) {
        const free = 20 * 1024 * 1024 * 1024; // 20 GB free on X:
        const margin = opts.safetyMarginPercent ?? 5;
        const reserved = Math.ceil(free * (margin / 100));
        const usable = free - reserved;
        return {
          ok: true,
          totalBytes: 1024 * 1024 * 1024 * 1024, // 1 TB drive
          freeBytes: free,
          reservedBytes: reserved,
          safeUsableBytes: usable, // ~19 GB usable
          usableBytes: usable,
          safetyMarginPercent: margin,
          fsTypeLabel: 'NTFS',
        };
      }
      return originalInspect(dirPath, opts);
    };

    // ADC-CAP-001 & 002: W Exhaustion & State Persistence
    let initialExhaustionError = null;
    const progressHistory = [];
    const writtenBytesByDest = {};

    try {
      await executeBuild({
        plan,
        outputPath: path.join(destW, projectName),
        destinations: [{ id: 'dest_W', path: destW }],
        sourceFolders: [sourceDir],
        projectName,
        projectId,
        options: {
          verifyAfterCopy: true,
          _writtenBytesByDest: writtenBytesByDest,
        },
        onProgress: (p) => progressHistory.push({ ...p }),
      });
    } catch (err) {
      initialExhaustionError = err;
    }

    expect(initialExhaustionError).not.toBeNull();
    expect([
      BUILD_ERROR_CODES.DESTINATION_CAPACITY_FAILURE,
      'LARGE_FILE_INTERVENTION',
      'DESTINATION_LIMIT_REACHED',
    ]).toContain(initialExhaustionError.code);
    expect(initialExhaustionError.needsNewDestination).toBe(true);

    // ADC-CAP-002: Verify state persisted
    const statePathW = path.join(destW, projectName, '.archive-state.json');
    expect(existsSync(statePathW)).toBe(true);
    const stateW = JSON.parse(await fs.readFile(statePathW, 'utf8'));
    expect(stateW.discStartIndex).toBe(1); // 1 disc completed
    expect(stateW.copied.length).toBe(81); // 81 files copied
    expect(stateW.status).toBe('PAUSED');

    // ADC-CAP-003 & 004: X Added & Validated through Destination Manager
    const regX = await destinationManager.inspectDestinationRegistration({
      path: destX,
      safetyMarginPercent: 5,
    });
    expect(regX.ok).toBe(true);
    expect(regX.registration.path).toBe(path.resolve(destX));
    expect(regX.registration.usableBytes).toBeGreaterThan(0); // Valid inspected usable capacity

    // ADC-CAP-005: X Survives Inspection & Revalidation
    const updatedDestinations = [
      { id: 'dest_W', path: destW, usableBytes: 0 },
      { id: 'dest_X', path: destX, usableBytes: regX.registration.usableBytes },
    ];

    // ADC-CAP-006 & 007: Resumed Build Receives X and its usable capacity
    const continuationResult = await executeBuild({
      plan,
      outputPath: path.join(destW, projectName),
      destinations: updatedDestinations,
      sourceFolders: [sourceDir],
      projectName,
      projectId,
      options: {
        verifyAfterCopy: true,
        continuationStatePath: statePathW,
        _writtenBytesByDest: writtenBytesByDest,
      },
    });

    // ADC-CAP-008, 009, 010: X is selected, 5.61 MB file fits & is written to X
    expect(continuationResult.success).toBe(true);
    expect(continuationResult.status).toBe('complete');
    expect(continuationResult.filesArchived).toBe(84);
    expect(continuationResult.filesCopied).toBe(3); // 3 remaining files copied in continuation

    // Verify physical placement:
    // DISC_001 on W:
    const disc1FolderW = path.join(destW, `${projectName} - DISC_001`);
    expect(existsSync(disc1FolderW)).toBe(true);
    const disc1FirstFile = path.join(disc1FolderW, '2026', '09', 'photo_001.jpg');
    expect(existsSync(disc1FirstFile)).toBe(true);

    // DISC_002 on X: (including 5.61 MB IMG_6124.HEIC)
    const disc2FolderX = path.join(destX, `${projectName} - DISC_002`);
    expect(existsSync(disc2FolderX)).toBe(true);
    const writtenLargeFileX = path.join(disc2FolderX, '2026', '09', 'IMG_6124.HEIC');
    expect(existsSync(writtenLargeFileX)).toBe(true);
    const statLarge = await fs.stat(writtenLargeFileX);
    expect(statLarge.size).toBe(largeFile.sizeBytes);

    // DISC_003 on X:
    const disc3FolderX = path.join(destX, `${projectName} - DISC_003`);
    expect(existsSync(disc3FolderX)).toBe(true);

    // ADC-CAP-011 & 012: W content untouched, no duplicate writing
    const statDisc1 = await fs.stat(disc1FirstFile);
    expect(statDisc1.size).toBe(10 * 1024);

    destinationCapacity.inspectDestination = originalInspect;
  }, 60000);

  // ADC-CAP-014: Multi-Cycle Exhaustion (W -> X -> Y)
  it('ADC-CAP-014: handles secondary exhaustion across W -> X (exhausted) -> Y (complete)', async () => {
    const f1 = await createTestFile('f1.dat', 100 * 1024, '1');
    const f2 = await createTestFile('f2.dat', 100 * 1024, '2');
    const f3 = await createTestFile('f3.dat', 100 * 1024, '3');

    const plan = {
      profileLabel: 'Custom',
      effectiveCapacityBytes: 10 * 1024 * 1024,
      safetyMarginPercent: 5,
      totalFiles: 3,
      totalBytes: 300 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', totalBytes: 100 * 1024, files: [{ ...f1, destPath: f1.name }] },
        { id: 'DISC_002', label: 'DISC_002', totalBytes: 100 * 1024, files: [{ ...f2, destPath: f2.name }] },
        { id: 'DISC_003', label: 'DISC_003', totalBytes: 100 * 1024, files: [{ ...f3, destPath: f3.name }] },
      ],
    };

    const projectName = 'Multi-Cycle-Project';
    const discCost = destinationCapacity.discCostBytes(plan.discs[0], plan);

    const originalInspect = destinationCapacity.inspectDestination;
    destinationCapacity.inspectDestination = async (dirPath) => {
      const norm = path.resolve(dirPath).toLowerCase();
      const normW = path.resolve(destW).toLowerCase();
      const normX = path.resolve(destX).toLowerCase();
      const normY = path.resolve(destY).toLowerCase();

      if (norm === normW || norm.startsWith(normW + path.sep)) {
        return { ok: true, totalBytes: 50000000, freeBytes: discCost, safeUsableBytes: discCost, usableBytes: discCost, fsTypeLabel: 'NTFS' };
      }
      if (norm === normX || norm.startsWith(normX + path.sep)) {
        return { ok: true, totalBytes: 50000000, freeBytes: discCost, safeUsableBytes: discCost, usableBytes: discCost, fsTypeLabel: 'NTFS' };
      }
      if (norm === normY || norm.startsWith(normY + path.sep)) {
        return { ok: true, totalBytes: 500000000, freeBytes: 400000000, safeUsableBytes: 400000000, usableBytes: 400000000, fsTypeLabel: 'NTFS' };
      }
      return { ok: true, totalBytes: 100000000, freeBytes: 100000000, safeUsableBytes: 100000000, usableBytes: 100000000, fsTypeLabel: 'NTFS' };
    };

    const writtenBytesByDest = {};

    // Cycle 1: Build on W -> DISC_001 completes, pauses before DISC_002
    let err1 = null;
    try {
      await executeBuild({
        plan,
        outputPath: path.join(destW, projectName),
        destinations: [{ id: 'dest_W', path: destW }],
        sourceFolders: [sourceDir],
        projectName,
        options: { verifyAfterCopy: true, _writtenBytesByDest: writtenBytesByDest },
      });
    } catch (e) {
      err1 = e;
    }
    expect(err1).not.toBeNull();
    const stateW = path.join(destW, projectName, '.archive-state.json');

    // Cycle 2: Add X -> DISC_002 completes on X, pauses before DISC_003
    let err2 = null;
    try {
      await executeBuild({
        plan,
        outputPath: path.join(destW, projectName),
        destinations: [{ id: 'dest_W', path: destW }, { id: 'dest_X', path: destX }],
        sourceFolders: [sourceDir],
        projectName,
        options: {
          verifyAfterCopy: true,
          continuationStatePath: stateW,
          _writtenBytesByDest: writtenBytesByDest,
        },
      });
    } catch (e) {
      err2 = e;
    }
    expect(err2).not.toBeNull();
    const stateX = path.join(destX, '.archive-state.json');

    // Cycle 3: Add Y -> DISC_003 completes on Y, project completes
    const res3 = await executeBuild({
      plan,
      outputPath: path.join(destW, projectName),
      destinations: [{ id: 'dest_W', path: destW }, { id: 'dest_X', path: destX }, { id: 'dest_Y', path: destY }],
      sourceFolders: [sourceDir],
      projectName,
      options: {
        verifyAfterCopy: true,
        continuationStatePath: stateX,
        _writtenBytesByDest: writtenBytesByDest,
      },
    });

    expect(res3.success).toBe(true);
    expect(res3.status).toBe('complete');
    expect(res3.filesArchived).toBe(3);

    // Verify physical disc distribution:
    expect(existsSync(path.join(destW, `${projectName} - DISC_001`))).toBe(true);
    expect(existsSync(path.join(destX, `${projectName} - DISC_002`))).toBe(true);
    expect(existsSync(path.join(destY, `${projectName} - DISC_003`))).toBe(true);

    destinationCapacity.inspectDestination = originalInspect;
  });
});
