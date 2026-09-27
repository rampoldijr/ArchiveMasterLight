'use strict';

const fs = require('fs/promises');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const { executeBuild, BUILD_ERROR_CODES } = require('../buildExecution.cjs');
const destinationCapacity = require('../destinationCapacity.cjs');
const planEngine = require('../plan.cjs');

function computeHash(content) {
  return crypto.createHash('sha256').update(content).digest('hex');
}

describe('ENOENT Prevention, Path Uniformity & Filesystem Error Classification', () => {
  let tmpRoot;
  let sourceDir;
  let destW;
  let destX;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'am-enoent-test-'));
    sourceDir = path.join(tmpRoot, 'source');
    destW = path.join(tmpRoot, 'W');
    destX = path.join(tmpRoot, 'X');

    await fs.mkdir(sourceDir, { recursive: true });
    await fs.mkdir(destW, { recursive: true });
    await fs.mkdir(destX, { recursive: true });
  });

  afterEach(async () => {
    try {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    } catch {}
  });

  async function createTestFile(filePath, sizeBytes) {
    const buf = Buffer.alloc(sizeBytes, 'a');
    await fs.writeFile(filePath, buf);
    return {
      name: path.basename(filePath),
      path: filePath,
      sizeBytes,
      sha256: computeHash(buf),
    };
  }

  // PATH-001, PATH-002, PATH-003, PATH-004: Consistent Disc Paths for Normal & Oversized Discs
  it('PATH-001 to 004: normal and oversized discs have uniform canonical destination paths without duplicate project folders', async () => {
    const normalFile = await createTestFile(path.join(sourceDir, 'normal.jpg'), 1000);
    const oversizedFile = await createTestFile(path.join(sourceDir, 'large_video.mp4'), 5000000);

    const plan = planEngine.buildArchivePlan({
      files: [normalFile, oversizedFile],
      profileKey: 'custom',
      profileSizeGb: 0,
      destinations: [{ id: 'dest_W', path: destW, usableBytes: 10000000 }],
      options: {
        customSize: 2, // 2 MB per disc
        customSizeUnit: 'MB',
      },
    });

    expect(plan.discs.length).toBe(2);
    const disc1 = plan.discs[0];
    const disc2 = plan.discs[1]; // Oversized

    expect(disc1.destinationPath).toBe(destW);
    expect(disc2.destinationPath).toBe(destW); // Must not be undefined!

    const progressEvents = [];
    const projectName = 'My Archive – 27-09-2026';
    const result = await executeBuild({
      plan,
      outputPath: path.join(destW, projectName),
      destinations: [{ id: 'dest_W', path: destW }],
      sourceFolders: [sourceDir],
      projectName,
      onProgress: (p) => progressEvents.push({ ...p }),
    });

    expect(result.success).toBe(true);

    // Verify physical folder structure
    const disc1Dir = path.join(destW, `${projectName} - ${disc1.label}`);
    const disc2Dir = path.join(destW, `${projectName} - ${disc2.label}`);

    const disc1Exists = await fs.stat(disc1Dir).then((s) => s.isDirectory()).catch(() => false);
    const disc2Exists = await fs.stat(disc2Dir).then((s) => s.isDirectory()).catch(() => false);

    expect(disc1Exists).toBe(true);
    expect(disc2Exists).toBe(true);

    // Ensure no duplicated folder like W:\Project\Project - DISC_002 exists
    const duplicateNesting = path.join(destW, projectName, `${projectName} - ${disc2.label}`);
    const duplicateExists = await fs.stat(duplicateNesting).then((s) => s.isDirectory()).catch(() => false);
    expect(duplicateExists).toBe(false);
  });

  // CAP-ENOENT-001, CAP-ENOENT-002, CAP-ENOENT-003: Capacity check halts build before attempting mkdir on exhausted drive
  it('CAP-ENOENT-001..003: capacity checking runs by default and halts before attempting blind mkdir on full destination', async () => {
    const f1 = await createTestFile(path.join(sourceDir, 'disc1.dat'), 500);
    const f2 = await createTestFile(path.join(sourceDir, 'disc2.dat'), 500);

    const plan = {
      planId: 'plan_cap_enoent',
      totalFiles: 2,
      totalBytes: 1000,
      discs: [
        { label: 'DISC_001', totalBytes: 500, files: [f1] },
        { label: 'DISC_002', totalBytes: 500, files: [f2] },
      ],
    };

    const projectName = 'My Archive – 27-09-2026';
    const discCost = destinationCapacity.discCostBytes(plan.discs[0], plan, {});

    const originalInspect = destinationCapacity.inspectDestination;
    destinationCapacity.inspectDestination = async (dirPath) => {
      const norm = path.resolve(dirPath).toLowerCase();
      const normW = path.resolve(destW).toLowerCase();

      if (norm === normW || norm.startsWith(normW + path.sep)) {
        return {
          ok: true,
          totalBytes: 50000000,
          freeBytes: discCost + 50, // Space for DISC_001, but NOT DISC_002
          safeUsableBytes: discCost + 50,
          usableBytes: discCost + 50,
          fsTypeLabel: 'NTFS',
        };
      }
      return { ok: true, totalBytes: 100000000, freeBytes: 100000000, safeUsableBytes: 100000000, usableBytes: 100000000, fsTypeLabel: 'NTFS' };
    };

    let caughtErr = null;
    const progressEvents = [];

    try {
      // Note: checkCapacity is omitted from options; must evaluate to TRUE by default
      await executeBuild({
        plan,
        outputPath: path.join(destW, projectName),
        destinations: [{ id: 'dest_W', path: destW }],
        sourceFolders: [sourceDir],
        projectName,
        options: {
          verifyAfterCopy: true,
          _writtenBytesByDest: {},
        },
        onProgress: (p) => progressEvents.push({ ...p }),
      });
    } catch (err) {
      caughtErr = err;
    } finally {
      destinationCapacity.inspectDestination = originalInspect;
    }

    expect(caughtErr).not.toBeNull();
    expect(caughtErr.code).toBe(BUILD_ERROR_CODES.DESTINATION_CAPACITY_FAILURE);
    expect(caughtErr.needsNewDestination).toBe(true);

    // Verify DISC_001 directory was created, but DISC_002 directory was never created
    const disc1Dir = path.join(destW, `${projectName} - DISC_001`);
    const disc2Dir = path.join(destW, `${projectName} - DISC_002`);

    const disc1Exists = await fs.stat(disc1Dir).then((s) => s.isDirectory()).catch(() => false);
    const disc2Exists = await fs.stat(disc2Dir).then((s) => s.isDirectory()).catch(() => false);

    expect(disc1Exists).toBe(true);
    expect(disc2Exists).toBe(false); // Never blindly created!
  });

  // FS-001 & FS-002: Error Classification (ENOSPC vs genuine filesystem error)
  it('FS-001 & FS-002: genuine filesystem write errors record DESTINATION_WRITE_FAILURE and halt build rather than silently continuing through all discs', async () => {
    const f1 = await createTestFile(path.join(sourceDir, 'disc1.dat'), 500);

    const plan = {
      planId: 'plan_fs_error',
      totalFiles: 1,
      totalBytes: 500,
      discs: [
        { label: 'DISC_001', totalBytes: 500, files: [f1] },
      ],
    };

    const projectName = 'My Archive – 27-09-2026';
    // Create a regular file where the disc directory should be to simulate filesystem failure
    const conflictingFile = path.join(destW, `${projectName} - DISC_001`);
    await fs.writeFile(conflictingFile, 'occupied');

    const result = await executeBuild({
      plan,
      outputPath: path.join(destW, projectName),
      destinations: [{ id: 'dest_W', path: destW }],
      sourceFolders: [sourceDir],
      projectName,
      options: { checkCapacity: false },
    });

    expect(result.success).toBe(false);
    expect(result.errors.length).toBe(1);
    expect(result.errors[0].code).toBe(BUILD_ERROR_CODES.DESTINATION_WRITE_FAILURE);
  });
});
