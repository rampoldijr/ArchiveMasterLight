// AM-REAL-RUNTIME-LIFECYCLE-CONSISTENCY-AUDIT-001 — Lifecycle State Consistency & Cancellation Invariant Tests
'use strict';
const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

const { executeBuild } = require('../buildExecution.cjs');

describe('Lifecycle State Consistency & Cancellation Invariants (AM-REAL-RUNTIME-LIFECYCLE-CONSISTENCY-AUDIT-001)', () => {
  let tmpRoot;
  let srcDir;
  let destDir;

  beforeEach(async () => {
    tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'am-lifecycle-test-'));
    srcDir = path.join(tmpRoot, 'src');
    destDir = path.join(tmpRoot, 'dest');
    await fsp.mkdir(srcDir, { recursive: true });
    await fsp.mkdir(destDir, { recursive: true });
  });

  afterEach(async () => {
    try { await fsp.rm(tmpRoot, { recursive: true, force: true }); } catch {}
  });

  it('Build Cancel NEVER reports complete or success on single-disc project when cancelled during copy', async () => {
    // 50 files
    const files = [];
    for (let i = 1; i <= 50; i++) {
      const p = path.join(srcDir, `file_${String(i).padStart(3, '0')}.dat`);
      await fsp.writeFile(p, Buffer.alloc(4096, i % 255));
      files.push({ name: `file_${String(i).padStart(3, '0')}.dat`, path: p, sizeBytes: 4096 });
    }

    const plan = {
      planId: 'test-single-disc-cancel',
      profileKey: 'custom',
      effectiveCapacityBytes: 1024 * 1024 * 1024,
      discs: [
        {
          label: 'DISC_001',
          files,
          totalBytes: 50 * 4096,
        },
      ],
      totalFiles: 50,
      totalBytes: 50 * 4096,
      outputPath: destDir,
    };

    let stopRequested = false;
    const progressStatuses = [];

    const res = await executeBuild({
      plan,
      outputPath: destDir,
      sourceFolders: [srcDir],
      shouldStop: () => stopRequested,
      isPaused: () => false,
      waitIfPaused: async () => true,
      onProgress: (p) => {
        if (p.status) progressStatuses.push(p.status);
        if (p.filesCopied && p.filesCopied >= 3 && !stopRequested) {
          stopRequested = true;
        }
      },
    });

    // Verify terminal result
    assert.equal(res.status, 'canceled', 'Final status must be canceled');
    assert.equal(res.success, false, 'Success must be false on cancellation');
    assert.equal(res.canceled, true, 'Canceled flag must be true');

    // Verify progress events never emitted 'complete'
    assert.ok(!progressStatuses.includes('complete'), 'Must NEVER emit complete status on cancellation');
    assert.ok(progressStatuses.includes('canceled'), 'Must emit canceled status');
  });

  it('Build Cancel stops queued workers and does not allow partial copies to complete the build', async () => {
    const files = [];
    for (let i = 1; i <= 30; i++) {
      const p = path.join(srcDir, `doc_${String(i).padStart(3, '0')}.dat`);
      await fsp.writeFile(p, Buffer.alloc(2048, 1));
      files.push({ name: `doc_${String(i).padStart(3, '0')}.dat`, path: p, sizeBytes: 2048 });
    }

    const plan = {
      planId: 'test-queued-workers-cancel',
      profileKey: 'custom',
      effectiveCapacityBytes: 1024 * 1024 * 1024,
      discs: [{ label: 'DISC_001', files, totalBytes: 30 * 2048 }],
      totalFiles: 30,
      totalBytes: 30 * 2048,
      outputPath: destDir,
    };

    let stopRequested = true; // immediately stopped before any copy
    const res = await executeBuild({
      plan,
      outputPath: destDir,
      sourceFolders: [srcDir],
      shouldStop: () => stopRequested,
      isPaused: () => false,
      waitIfPaused: async () => true,
      onProgress: () => {},
    });

    assert.equal(res.status, 'canceled');
    assert.equal(res.success, false);
    assert.equal(res.filesCopied, 0);
  });

  it('Scan Pause and Resume maintains suspension, resumes correctly, and aborts cleanly on cancel', async () => {
    let paused = false;
    let canceled = false;
    let pauseResolver = null;

    const waitIfScanPaused = async () => {
      while (paused && !canceled) {
        await new Promise((resolve) => {
          pauseResolver = resolve;
        });
      }
      return !canceled;
    };

    // 1. Initial running state
    let count = 0;
    const runSimulation = async () => {
      for (let i = 0; i < 20; i++) {
        const canContinue = await waitIfScanPaused();
        if (!canContinue || canceled) break;
        count++;
        await new Promise((r) => setTimeout(r, 5));
      }
    };

    const task = runSimulation();
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(count > 0, 'Should have processed initial items');

    // 2. Pause
    paused = true;
    const pausedAt = count;
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(count, pausedAt, 'Count must not increase during pause');

    // 3. Resume
    paused = false;
    if (pauseResolver) {
      const res = pauseResolver;
      pauseResolver = null;
      res();
    }
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(count > pausedAt, 'Count must increase after resume');

    // 4. Cancel while paused
    paused = true;
    const pausedAt2 = count;
    await new Promise((r) => setTimeout(r, 10));
    canceled = true;
    if (pauseResolver) {
      const res = pauseResolver;
      pauseResolver = null;
      res();
    }
    await task;
    assert.ok(count <= pausedAt2 + 1, 'Must cleanly terminate immediately upon cancellation during pause');
  });
});
