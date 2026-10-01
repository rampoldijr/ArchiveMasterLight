const test = globalThis.it || globalThis.test || require('node:test').test;
const it = test;
const describe = globalThis.describe || require('node:test').describe;
const before = globalThis.beforeAll || globalThis.before || require('node:test').before;
const after = globalThis.afterAll || globalThis.after || require('node:test').after;
const assert = require('node:assert/strict');
const fsPromises = require('fs/promises');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const buildExecution = require('../buildExecution.cjs');

describe('Build Execution — Pause and Resume Verification', () => {
  let tmpRoot;
  let srcDir;
  let destDir;

  before(async () => {
    tmpRoot = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'arch-pause-test-'));
    srcDir = path.join(tmpRoot, 'source');
    destDir = path.join(tmpRoot, 'dest');
    await fsPromises.mkdir(srcDir, { recursive: true });
    await fsPromises.mkdir(destDir, { recursive: true });
  });

  after(async () => {
    if (tmpRoot) {
      await fsPromises.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
    }
  });

  it('pauses file copying when paused and resumes execution when unpaused', async () => {
    // Create 5 source files
    const files = [];
    for (let i = 1; i <= 5; i++) {
      const filePath = path.join(srcDir, `file_${i}.dat`);
      await fsPromises.writeFile(filePath, Buffer.alloc(1024, i));
      files.push({
        path: filePath,
        name: `file_${i}.dat`,
        sizeBytes: 1024,
      });
    }

    const plan = {
      totalFiles: 5,
      totalBytes: 5120,
      discs: [
        {
          label: 'DISC_001',
          files,
          totalBytes: 5120,
          totalFiles: 5,
        },
      ],
    };

    let isPaused = false;
    let pauseLoopEntered = false;
    let copiedCount = 0;

    const waitIfPaused = async () => {
      while (isPaused) {
        pauseLoopEntered = true;
        await new Promise((r) => setTimeout(r, 20));
      }
      return true;
    };

    // Start build in background promise
    const buildPromise = buildExecution.executeBuild({
      plan,
      outputPath: destDir,
      destinations: [{ id: 'dest_1', path: destDir }],
      sourceFolders: [srcDir],
      options: {
        checkCapacity: false,
        parallelCopies: 1,
      },
      onProgress: (p) => {
        if (typeof p.filesCopied === 'number') {
          copiedCount = p.filesCopied;
          if (copiedCount === 1) {
            isPaused = true;
          }
        }
      },
      waitIfPaused,
    });

    // Wait until pause loop is entered
    for (let attempt = 0; attempt < 50; attempt++) {
      if (pauseLoopEntered) break;
      await new Promise((r) => setTimeout(r, 20));
    }

    assert.equal(pauseLoopEntered, true, 'Pause loop should be entered after file 1');
    assert.equal(isPaused, true);
    assert.equal(copiedCount, 1, 'Only file 1 should be copied before pausing');

    // Wait an additional 100ms to verify that execution is suspended
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(copiedCount, 1, 'Still only 1 file copied while paused');

    // Now unpause
    isPaused = false;

    // Await build completion
    const result = await buildPromise;
    assert.equal(result.success, true);
    assert.equal(result.filesCopied, 5);
  });
});
