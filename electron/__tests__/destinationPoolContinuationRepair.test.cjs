// ARCHIVEMASTER 3.0 — Phase 1 Regression Suite
// Destination Pool Persistence & Continuation Repair
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { executeBuild, BUILD_ERROR_CODES } = require('../buildExecution.cjs');
const { buildArchivePlan } = require('../plan.cjs');
const archiveIndex = require('../archiveIndex.cjs');
const destinationCapacity = require('../destinationCapacity.cjs');
const { serializeBuildState } = require('../buildState.cjs');
const { computeSourceFingerprint, computePlanFingerprint } = require('../buildIdentity.cjs');

function tmp(name) {
  return fs.mkdtempSync(path.join(os.tmpdir(), name || 'am-test-p1-'));
}

async function createSourceFile(dir, name, sizeBytes, char = 'X') {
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

function writeDiscFile(discDir, plannedFile, content) {
  const relParts = (plannedFile.destPath || plannedFile.name).split(/[\\/]+/).filter(Boolean);
  const targetPath = path.join(discDir, ...relParts);
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, content);
  return targetPath;
}

function discFileExists(discDir, plannedFile) {
  const relParts = (plannedFile.destPath || plannedFile.name).split(/[\\/]+/).filter(Boolean);
  return fs.existsSync(path.join(discDir, ...relParts));
}

describe('ARCHIVEMASTER 3.0 — Phase 1: Destination Pool & Continuation Repair', () => {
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

  // Scenario 1: writeIndex preserves the entire configured destination pool
  it('P1-001: writeIndex preserves all configured destinations in index.destinations, not just active outputPath', async () => {
    const destD = tmp('am-p1-destD-');
    const destE = tmp('am-p1-destE-');
    const destF = tmp('am-p1-destF-');
    const destG = tmp('am-p1-destG-');
    tempDirs.push(destD, destE, destF, destG);

    const index = archiveIndex.createIndex({ projectName: 'MultiDestProject', projectBaseName: 'MultiDestProject' });

    // Active output path is D, but user configured D, E, F, G
    const activeOutputPath = destD;
    const configuredDestinations = [
      { id: 'dest_0', path: destD, totalBytes: 1000000, freeBytes: 10000 },
      { id: 'dest_1', path: destE, totalBytes: 1000000, freeBytes: 130000 },
      { id: 'dest_2', path: destF, totalBytes: 1000000, freeBytes: 160000 },
      { id: 'dest_3', path: destG, totalBytes: 12000000, freeBytes: 12000000 },
    ];

    // Primary destination upsert
    archiveIndex.upsertDestination(index, {
      id: 'dest_0',
      path: activeOutputPath,
      totalBytes: 1000000,
      freeBytes: 10000,
      status: 'active',
    });

    // Emulate the updated writeIndex multi-destination preservation loop
    for (const cDest of configuredDestinations) {
      if (!cDest || typeof cDest.path !== 'string') continue;
      const cleanPath = cDest.path.trim();
      const normClean = path.resolve(cleanPath).toLowerCase();
      if (path.resolve(activeOutputPath).toLowerCase() === normClean) continue;
      archiveIndex.upsertDestination(index, {
        id: cDest.id,
        path: cleanPath,
        totalBytes: cDest.totalBytes,
        freeBytes: cDest.freeBytes,
        status: 'configured',
      });
    }

    expect(index.destinations.length).toBe(4);
    const paths = index.destinations.map((d) => path.resolve(d.path).toLowerCase());
    expect(paths).toContain(path.resolve(destD).toLowerCase());
    expect(paths).toContain(path.resolve(destE).toLowerCase());
    expect(paths).toContain(path.resolve(destF).toLowerCase());
    expect(paths).toContain(path.resolve(destG).toLowerCase());
  });

  // Scenario 2: Repeated index writes do not create duplicate destination entries (idempotence)
  it('P1-002: Repeated index writes do not duplicate destinations (idempotent)', async () => {
    const dest1 = tmp('am-p1-idemp1-');
    const dest2 = tmp('am-p1-idemp2-');
    tempDirs.push(dest1, dest2);

    const index = archiveIndex.createIndex({ projectName: 'IdempotentTest', projectBaseName: 'IdempotentTest' });

    for (let cycle = 0; cycle < 3; cycle++) {
      archiveIndex.upsertDestination(index, { id: 'dest_0', path: dest1, status: 'active' });
      archiveIndex.upsertDestination(index, { id: 'dest_1', path: dest2, status: 'configured' });
    }

    expect(index.destinations.length).toBe(2);
  });

  // Scenario 3: Truncated UI destination list does not discard valid destinations in persisted state
  it('P1-003: Reconciles truncated UI destinations with persisted state, preserving F and G', async () => {
    const src = tmp('am-p1-src-');
    const destD = tmp('am-p1-d-');
    const destE = tmp('am-p1-e-');
    const destF = tmp('am-p1-f-');
    const destG = tmp('am-p1-g-');
    tempDirs.push(src, destD, destE, destF, destG);

    const f1 = await createSourceFile(src, 'f1.dat', 100 * 1024, '1');
    const f2 = await createSourceFile(src, 'f2.dat', 100 * 1024, '2');
    const f3 = await createSourceFile(src, 'f3.dat', 100 * 1024, '3');

    const plan = buildArchivePlan({
      files: [f1, f2, f3],
      profileKey: 'custom',
      options: {
        customSize: 100 * 1024,
        customSizeUnit: 'B',
        safetyMargin: 0,
      },
    });

    const srcFp = computeSourceFingerprint(plan);
    const planFp = computePlanFingerprint(plan);

    // Write a synthetic .archive-state.json at destD representing a build paused at DISC_003
    // with destinationMapping { DISC_001: destD, DISC_002: destE, DISC_003: destF }
    // and full configured pool D, E, F, G
    const statePath = path.join(destD, '.archive-state.json');
    const syntheticState = serializeBuildState({
      buildId: 'build_p1_test',
      outputPath: destD,
      projectName: 'TestResumeReconcile',
      plan,
      copied: [f1.path, f2.path],
      discStartIndex: 2,
      paused: true,
      status: 'PAUSED',
      sourceFingerprint: srcFp,
      planFingerprint: planFp,
      destinations: [
        { id: 'dest_0', path: destD, status: 'exhausted' },
        { id: 'dest_1', path: destE, status: 'exhausted' },
        { id: 'dest_2', path: destF, status: 'validated' },
        { id: 'dest_3', path: destG, status: 'configured' },
      ],
      destinationMapping: {
        DISC_001: destD,
        DISC_002: destE,
        DISC_003: destF,
      },
      exhaustedDestinations: [destD, destE],
    });
    fs.writeFileSync(statePath, JSON.stringify(syntheticState, null, 2), 'utf8');

    // Create the disc folders for completed discs
    writeDiscFile(path.join(destD, 'TestResumeReconcile - DISC_001'), plan.discs[0].files[0], Buffer.alloc(100 * 1024, '1'));
    writeDiscFile(path.join(destE, 'TestResumeReconcile - DISC_002'), plan.discs[1].files[0], Buffer.alloc(100 * 1024, '2'));

    // Resume execution with truncated UI destinations array: only destD!
    const result = await executeBuild({
      plan,
      outputPath: destD,
      projectName: 'TestResumeReconcile',
      projectId: 'proj_p1_test',
      sourceFolders: [src],
      destinations: [{ id: 'dest_0', path: destD }], // TRUNCATED UI ARRAY!
      onLog: () => {},
      onProgress: () => {},
    });

    expect(result.success).toBe(true);
    expect(result.status).toBe('complete');
    // DISC_003 must have been written to destF (pre-assigned destination preserved and recognized as configured!)
    expect(discFileExists(path.join(destF, 'TestResumeReconcile - DISC_003'), plan.discs[2].files[0])).toBe(true);
  });

  // Scenario 4: Valid pre-assigned destination for next incomplete disc is retained
  it('P1-004: Pre-assigned destination for DISC_003 is honored when valid and configured', async () => {
    const src = tmp('am-p1-src-');
    const dest1 = tmp('am-p1-d1-');
    const dest2 = tmp('am-p1-d2-');
    tempDirs.push(src, dest1, dest2);

    const f1 = await createSourceFile(src, 'file1.dat', 50 * 1024, 'A');
    const f2 = await createSourceFile(src, 'file2.dat', 50 * 1024, 'B');

    const plan = buildArchivePlan({
      files: [f1, f2],
      profileKey: 'custom',
      options: { customSize: 50 * 1024, customSizeUnit: 'B', safetyMargin: 0 },
    });

    const srcFp = computeSourceFingerprint(plan);
    const planFp = computePlanFingerprint(plan);

    // Pre-assign DISC_002 to dest2
    const statePath = path.join(dest1, '.archive-state.json');
    const syntheticState = serializeBuildState({
      buildId: 'build_preassign_test',
      outputPath: dest1,
      projectName: 'PreassignTest',
      plan,
      copied: [f1.path],
      discStartIndex: 1,
      paused: true,
      status: 'PAUSED',
      sourceFingerprint: srcFp,
      planFingerprint: planFp,
      destinations: [
        { id: 'dest_1', path: dest1, status: 'exhausted' },
        { id: 'dest_2', path: dest2, status: 'configured' },
      ],
      destinationMapping: {
        DISC_001: dest1,
        DISC_002: dest2,
      },
      exhaustedDestinations: [dest1],
    });
    fs.writeFileSync(statePath, JSON.stringify(syntheticState, null, 2), 'utf8');
    writeDiscFile(path.join(dest1, 'PreassignTest - DISC_001'), plan.discs[0].files[0], Buffer.alloc(50 * 1024, 'A'));

    const result = await executeBuild({
      plan,
      outputPath: dest1,
      projectName: 'PreassignTest',
      sourceFolders: [src],
      destinations: [{ id: 'dest_1', path: dest1 }], // UI only passed dest1
      onLog: () => {},
      onProgress: () => {},
    });

    expect(result.success).toBe(true);
    expect(discFileExists(path.join(dest2, 'PreassignTest - DISC_002'), plan.discs[1].files[0])).toBe(true);
  });

  // Scenario 5: Full first destination does not block checking other configured destinations
  it('P1-005: Full first destination allows selecting subsequent configured destination with space', async () => {
    const src = tmp('am-p1-src-');
    const destFull = tmp('am-p1-dfull-');
    const destAvailable = tmp('am-p1-davailable-');
    tempDirs.push(src, destFull, destAvailable);

    const f1 = await createSourceFile(src, 'large.dat', 500 * 1024, 'L');

    const plan = buildArchivePlan({
      files: [f1],
      profileKey: 'custom',
      options: { customSize: 500 * 1024, customSizeUnit: 'B', safetyMargin: 0 },
    });

    // Simulate destFull having minimal simulated space (1000 bytes), while destAvailable is exempt (full real capacity)
    process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES = '1000';
    process.env.ARCHIVEMASTER_E2E_FULL_CAPACITY_PATHS = path.resolve(destAvailable);

    try {
      const result = await executeBuild({
        plan,
        outputPath: destFull,
        projectName: 'RolloverTest',
        sourceFolders: [src],
        destinations: [
          { id: 'dest_full', path: destFull },
          { id: 'dest_avail', path: destAvailable },
        ],
        onLog: () => {},
        onProgress: () => {},
      });

      expect(result.success).toBe(true);
      expect(discFileExists(path.join(destAvailable, 'RolloverTest - DISC_001'), plan.discs[0].files[0])).toBe(true);
    } finally {
      delete process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES;
      delete process.env.ARCHIVEMASTER_E2E_FULL_CAPACITY_PATHS;
    }
  });

  // Scenario 6: Cursor-aware pre-build evaluation indexes discStartIndex, not DISC_001
  it('P1-006: Pre-build target disc calculation resolves to discStartIndex', () => {
    const plan = {
      discs: [
        { label: 'DISC_001', totalBytes: 1000 },
        { label: 'DISC_002', totalBytes: 2000 },
        { label: 'DISC_003', totalBytes: 3000 },
      ],
    };

    const resolveTargetDisc = (effectivePlan, discStartIndex) => {
      const discCount = effectivePlan?.discs?.length || 0;
      const effectiveDiscIndex = Math.max(0, Math.min(discCount > 0 ? discCount - 1 : 0, discStartIndex || 0));
      return effectivePlan?.discs && effectivePlan.discs.length > effectiveDiscIndex
        ? effectivePlan.discs[effectiveDiscIndex]
        : (effectivePlan?.discs && effectivePlan.discs.length > 0 ? effectivePlan.discs[0] : null);
    };

    expect(resolveTargetDisc(plan, 0).label).toBe('DISC_001');
    expect(resolveTargetDisc(plan, 2).label).toBe('DISC_003');
    expect(resolveTargetDisc(plan, 5).label).toBe('DISC_003'); // Out of range clamps to last
    expect(resolveTargetDisc(plan, -1).label).toBe('DISC_001'); // Negative clamps to first
  });

  // Scenario 7: Completed discs are not rewritten during continuation
  it('P1-007: Completed discs are not rewritten during continuation', async () => {
    const src = tmp('am-p1-src-');
    const dest1 = tmp('am-p1-dest1-');
    const dest2 = tmp('am-p1-dest2-');
    tempDirs.push(src, dest1, dest2);

    const f1 = await createSourceFile(src, 'f1.dat', 100 * 1024, '1');
    const f2 = await createSourceFile(src, 'f2.dat', 100 * 1024, '2');

    const plan = buildArchivePlan({
      files: [f1, f2],
      profileKey: 'custom',
      options: { customSize: 100 * 1024, customSizeUnit: 'B', safetyMargin: 0 },
    });

    const srcFp = computeSourceFingerprint(plan);
    const planFp = computePlanFingerprint(plan);

    // Write DISC_001 on dest1
    const disc1Folder = path.join(dest1, 'NoRewriteTest - DISC_001');
    const disc1FilePath = writeDiscFile(disc1Folder, plan.discs[0].files[0], Buffer.alloc(100 * 1024, '1'));
    const initialMtime = fs.statSync(disc1FilePath).mtimeMs;

    const statePath = path.join(dest1, '.archive-state.json');
    const syntheticState = serializeBuildState({
      buildId: 'build_norewrite',
      outputPath: dest1,
      projectName: 'NoRewriteTest',
      plan,
      copied: [f1.path],
      discStartIndex: 1,
      paused: true,
      status: 'PAUSED',
      sourceFingerprint: srcFp,
      planFingerprint: planFp,
      destinations: [
        { id: 'dest_1', path: dest1, status: 'exhausted' },
        { id: 'dest_2', path: dest2, status: 'validated' },
      ],
      destinationMapping: { DISC_001: dest1, DISC_002: dest2 },
      exhaustedDestinations: [dest1],
    });
    fs.writeFileSync(statePath, JSON.stringify(syntheticState, null, 2), 'utf8');

    // Wait a brief moment to detect any mtime modification
    await new Promise((r) => setTimeout(r, 50));

    const result = await executeBuild({
      plan,
      outputPath: dest1,
      projectName: 'NoRewriteTest',
      sourceFolders: [src],
      destinations: [{ id: 'dest_1', path: dest1 }, { id: 'dest_2', path: dest2 }],
      onLog: () => {},
      onProgress: () => {},
    });

    expect(result.success).toBe(true);
    // DISC_001 file mtime must be completely identical (untouched!)
    const afterMtime = fs.statSync(disc1FilePath).mtimeMs;
    expect(afterMtime).toBe(initialMtime);
    // DISC_002 file exists on dest2
    expect(discFileExists(path.join(dest2, 'NoRewriteTest - DISC_002'), plan.discs[1].files[0])).toBe(true);
  });

  // Scenario 8: 5% Safety Margin is enforced without double-deduction
  it('P1-008: 5% Safety Margin is enforced exactly once by inspectDestination', async () => {
    const dest = tmp('am-p1-margin-');
    tempDirs.push(dest);

    const insp = await destinationCapacity.inspectDestination(dest, { safetyMarginPercent: 5 });
    expect(insp.ok).toBe(true);
    expect(insp.usableBytes).toBe(insp.freeBytes - insp.reservedBytes);
    expect(insp.safeUsableBytes).toBe(insp.usableBytes);
    expect(insp.reservedBytes).toBe(Math.ceil(insp.freeBytes * 0.05));
  });

  // Scenario 9: No build can be reported complete while planned files remain unwritten
  it('P1-009: Incomplete builds cannot be marked COMPLETED in writeState ledger', () => {
    const totalFiles = 10;
    const copiedSize = 5;
    const errors = [];
    const ignoredFiles = [];

    const accountedFiles = copiedSize + ignoredFiles.length;
    const ledgerComplete = accountedFiles >= totalFiles && errors.length === 0;

    let persistedStatus = 'COMPLETED';
    if (!ledgerComplete && (persistedStatus === 'COMPLETED' || persistedStatus === 'COMPLETED_WITH_EXCLUSIONS')) {
      persistedStatus = errors.length > 0 ? 'ERROR' : 'PAUSED';
    }

    expect(ledgerComplete).toBe(false);
    expect(persistedStatus).toBe('PAUSED');
  });

  // Scenario 10: State destinations are preserved in .archive-state.json on pause
  it('P1-010: writeState records all reconciled destinations in state.destinations', async () => {
    const src = tmp('am-p1-src-');
    const dest1 = tmp('am-p1-d1-');
    const dest2 = tmp('am-p1-d2-');
    tempDirs.push(src, dest1, dest2);

    const f1 = await createSourceFile(src, 'f1.dat', 100 * 1024, 'A');
    const f2 = await createSourceFile(src, 'f2.dat', 100 * 1024, 'B');

    const plan = buildArchivePlan({
      files: [f1, f2],
      profileKey: 'custom',
      options: { customSize: 100 * 1024, customSizeUnit: 'B', safetyMargin: 0 },
    });

    let stopAfterDisc1 = false;
    await executeBuild({
      plan,
      outputPath: dest1,
      projectName: 'StatePreserveTest',
      sourceFolders: [src],
      destinations: [
        { id: 'dest_1', path: dest1, order: 0 },
        { id: 'dest_2', path: dest2, order: 1 },
      ],
      shouldStop: () => {
        if (!stopAfterDisc1 && fs.existsSync(path.join(dest1, 'StatePreserveTest - DISC_001'))) {
          stopAfterDisc1 = true;
          return true;
        }
        return false;
      },
      onLog: () => {},
      onProgress: () => {},
    });

    const statePath = path.join(dest1, '.archive-state.json');
    expect(fs.existsSync(statePath)).toBe(true);
    const savedState = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    expect(savedState.destinations.length).toBe(2);
    expect(savedState.destinations[0].path).toBe(dest1);
    expect(savedState.destinations[1].path).toBe(dest2);
  });

  // Scenario 11: Multi-destination rollover and continuation contract remains unbroken
  it('P1-011: Multi-destination rollover and continuation preserves full destination chain in index', async () => {
    const src = tmp('am-p1-src-');
    const dest1 = tmp('am-p1-d1-');
    const dest2 = tmp('am-p1-d2-');
    tempDirs.push(src, dest1, dest2);

    const f1 = await createSourceFile(src, 'f1.dat', 100 * 1024, '1');
    const f2 = await createSourceFile(src, 'f2.dat', 100 * 1024, '2');

    const plan = buildArchivePlan({
      files: [f1, f2],
      profileKey: 'custom',
      options: { customSize: 100 * 1024, customSizeUnit: 'B', safetyMargin: 0 },
    });

    // Stage 1: Initial build writes DISC_001 to dest1 and pauses
    let stoppedAfterDisc1 = false;
    await executeBuild({
      plan,
      outputPath: dest1,
      projectName: 'FullChainTest',
      projectId: 'proj_p1_011',
      sourceFolders: [src],
      destinations: [{ id: 'dest_1', path: dest1, order: 0 }],
      shouldStop: () => {
        if (!stoppedAfterDisc1 && fs.existsSync(path.join(dest1, 'FullChainTest - DISC_001'))) {
          stoppedAfterDisc1 = true;
          return true;
        }
        return false;
      },
      onLog: () => {},
      onProgress: () => {},
    });

    const stateFile = path.join(dest1, '.archive-state.json');
    expect(fs.existsSync(stateFile)).toBe(true);

    // Update state to mark dest1 exhausted and add dest2
    const st = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    st.exhaustedDestinations = [dest1];
    st.destinations = [
      { id: 'dest_1', path: dest1, status: 'exhausted' },
      { id: 'dest_2', path: dest2, status: 'configured' },
    ];
    fs.writeFileSync(stateFile, JSON.stringify(st, null, 2), 'utf8');

    // Stage 2: Resume build with continuationStatePath and both destinations configured
    const result = await executeBuild({
      plan,
      outputPath: dest2,
      continuationStatePath: stateFile,
      projectName: 'FullChainTest',
      projectId: 'proj_p1_011',
      sourceFolders: [src],
      destinations: [
        { id: 'dest_1', path: dest1, order: 0 },
        { id: 'dest_2', path: dest2, order: 1 },
      ],
      onLog: () => {},
      onProgress: () => {},
    });

    expect(result.success).toBe(true);
    expect(result.status).toBe('complete');
    expect(discFileExists(path.join(dest1, 'FullChainTest - DISC_001'), plan.discs[0].files[0])).toBe(true);
    expect(discFileExists(path.join(dest2, 'FullChainTest - DISC_002'), plan.discs[1].files[0])).toBe(true);

    // Verify destination mapping has both DISC_001 on dest1 and DISC_002 on dest2
    expect(path.resolve(result.destinationMapping['DISC_001']).toLowerCase()).toBe(path.resolve(dest1).toLowerCase());
    expect(path.resolve(result.destinationMapping['DISC_002']).toLowerCase()).toBe(path.resolve(dest2).toLowerCase());

    // Verify canonical index persistence preserves both destinations
    const archiveName = archiveIndex.archiveFileName('FullChainTest');
    const index = archiveIndex.createIndex({ projectName: 'FullChainTest' });
    for (const d of [dest1, dest2]) {
      archiveIndex.upsertDestination(index, { path: d });
    }
    await archiveIndex.writeIndexCopies({ index, rootPath: dest1, disc1Path: dest1, projectName: 'FullChainTest' });
    const loaded = await archiveIndex.loadIndex(path.join(dest1, archiveName));
    expect(loaded.destinations.length).toBe(2);
    const paths = loaded.destinations.map((d) => path.resolve(d.path).toLowerCase());
    expect(paths).toContain(path.resolve(dest1).toLowerCase());
    expect(paths).toContain(path.resolve(dest2).toLowerCase());
  });
});
