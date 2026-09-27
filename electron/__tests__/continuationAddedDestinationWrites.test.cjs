// Continuation Added Destination Writes Regression Test Suite
// Verifies:
// 1. Adding a new destination (X:) after exhaustion on W: physically writes remaining discs to X:.
// 2. Multi-cycle continuation (W: -> X: -> Y:) across multiple exhaustion events.
// 3. Dual state persistence and restart recovery from added destination.
// 4. Verification that completed discs on prior destinations remain pristine and sealed.

const fs = require('fs/promises');
const { existsSync } = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const { executeBuild, BUILD_ERROR_CODES } = require('../buildExecution.cjs');
const destinationCapacity = require('../destinationCapacity.cjs');

function computeHash(content) {
  return crypto.createHash('sha256').update(content).digest('hex');
}

describe('Continuation Added Destination Physical Writes', () => {
  let tmpRoot;
  let sourceDir;
  let destW;
  let destX;
  let destY;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'am-continuation-write-test-'));
    sourceDir = path.join(tmpRoot, 'source');
    destW = path.join(tmpRoot, 'drive_W');
    destX = path.join(tmpRoot, 'drive_X');
    destY = path.join(tmpRoot, 'drive_Y');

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

  it('physically writes all subsequent discs to the added destination X: after W: exhaustion', async () => {
    // 1. Create source files: 4 files across 4 discs (1 file per disc)
    const files = [];
    for (let d = 1; d <= 4; d++) {
      const fileName = `item_disc_${d}.dat`;
      const filePath = path.join(sourceDir, fileName);
      const content = `DATA_CONTENT_DISC_${d}_` + 'X'.repeat(500);
      await fs.writeFile(filePath, content);
      const st = await fs.stat(filePath);
      const hash = computeHash(content);
      files.push({
        discNumber: d,
        label: `DISC_00${d}`,
        name: fileName,
        path: filePath,
        sizeBytes: st.size,
        destPath: `2026/09/item_disc_${d}.dat`,
        sha256: hash,
        content,
      });
    }

    const plan = {
      profileLabel: 'Custom',
      effectiveCapacityBytes: 10000000,
      safetyMarginPercent: 5,
      totalFiles: 4,
      totalBytes: files.reduce((acc, f) => acc + f.sizeBytes, 0),
      discs: files.map((f) => ({
        label: f.label,
        totalBytes: f.sizeBytes,
        files: [
          {
            name: f.name,
            path: f.path,
            sizeBytes: f.sizeBytes,
            destPath: f.destPath,
            sha256: f.sha256,
          },
        ],
      })),
    };

    const projectName = 'My Archive – 27-09-2026';
    const discCost = destinationCapacity.discCostBytes(plan.discs[0], plan, {});

    const originalInspect = destinationCapacity.inspectDestination;
    let wFreeBytes = 2 * discCost + 999;
    destinationCapacity.inspectDestination = async (dirPath) => {
      const norm = path.resolve(dirPath).toLowerCase();
      const normW = path.resolve(destW).toLowerCase();
      const normX = path.resolve(destX).toLowerCase();

      if (norm === normW || norm.startsWith(normW + path.sep)) {
        return {
          ok: true,
          totalBytes: 50000000,
          freeBytes: wFreeBytes, // Space for exactly 2 discs
          safeUsableBytes: wFreeBytes,
          usableBytes: wFreeBytes,
          fsTypeLabel: 'NTFS',
        };
      }
      if (norm === normX || norm.startsWith(normX + path.sep)) {
        return {
          ok: true,
          totalBytes: 500000000,
          freeBytes: 400000000,
          safeUsableBytes: 400000000,
          usableBytes: 400000000,
          fsTypeLabel: 'NTFS',
        };
      }
      return { ok: true, totalBytes: 100000000, freeBytes: 100000000, safeUsableBytes: 100000000, usableBytes: 100000000, fsTypeLabel: 'NTFS' };
    };

    const writtenBytesByDest = {};

    // 2. Initial Build Execution with only destW configured
    let exhaustionError = null;
    try {
      await executeBuild({
        plan,
        outputPath: path.join(destW, projectName),
        destinations: [{ id: 'dest_W', path: destW }],
        sourceFolders: [sourceDir],
        projectName,
        checkCapacity: true,
        options: {
          checkCapacity: true,
          verifyAfterCopy: true,
          _writtenBytesByDest: writtenBytesByDest,
        },
      });
    } catch (err) {
      exhaustionError = err;
    }

    expect(exhaustionError).not.toBeNull();
    expect(exhaustionError.code).toBe(BUILD_ERROR_CODES.DESTINATION_CAPACITY_FAILURE);
    expect(exhaustionError.needsNewDestination).toBe(true);
    expect(exhaustionError.discLabel).toBe('DISC_003');

    // Verify physical state after initial run:
    // DISC_001 and DISC_002 exist physically on destW
    const disc1FileW = path.join(destW, `${projectName} - DISC_001`, '2026', '09', 'item_disc_1.dat');
    const disc2FileW = path.join(destW, `${projectName} - DISC_002`, '2026', '09', 'item_disc_2.dat');
    const disc3FileW = path.join(destW, `${projectName} - DISC_003`, '2026', '09', 'item_disc_3.dat');

    expect(existsSync(disc1FileW)).toBe(true);
    expect(existsSync(disc2FileW)).toBe(true);
    expect(existsSync(disc3FileW)).toBe(false); // DISC_003 not written to full W:

    expect(await fs.readFile(disc1FileW, 'utf8')).toBe(files[0].content);
    expect(await fs.readFile(disc2FileW, 'utf8')).toBe(files[1].content);

    // Verify state file was written on destW
    const statePathW = path.join(destW, projectName, '.archive-state.json');
    expect(existsSync(statePathW)).toBe(true);
    const stateJsonW = JSON.parse(await fs.readFile(statePathW, 'utf8'));
    expect(stateJsonW.discStartIndex).toBe(2); // 2 discs completed
    expect(stateJsonW.status).toBe('PAUSED');

    // 3. User adds new destination destX and continues build
    wFreeBytes = 0;
    const updatedDestinations = [
      { id: 'dest_W', path: destW },
      { id: 'dest_X', path: destX },
    ];

    const continuationResult = await executeBuild({
      plan,
      outputPath: path.join(destX, projectName),
      destinations: updatedDestinations,
      sourceFolders: [sourceDir],
      projectName,
      options: {
        checkCapacity: true,
        verifyAfterCopy: true,
        continuationStatePath: statePathW,
        _writtenBytesByDest: writtenBytesByDest,
      },
    });

    // 4. Verify continuation results
    expect(continuationResult.success).toBe(true);
    expect(continuationResult.status).toBe('complete');
    expect(continuationResult.totalFiles).toBe(4);
    expect(continuationResult.filesArchived).toBe(4);
    expect(continuationResult.filesCopied).toBe(2); // 2 copied in continuation session
    expect(continuationResult.errors.length).toBe(0);

    // 5. Verify physical files on destX:
    const disc3FileX = path.join(destX, `${projectName} - DISC_003`, '2026', '09', 'item_disc_3.dat');
    const disc4FileX = path.join(destX, `${projectName} - DISC_004`, '2026', '09', 'item_disc_4.dat');

    expect(existsSync(disc3FileX)).toBe(true);
    expect(existsSync(disc4FileX)).toBe(true);

    expect(await fs.readFile(disc3FileX, 'utf8')).toBe(files[2].content);
    expect(await fs.readFile(disc4FileX, 'utf8')).toBe(files[3].content);

    // Verify SHA-256 matches
    const disc3Hash = computeHash(await fs.readFile(disc3FileX));
    const disc4Hash = computeHash(await fs.readFile(disc4FileX));
    expect(disc3Hash).toBe(files[2].sha256);
    expect(disc4Hash).toBe(files[3].sha256);

    // 6. Verify destW files were NOT modified or re-written
    expect(await fs.readFile(disc1FileW, 'utf8')).toBe(files[0].content);
    expect(await fs.readFile(disc2FileW, 'utf8')).toBe(files[1].content);

    // 7. Verify destination mapping in continuation result
    expect(continuationResult.destinationMapping['DISC_001']).toContain(destW);
    expect(continuationResult.destinationMapping['DISC_002']).toContain(destW);
    expect(continuationResult.destinationMapping['DISC_003']).toContain(destX);
    expect(continuationResult.destinationMapping['DISC_004']).toContain(destX);

    destinationCapacity.inspectDestination = originalInspect;
  });

  it('handles multi-cycle continuation: W -> X (exhausted) -> Y (complete)', async () => {
    // 3 discs, 1 per destination
    const files = [];
    for (let d = 1; d <= 3; d++) {
      const fileName = `multi_cycle_${d}.dat`;
      const filePath = path.join(sourceDir, fileName);
      const content = `MULTI_CYCLE_DATA_${d}_` + 'Y'.repeat(400);
      await fs.writeFile(filePath, content);
      const st = await fs.stat(filePath);
      files.push({
        discNumber: d,
        label: `DISC_00${d}`,
        name: fileName,
        path: filePath,
        sizeBytes: st.size,
        destPath: `2026/09/multi_cycle_${d}.dat`,
        sha256: computeHash(content),
        content,
      });
    }

    const plan = {
      profileLabel: 'Custom',
      effectiveCapacityBytes: 10000000,
      safetyMarginPercent: 5,
      totalFiles: 3,
      totalBytes: files.reduce((acc, f) => acc + f.sizeBytes, 0),
      discs: files.map((f) => ({
        label: f.label,
        totalBytes: f.sizeBytes,
        files: [
          {
            name: f.name,
            path: f.path,
            sizeBytes: f.sizeBytes,
            destPath: f.destPath,
            sha256: f.sha256,
          },
        ],
      })),
    };

    const projectName = 'Multi-Cycle-Archive';
    const discCost = destinationCapacity.discCostBytes(plan.discs[0], plan, {});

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

    // Cycle 1: Build on W -> copies DISC_001, exhausts before DISC_002
    let err1 = null;
    try {
      await executeBuild({
        plan,
        outputPath: path.join(destW, projectName),
        destinations: [{ id: 'dest_W', path: destW }],
        sourceFolders: [sourceDir],
        projectName,
        options: { checkCapacity: true, verifyAfterCopy: true, _writtenBytesByDest: writtenBytesByDest },
      });
    } catch (e) {
      err1 = e;
    }
    expect(err1).not.toBeNull();
    expect(err1.discLabel).toBe('DISC_002');
    const stateW = path.join(destW, projectName, '.archive-state.json');

    // Cycle 2: Add X -> copies DISC_002, exhausts before DISC_003
    let err2 = null;
    try {
      await executeBuild({
        plan,
        outputPath: path.join(destX, projectName),
        destinations: [{ id: 'dest_W', path: destW }, { id: 'dest_X', path: destX }],
        sourceFolders: [sourceDir],
        projectName,
        options: {
          checkCapacity: true,
          verifyAfterCopy: true,
          continuationStatePath: stateW,
          _writtenBytesByDest: writtenBytesByDest,
        },
      });
    } catch (e) {
      err2 = e;
    }
    expect(err2).not.toBeNull();
    expect(err2.discLabel).toBe('DISC_003');
    const stateX = path.join(destX, projectName, '.archive-state.json');

    // Cycle 3: Add Y -> copies DISC_003, completes project
    const result3 = await executeBuild({
      plan,
      outputPath: path.join(destY, projectName),
      destinations: [{ id: 'dest_W', path: destW }, { id: 'dest_X', path: destX }, { id: 'dest_Y', path: destY }],
      sourceFolders: [sourceDir],
      projectName,
      options: {
        checkCapacity: true,
        verifyAfterCopy: true,
        continuationStatePath: stateX,
        _writtenBytesByDest: writtenBytesByDest,
      },
    });

    expect(result3.success).toBe(true);
    expect(result3.status).toBe('complete');
    expect(result3.filesArchived).toBe(3);
    expect(result3.filesCopied).toBe(1); // 1 copied in cycle 3

    // Verify each drive has its respective physical disc
    const f1 = path.join(destW, `${projectName} - DISC_001`, '2026', '09', 'multi_cycle_1.dat');
    const f2 = path.join(destX, `${projectName} - DISC_002`, '2026', '09', 'multi_cycle_2.dat');
    const f3 = path.join(destY, `${projectName} - DISC_003`, '2026', '09', 'multi_cycle_3.dat');

    expect(existsSync(f1)).toBe(true);
    expect(existsSync(f2)).toBe(true);
    expect(existsSync(f3)).toBe(true);

    expect(await fs.readFile(f1, 'utf8')).toBe(files[0].content);
    expect(await fs.readFile(f2, 'utf8')).toBe(files[1].content);
    expect(await fs.readFile(f3, 'utf8')).toBe(files[2].content);

    destinationCapacity.inspectDestination = originalInspect;
  });
});
