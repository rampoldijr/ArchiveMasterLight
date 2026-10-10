// AM-SCAN-BUILD-PERFORMANCE-AUDIT-001 — Immediate Build Cancellation Responsiveness Test
'use strict';
const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

const { executeBuild } = require('../buildExecution.cjs');

describe('Build Cancellation Responsiveness (AM-SCAN-BUILD-PERFORMANCE-AUDIT-001)', () => {
  let tmpRoot;
  let srcDir;
  let destDir;

  beforeEach(async () => {
    tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'am-cancel-resp-'));
    srcDir = path.join(tmpRoot, 'src');
    destDir = path.join(tmpRoot, 'dest');
    await fsp.mkdir(srcDir, { recursive: true });
    await fsp.mkdir(destDir, { recursive: true });
  });

  afterEach(async () => {
    try { await fsp.rm(tmpRoot, { recursive: true, force: true }); } catch {}
  });

  it('stops immediately on first cancel call during copy worker pool execution', async () => {
    // Create 100 test files
    const files = [];
    for (let i = 1; i <= 100; i++) {
      const p = path.join(srcDir, `file_${String(i).padStart(3, '0')}.dat`);
      await fsp.writeFile(p, Buffer.alloc(8192, i % 255));
      files.push({ name: `file_${String(i).padStart(3, '0')}.dat`, path: p, sizeBytes: 8192 });
    }

    const plan = {
      planId: 'test-plan-cancel-resp',
      profileKey: 'custom',
      effectiveCapacityBytes: 1024 * 1024 * 1024,
      discs: [
        {
          label: 'DISC_001',
          files,
          totalBytes: 100 * 8192,
        },
      ],
      totalFiles: 100,
      totalBytes: 100 * 8192,
      outputPath: destDir,
    };

    let stopRequested = false;
    let filesCopiedCount = 0;

    const res = await executeBuild({
      plan,
      outputPath: destDir,
      sourceFolders: [srcDir],
      shouldStop: () => stopRequested,
      isPaused: () => false,
      waitIfPaused: async () => {},
      onProgress: (p) => {
        if (p.filesCopied && p.filesCopied >= 5 && !stopRequested) {
          stopRequested = true;
        }
        if (p.filesCopied) {
          filesCopiedCount = p.filesCopied;
        }
      },
    });

    assert.equal(res.status, 'canceled');
    // Ensure it did NOT copy all 100 files, stopped near 5-10 files
    assert.ok(filesCopiedCount < 50, `Expected files copied < 50, got ${filesCopiedCount}`);
  });
});
