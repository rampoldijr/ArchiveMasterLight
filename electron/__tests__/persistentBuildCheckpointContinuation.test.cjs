// ARCHIVEMASTER 3.0 — Persistent Build Checkpoint & Safe Continuation After Destination Removal
// Regression suite covering Scenarios A through J.


const fs = require('fs/promises');
const path = require('path');
const os = require('os');
const { executeBuild, BUILD_ERROR_CODES } = require('../buildExecution.cjs');
const {
  serializeBuildState,
  persistBuildState,
  loadBuildState,
  getPersistentStatePath,
  loadPersistentBuildState,
  reconcileBuildStates,
  validateBuildState,
} = require('../buildState.cjs');
const { computeSourceFingerprint, computePlanFingerprint, generateFileId } = require('../buildIdentity.cjs');
const recoveryEngine = require('../recoveryEngine.cjs');

describe('Persistent Build Checkpoint & Safe Continuation After Destination Removal', () => {
  let rootTemp;
  let testBuildStateDir;
  let origBuildStateEnv;

  beforeEach(async () => {
    origBuildStateEnv = process.env.ARCHIVEMASTER_BUILD_STATE_DIR;
    rootTemp = await fs.mkdtemp(path.join(os.tmpdir(), 'am-checkpoint-test-'));
    testBuildStateDir = path.join(rootTemp, 'isolated-build-state');
    await fs.mkdir(testBuildStateDir, { recursive: true });
    process.env.ARCHIVEMASTER_BUILD_STATE_DIR = testBuildStateDir;
  });

  afterEach(async () => {
    if (origBuildStateEnv !== undefined) {
      process.env.ARCHIVEMASTER_BUILD_STATE_DIR = origBuildStateEnv;
    } else {
      delete process.env.ARCHIVEMASTER_BUILD_STATE_DIR;
    }
    try {
      await fs.rm(rootTemp, { recursive: true, force: true });
    } catch {}
  });

  // Helper to create test files
  async function createTestFiles(dir, count = 4, sizeBytes = 1024) {
    await fs.mkdir(dir, { recursive: true });
    const files = [];
    for (let i = 1; i <= count; i++) {
      const name = `file_${i}.dat`;
      const filePath = path.join(dir, name);
      const content = Buffer.alloc(sizeBytes, `Content of file ${i}\n`);
      await fs.writeFile(filePath, content);
      files.push({
        path: filePath,
        name,
        destPath: name,
        sizeBytes: content.length,
        modifiedAt: new Date().toISOString(),
      });
    }
    return files;
  }

  function createSimplePlan(files, discsCount = 1) {
    const totalBytes = files.reduce((sum, f) => sum + f.sizeBytes, 0);
    const perDisc = Math.ceil(files.length / discsCount);
    const discs = [];
    for (let i = 0; i < discsCount; i++) {
      const discFiles = files.slice(i * perDisc, (i + 1) * perDisc);
      const discBytes = discFiles.reduce((sum, f) => sum + f.sizeBytes, 0);
      discs.push({
        label: `DISC_${String(i + 1).padStart(3, '0')}`,
        number: i + 1,
        totalBytes: discBytes,
        files: discFiles,
      });
    }
    const plan = {
      profileLabel: 'Data Disc',
      effectiveCapacityBytes: 100 * 1024 * 1024,
      safetyMarginPercent: 5,
      totalFiles: files.length,
      totalBytes,
      discs,
    };
    return plan;
  }

  // ───────────────────────────────────────────────────────────────────────────
  // TEST A: Main Defect Reproduction
  // ───────────────────────────────────────────────────────────────────────────
  it('Test A: Main Defect Reproduction — 4 files, ENOSPC on file 3, dest1 removed, dest2 added, only files 3 and 4 copied', async () => {
    const srcDir = path.join(rootTemp, 'src_a');
    const dest1 = path.join(rootTemp, 'dest1');
    const dest2 = path.join(rootTemp, 'dest2');
    await fs.mkdir(dest1, { recursive: true });
    await fs.mkdir(dest2, { recursive: true });

    const files = await createTestFiles(srcDir, 4, 10 * 1024); // 4 files of 10 KB each
    const plan = createSimplePlan(files, 1);
    const projectId = 'proj_defect_repro';
    const projectName = 'DefectReproArchive';

    // Step 2 & 3: Run build targeting dest1, simulate ENOSPC during file 3
    let copiedSoFar = 0;
    const capacityMap1 = {
      [dest1]: { totalBytes: 50 * 1024, freeBytes: 50 * 1024, safetyMarginPercent: 0 },
    };

    let caughtErr = null;
    try {
      await executeBuild({
        plan,
        outputPath: path.join(dest1, projectName),
        sourceFolders: [srcDir],
        destinations: [{ id: 'd1', path: dest1 }],
        projectId,
        projectName,
        _destinationCapacityMap: capacityMap1,
        onProgress: (p) => {
          copiedSoFar = p.filesCopied;
        },
        parallelCopies: 1,
        _simulateCopyError: { 'file_3.dat': { code: 'ENOSPC', message: 'No space left on device' } },
      });
    } catch (e) {
      caughtErr = e;
    }

    expect(caughtErr).toBeDefined();

    // Step 5: Confirm persistent checkpoint exists and indicates 2 files completed
    const persistentPath = getPersistentStatePath(projectId);
    expect(persistentPath).toBeDefined();
    const savedCheckpoint = await loadBuildState(persistentPath);
    expect(savedCheckpoint).toBeDefined();
    expect(savedCheckpoint.projectId).toBe(projectId);
    expect(savedCheckpoint.status).toBe('PAUSED');
    expect(savedCheckpoint.copied.length).toBe(2);

    // Step 6: Make dest1 inaccessible (simulate removing removable drive D:)
    await fs.rm(dest1, { recursive: true, force: true });
    expect(await fs.stat(dest1).catch(() => null)).toBeNull();

    // Step 7 & 8: Add dest2 and resume the same execution
    const capacityMap2 = {
      [dest2]: { totalBytes: 100 * 1024 * 1024, freeBytes: 100 * 1024 * 1024, safetyMarginPercent: 5 },
    };

    const resumeResult = await executeBuild({
      plan,
      outputPath: path.join(dest2, projectName),
      sourceFolders: [srcDir],
      destinations: [{ id: 'd2', path: dest2 }],
      projectId,
      projectName,
      continuationStatePath: persistentPath,
      _destinationCapacityMap: capacityMap2,
    });

    if (!resumeResult.success) {
      console.log('Test A failure details:', JSON.stringify(resumeResult, null, 2));
    }
    expect(resumeResult.success).toBe(true);
    expect(resumeResult.status).toBe('complete');
    // Crucial: Only files 3 and 4 were copied in this session!
    expect(resumeResult.sessionFilesCopied).toBe(2);
    expect(resumeResult.filesArchived).toBe(4);

    // Physical verification on dest2:
    const discDir2 = path.join(dest2, `${projectName} - DISC_001`);
    const dest2Files = await fs.readdir(discDir2);
    // Files 1 and 2 must NOT have been written to dest2!
    expect(dest2Files).toContain('file_3.dat');
    expect(dest2Files).toContain('file_4.dat');
    expect(dest2Files).not.toContain('file_1.dat');
    expect(dest2Files).not.toContain('file_2.dat');
  });

  // ───────────────────────────────────────────────────────────────────────────
  // TEST B: App Restart Simulation
  // ───────────────────────────────────────────────────────────────────────────
  it('Test B: App Restart Simulation — checkpoint survives, original destination removed, resume succeeds without duplication', async () => {
    const srcDir = path.join(rootTemp, 'src_b');
    const dest1 = path.join(rootTemp, 'dest_b1');
    const dest2 = path.join(rootTemp, 'dest_b2');
    await fs.mkdir(dest1, { recursive: true });
    await fs.mkdir(dest2, { recursive: true });

    const files = await createTestFiles(srcDir, 4, 5 * 1024);
    const plan = createSimplePlan(files, 1);
    const projectId = 'proj_restart_test';
    const projectName = 'RestartArchive';

    // Phase 1: Copy 2 files to dest1 and pause on ENOSPC
    try {
      await executeBuild({
        plan,
        outputPath: path.join(dest1, projectName),
        sourceFolders: [srcDir],
        destinations: [{ id: 'd1', path: dest1 }],
        projectId,
        projectName,
        parallelCopies: 1,
        _simulateCopyError: { 'file_3.dat': { code: 'ENOSPC', message: 'No space' } },
      });
    } catch {}

    const persistentPath = getPersistentStatePath(projectId);
    const beforeRestart = await loadBuildState(persistentPath);
    expect(beforeRestart.copied.length).toBe(2);

    // Phase 2: Simulate app restart (new process environment, destination D: disconnected)
    await fs.rm(dest1, { recursive: true, force: true });

    // Phase 3: Resume by loading the persistent checkpoint
    const afterRestart = await loadPersistentBuildState(projectId);
    expect(afterRestart).toBeDefined();
    expect(afterRestart.copied.length).toBe(2);

    const resumeResult = await executeBuild({
      plan,
      outputPath: path.join(dest2, projectName),
      sourceFolders: [srcDir],
      destinations: [{ id: 'd2', path: dest2 }],
      projectId,
      projectName,
      continuationStatePath: persistentPath,
    });

    expect(resumeResult.success).toBe(true);
    expect(resumeResult.sessionFilesCopied).toBe(2);
    expect(resumeResult.filesArchived).toBe(4);

    const discDir = path.join(dest2, `${projectName} - DISC_001`);
    const writtenOnDest2 = await fs.readdir(discDir);
    expect(writtenOnDest2).not.toContain('file_1.dat');
    expect(writtenOnDest2).not.toContain('file_2.dat');
    expect(writtenOnDest2).toContain('file_3.dat');
    expect(writtenOnDest2).toContain('file_4.dat');
  });

  // ───────────────────────────────────────────────────────────────────────────
  // TEST C: Missing Checkpoint
  // ───────────────────────────────────────────────────────────────────────────
  it('Test C: Missing Checkpoint — absent checkpoint is not silently resumed; reports non-resumable', async () => {
    const missingState = await loadBuildState(path.join(testBuildStateDir, 'non_existent_proj.json'));
    expect(missingState).toBeNull();

    const missingPersistent = await loadPersistentBuildState('non_existent_proj');
    expect(missingPersistent).toBeNull();
  });

  // ───────────────────────────────────────────────────────────────────────────
  // TEST D: Invalid or Incompatible Checkpoint
  // ───────────────────────────────────────────────────────────────────────────
  it('Test D: Invalid or Incompatible Checkpoint — corrupt JSON quarantined aside, unsupported schema rejected', async () => {
    const corruptPath = path.join(testBuildStateDir, 'corrupt_proj.json');
    await fs.writeFile(corruptPath, '{ "schemaVersion": 4, "buildId": "broken_json", files: [unclosed');

    // Attempting load should quarantine the corrupt file and return null (no crash)
    const loaded = await loadBuildState(corruptPath);
    expect(loaded).toBeNull();

    // Verify quarantine file was created
    const dirEntries = await fs.readdir(testBuildStateDir);
    const quarantine = dirEntries.find((f) => f.startsWith('corrupt_proj.json.corrupt-'));
    expect(quarantine).toBeDefined();

    // Unsupported schema version validation
    const invalidSchema = { schemaVersion: -1, buildId: 'b_1' };
    const check = validateBuildState(invalidSchema);
    expect(check.valid).toBe(false);
  });

  // ───────────────────────────────────────────────────────────────────────────
  // TEST E: Original Destination Available
  // ───────────────────────────────────────────────────────────────────────────
  it('Test E: Original Destination Available — normal resume continues without changing destinations', async () => {
    const srcDir = path.join(rootTemp, 'src_e');
    const dest1 = path.join(rootTemp, 'dest_e1');
    await fs.mkdir(dest1, { recursive: true });

    const files = await createTestFiles(srcDir, 4, 4 * 1024);
    const plan = createSimplePlan(files, 1);
    const projectId = 'proj_orig_dest';
    const projectName = 'NormalResumeArchive';
    const outPath = path.join(dest1, projectName);

    // Run 1: pause after 2 files
    let cancelled = false;
    await executeBuild({
      plan,
      outputPath: outPath,
      sourceFolders: [srcDir],
      destinations: [{ id: 'd1', path: dest1 }],
      projectId,
      projectName,
      parallelCopies: 1,
      shouldStop: () => cancelled,
      waitIfPaused: async () => !cancelled,
      onProgress: (p) => {
        if (p.filesCopied >= 2) cancelled = true;
      },
    });

    // Run 2: dest1 is still available; normal resume
    const res = await executeBuild({
      plan,
      outputPath: outPath,
      sourceFolders: [srcDir],
      destinations: [{ id: 'd1', path: dest1 }],
      projectId,
      projectName,
    });

    expect(res.success).toBe(true);
    expect(res.sessionFilesCopied).toBe(2);
    expect(res.filesArchived).toBe(4);

    const discDir = path.join(dest1, `${projectName} - DISC_001`);
    const allFiles = await fs.readdir(discDir);
    expect(allFiles.length).toBe(4);
  });

  // ───────────────────────────────────────────────────────────────────────────
  // TEST F: Multiple Destinations and Dynamic Redirection
  // ───────────────────────────────────────────────────────────────────────────
  it('Test F: Multiple Destinations and Dynamic Redirection — ledger and mapping preserved under continuation', async () => {
    const srcDir = path.join(rootTemp, 'src_f');
    const d1 = path.join(rootTemp, 'dest_f1');
    const d2 = path.join(rootTemp, 'dest_f2');
    const d3 = path.join(rootTemp, 'dest_f3');
    await fs.mkdir(d1, { recursive: true });
    await fs.mkdir(d2, { recursive: true });
    await fs.mkdir(d3, { recursive: true });

    const files = await createTestFiles(srcDir, 4, 8 * 1024);
    const plan = createSimplePlan(files, 2); // 2 discs of 2 files each
    const projectId = 'proj_multi_dest';
    const projectName = 'MultiDestContinuation';

    // Disc 1 written to d1
    await executeBuild({
      plan,
      outputPath: path.join(d1, projectName),
      sourceFolders: [srcDir],
      destinations: [{ id: 'd1', path: d1 }, { id: 'd2', path: d2 }],
      projectId,
      projectName,
      shouldStop: ({ writtenDiscCount }) => writtenDiscCount >= 1,
    });

    const persistentPath = getPersistentStatePath(projectId);
    const state = await loadBuildState(persistentPath);
    expect(state.copied.length).toBe(2);

    // Disconnect d1, continue on d2 + d3
    await fs.rm(d1, { recursive: true, force: true });

    const res = await executeBuild({
      plan,
      outputPath: path.join(d2, projectName),
      sourceFolders: [srcDir],
      destinations: [{ id: 'd2', path: d2 }, { id: 'd3', path: d3 }],
      projectId,
      projectName,
      continuationStatePath: persistentPath,
    });

    if (!res.success) {
      console.log('Test F failure details:', JSON.stringify(res, null, 2));
    }

    expect(res.success).toBe(true);
    expect(res.sessionFilesCopied).toBe(2);
    expect(res.filesArchived).toBe(4);

    // Disc 2 was written to d2
    const disc2Dir = path.join(d2, `${projectName} - DISC_002`);
    expect(await fs.readdir(disc2Dir)).toEqual(['file_3.dat', 'file_4.dat']);
  });

  // ───────────────────────────────────────────────────────────────────────────
  // TEST G: Incomplete Copy (.part Artifact)
  // ───────────────────────────────────────────────────────────────────────────
  it('Test G: Incomplete Copy — interrupted write with .part artifact is NOT marked completed in ledger', async () => {
    const srcDir = path.join(rootTemp, 'src_g');
    const destDir = path.join(rootTemp, 'dest_g');
    await fs.mkdir(destDir, { recursive: true });

    const files = await createTestFiles(srcDir, 2, 1024);
    const plan = createSimplePlan(files, 1);
    const projectName = 'PartialCopyArchive';
    const discDir = path.join(destDir, `${projectName} - DISC_001`);
    await fs.mkdir(discDir, { recursive: true });

    // File 1 is complete, File 2 has an orphan .part file and size 0
    await fs.copyFile(files[0].path, path.join(discDir, 'file_1.dat'));
    await fs.writeFile(path.join(discDir, 'file_2.dat.part'), 'partial_data');

    const recon = await recoveryEngine.reconcileVolumeState({
      discIndex: 1,
      discPlan: plan.discs[0],
      discDestinationRoot: destDir,
      projectName,
    });

    // File 2 must be pending (NOT verified), and .part cleaned up
    expect(recon.files[generateFileId(files[0])].state).toBe('VERIFIED');
    expect(recon.files[generateFileId(files[1])].state).toBe('PLANNED');
    expect(recon.partialCount).toBe(1);
    expect(await fs.stat(path.join(discDir, 'file_2.dat.part')).catch(() => null)).toBeNull();
  });

  // ───────────────────────────────────────────────────────────────────────────
  // TEST H: Backward Compatibility with Legacy State
  // ───────────────────────────────────────────────────────────────────────────
  it('Test H: Backward Compatibility — legacy checkpoint without schemaVersion is accepted and reconciled', async () => {
    const legacyState = {
      buildId: 'legacy_b_1',
      outputPath: 'D:\\Legacy',
      projectId: 'proj_legacy',
      copied: ['D:\\Legacy\\DISC_001\\file_1.dat'],
      status: 'PAUSED',
      updatedAt: 1000,
    };

    expect(validateBuildState(legacyState).valid).toBe(true);

    const modernState = {
      schemaVersion: 4,
      buildId: 'modern_b_1',
      outputPath: 'H:\\Modern',
      projectId: 'proj_legacy',
      copied: ['D:\\Legacy\\DISC_001\\file_1.dat', 'H:\\Modern\\DISC_001\\file_2.dat'],
      status: 'PAUSED',
      updatedAt: 2000,
    };

    const reconciled = reconcileBuildStates(legacyState, modernState);
    expect(reconciled.buildId).toBe('modern_b_1');
    expect(reconciled.copied.length).toBe(2);
  });

  // ───────────────────────────────────────────────────────────────────────────
  // TEST I: Final Count and Ledger Integrity
  // ───────────────────────────────────────────────────────────────────────────
  it('Test I: Final Count Integrity — cumulative filesArchived equals total planned files, sessionFilesCopied counts only new files', async () => {
    const srcDir = path.join(rootTemp, 'src_i');
    const d1 = path.join(rootTemp, 'dest_i1');
    const d2 = path.join(rootTemp, 'dest_i2');
    await fs.mkdir(d1, { recursive: true });
    await fs.mkdir(d2, { recursive: true });

    const files = await createTestFiles(srcDir, 6, 2048);
    const plan = createSimplePlan(files, 1);
    const projectId = 'proj_count_integrity';
    const projectName = 'CountArchive';

    // Session 1: Copy 3 files to d1
    let cancelled = false;
    await executeBuild({
      plan,
      outputPath: path.join(d1, projectName),
      sourceFolders: [srcDir],
      destinations: [{ id: 'd1', path: d1 }],
      projectId,
      projectName,
      parallelCopies: 1,
      shouldStop: () => cancelled,
      waitIfPaused: async () => !cancelled,
      onProgress: (p) => {
        if (p.filesCopied >= 3) cancelled = true;
      },
    });

    const persistentPath = getPersistentStatePath(projectId);
    // Remove d1
    await fs.rm(d1, { recursive: true, force: true });

    // Session 2: Continue on d2
    const res = await executeBuild({
      plan,
      outputPath: path.join(d2, projectName),
      sourceFolders: [srcDir],
      destinations: [{ id: 'd2', path: d2 }],
      projectId,
      projectName,
      continuationStatePath: persistentPath,
    });

    expect(res.totalFiles).toBe(6);
    expect(res.sessionFilesCopied).toBe(3);
    expect(res.filesArchived).toBe(6);
    expect(res.filesCopied).toBe(3);
  });

  // ───────────────────────────────────────────────────────────────────────────
  // TEST J: Persistence Concurrency and Monotonicity
  // ───────────────────────────────────────────────────────────────────────────
  it('Test J: Persistence Concurrency — chained atomic writes never corrupt the state file or regress timestamps', async () => {
    const targetFile = path.join(testBuildStateDir, 'concurrency_test.json');
    const iterations = 10;
    const writes = [];

    for (let i = 1; i <= iterations; i++) {
      const state = serializeBuildState({
        buildId: `build_c_${i}`,
        outputPath: `C:\\Test\\Dest_${i}`,
        projectId: 'proj_conc',
        plan: { discs: [] },
        copied: Array.from({ length: i }, (_, idx) => `file_${idx}.dat`),
        status: i === iterations ? 'COMPLETED' : 'RUNNING',
        updatedAt: 1000 + i,
      });
      writes.push(persistBuildState({ statePath: targetFile, content: JSON.stringify(state) }));
    }

    await Promise.all(writes);

    const finalState = await loadBuildState(targetFile);
    expect(finalState).toBeDefined();
    expect(finalState.schemaVersion).toBe(4);
    expect(finalState.buildId).toBe(`build_c_${iterations}`);
    expect(finalState.status).toBe('COMPLETED');
    expect(finalState.copied.length).toBe(iterations);
  });
});
