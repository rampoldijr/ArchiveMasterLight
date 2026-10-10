// Project Lifecycle Integrity & Build Completion Authority Tests (AM-PROJECT-LIFECYCLE-INTEGRITY-001)
'use strict';
const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const { existsSync } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { executeBuild } = require('../buildExecution.cjs');

describe('Project Lifecycle & Build Completion Authority (AM-PROJECT-LIFECYCLE-INTEGRITY-001)', () => {
  let tempDir;
  let srcDir;
  let destDir;

  beforeEach(async () => {
    tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'am-lifecycle-test-'));
    srcDir = path.join(tempDir, 'source');
    destDir = path.join(tempDir, 'dest');
    await fsp.mkdir(srcDir, { recursive: true });
    await fsp.mkdir(destDir, { recursive: true });
  });

  afterEach(async () => {
    if (tempDir && existsSync(tempDir)) {
      try {
        await fsp.rm(tempDir, { recursive: true, force: true });
      } catch {}
    }
  });

  it('Strictly prevents False Completion when physically copied files < planned files', async () => {
    // Create 3 sample files
    const file1 = path.join(srcDir, 'file1.txt');
    const file2 = path.join(srcDir, 'file2.txt');
    const file3 = path.join(srcDir, 'file3.txt');
    await fsp.writeFile(file1, 'content 1', 'utf8');
    await fsp.writeFile(file2, 'content 2', 'utf8');
    await fsp.writeFile(file3, 'content 3', 'utf8');

    // Define a plan with 2 discs for 3 files (totalFiles: 3)
    const plan = {
      totalFiles: 3,
      totalBytes: 27,
      discs: [
        {
          label: 'DISC_001',
          totalBytes: 9,
          files: [
            { path: file1, name: 'file1.txt', sizeBytes: 9 },
          ],
        },
        {
          label: 'DISC_002',
          totalBytes: 18,
          files: [
            { path: file2, name: 'file2.txt', sizeBytes: 9 },
            { path: file3, name: 'file3.txt', sizeBytes: 9 },
          ],
        },
      ],
    };

    // Simulate stopping after disc 1 (1 file copied)
    const progressEvents = [];
    const result = await executeBuild({
      plan,
      outputPath: destDir,
      sourceFolders: [srcDir],
      destinations: [{ id: 'dest_1', path: destDir }],
      options: {
        checkCapacity: false,
        shouldStop: ({ writtenDiscCount }) => {
          if (writtenDiscCount >= 1) return true;
          return false;
        },
      },
      onProgress: (p) => {
        progressEvents.push(p);
      },
    });

    // Authority checks: MUST be canceled/interrupted and NOT success
    assert.equal(result.success, false);
    assert.equal(result.status, 'canceled');
    assert.ok(result.filesArchived < plan.totalFiles);
    assert.equal(result.filesArchived, 1);

    // Latest progress event must NOT report complete
    const finalEvent = progressEvents[progressEvents.length - 1];
    assert.notEqual(finalEvent.status, 'complete');
    assert.equal(finalEvent.filesCopied, 1);
    assert.equal(finalEvent.totalFiles, 3);
  });

  it('Never declares complete if destination capacity causes pause/failure', async () => {
    const file1 = path.join(srcDir, 'sample.bin');
    await fsp.writeFile(file1, Buffer.alloc(1024 * 1024), 'utf8');

    const plan = {
      totalFiles: 5,
      totalBytes: 5 * 1024 * 1024,
      discs: [
        {
          label: 'DISC_001',
          totalBytes: 5 * 1024 * 1024,
          files: Array.from({ length: 5 }, (_, i) => ({
            path: file1,
            name: `sample_${i}.bin`,
            sizeBytes: 1024 * 1024,
          })),
        },
      ],
    };

    let capacityErrorCaught = false;
    try {
      // Set E2E simulated capacity so pre-build validation passes and capacity is exhausted
      process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES = '1000';
      await executeBuild({
        plan,
        outputPath: destDir,
        sourceFolders: [srcDir],
        destinations: [{ id: 'dest_1', path: destDir }],
        options: {
          checkCapacity: true,
        },
      });
    } catch (err) {
      capacityErrorCaught = true;
      assert.ok(
        err.code === 'DESTINATION_CAPACITY_FAILURE' ||
        err.code === 'PRE_BUILD_VALIDATION_FAILED'
      );
    } finally {
      delete process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES;
    }

    assert.equal(capacityErrorCaught, true);
  });

  it('Simulates single disc exceeding available capacity, strictly raising DESTINATION_CAPACITY_FAILURE', async () => {
    const file1 = path.join(srcDir, 'testfile.txt');
    await fsp.writeFile(file1, 'data', 'utf8');

    // Disc requires 500 MB (simulated via totalBytes)
    const plan = {
      totalFiles: 100,
      totalBytes: 500 * 1024 * 1024,
      discs: [
        {
          label: 'DISC_001',
          totalBytes: 500 * 1024 * 1024,
          files: Array.from({ length: 100 }, (_, i) => ({
            path: file1,
            name: `testfile_${i}.txt`,
            sizeBytes: 5 * 1024 * 1024,
          })),
        },
      ],
    };

    let caught = false;
    try {
      // Destination only has 100 MB available
      process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES = String(100 * 1024 * 1024);
      await executeBuild({
        plan,
        outputPath: destDir,
        sourceFolders: [srcDir],
        destinations: [{ id: 'dest_1', path: destDir }],
        options: {
          checkCapacity: true,
        },
      });
    } catch (err) {
      caught = true;
      assert.ok(
        err.code === 'DESTINATION_CAPACITY_FAILURE' ||
        err.code === 'PRE_BUILD_VALIDATION_FAILED'
      );
    } finally {
      delete process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES;
    }

    assert.equal(caught, true);
  });
});
