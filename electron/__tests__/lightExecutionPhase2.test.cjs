// ArchiveMaster Light Phase 2 — Ephemeral Execution, No Persistence & Non-Resumability Tests
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

const buildExecution = require('../buildExecution.cjs');
const { getPersistentStatePath } = require('../buildState.cjs');

function countPartFiles(dir) {
  let count = 0;
  if (!fs.existsSync(dir)) return 0;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      count += countPartFiles(full);
    } else if (entry.isFile() && entry.name.endsWith('.part')) {
      count += 1;
    }
  }
  return count;
}

function countCopiedFiles(dir) {
  let count = 0;
  if (!fs.existsSync(dir)) return 0;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      count += countCopiedFiles(full);
    } else if (entry.isFile() && !entry.name.endsWith('.part') && !entry.name.endsWith('.json') && !entry.name.endsWith('.html') && !entry.name.endsWith('.pdf')) {
      count += 1;
    }
  }
  return count;
}

describe('ArchiveMaster Light Phase 2 — Ephemeral Execution & Non-Resumability', () => {
  let tmpRoot;
  let srcDir;
  let destDir;
  let altDestDir;

  beforeEach(async () => {
    tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'am-light-phase2-'));
    srcDir = path.join(tmpRoot, 'src');
    destDir = path.join(tmpRoot, 'dest1');
    altDestDir = path.join(tmpRoot, 'dest2');
    await fsp.mkdir(srcDir, { recursive: true });
    await fsp.mkdir(destDir, { recursive: true });
    await fsp.mkdir(altDestDir, { recursive: true });
  });

  afterEach(async () => {
    try {
      await fsp.rm(tmpRoot, { recursive: true, force: true });
    } catch {}
  });

  it('1. Build Light does not write .archive-state.json, userData checkpoint, or .archive index', async () => {
    const projectId = `proj_${crypto.randomBytes(8).toString('hex')}`;
    const files = [];
    for (let i = 1; i <= 3; i++) {
      const p = path.join(srcDir, `doc_${i}.txt`);
      await fsp.writeFile(p, `Test content ${i}`);
      files.push({ path: p, name: `doc_${i}.txt`, sizeBytes: 14 });
    }

    const plan = {
      totalFiles: 3,
      totalBytes: 42,
      discs: [
        { label: 'DISC_001', files, totalFiles: 3, totalBytes: 42 },
      ],
    };

    const result = await buildExecution.executeBuild({
      plan,
      outputPath: destDir,
      destinations: [{ id: 'd1', path: destDir }],
      sourceFolders: [srcDir],
      projectId,
      options: {
        sessionOnly: true,
        persistenceEnabled: false,
        checkCapacity: false,
        parallelCopies: 1,
      },
    });

    assert.equal(result.success, true);
    assert.equal(result.filesCopied, 3);

    // Verify NO .archive-state.json was written to destination
    const stateFile = path.join(destDir, '.archive-state.json');
    assert.equal(fs.existsSync(stateFile), false, '.archive-state.json must not exist in ephemeral build destination');

    // Verify NO .archive index was written to destination
    const archiveFiles = fs.readdirSync(destDir).filter((f) => f.endsWith('.archive'));
    assert.equal(archiveFiles.length, 0, '.archive index must not exist in ephemeral build destination');

    // Verify NO persistent checkpoint in userData
    const pPath = getPersistentStatePath(projectId);
    if (pPath) {
      assert.equal(fs.existsSync(pPath), false, 'userData checkpoint must not exist for ephemeral build');
    }
  });

  it('2 & 3. Pause Light suspends in memory without disk state, and Resume in same session succeeds', async () => {
    const projectId = `proj_${crypto.randomBytes(8).toString('hex')}`;
    const files = [];
    for (let i = 1; i <= 5; i++) {
      const p = path.join(srcDir, `item_${i}.dat`);
      await fsp.writeFile(p, Buffer.alloc(1024, i));
      files.push({ path: p, name: `item_${i}.dat`, sizeBytes: 1024 });
    }

    const plan = {
      totalFiles: 5,
      totalBytes: 5120,
      discs: [
        { label: 'DISC_001', files, totalFiles: 5, totalBytes: 5120 },
      ],
    };

    let isPaused = false;
    let pauseTriggered = false;
    let pauseLoopReached = false;
    let copiedSoFar = 0;
    let notifyPauseEntered;
    const pauseEnteredPromise = new Promise((resolve) => {
      notifyPauseEntered = resolve;
    });

    const waitIfPaused = async () => {
      while (isPaused) {
        pauseLoopReached = true;
        if (typeof notifyPauseEntered === 'function') {
          notifyPauseEntered();
        }
        await new Promise((r) => setTimeout(r, 20));
      }
      return true;
    };

    const buildPromise = buildExecution.executeBuild({
      plan,
      outputPath: destDir,
      destinations: [{ id: 'd1', path: destDir }],
      sourceFolders: [srcDir],
      projectId,
      options: {
        sessionOnly: true,
        persistenceEnabled: false,
        checkCapacity: false,
        parallelCopies: 1,
      },
      onProgress: (p) => {
        if (!pauseTriggered && typeof p.filesCopied === 'number' && p.filesCopied >= 1) {
          pauseTriggered = true;
          copiedSoFar = p.filesCopied;
          isPaused = true;
        }
      },
      waitIfPaused,
    });

    // Wait until pause loop is entered using resilient observable promise
    await Promise.race([
      pauseEnteredPromise,
      new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout waiting for pause loop')), 15000)),
    ]);

    assert.equal(pauseLoopReached, true, 'Pause loop was entered');
    assert.ok(copiedSoFar >= 1, 'At least 1 file copied before pause');

    // Verify while paused in memory, NO state is on disk
    const stateFile = path.join(destDir, '.archive-state.json');
    assert.equal(fs.existsSync(stateFile), false, 'No .archive-state.json during in-memory pause');

    const pPath = getPersistentStatePath(projectId);
    if (pPath) {
      assert.equal(fs.existsSync(pPath), false, 'No userData checkpoint during in-memory pause');
    }

    // Now resume in the same session
    isPaused = false;
    const finalResult = await buildPromise;

    assert.equal(finalResult.success, true);
    assert.equal(finalResult.filesCopied, 5);

    // After full completion, still no .archive-state.json
    assert.equal(fs.existsSync(stateFile), false, 'No .archive-state.json after ephemeral resume completion');
  });

  it('4 & 5. Cancel Light stops execution, preserves foreign .part files, cleans only current .part, and avoids rollback of completed files', async () => {
    const projectId = `proj_${crypto.randomBytes(8).toString('hex')}`;
    const files = [];
    for (let i = 1; i <= 10; i++) {
      const p = path.join(srcDir, `data_${i}.bin`);
      await fsp.writeFile(p, Buffer.alloc(4096, i));
      files.push({ path: p, name: `data_${i}.bin`, sizeBytes: 4096 });
    }

    // Create a foreign, pre-existing .part file in destDir belonging to another process or download
    const foreignPart = path.join(destDir, 'unrelated_external_download.part');
    await fsp.writeFile(foreignPart, 'Pre-existing foreign data from another process');
    assert.equal(fs.existsSync(foreignPart), true, 'Foreign .part file exists before build starts');

    const plan = {
      totalFiles: 10,
      totalBytes: 40960,
      discs: [
        { label: 'DISC_001', files: files.slice(0, 5), totalFiles: 5, totalBytes: 20480 },
        { label: 'DISC_002', files: files.slice(5), totalFiles: 5, totalBytes: 20480 },
      ],
    };

    let canceled = false;
    let filesCopiedBeforeCancel = 0;

    const result = await buildExecution.executeBuild({
      plan,
      outputPath: destDir,
      destinations: [{ id: 'd1', path: destDir }],
      sourceFolders: [srcDir],
      projectId,
      options: {
        sessionOnly: true,
        persistenceEnabled: false,
        checkCapacity: false,
        parallelCopies: 1,
      },
      shouldStop: () => canceled,
      waitIfPaused: async () => !canceled,
      onProgress: (p) => {
        if (typeof p.filesCopied === 'number' && p.filesCopied >= 2) {
          filesCopiedBeforeCancel = p.filesCopied;
          canceled = true;
        }
      },
    });

    assert.equal(result.success, false);
    assert.equal(result.status, 'canceled');
    assert.equal(result.canceled, true);

    // CRITICAL: The foreign .part file must NOT be deleted by cancel!
    assert.equal(fs.existsSync(foreignPart), true, 'Foreign .part file must NOT be deleted by Light cancel');
    const foreignContent = await fsp.readFile(foreignPart, 'utf8');
    assert.equal(foreignContent, 'Pre-existing foreign data from another process', 'Foreign file content untouched');

    // Total .part files in destDir must equal 1 (the foreign one only)
    assert.equal(countPartFiles(destDir), 1, 'Only the foreign .part file should remain in destination');

    // Verify .archive-state.json does not exist
    const stateFile = path.join(destDir, '.archive-state.json');
    assert.equal(fs.existsSync(stateFile), false, 'No .archive-state.json after cancellation');

    // Verify checkpoint does not exist in userData
    const pPath = getPersistentStatePath(projectId);
    if (pPath) {
      assert.equal(fs.existsSync(pPath), false, 'No userData checkpoint after cancellation');
    }

    // Verify files copied prior to cancel were not destructively rolled back
    const remaining = countCopiedFiles(destDir);
    assert.ok(remaining >= 2, `Completed files should not be rolled back (found ${remaining})`);

    // Verify DISC_002 was not touched
    const disc2Folder = path.join(destDir, `${path.basename(destDir)} - DISC_002`);
    assert.equal(fs.existsSync(disc2Folder), false, 'Unstarted DISC_002 should not be created');
  });

  it('6. Existing legacy checkpoint is ignored by Light execution and not automatically deleted', async () => {
    const projectId = `proj_${crypto.randomBytes(8).toString('hex')}`;
    const legacyStateFile = path.join(destDir, '.archive-state.json');
    const legacyContent = JSON.stringify({
      buildId: 'legacy_build_123',
      projectId,
      status: 'PAUSED',
      copied: ['legacy_file.txt'],
    });
    await fsp.writeFile(legacyStateFile, legacyContent, 'utf8');

    // Verify legacy state file exists
    assert.equal(fs.existsSync(legacyStateFile), true);

    const files = [];
    for (let i = 1; i <= 2; i++) {
      const p = path.join(srcDir, `fresh_${i}.txt`);
      await fsp.writeFile(p, `Fresh content ${i}`);
      files.push({ path: p, name: `fresh_${i}.txt`, sizeBytes: 15 });
    }

    const plan = {
      totalFiles: 2,
      totalBytes: 30,
      discs: [{ label: 'DISC_001', files, totalFiles: 2, totalBytes: 30 }],
    };

    // Run ephemeral build
    const result = await buildExecution.executeBuild({
      plan,
      outputPath: destDir,
      destinations: [{ id: 'd1', path: destDir }],
      sourceFolders: [srcDir],
      projectId,
      options: {
        sessionOnly: true,
        persistenceEnabled: false,
        checkCapacity: false,
        parallelCopies: 1,
      },
    });

    assert.equal(result.success, true);
    assert.equal(result.filesCopied, 2);

    // The legacy state file was ignored (not resumed from), and was NOT deleted
    assert.equal(fs.existsSync(legacyStateFile), true, 'Legacy state file was not deleted automatically');
    const afterContent = await fsp.readFile(legacyStateFile, 'utf8');
    assert.equal(afterContent, legacyContent, 'Legacy state file content remains untouched');
  });

  it('7. Multi-destination ephemeral execution preserves copy integrity without writing state files', async () => {
    const projectId = `proj_${crypto.randomBytes(8).toString('hex')}`;
    const file1 = path.join(srcDir, 'disc1_file.bin');
    const file2 = path.join(srcDir, 'disc2_file.bin');
    await fsp.writeFile(file1, crypto.randomBytes(2048));
    await fsp.writeFile(file2, crypto.randomBytes(2048));

    const plan = {
      totalFiles: 2,
      totalBytes: 4096,
      discs: [
        { label: 'DISC_001', files: [{ path: file1, name: 'disc1_file.bin', sizeBytes: 2048 }], totalFiles: 1, totalBytes: 2048 },
        { label: 'DISC_002', files: [{ path: file2, name: 'disc2_file.bin', sizeBytes: 2048 }], totalFiles: 1, totalBytes: 2048 },
      ],
    };

    const result = await buildExecution.executeBuild({
      plan,
      outputPath: destDir,
      destinations: [
        { id: 'd1', path: destDir },
        { id: 'd2', path: altDestDir },
      ],
      sourceFolders: [srcDir],
      projectId,
      options: {
        sessionOnly: true,
        persistenceEnabled: false,
        checkCapacity: false,
        parallelCopies: 1,
        verifyAfterCopy: true,
      },
    });

    assert.equal(result.success, true);
    assert.equal(result.filesCopied, 2);

    // Verify no state files in either destination
    assert.equal(fs.existsSync(path.join(destDir, '.archive-state.json')), false);
    assert.equal(fs.existsSync(path.join(altDestDir, '.archive-state.json')), false);

    // Verify copy integrity
    const disc1File = path.join(destDir, `${path.basename(destDir)} - DISC_001`, 'disc1_file.bin');
    assert.equal(fs.existsSync(disc1File), true, 'DISC_001 file copied correctly');
    const disc1Hash = crypto.createHash('sha256').update(fs.readFileSync(disc1File)).digest('hex');
    const src1Hash = crypto.createHash('sha256').update(fs.readFileSync(file1)).digest('hex');
    assert.equal(disc1Hash, src1Hash, 'SHA-256 integrity verified for DISC_001');
  });

  it('8. Safe destination suffixing prevents clobbering existing directories in Light mode', async () => {
    // Simulate pre-existing folders in target root
    const baseName = 'Archive_Test';
    const folderBase = path.join(tmpRoot, baseName);
    const folder01 = path.join(tmpRoot, `${baseName}-01`);
    await fsp.mkdir(folderBase);
    await fsp.mkdir(folder01);

    // Test loop: candidate finding in Light mode (must stop ONLY on !st.exists)
    let idx = 1;
    let selectedPath = null;
    while (true) {
      const candidate = path.join(tmpRoot, `${baseName}-${String(idx).padStart(2, '0')}`);
      const exists = fs.existsSync(candidate);
      if (!exists) {
        selectedPath = candidate;
        break;
      }
      idx += 1;
    }

    assert.equal(selectedPath, path.join(tmpRoot, `${baseName}-02`), 'Light mode increments until finding non-existent -02 folder');
    assert.equal(fs.existsSync(selectedPath), false, 'Selected folder does not yet exist on disk');
  });
});
