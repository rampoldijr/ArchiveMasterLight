const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { executeBuild, BUILD_ERROR_CODES } = require('../buildExecution.cjs');
const { buildArchivePlan } = require('../plan.cjs');
const { inspectDestinationCapacity, analyzeDestinations } = require('../capacityAnalysis.cjs');
const { validatePreBuild } = require('../preBuildValidation.cjs');
const { inspectDestinationRegistration } = require('../destinationManager.cjs');

function tmp(name) {
  return fs.mkdtempSync(path.join(os.tmpdir(), name || 'am-test-definitive-'));
}

async function createSourceFile(dir, name, sizeBytes, char = 'A') {
  const filePath = path.join(dir, name);
  const buf = Buffer.alloc(sizeBytes, char);
  fs.writeFileSync(filePath, buf);
  const hash = crypto.createHash('sha256').update(buf).digest('hex');
  return {
    path: filePath,
    name,
    extension: path.extname(name).slice(1),
    sizeBytes,
    sha256: hash,
    modifiedAt: new Date().toISOString(),
    thumbnailBytes: 0,
  };
}

describe('ArchiveMaster — Definitive Build Flow, Capacity, Rollover & Exhaustion Suite', () => {
  let tempDirs = [];

  afterEach(() => {
    delete process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES;
    delete process.env.ARCHIVEMASTER_E2E_FULL_CAPACITY_PATHS;
    for (const d of tempDirs) {
      try {
        fs.rmSync(d, { recursive: true, force: true });
      } catch {}
    }
    tempDirs = [];
  });

  // CAP-001: Project larger than current destination but next DISC fits -> BUILD STARTS
  it('CAP-001: Project larger than current destination but next DISC fits -> Build starts and runs', async () => {
    const src = tmp('am-cap001-src-');
    const destW = tmp('am-cap001-w-');
    tempDirs.push(src, destW);

    // Project is 3 discs x 500 KB = 1.5 MB total.
    const f1 = await createSourceFile(src, 'f1.dat', 500 * 1024, '1');
    const f2 = await createSourceFile(src, 'f2.dat', 500 * 1024, '2');
    const f3 = await createSourceFile(src, 'f3.dat', 500 * 1024, '3');

    // Destination W has ~900 KB usable (fits Disc 1 of 500 KB, but NOT the entire 1.5 MB project).
    const plan = buildArchivePlan({
      files: [f1, f2, f3],
      profileKey: 'custom',
      options: {
        customSize: 500 * 1024,
        customSizeUnit: 'B',
        safetyMargin: 0,
        destinations: [{ destinationId: 'dest_w', path: destW, order: 0, usableBytes: 900 * 1024 }],
      },
    });

    expect(plan.discs.length).toBe(3);
    expect(plan.distributionFeasible).toBe(false);
    expect(plan.conditions.aggregateStatus).toBe('AGGREGATE_CAPACITY_INSUFFICIENT');

    // Pre-build validation must allow build to proceed because next DISC fits
    const val = await validatePreBuild({
      plan,
      sourceFolders: [src],
      destinations: [{ id: 'dest_w', path: destW, order: 0, usableBytes: 900 * 1024 }],
      projectId: 'proj_cap001',
      safetyMarginPercent: 0,
      customSizeBytes: 500 * 1024,
    });

    expect(val.canProceed).toBe(true);
    expect(val.valid).toBe(true);

    // Stop execution after first disc to verify it starts and writes cleanly
    const result = await executeBuild({
      plan,
      outputPath: destW,
      projectName: 'Cap001Project',
      projectId: 'proj_cap001',
      sourceFolders: [src],
      destinations: [{ id: 'dest_w', path: destW, order: 0 }],
      shouldStop: () => fs.existsSync(path.join(destW, 'Cap001Project - DISC_001')),
      onLog: () => {},
      onProgress: () => {},
    });

    expect(fs.existsSync(path.join(destW, 'Cap001Project - DISC_001'))).toBe(true);
  });

  // CAP-002: Current destination cannot fit next DISC -> checks next destination
  it('CAP-002: Current destination cannot fit next DISC -> checks next destination', async () => {
    const src = tmp('am-cap002-src-');
    const destW = tmp('am-cap002-w-');
    const destX = tmp('am-cap002-x-');
    tempDirs.push(src, destW, destX);

    const f1 = await createSourceFile(src, 'f1.dat', 500 * 1024, '1');

    const plan = buildArchivePlan({
      files: [f1],
      profileKey: 'custom',
      options: {
        customSize: 500 * 1024,
        customSizeUnit: 'B',
        safetyMargin: 0,
        destinations: [
          { destinationId: 'dest_w', path: destW, order: 0, usableBytes: 100 * 1024 }, // Insufficient for 500 KB
          { destinationId: 'dest_x', path: destX, order: 1, usableBytes: 10 * 1024 * 1024 }, // Sufficient
        ],
      },
    });

    const val = await validatePreBuild({
      plan,
      sourceFolders: [src],
      destinations: [
        { id: 'dest_w', path: destW, order: 0 },
        { id: 'dest_x', path: destX, order: 1 },
      ],
      projectId: 'proj_cap002',
      safetyMarginPercent: 0,
    });

    expect(val.canProceed).toBe(true);
  });

  // ROL-001: W insufficient, X sufficient -> W -> X automatically
  it('ROL-001: Automatic rollover from W to X when W capacity is insufficient', async () => {
    const src = tmp('am-rol001-src-');
    const destW = tmp('am-rol001-w-');
    const destX = tmp('am-rol001-x-');
    tempDirs.push(src, destW, destX);

    const f1 = await createSourceFile(src, 'f1.dat', 400 * 1024, '1');
    const f2 = await createSourceFile(src, 'f2.dat', 400 * 1024, '2');

    const plan = {
      planId: 'plan_rol001',
      totalFiles: 2,
      totalBytes: 800 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: destW, totalBytes: 400 * 1024, files: [f1] },
        { id: 'DISC_002', label: 'DISC_002', destinationPath: destW, totalBytes: 400 * 1024, files: [f2] },
      ],
    };

    const logs = [];
    const result = await executeBuild({
      plan,
      outputPath: destW,
      projectName: 'Rollover001',
      projectId: 'proj_rol001',
      sourceFolders: [src],
      destinations: [
        { id: 'dest_w', path: destW, order: 0 },
        { id: 'dest_x', path: destX, order: 1 },
      ],
      checkCapacity: true,
      options: {
        _writtenBytesByDest: {
          [path.resolve(destW).toLowerCase()]: 100 * 1024 * 1024 * 1024, // simulate destW full before disc 2
        },
      },
      onLog: (l) => logs.push(l),
      onProgress: () => {},
    });

    expect(result.status).toBe('complete');
    expect(logs.some((l) => l.type === 'destination-rollover')).toBe(true);
  });

  // ROL-002: W insufficient, X insufficient, Y sufficient -> W -> X -> Y without stopping at X
  it('ROL-002: Automatic rollover through W -> X -> Y without stopping at full destination X', async () => {
    const src = tmp('am-rol002-src-');
    const destW = tmp('am-rol002-w-');
    const destX = tmp('am-rol002-x-');
    const destY = tmp('am-rol002-y-');
    tempDirs.push(src, destW, destX, destY);

    const f1 = await createSourceFile(src, 'f1.dat', 400 * 1024, '1');

    const plan = {
      planId: 'plan_rol002',
      totalFiles: 1,
      totalBytes: 400 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: destW, totalBytes: 400 * 1024, files: [f1] },
      ],
    };

    const logs = [];
    const result = await executeBuild({
      plan,
      outputPath: destW,
      projectName: 'Rollover002',
      projectId: 'proj_rol002',
      sourceFolders: [src],
      destinations: [
        { id: 'dest_w', path: destW, order: 0 },
        { id: 'dest_x', path: destX, order: 1 },
        { id: 'dest_y', path: destY, order: 2 },
      ],
      checkCapacity: true,
      options: {
        _writtenBytesByDest: {
          [path.resolve(destW).toLowerCase()]: 100 * 1024 * 1024 * 1024, // W full
          [path.resolve(destX).toLowerCase()]: 100 * 1024 * 1024 * 1024, // X full
        },
      },
      onLog: (l) => logs.push(l),
      onProgress: () => {},
    });

    expect(result.status).toBe('complete');
    expect(fs.existsSync(path.join(destY, 'Rollover002 - DISC_001'))).toBe(true);
  });

  // ROL-003: W / X / Y / Z / E configured -> automatic traversal through all valid destinations
  it('ROL-003: Seamless traversal through W -> X -> Y -> Z -> E configured destination chain', async () => {
    const src = tmp('am-rol003-src-');
    const destW = tmp('am-rol003-w-');
    const destX = tmp('am-rol003-x-');
    const destY = tmp('am-rol003-y-');
    const destZ = tmp('am-rol003-z-');
    const destE = tmp('am-rol003-e-');
    tempDirs.push(src, destW, destX, destY, destZ, destE);

    const f1 = await createSourceFile(src, 'f1.dat', 300 * 1024, '1');

    const plan = {
      planId: 'plan_rol003',
      totalFiles: 1,
      totalBytes: 300 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: destW, totalBytes: 300 * 1024, files: [f1] },
      ],
    };

    const result = await executeBuild({
      plan,
      outputPath: destW,
      projectName: 'Rollover003',
      projectId: 'proj_rol003',
      sourceFolders: [src],
      destinations: [
        { id: 'dest_w', path: destW, order: 0 },
        { id: 'dest_x', path: destX, order: 1 },
        { id: 'dest_y', path: destY, order: 2 },
        { id: 'dest_z', path: destZ, order: 3 },
        { id: 'dest_e', path: destE, order: 4 },
      ],
      checkCapacity: true,
      options: {
        _writtenBytesByDest: {
          [path.resolve(destW).toLowerCase()]: 100 * 1024 * 1024 * 1024,
          [path.resolve(destX).toLowerCase()]: 100 * 1024 * 1024 * 1024,
          [path.resolve(destY).toLowerCase()]: 100 * 1024 * 1024 * 1024,
          [path.resolve(destZ).toLowerCase()]: 100 * 1024 * 1024 * 1024,
        },
      },
      onLog: () => {},
      onProgress: () => {},
    });

    expect(result.status).toBe('complete');
    expect(fs.existsSync(path.join(destE, 'Rollover003 - DISC_001'))).toBe(true);
  });

  // EX-001 to EX-004: Destination exhaustion, pause, state persistence, modal indicator
  it('EX-001/002/003/004: All destinations full triggers exhaustion pause and persists state', async () => {
    const src = tmp('am-ex001-src-');
    const destW = tmp('am-ex001-w-');
    tempDirs.push(src, destW);

    const f1 = await createSourceFile(src, 'f1.dat', 500 * 1024, '1');
    const f2 = await createSourceFile(src, 'f2.dat', 500 * 1024, '2');

    const plan = {
      planId: 'plan_ex001',
      totalFiles: 2,
      totalBytes: 1000 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: destW, totalBytes: 500 * 1024, files: [f1] },
        { id: 'DISC_002', label: 'DISC_002', destinationPath: destW, totalBytes: 500 * 1024, files: [f2] },
      ],
    };

    let caughtErr = null;
    try {
      await executeBuild({
        plan,
        outputPath: destW,
        projectName: 'ExhaustionTest',
        projectId: 'proj_ex001',
        sourceFolders: [src],
        destinations: [{ id: 'dest_w', path: destW, order: 0 }],
        checkCapacity: true,
        options: {
          _writtenBytesByDest: {
            [path.resolve(destW).toLowerCase()]: 100 * 1024 * 1024 * 1024,
          },
        },
        onLog: () => {},
        onProgress: () => {},
      });
    } catch (e) {
      caughtErr = e;
    }

    expect(caughtErr).not.toBeNull();
    expect(caughtErr.needsNewDestination).toBe(true);

    const stateFile = path.join(destW, '.archive-state.json');
    expect(fs.existsSync(stateFile)).toBe(true);
    const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    expect(state.paused).toBe(true);
    expect(state.discStartIndex).toBe(0);
  });

  // EX-005/007/008/009: Add destination, resume exactly without rewriting completed discs
  it('EX-005/007/008/009: Resume continuation exactly from incomplete disc without rewriting completed disc', async () => {
    const src = tmp('am-ex005-src-');
    const dest1 = tmp('am-ex005-d1-');
    const dest2 = tmp('am-ex005-d2-');
    tempDirs.push(src, dest1, dest2);

    const f1 = await createSourceFile(src, 'f1.dat', 400 * 1024, '1');
    const f2 = await createSourceFile(src, 'f2.dat', 400 * 1024, '2');

    const plan = {
      planId: 'plan_ex005',
      totalFiles: 2,
      totalBytes: 800 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: dest1, totalBytes: 400 * 1024, files: [f1] },
        { id: 'DISC_002', label: 'DISC_002', destinationPath: dest2, totalBytes: 400 * 1024, files: [f2] },
      ],
    };

    // Phase 1: Write Disc 1 on dest1 and pause
    await executeBuild({
      plan,
      outputPath: dest1,
      projectName: 'ResumeExact',
      projectId: 'proj_ex005',
      sourceFolders: [src],
      destinations: [{ id: 'dest_1', path: dest1, order: 0 }],
      shouldStop: () => fs.existsSync(path.join(dest1, 'ResumeExact - DISC_001')),
      onLog: () => {},
      onProgress: () => {},
    });

    const disc1MtimeBefore = fs.statSync(path.join(dest1, 'ResumeExact - DISC_001', 'f1.dat')).mtimeMs;

    // Phase 2: Resume with dest2 added
    const res2 = await executeBuild({
      plan,
      outputPath: dest2,
      continuationStatePath: path.join(dest1, '.archive-state.json'),
      projectName: 'ResumeExact',
      projectId: 'proj_ex005',
      sourceFolders: [src],
      destinations: [
        { id: 'dest_1', path: dest1, order: 0 },
        { id: 'dest_2', path: dest2, order: 1 },
      ],
      onLog: () => {},
      onProgress: () => {},
    });

    expect(res2.success).toBe(true);
    expect(res2.filesCopied).toBe(1); // Only f2 copied

    // Disc 1 must be untouched
    const disc1MtimeAfter = fs.statSync(path.join(dest1, 'ResumeExact - DISC_001', 'f1.dat')).mtimeMs;
    expect(disc1MtimeAfter).toBe(disc1MtimeBefore);
    expect(fs.existsSync(path.join(dest2, 'ResumeExact - DISC_002', 'f2.dat'))).toBe(true);
  });

  // EX-010/011/012/013: State persists across close / restart / reopen
  it('EX-010/011/012/013: Saved project and .archive-state.json preserve full recovery state across simulated restarts', async () => {
    const src = tmp('am-ex010-src-');
    const dest1 = tmp('am-ex010-d1-');
    const dest2 = tmp('am-ex010-d2-');
    tempDirs.push(src, dest1, dest2);

    const f1 = await createSourceFile(src, 'f1.dat', 300 * 1024, '1');
    const f2 = await createSourceFile(src, 'f2.dat', 300 * 1024, '2');

    const plan = {
      planId: 'plan_ex010',
      totalFiles: 2,
      totalBytes: 600 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: dest1, totalBytes: 300 * 1024, files: [f1] },
        { id: 'DISC_002', label: 'DISC_002', destinationPath: dest2, totalBytes: 300 * 1024, files: [f2] },
      ],
    };

    // Run Disc 1 then simulate pause
    await executeBuild({
      plan,
      outputPath: dest1,
      projectName: 'PersistentPause',
      projectId: 'proj_ex010',
      sourceFolders: [src],
      destinations: [{ id: 'dest_1', path: dest1, order: 0 }],
      shouldStop: () => fs.existsSync(path.join(dest1, 'PersistentPause - DISC_001')),
      onLog: () => {},
      onProgress: () => {},
    });

    const stateContent = fs.readFileSync(path.join(dest1, '.archive-state.json'), 'utf8');
    const stateObj = JSON.parse(stateContent);

    expect(stateObj.paused).toBe(true);
    expect(stateObj.discStartIndex).toBe(1);
    expect(stateObj.projectId).toBe('proj_ex010');

    // Simulate reopening project and continuing
    const resumeRes = await executeBuild({
      plan,
      outputPath: dest2,
      continuationStatePath: path.join(dest1, '.archive-state.json'),
      projectName: 'PersistentPause',
      projectId: 'proj_ex010',
      sourceFolders: [src],
      destinations: [
        { id: 'dest_1', path: dest1, order: 0 },
        { id: 'dest_2', path: dest2, order: 1 },
      ],
      onLog: () => {},
      onProgress: () => {},
    });

    expect(resumeRes.success).toBe(true);
  });

  // EX-006: Add multiple destinations inspected and selected
  it('EX-006: Adding multiple destinations allows inspection and correct destination selection', async () => {
    const src = tmp('am-ex006-src-');
    const dest1 = tmp('am-ex006-d1-');
    const dest2 = tmp('am-ex006-d2-');
    const dest3 = tmp('am-ex006-d3-');
    tempDirs.push(src, dest1, dest2, dest3);

    const f1 = await createSourceFile(src, 'f1.dat', 300 * 1024, '1');
    const f2 = await createSourceFile(src, 'f2.dat', 300 * 1024, '2');

    const destinations = [
      { id: 'dest-1', path: dest1, order: 0 },
      { id: 'dest-2', path: dest2, order: 1 },
      { id: 'dest-3', path: dest3, order: 2 },
    ];

    const analyzed = await analyzeDestinations(destinations, { safetyMarginPercent: 5 });
    expect(analyzed.perDestination).toHaveLength(3);
    for (const d of analyzed.perDestination) {
      expect(d.ok).toBe(true);
      expect(d.usableCapacity).toBeGreaterThan(0);
    }
  });

  // EX-014: Cancel project records cancelled state and not paused
  it('EX-014: Cancel project is distinctly recorded as cancelled and not paused', async () => {
    const src = tmp('am-ex014-src-');
    const dest = tmp('am-ex014-dest-');
    tempDirs.push(src, dest);

    const f1 = await createSourceFile(src, 'f1.dat', 100 * 1024, '1');
    const plan = {
      planId: 'plan_ex014',
      totalFiles: 1,
      totalBytes: 100 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: dest, totalBytes: 100 * 1024, files: [f1] },
      ],
    };

    const res = await executeBuild({
      plan,
      outputPath: dest,
      projectName: 'CancelTest',
      projectId: 'proj_ex014',
      sourceFolders: [src],
      destinations: [{ id: 'dest_1', path: dest, order: 0 }],
      shouldStop: () => true, // Immediate stop / cancel
      onLog: () => {},
      onProgress: () => {},
    });

    expect(res.status).toBe('canceled');
    expect(res.success).toBe(false);
  });

  // EX-015: Repeated exhaustion cycles work
  it('EX-015: Repeated exhaustion, pause, add destination, and continuation cycles succeed', async () => {
    const src = tmp('am-ex015-src-');
    const dest1 = tmp('am-ex015-d1-');
    const dest2 = tmp('am-ex015-d2-');
    const dest3 = tmp('am-ex015-d3-');
    tempDirs.push(src, dest1, dest2, dest3);

    const f1 = await createSourceFile(src, 'f1.dat', 300 * 1024, '1');
    const f2 = await createSourceFile(src, 'f2.dat', 300 * 1024, '2');
    const f3 = await createSourceFile(src, 'f3.dat', 300 * 1024, '3');

    const plan = {
      planId: 'plan_ex015',
      totalFiles: 3,
      totalBytes: 900 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: dest1, totalBytes: 300 * 1024, files: [f1] },
        { id: 'DISC_002', label: 'DISC_002', destinationPath: dest2, totalBytes: 300 * 1024, files: [f2] },
        { id: 'DISC_003', label: 'DISC_003', destinationPath: dest3, totalBytes: 300 * 1024, files: [f3] },
      ],
    };

    // Cycle 1: Write Disc 1, pause
    await executeBuild({
      plan,
      outputPath: dest1,
      projectName: 'RepeatedExhaustion',
      projectId: 'proj_ex015',
      sourceFolders: [src],
      destinations: [{ id: 'dest_1', path: dest1, order: 0 }],
      shouldStop: () => fs.existsSync(path.join(dest1, 'RepeatedExhaustion - DISC_001')),
      onLog: () => {},
      onProgress: () => {},
    });

    // Cycle 2: Resume with dest2, write Disc 2, pause
    await executeBuild({
      plan,
      outputPath: dest2,
      continuationStatePath: path.join(dest1, '.archive-state.json'),
      projectName: 'RepeatedExhaustion',
      projectId: 'proj_ex015',
      sourceFolders: [src],
      destinations: [
        { id: 'dest_1', path: dest1, order: 0 },
        { id: 'dest_2', path: dest2, order: 1 },
      ],
      shouldStop: () => fs.existsSync(path.join(dest2, 'RepeatedExhaustion - DISC_002')),
      onLog: () => {},
      onProgress: () => {},
    });

    // Cycle 3: Resume with dest3, complete Disc 3
    const finalRes = await executeBuild({
      plan,
      outputPath: dest3,
      continuationStatePath: path.join(dest2, '.archive-state.json'),
      projectName: 'RepeatedExhaustion',
      projectId: 'proj_ex015',
      sourceFolders: [src],
      destinations: [
        { id: 'dest_1', path: dest1, order: 0 },
        { id: 'dest_2', path: dest2, order: 1 },
        { id: 'dest_3', path: dest3, order: 2 },
      ],
      onLog: () => {},
      onProgress: () => {},
    });

    expect(finalRes.success).toBe(true);
    expect(fs.existsSync(path.join(dest1, 'RepeatedExhaustion - DISC_001'))).toBe(true);
    expect(fs.existsSync(path.join(dest2, 'RepeatedExhaustion - DISC_002'))).toBe(true);
    expect(fs.existsSync(path.join(dest3, 'RepeatedExhaustion - DISC_003'))).toBe(true);
  });

  // EX-016: Final project completion is complete and verified
  it('EX-016: Final project completion successfully finalizes all discs and verifies outputs', async () => {
    const src = tmp('am-ex016-src-');
    const dest = tmp('am-ex016-dest-');
    tempDirs.push(src, dest);

    const f1 = await createSourceFile(src, 'f1.dat', 100 * 1024, 'A');
    const f2 = await createSourceFile(src, 'f2.dat', 100 * 1024, 'B');

    const plan = {
      planId: 'plan_ex016',
      totalFiles: 2,
      totalBytes: 200 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: dest, totalBytes: 100 * 1024, files: [f1] },
        { id: 'DISC_002', label: 'DISC_002', destinationPath: dest, totalBytes: 100 * 1024, files: [f2] },
      ],
    };

    const res = await executeBuild({
      plan,
      outputPath: dest,
      projectName: 'FinalProject',
      projectId: 'proj_ex016',
      sourceFolders: [src],
      destinations: [{ id: 'dest_1', path: dest, order: 0 }],
      verifyAfterCopy: true,
      onLog: () => {},
      onProgress: () => {},
    });

    expect(res.success).toBe(true);
    expect(res.status).toBe('complete');
    expect(res.filesCopied).toBe(2);
    expect(res.errors).toHaveLength(0);
  });

  // ==========================================
  // LF MATRIX — LARGE FILE INTERVENTION SUITE
  // ==========================================

  // LF-001: File larger than current destination is identified
  it('LF-001: File larger than current destination usable capacity is identified', async () => {
    const src = tmp('am-lf001-src-');
    const destW = tmp('am-lf001-w-');
    tempDirs.push(src, destW);

    const f1 = await createSourceFile(src, 'large_movie.mkv', 1200 * 1024, 'M');

    const plan = {
      planId: 'plan_lf001',
      totalFiles: 1,
      totalBytes: 1200 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: destW, totalBytes: 1200 * 1024, files: [f1] },
      ],
    };

    let caughtErr = null;
    try {
      await executeBuild({
        plan,
        outputPath: destW,
        projectName: 'LF001Project',
        projectId: 'proj_lf001',
        sourceFolders: [src],
        destinations: [{ id: 'dest_w', path: destW, order: 0 }],
        checkCapacity: true,
        options: {
          _writtenBytesByDest: {
            [path.resolve(destW).toLowerCase()]: 100 * 1024 * 1024 * 1024, // simulate destination full
          },
        },
        onLog: () => {},
        onProgress: () => {},
      });
    } catch (err) {
      caughtErr = err;
    }

    expect(caughtErr).toBeDefined();
    expect(caughtErr.largeFile || caughtErr.needsNewDestination).toBeTruthy();
  });

  // LF-002: Large file fits another configured destination -> automatic routing
  it('LF-002: Large file that exceeds W but fits X is routed automatically to X', async () => {
    const src = tmp('am-lf002-src-');
    const destW = tmp('am-lf002-w-');
    const destX = tmp('am-lf002-x-');
    tempDirs.push(src, destW, destX);

    const f1 = await createSourceFile(src, 'bigfile.dat', 400 * 1024, 'B');

    const plan = {
      planId: 'plan_lf002',
      totalFiles: 1,
      totalBytes: 400 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: destW, totalBytes: 400 * 1024, files: [f1] },
      ],
    };

    const logs = [];
    const res = await executeBuild({
      plan,
      outputPath: destW,
      projectName: 'LF002Project',
      projectId: 'proj_lf002',
      sourceFolders: [src],
      destinations: [
        { id: 'dest_w', path: destW, order: 0 },
        { id: 'dest_x', path: destX, order: 1 },
      ],
      checkCapacity: true,
      options: {
        _writtenBytesByDest: {
          [path.resolve(destW).toLowerCase()]: 100 * 1024 * 1024 * 1024, // destW full, destX empty
        },
      },
      onLog: (l) => logs.push(l),
      onProgress: () => {},
    });

    expect(res.status).toBe('complete');
    expect(logs.some((l) => l.type === 'destination-rollover' || l.type === 'file-destination-routed')).toBe(true);
  });

  // LF-003 & LF-006 & LF-007 & LF-008 & LF-009 & LF-015: Ignore File flow with full report
  it('LF-006 to LF-015: User ignores large file -> excluded, final status is completed-with-exclusions, report contains full path', async () => {
    const src = tmp('am-lf006-src-');
    const dest = tmp('am-lf006-dest-');
    tempDirs.push(src, dest);

    process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES = String(30 * 1024 * 1024); // 30 MB simulated capacity (~20 MB usable)

    const fNormal = await createSourceFile(src, 'normal.txt', 100 * 1024, 'N');
    const fTooLarge = await createSourceFile(src, 'giant_video.mkv', 50 * 1024 * 1024, 'G');

    const plan = {
      planId: 'plan_lf006',
      totalFiles: 2,
      totalBytes: (50 * 1024 + 100) * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: dest, totalBytes: 100 * 1024, files: [fNormal] },
        { id: 'DISC_002', label: 'DISC_002', destinationPath: dest, totalBytes: 50 * 1024 * 1024, files: [fTooLarge] },
      ],
    };

    const res = await executeBuild({
      plan,
      outputPath: dest,
      projectName: 'IgnoreTest',
      projectId: 'proj_lf006',
      sourceFolders: [src],
      destinations: [{ id: 'dest_1', path: dest, order: 0 }],
      checkCapacity: true,
      options: {
        onLargeFile: async ({ file }) => {
          if (file.name === 'giant_video.mkv') {
            return 'ignore';
          }
          return 'pause';
        },
      },
      onLog: () => {},
      onProgress: () => {},
    });

    expect(res.status).toBe('completed-with-exclusions');
    expect(res.filesCopied).toBe(1); // normal.txt was copied
    expect(res.filesExcluded).toBe(1); // giant_video.mkv was ignored
    expect(res.unarchivedReport).toHaveLength(1);

    const reportItem = res.unarchivedReport[0];
    expect(reportItem.name).toBe('giant_video.mkv');
    expect(reportItem.sourcePath).toBe(fTooLarge.path);
    expect(reportItem.sizeBytes).toBe(50 * 1024 * 1024);
    expect(reportItem.userDecision).toBe('ignored');
    expect(reportItem.reason).toBe('FILE_TOO_LARGE_FOR_AVAILABLE_DESTINATIONS');
  });

  // ==========================================
  // INT MATRIX — INTEGRATED SCENARIOS SUITE
  // ==========================================

  // INT-001: Project > W -> starts immediately -> rolls over to X
  it('INT-001: Project > W capacity starts immediately and rolls over to X', async () => {
    const src = tmp('am-int001-src-');
    const destW = tmp('am-int001-w-');
    const destX = tmp('am-int001-x-');
    tempDirs.push(src, destW, destX);

    const f1 = await createSourceFile(src, 'disc1.bin', 300 * 1024, '1');
    const f2 = await createSourceFile(src, 'disc2.bin', 300 * 1024, '2');

    const plan = {
      planId: 'plan_int001',
      totalFiles: 2,
      totalBytes: 600 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: destW, totalBytes: 300 * 1024, files: [f1] },
        { id: 'DISC_002', label: 'DISC_002', destinationPath: destW, totalBytes: 300 * 1024, files: [f2] },
      ],
    };

    const res = await executeBuild({
      plan,
      outputPath: destW,
      projectName: 'Int001',
      projectId: 'proj_int001',
      sourceFolders: [src],
      destinations: [
        { id: 'dest_w', path: destW, order: 0 },
        { id: 'dest_x', path: destX, order: 1 },
      ],
      checkCapacity: true,
      options: {
        _writtenBytesByDest: {
          [path.resolve(destW).toLowerCase()]: 100 * 1024 * 1024 * 1024,
        },
      },
      onLog: () => {},
      onProgress: () => {},
    });

    expect(res.status).toBe('complete');
    expect(res.destinationMapping['DISC_002']).toBe(destX);
  });

  // INT-006: Large file ignored -> remaining project continues -> completed with exclusions & full report
  it('INT-006: Multi-disc project with ignored large file completes with exclusions and unarchived report', async () => {
    const src = tmp('am-int006-src-');
    const dest = tmp('am-int006-dest-');
    tempDirs.push(src, dest);

    process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES = String(30 * 1024 * 1024); // 30 MB simulated capacity (~20 MB usable)

    const f1 = await createSourceFile(src, 'doc1.pdf', 100 * 1024, '1');
    const fTooBig = await createSourceFile(src, 'huge_dataset.tar', 50 * 1024 * 1024, 'H');
    const f2 = await createSourceFile(src, 'doc2.pdf', 100 * 1024, '2');

    const plan = {
      planId: 'plan_int006',
      totalFiles: 3,
      totalBytes: (50 * 1024 + 200) * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: dest, totalBytes: 100 * 1024, files: [f1] },
        { id: 'DISC_002', label: 'DISC_002', destinationPath: dest, totalBytes: 50 * 1024 * 1024, files: [fTooBig] },
        { id: 'DISC_003', label: 'DISC_003', destinationPath: dest, totalBytes: 100 * 1024, files: [f2] },
      ],
    };

    const res = await executeBuild({
      plan,
      outputPath: dest,
      projectName: 'Int006Project',
      projectId: 'proj_int006',
      sourceFolders: [src],
      destinations: [{ id: 'dest_1', path: dest, order: 0 }],
      checkCapacity: true,
      options: {
        onLargeFile: async ({ file }) => {
          if (file.name === 'huge_dataset.tar') return 'ignore';
          return 'pause';
        },
      },
      onLog: () => {},
      onProgress: () => {},
    });

    expect(res.status).toBe('completed-with-exclusions');
    expect(res.filesCopied).toBe(2);
    expect(res.filesExcluded).toBe(1);
    expect(res.unarchivedReport).toHaveLength(1);
    expect(res.unarchivedReport[0].sourcePath).toBe(fTooBig.path);
    expect(res.unarchivedReport[0].reason).toBe('FILE_TOO_LARGE_FOR_AVAILABLE_DESTINATIONS');
  });
});
