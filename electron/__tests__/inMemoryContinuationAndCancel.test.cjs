// Test Suite: In-Memory Continuation, Multi-Destination Rollover, and Immediate Cancellation
'use strict';
const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const { executeBuild } = require('../buildExecution.cjs');

describe('In-Memory Continuation, Multi-Destination & Responsive Cancel', () => {
  let tmpRoot;
  let srcDir;
  let dest1;
  let dest2;

  beforeEach(async () => {
    tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'am-cont-cancel-'));
    srcDir = path.join(tmpRoot, 'src');
    dest1 = path.join(tmpRoot, 'dest1');
    dest2 = path.join(tmpRoot, 'dest2');
    await fsp.mkdir(srcDir, { recursive: true });
    await fsp.mkdir(dest1, { recursive: true });
    await fsp.mkdir(dest2, { recursive: true });
  });

  afterEach(async () => {
    try { await fsp.rm(tmpRoot, { recursive: true, force: true }); } catch {}
  });

  it('TC-CONT-01: Multi-destination automatic distribution places discs across configured destinations', async () => {
    const filesD1 = [];
    for (let i = 1; i <= 5; i++) {
      const p = path.join(srcDir, `d1_file_${i}.txt`);
      await fsp.writeFile(p, Buffer.alloc(1024, 'A'));
      filesD1.push({ name: `d1_file_${i}.txt`, path: p, sizeBytes: 1024 });
    }

    const filesD2 = [];
    for (let i = 1; i <= 5; i++) {
      const p = path.join(srcDir, `d2_file_${i}.txt`);
      await fsp.writeFile(p, Buffer.alloc(1024, 'B'));
      filesD2.push({ name: `d2_file_${i}.txt`, path: p, sizeBytes: 1024 });
    }

    const plan = {
      planId: 'test-multidest-plan',
      profileKey: 'custom',
      effectiveCapacityBytes: 6000,
      discs: [
        { label: 'DISC_001', destinationPath: dest1, files: filesD1, totalBytes: 5120 },
        { label: 'DISC_002', destinationPath: dest2, files: filesD2, totalBytes: 5120 },
      ],
      totalFiles: 10,
      totalBytes: 10240,
      outputPath: dest1,
    };

    // dest1 only has capacity for DISC_001 (6000 bytes usable)
    // dest2 has capacity for DISC_002 (100000 bytes usable)
    const configuredDests = [
      { id: 'dest_1', path: dest1, usableBytes: 6000, customSizeBytes: 6000 },
      { id: 'dest_2', path: dest2, usableBytes: 100000, customSizeBytes: 100000 },
    ];

    const result = await executeBuild({
      plan,
      projectName: 'ArchiveMaster',
      outputPath: dest1,
      destinations: configuredDests,
      sourceFolders: [srcDir],
      options: {
        sessionOnly: true,
        checkCapacity: true,
        parallelCopies: 2,
        verifyAfterCopy: true,
        generateCatalog: false,
        generateLabels: false,
      },
    });

    assert.equal(result.success, true);
    assert.equal(result.status, 'complete');
    assert.equal(result.totalFiles, 10);
    assert.equal(result.filesArchived, 10);

    // Verify DISC_001 is on dest1, DISC_002 is on dest2
    const d1Folder = path.join(dest1, 'ArchiveMaster - DISC_001');
    const d2Folder = path.join(dest2, 'ArchiveMaster - DISC_002');
    assert.ok(fs.existsSync(d1Folder), 'DISC_001 must exist on dest1');
    assert.ok(fs.existsSync(d2Folder), 'DISC_002 must exist on dest2');

    const filesInD1 = await fsp.readdir(d1Folder);
    const filesInD2 = await fsp.readdir(d2Folder);
    assert.equal(filesInD1.length, 5);
    assert.equal(filesInD2.length, 5);
  });

  it('TC-CONT-02: inMemoryContinuation preserves prior completed discs and copies only pending work', async () => {
    const filesD1 = [];
    for (let i = 1; i <= 5; i++) {
      const p = path.join(srcDir, `f_d1_${i}.txt`);
      await fsp.writeFile(p, Buffer.alloc(512, '1'));
      filesD1.push({ name: `f_d1_${i}.txt`, path: p, sizeBytes: 512 });
    }

    const filesD2 = [];
    for (let i = 1; i <= 5; i++) {
      const p = path.join(srcDir, `f_d2_${i}.txt`);
      await fsp.writeFile(p, Buffer.alloc(512, '2'));
      filesD2.push({ name: `f_d2_${i}.txt`, path: p, sizeBytes: 512 });
    }

    const plan = {
      planId: 'test-inmem-plan',
      profileKey: 'custom',
      effectiveCapacityBytes: 100000,
      discs: [
        { label: 'DISC_001', files: filesD1, totalBytes: 2560 },
        { label: 'DISC_002', files: filesD2, totalBytes: 2560 },
      ],
      totalFiles: 10,
      totalBytes: 5120,
      outputPath: dest2,
    };

    // Pre-create DISC_001 in dest1 to simulate earlier completed disc
    const d1Folder = path.join(dest1, 'ArchiveMaster - DISC_001');
    await fsp.mkdir(d1Folder, { recursive: true });
    for (const f of filesD1) {
      await fsp.copyFile(f.path, path.join(d1Folder, f.name));
    }

    const progressReports = [];
    const result = await executeBuild({
      plan,
      projectName: 'ArchiveMaster',
      outputPath: dest2,
      destinations: [{ id: 'dest_2', path: dest2 }],
      sourceFolders: [srcDir],
      options: {
        sessionOnly: true,
        inMemoryContinuation: {
          discStartIndex: 1, // Start directly at DISC_002
          copiedFiles: filesD1.map((f) => path.join(d1Folder, f.name)),
          destinationMapping: { DISC_001: dest1 },
        },
        generateCatalog: false,
        generateLabels: false,
      },
      onProgress: (p) => {
        progressReports.push(p);
      },
    });

    assert.equal(result.success, true);
    assert.equal(result.status, 'complete');
    assert.equal(result.resumed, true);

    // DISC_002 must be written to dest2
    const d2Folder = path.join(dest2, 'ArchiveMaster - DISC_002');
    assert.ok(fs.existsSync(d2Folder), 'DISC_002 must exist on dest2');
    const filesInD2 = await fsp.readdir(d2Folder);
    assert.equal(filesInD2.length, 5);

    // Progress never reset to 0 files
    const nonZeroReports = progressReports.filter((p) => typeof p.filesCopied === 'number' && p.filesCopied > 0);
    assert.ok(nonZeroReports.length > 0);
    // Final progress accounts for all 10 files
    assert.equal(result.filesArchived, 10);
  });

  it('TC-CANCEL-01: Immediate cancellation stops workers and removes any in-flight .part files', async () => {
    const files = [];
    for (let i = 1; i <= 50; i++) {
      const p = path.join(srcDir, `large_file_${i}.bin`);
      await fsp.writeFile(p, Buffer.alloc(16384, i % 256));
      files.push({ name: `large_file_${i}.bin`, path: p, sizeBytes: 16384 });
    }

    const plan = {
      planId: 'test-cancel-cleanup-plan',
      profileKey: 'custom',
      effectiveCapacityBytes: 1024 * 1024 * 1024,
      discs: [{ label: 'DISC_001', files, totalBytes: 50 * 16384 }],
      totalFiles: 50,
      totalBytes: 50 * 16384,
      outputPath: dest1,
    };

    let cancelRequested = false;
    let filesCopiedBeforeCancel = 0;

    const result = await executeBuild({
      plan,
      outputPath: dest1,
      sourceFolders: [srcDir],
      destinations: [{ id: 'dest_1', path: dest1 }],
      shouldStop: () => cancelRequested,
      options: {
        sessionOnly: true,
        parallelCopies: 4,
        generateCatalog: false,
        generateLabels: false,
      },
      onProgress: (p) => {
        if (p.filesCopied && p.filesCopied >= 3 && !cancelRequested) {
          cancelRequested = true;
        }
        if (p.filesCopied) {
          filesCopiedBeforeCancel = p.filesCopied;
        }
      },
    });

    assert.equal(result.status, 'canceled');
    assert.equal(result.canceled, true);
    assert.ok(filesCopiedBeforeCancel < 40, `Must stop promptly, stopped at ${filesCopiedBeforeCancel}`);

    // Inspect dest1 recursively for any orphan .part files
    const checkNoPartFiles = async (dir) => {
      if (!fs.existsSync(dir)) return;
      const entries = await fsp.readdir(dir, { withFileTypes: true });
      for (const e of entries) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          await checkNoPartFiles(full);
        } else {
          assert.ok(!e.name.endsWith('.part'), `Found orphan .part file: ${full}`);
        }
      }
    };
    await checkNoPartFiles(dest1);
  });
});
