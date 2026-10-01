// AM-OPENCODE-009 regression — build cancellation stops physical execution.
//
// Root cause (proven live): build:start returned buildId=null in the normal UI
// flow (plan resolved from the plan database), so the renderer's Pause/Cancel/
// Save guards (`if (activeBuildIdRef.current && ...)`) never invoked the IPC.
// The engine therefore kept copying after Cancel (44 files / 120 MB in the 30 s
// observation window). This test proves the ENGINE-side contract that the
// bypassed path must honour: once cancellation is observed (shouldStop /
// waitIfPaused), no further physical copies occur and the build resolves as
// canceled. The main-process buildId guarantee is covered by the companion
// source-contract test (mainBuildIdContract.test.cjs).
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

const { executeBuild } = require('../buildExecution.cjs');

function countFiles(dir) {
  let n = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f);
      else n += 1;
    }
  };
  walk(dir);
  return n;
}

describe('Build cancellation stops physical execution (AM-OPENCODE-009)', () => {
  let tmpRoot;
  let srcDir;
  let destDir;

  beforeEach(async () => {
    tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'am009-cancel-'));
    srcDir = path.join(tmpRoot, 'src');
    destDir = path.join(tmpRoot, 'dest');
    await fsp.mkdir(srcDir, { recursive: true });
    await fsp.mkdir(destDir, { recursive: true });
  });

  afterEach(async () => {
    try { await fsp.rm(tmpRoot, { recursive: true, force: true }); } catch {}
  });

  it('stops copying and resolves canceled once shouldStop/waitIfPaused observe it', async () => {
    const files = [];
    for (let i = 1; i <= 20; i++) {
      const p = path.join(srcDir, `f_${i}.dat`);
      await fsp.writeFile(p, Buffer.alloc(4096, i));
      files.push({ name: `f_${i}.dat`, path: p, sizeBytes: 4096 });
    }
    const plan = {
      totalFiles: 20,
      totalBytes: 20 * 4096,
      discs: [
        { label: 'DISC_001', files: files.slice(0, 10), totalFiles: 10, totalBytes: 10 * 4096 },
        { label: 'DISC_002', files: files.slice(10), totalFiles: 10, totalBytes: 10 * 4096 },
      ],
    };

    let canceled = false;
    const progressStatuses = [];
    const result = await executeBuild({
      plan,
      outputPath: destDir,
      destinations: [{ id: 'dest_1', path: destDir }],
      sourceFolders: [srcDir],
      options: { checkCapacity: false, parallelCopies: 1 },
      shouldStop: () => canceled,
      waitIfPaused: async () => !canceled,
      onProgress: (p) => {
        progressStatuses.push(p.status);
        if (typeof p.filesCopied === 'number' && p.filesCopied >= 3) canceled = true;
      },
    });

    assert.equal(result.success, false);
    assert.equal(result.status, 'canceled');
    assert.ok(progressStatuses.includes('canceled'), 'engine must emit a canceled progress event');
    // Only the in-flight files (bounded by concurrency=1, already past the stop
    // point) may exist; DISC_002 must never be touched.
    assert.ok(countFiles(destDir) <= 5, `physical copies must stop after cancellation (got ${countFiles(destDir)})`);
    const disc2 = fs.existsSync(path.join(destDir, `${path.basename(destDir)} - DISC_002`));
    assert.equal(disc2, false, 'DISC_002 must not be created after cancellation');
  });
});