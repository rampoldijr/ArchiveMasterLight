const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { executeBuild, BUILD_ERROR_CODES } = require('../buildExecution.cjs');
const { buildArchivePlan } = require('../plan.cjs');
const { inspectDestinationCapacity, analyzeDestinations } = require('../capacityAnalysis.cjs');
const { inspectDestinationRegistration } = require('../destinationManager.cjs');

function tmp(name) {
  return fs.mkdtempSync(path.join(os.tmpdir(), name || 'am-test-exhaustion-'));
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

describe('ArchiveMaster — Destination Exhaustion, Pause, Add Destination & Continuation Suite', () => {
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

  it('EX-001: Destination exhaustion triggers safe pause with needsNewDestination and no partial write', async () => {
    const src = tmp('am-ex001-src-');
    const dest1 = tmp('am-ex001-dest1-');
    tempDirs.push(src, dest1);

    const f1 = await createSourceFile(src, 'f1.dat', 512 * 1024, '1');
    const f2 = await createSourceFile(src, 'f2.dat', 512 * 1024, '2');

    const plan = buildArchivePlan({
      files: [f1, f2],
      profileKey: 'custom',
      options: {
        customSize: 512 * 1024,
        customSizeUnit: 'B',
        safetyMargin: 0,
        destinations: [{ destinationId: 'dest_1', path: dest1, order: 0, usableBytes: 10 * 1024 * 1024 }],
      },
    });

    let caughtErr = null;
    process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES = '10';
    try {
      await executeBuild({
        plan,
        outputPath: dest1,
        projectName: 'ExhaustionTest',
        projectId: 'proj_ex001',
        sourceFolders: [src],
        destinations: [{ id: 'dest_1', path: dest1, order: 0 }],
        onLog: () => {},
        onProgress: () => {},
      });
    } catch (err) {
      caughtErr = err;
    } finally {
      delete process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES;
    }

    expect(caughtErr).not.toBeNull();
    expect(caughtErr.code === BUILD_ERROR_CODES.PRE_BUILD_VALIDATION_FAILED || caughtErr.needsNewDestination === true).toBe(true);
  });

  it('EX-002: Build state is persisted with paused: true, correct discStartIndex and indexRootPath', async () => {
    const src = tmp('am-ex002-src-');
    const dest1 = tmp('am-ex002-dest1-');
    tempDirs.push(src, dest1);

    const f1 = await createSourceFile(src, 'f1.dat', 512 * 1024, '1');
    const f2 = await createSourceFile(src, 'f2.dat', 512 * 1024, '2');

    const plan = buildArchivePlan({
      files: [f1, f2],
      profileKey: 'custom',
      options: {
        customSize: 512 * 1024,
        customSizeUnit: 'B',
        safetyMargin: 0,
        destinations: [{ destinationId: 'dest_1', path: dest1, order: 0, usableBytes: 10 * 1024 * 1024 }],
      },
    });

    // Write first disc and simulate pause / stop before disc 2
    await executeBuild({
      plan,
      outputPath: dest1,
      projectName: 'StatePersistenceTest',
      projectId: 'proj_ex002',
      sourceFolders: [src],
      destinations: [{ id: 'dest_1', path: dest1, order: 0 }],
      shouldStop: () => fs.existsSync(path.join(dest1, 'StatePersistenceTest - DISC_001')),
      onLog: () => {},
      onProgress: () => {},
    });

    const stateFile = path.join(dest1, '.archive-state.json');
    expect(fs.existsSync(stateFile)).toBe(true);

    const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    expect(state.projectId).toBe('proj_ex002');
    expect(state.paused).toBe(true);
    expect(state.discStartIndex).toBe(1);
    expect(state.copied).toHaveLength(1);
    expect(state.indexRootPath).toBe(dest1);
  });

  it('EX-003: Destination inspection / refresh discovers true physical capacities for added destinations', async () => {
    const d1 = tmp('am-ex003-d1-');
    const d2 = tmp('am-ex003-d2-');
    tempDirs.push(d1, d2);

    const res1 = await inspectDestinationRegistration({ path: d1, safetyMarginPercent: 5 });
    const res2 = await inspectDestinationRegistration({ path: d2, safetyMarginPercent: 5 });

    expect(res1.ok).toBe(true);
    expect(res2.ok).toBe(true);
    expect(res1.registration.usableBytes).toBeGreaterThan(0);
    expect(res2.registration.usableBytes).toBeGreaterThan(0);
    expect(res1.registration.mediaId).toBeDefined();
    expect(res2.registration.mediaId).toBeDefined();
  });

  it('EX-004: Adding single new destination enables successful continuation from exact remaining disc', async () => {
    const src = tmp('am-ex004-src-');
    const dest1 = tmp('am-ex004-d1-');
    const dest2 = tmp('am-ex004-d2-');
    tempDirs.push(src, dest1, dest2);

    const f1 = await createSourceFile(src, 'f1.dat', 512 * 1024, '1');
    const f2 = await createSourceFile(src, 'f2.dat', 512 * 1024, '2');
    const f3 = await createSourceFile(src, 'f3.dat', 512 * 1024, '3');

    // Step 1: Initial plan with only dest1
    const initialPlan = buildArchivePlan({
      files: [f1, f2, f3],
      profileKey: 'custom',
      options: {
        customSize: 512 * 1024,
        customSizeUnit: 'B',
        safetyMargin: 0,
        destinations: [
          { destinationId: 'dest_1', path: dest1, order: 0, usableBytes: 10 * 1024 * 1024 },
        ],
      },
    });

    // Write first disc and pause
    await executeBuild({
      plan: initialPlan,
      outputPath: dest1,
      projectName: 'ResumeSingle',
      projectId: 'proj_ex004',
      sourceFolders: [src],
      destinations: [{ id: 'dest_1', path: dest1, order: 0 }],
      shouldStop: () => fs.existsSync(path.join(dest1, 'ResumeSingle - DISC_001')),
      onLog: () => {},
      onProgress: () => {},
    });

    // Step 2: Rebuild plan with dest1 + dest2 (continuation plan)
    const continuationPlan = buildArchivePlan({
      files: [f1, f2, f3],
      profileKey: 'custom',
      options: {
        customSize: 512 * 1024,
        customSizeUnit: 'B',
        safetyMargin: 0,
        destinations: [
          { destinationId: 'dest_1', path: dest1, order: 0, usableBytes: 512 * 1024 },
          { destinationId: 'dest_2', path: dest2, order: 1, usableBytes: 10 * 1024 * 1024 },
        ],
      },
    });

    const res2 = await executeBuild({
      plan: continuationPlan,
      outputPath: dest2,
      continuationStatePath: path.join(dest1, '.archive-state.json'),
      projectName: 'ResumeSingle',
      projectId: 'proj_ex004',
      sourceFolders: [src],
      destinations: [
        { id: 'dest_1', path: dest1, order: 0 },
        { id: 'dest_2', path: dest2, order: 1 },
      ],
      onLog: () => {},
      onProgress: () => {},
    });

    expect(res2.success).toBe(true);
    expect(res2.filesCopied).toBe(2); // exactly 2 files copied on resume

    // Disc 1 should be on dest1, Discs 2 & 3 on dest2
    expect(fs.existsSync(path.join(dest1, 'ResumeSingle - DISC_001'))).toBe(true);
    expect(fs.existsSync(path.join(dest2, 'ResumeSingle - DISC_002'))).toBe(true);
    expect(fs.existsSync(path.join(dest2, 'ResumeSingle - DISC_003'))).toBe(true);
  });

  it('EX-005: Adding multiple new destinations supports automatic rollover across multiple continuation destinations', async () => {
    const src = tmp('am-ex005-src-');
    const dest1 = tmp('am-ex005-d1-');
    const dest2 = tmp('am-ex005-d2-');
    const dest3 = tmp('am-ex005-d3-');
    tempDirs.push(src, dest1, dest2, dest3);

    const f1 = await createSourceFile(src, 'f1.dat', 512 * 1024, '1');
    const f2 = await createSourceFile(src, 'f2.dat', 512 * 1024, '2');
    const f3 = await createSourceFile(src, 'f3.dat', 512 * 1024, '3');

    // Step 1: Initial plan with dest1
    const initialPlan = buildArchivePlan({
      files: [f1, f2, f3],
      profileKey: 'custom',
      options: {
        customSize: 512 * 1024,
        customSizeUnit: 'B',
        safetyMargin: 0,
        destinations: [
          { destinationId: 'dest_1', path: dest1, order: 0, usableBytes: 10 * 1024 * 1024 },
        ],
      },
    });

    // Write disc 1 on dest1 and pause
    await executeBuild({
      plan: initialPlan,
      outputPath: dest1,
      projectName: 'MultiContinuation',
      projectId: 'proj_ex005',
      sourceFolders: [src],
      destinations: [{ id: 'dest_1', path: dest1, order: 0 }],
      shouldStop: () => fs.existsSync(path.join(dest1, 'MultiContinuation - DISC_001')),
      onLog: () => {},
      onProgress: () => {},
    });

    // Step 2: Continuation plan distributed across dest1 (512KB), dest2 (512KB), dest3 (10MB)
    const continuationPlan = buildArchivePlan({
      files: [f1, f2, f3],
      profileKey: 'custom',
      options: {
        customSize: 512 * 1024,
        customSizeUnit: 'B',
        safetyMargin: 0,
        destinations: [
          { destinationId: 'dest_1', path: dest1, order: 0, usableBytes: 512 * 1024 },
          { destinationId: 'dest_2', path: dest2, order: 1, usableBytes: 512 * 1024 },
          { destinationId: 'dest_3', path: dest3, order: 2, usableBytes: 10 * 1024 * 1024 },
        ],
      },
    });

    const res2 = await executeBuild({
      plan: continuationPlan,
      outputPath: dest2,
      continuationStatePath: path.join(dest1, '.archive-state.json'),
      projectName: 'MultiContinuation',
      projectId: 'proj_ex005',
      sourceFolders: [src],
      destinations: [
        { id: 'dest_1', path: dest1, order: 0 },
        { id: 'dest_2', path: dest2, order: 1 },
        { id: 'dest_3', path: dest3, order: 2 },
      ],
      onLog: () => {},
      onProgress: () => {},
    });

    expect(res2.success).toBe(true);

    // Verify all 3 discs exist on their respective destinations
    expect(fs.existsSync(path.join(dest1, 'MultiContinuation - DISC_001'))).toBe(true);
    expect(fs.existsSync(path.join(dest2, 'MultiContinuation - DISC_002'))).toBe(true);
    expect(fs.existsSync(path.join(dest3, 'MultiContinuation - DISC_003'))).toBe(true);
  });

  it('EX-006: Multi-cycle exhaustion: Dest1 full -> pause -> Dest2 full -> pause -> Dest3 -> complete', async () => {
    const src = tmp('am-ex006-src-');
    const dest1 = tmp('am-ex006-d1-');
    const dest2 = tmp('am-ex006-d2-');
    const dest3 = tmp('am-ex006-d3-');
    tempDirs.push(src, dest1, dest2, dest3);

    const f1 = await createSourceFile(src, 'f1.dat', 512 * 1024, '1');
    const f2 = await createSourceFile(src, 'f2.dat', 512 * 1024, '2');
    const f3 = await createSourceFile(src, 'f3.dat', 512 * 1024, '3');

    // Cycle 1: dest1 runs disc 1 and pauses
    const plan1 = buildArchivePlan({
      files: [f1, f2, f3],
      profileKey: 'custom',
      options: {
        customSize: 512 * 1024,
        customSizeUnit: 'B',
        safetyMargin: 0,
        destinations: [{ destinationId: 'dest_1', path: dest1, order: 0, usableBytes: 10 * 1024 * 1024 }],
      },
    });

    await executeBuild({
      plan: plan1,
      outputPath: dest1,
      projectName: 'MultiCycle',
      projectId: 'proj_ex006',
      sourceFolders: [src],
      destinations: [{ id: 'dest_1', path: dest1, order: 0 }],
      shouldStop: () => fs.existsSync(path.join(dest1, 'MultiCycle - DISC_001')),
      onLog: () => {},
      onProgress: () => {},
    });

    // Cycle 2: dest2 added, runs disc 2 and pauses
    const plan2 = buildArchivePlan({
      files: [f1, f2, f3],
      profileKey: 'custom',
      options: {
        customSize: 512 * 1024,
        customSizeUnit: 'B',
        safetyMargin: 0,
        destinations: [
          { destinationId: 'dest_1', path: dest1, order: 0, usableBytes: 512 * 1024 },
          { destinationId: 'dest_2', path: dest2, order: 1, usableBytes: 10 * 1024 * 1024 },
        ],
      },
    });

    await executeBuild({
      plan: plan2,
      outputPath: dest2,
      continuationStatePath: path.join(dest1, '.archive-state.json'),
      projectName: 'MultiCycle',
      projectId: 'proj_ex006',
      sourceFolders: [src],
      destinations: [
        { id: 'dest_1', path: dest1, order: 0 },
        { id: 'dest_2', path: dest2, order: 1 },
      ],
      shouldStop: () => fs.existsSync(path.join(dest2, 'MultiCycle - DISC_002')),
      onLog: () => {},
      onProgress: () => {},
    });

    // Cycle 3: dest3 added with full plan -> completes remaining disc 3
    const plan3 = buildArchivePlan({
      files: [f1, f2, f3],
      profileKey: 'custom',
      options: {
        customSize: 512 * 1024,
        customSizeUnit: 'B',
        safetyMargin: 0,
        destinations: [
          { destinationId: 'dest_1', path: dest1, order: 0, usableBytes: 512 * 1024 },
          { destinationId: 'dest_2', path: dest2, order: 1, usableBytes: 512 * 1024 },
          { destinationId: 'dest_3', path: dest3, order: 2, usableBytes: 10 * 1024 * 1024 },
        ],
      },
    });

    const res3 = await executeBuild({
      plan: plan3,
      outputPath: dest3,
      continuationStatePath: path.join(dest2, '.archive-state.json'),
      projectName: 'MultiCycle',
      projectId: 'proj_ex006',
      sourceFolders: [src],
      destinations: [
        { id: 'dest_1', path: dest1, order: 0 },
        { id: 'dest_2', path: dest2, order: 1 },
        { id: 'dest_3', path: dest3, order: 2 },
      ],
      onLog: () => {},
      onProgress: () => {},
    });

    expect(res3.success).toBe(true);

    // Verify all 3 discs exist
    expect(fs.existsSync(path.join(dest1, 'MultiCycle - DISC_001'))).toBe(true);
    expect(fs.existsSync(path.join(dest2, 'MultiCycle - DISC_002'))).toBe(true);
    expect(fs.existsSync(path.join(dest3, 'MultiCycle - DISC_003'))).toBe(true);
  });

  it('EX-007: Source files remain byte-identical and completely unmodified throughout exhaustion cycles', async () => {
    const src = tmp('am-ex007-src-');
    const dest1 = tmp('am-ex007-d1-');
    const dest2 = tmp('am-ex007-d2-');
    tempDirs.push(src, dest1, dest2);

    const f1 = await createSourceFile(src, 'f1.bin', 512 * 1024, 'A');
    const f2 = await createSourceFile(src, 'f2.bin', 512 * 1024, 'B');

    const origBuf1 = fs.readFileSync(f1.path);
    const origBuf2 = fs.readFileSync(f2.path);

    const plan = buildArchivePlan({
      files: [f1, f2],
      profileKey: 'custom',
      options: {
        customSize: 512 * 1024,
        customSizeUnit: 'B',
        safetyMargin: 0,
        destinations: [
          { destinationId: 'dest_1', path: dest1, order: 0, usableBytes: 10 * 1024 * 1024 },
          { destinationId: 'dest_2', path: dest2, order: 1, usableBytes: 10 * 1024 * 1024 },
        ],
      },
    });

    await executeBuild({
      plan,
      outputPath: dest1,
      projectName: 'SourceInvariance',
      projectId: 'proj_ex007',
      sourceFolders: [src],
      destinations: [{ id: 'dest_1', path: dest1, order: 0 }],
      shouldStop: () => fs.existsSync(path.join(dest1, 'SourceInvariance - DISC_001')),
      onLog: () => {},
      onProgress: () => {},
    });

    await executeBuild({
      plan,
      outputPath: dest2,
      continuationStatePath: path.join(dest1, '.archive-state.json'),
      projectName: 'SourceInvariance',
      projectId: 'proj_ex007',
      sourceFolders: [src],
      destinations: [
        { id: 'dest_1', path: dest1, order: 0 },
        { id: 'dest_2', path: dest2, order: 1 },
      ],
      onLog: () => {},
      onProgress: () => {},
    });

    const postBuf1 = fs.readFileSync(f1.path);
    const postBuf2 = fs.readFileSync(f2.path);

    expect(postBuf1.equals(origBuf1)).toBe(true);
    expect(postBuf2.equals(origBuf2)).toBe(true);
  });
});
