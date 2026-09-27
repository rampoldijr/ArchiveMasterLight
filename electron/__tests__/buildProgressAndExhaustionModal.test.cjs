'use strict';

const fs = require('fs/promises');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const { executeBuild, BUILD_ERROR_CODES } = require('../buildExecution.cjs');
const destinationCapacity = require('../destinationCapacity.cjs');

function computeHash(content) {
  return crypto.createHash('sha256').update(content).digest('hex');
}

describe('Build Progress & Destination Exhaustion Telemetry', () => {
  let tmpRoot;
  let sourceDir;
  let destW;
  let destX;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'am-progress-test-'));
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

  it('emits real-time running progress events with step, disc, file, and percentages during copy', async () => {
    const f1 = await createTestFile(path.join(sourceDir, 'file1.dat'), 1024);
    const f2 = await createTestFile(path.join(sourceDir, 'file2.dat'), 2048);
    const f3 = await createTestFile(path.join(sourceDir, 'file3.dat'), 3072);

    const plan = {
      planId: 'plan_prog_1',
      totalFiles: 3,
      projectedTotalBytes: 6144,
      discs: [
        {
          label: 'DISC_001',
          files: [f1, f2],
        },
        {
          label: 'DISC_002',
          files: [f3],
        },
      ],
    };

    const progressEvents = [];
    const result = await executeBuild({
      plan,
      outputPath: path.join(destW, 'TestProg'),
      destinations: [{ id: 'd1', path: destW }],
      sourceFolders: [sourceDir],
      options: { checkCapacity: false },
      projectId: 'proj_prog_test',
      projectName: 'TestProg',
      onProgress: (prog) => progressEvents.push({ ...prog }),
    });

    expect(result.success).toBe(true);

    // Filter running events
    const runningEvents = progressEvents.filter((e) => e.status === 'running');
    expect(runningEvents.length).toBeGreaterThanOrEqual(3);

    // Check that 'Copying files' step and filesCopied incremented
    const copyEvents = runningEvents.filter((e) => e.currentStepName === 'Copying files');
    expect(copyEvents.length).toBeGreaterThanOrEqual(3);

    const filesCopiedCounts = copyEvents.map((e) => e.filesCopied);
    expect(filesCopiedCounts).toContain(1);
    expect(filesCopiedCounts).toContain(2);
    expect(filesCopiedCounts).toContain(3);

    // Final event should be complete with 100%
    const finalEvent = progressEvents[progressEvents.length - 1];
    expect(finalEvent.status).toBe('complete');
    expect(finalEvent.percent).toBe(100);
    expect(finalEvent.filesCopied).toBe(3);
  });

  it('emits status: "needs-new-destination" with preserved discs and filesCopied on destination exhaustion', async () => {
    const f1 = await createTestFile(path.join(sourceDir, 'disc1_f1.dat'), 500);
    const f2 = await createTestFile(path.join(sourceDir, 'disc2_f1.dat'), 500);

    const plan = {
      planId: 'plan_exh_telemetry',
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
          freeBytes: discCost + 100, // Fits exactly 1 disc (DISC_001 cost is discCost, leaving 100 bytes which cannot fit DISC_002)
          safeUsableBytes: discCost + 100,
          usableBytes: discCost + 100,
          fsTypeLabel: 'NTFS',
        };
      }
      return { ok: true, totalBytes: 100000000, freeBytes: 100000000, safeUsableBytes: 100000000, usableBytes: 100000000, fsTypeLabel: 'NTFS' };
    };

    const progressEvents = [];
    let caughtErr = null;
    const writtenBytesByDest = {};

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
        onProgress: (prog) => progressEvents.push({ ...prog }),
      });
    } catch (err) {
      caughtErr = err;
    } finally {
      destinationCapacity.inspectDestination = originalInspect;
    }

    expect(caughtErr).not.toBeNull();
    expect(caughtErr.code).toBe(BUILD_ERROR_CODES.DESTINATION_CAPACITY_FAILURE);
    expect(caughtErr.needsNewDestination).toBe(true);

    // Verify that a progress event with status: 'needs-new-destination' was emitted
    const exhaustionEvent = progressEvents.find((e) => e.status === 'needs-new-destination');
    expect(exhaustionEvent).toBeDefined();
    expect(exhaustionEvent.needsNewDestination).toBe(true);
    expect(exhaustionEvent.discs).toEqual(['DISC_001']);
    expect(exhaustionEvent.filesCopied).toBe(1);
    expect(exhaustionEvent.totalFiles).toBe(2);
  });
});
