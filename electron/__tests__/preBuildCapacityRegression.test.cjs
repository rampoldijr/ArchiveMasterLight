// Focused regression test suite: Pre-build capacity gate and multi-destination pool routing
// Covers: CAP-REG-001, CAP-REG-002, CAP-REG-003, CAP-REG-004, CAP-REG-005, CAP-REG-006
const fs = require('fs/promises');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const planEngine = require('../plan.cjs');
const { validatePreBuild, CONFLICT_CODES, VALIDATION_SEVERITY } = require('../preBuildValidation.cjs');
const { executeBuild, BUILD_ERROR_CODES } = require('../buildExecution.cjs');

const GB = 1024 ** 3;
const MB = 1024 ** 2;

describe('Pre-Build Capacity Gate & Destination Pool Regression Suite (CAP-REG)', () => {
  let tmpDir;
  let sourceDir;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'am-cap-reg-'));
    sourceDir = path.join(tmpDir, 'source');
    await fs.mkdir(sourceDir, { recursive: true });
    delete process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES;
    delete process.env.ARCHIVEMASTER_E2E_FULL_CAPACITY_PATHS;
  });

  afterEach(async () => {
    delete process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES;
    delete process.env.ARCHIVEMASTER_E2E_FULL_CAPACITY_PATHS;
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  async function createSourceFile(relPath, sizeBytes, fillByte = 'Z') {
    const full = path.join(sourceDir, relPath);
    await fs.mkdir(path.dirname(full), { recursive: true });
    const buf = Buffer.alloc(sizeBytes, fillByte);
    await fs.writeFile(full, buf);
    const hash = crypto.createHash('sha256').update(buf).digest('hex');
    return {
      path: full,
      name: path.basename(relPath),
      sizeBytes,
      sha256: hash,
      date: '2026-09-27T12:00:00Z',
    };
  }

  // CAP-REG-001: Project (~1.56 GB) exceeds W (286 MB). Project must NOT be blocked merely because W cannot hold the whole project.
  it('CAP-REG-001: Project total > single destination free space does not produce BLOCKING conflict', async () => {
    const f1 = await createSourceFile('data1.bin', 100 * 1024);
    const destW = path.join(tmpDir, 'dest_W');
    await fs.mkdir(destW, { recursive: true });

    // Simulate W having only 286 MB free space
    process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES = String(286 * MB);

    // Logical plan has 1.57 GB projected bytes (simulating the DVD-4.7 plan)
    const plan = {
      totalBytes: Math.round(1.57 * GB),
      projectedTotalBytes: Math.round(1.57 * GB),
      distributionFeasible: false,
      conditions: {
        aggregateStatus: 'AGGREGATE_CAPACITY_INSUFFICIENT',
      },
      discs: [{
        id: 'DISC_001',
        label: 'DISC_001',
        destinationPath: destW,
        totalBytes: Math.round(1.57 * GB),
        projectedTotalBytes: Math.round(1.57 * GB),
        files: [{ path: f1.path, name: f1.name, sizeBytes: f1.sizeBytes }],
      }],
    };

    const result = await validatePreBuild({
      plan,
      sourceFolders: [sourceDir],
      destinations: [{ id: 'dest_w', path: destW, order: 0 }],
    });

    // CRITICAL: The build must NOT be blocked
    expect(result.valid).toBe(true);
    expect(result.canProceed).toBe(true);

    const blockingConflicts = result.conflicts.filter((c) => c.severity === 'BLOCKING');
    expect(blockingConflicts.length).toBe(0);

    const capWarning = result.conflicts.find((c) => c.code === CONFLICT_CODES.CAPACITY_INSUFFICIENT);
    expect(capWarning).toBeDefined();
    expect(capWarning?.severity).toBe(VALIDATION_SEVERITY.WARNING);
  });

  // CAP-REG-002: W insufficient, X sufficient. Build starts, next archive work routes to X.
  it('CAP-REG-002: W insufficient, X sufficient -> disc routes to X', async () => {
    const f1 = await createSourceFile('file1.bin', 2 * MB, 'A');
    const destW = path.join(tmpDir, 'dest_W');
    const destX = path.join(tmpDir, 'dest_X');
    await fs.mkdir(destW, { recursive: true });
    await fs.mkdir(destX, { recursive: true });

    const plan = {
      totalBytes: 2 * MB,
      discs: [{ id: 'DISC_001', label: 'DISC_001', totalBytes: 2 * MB, files: [{ path: f1.path, name: f1.name, sizeBytes: f1.sizeBytes }] }]
    };

    const result = await executeBuild({
      plan,
      outputPath: path.join(destW, 'Project'),
      projectName: 'Project',
      sourceFolders: [sourceDir],
      destinations: [
        { id: 'dest_w', path: destW, order: 0 },
        { id: 'dest_x', path: destX, order: 1 },
      ],
      checkCapacity: true,
      options: {
        _writtenBytesByDest: { [path.resolve(destW).toLowerCase()]: 1000000000000 },
      },
    });

    expect(result.success).toBe(true);
    expect(result.destinationMapping.DISC_001.toLowerCase()).toBe(path.resolve(destX).toLowerCase());
    const discFolderX = path.join(destX, 'Project - DISC_001');
    const exists = await fs.stat(discFolderX).then(() => true).catch(() => false);
    expect(exists).toBe(true);
  });

  // CAP-REG-003: W insufficient, X insufficient, Y sufficient -> routes to Y.
  it('CAP-REG-003: W and X insufficient, Y sufficient -> disc routes to Y', async () => {
    const f1 = await createSourceFile('file1.bin', 2 * MB, 'A');
    const destW = path.join(tmpDir, 'dest_W');
    const destX = path.join(tmpDir, 'dest_X');
    const destY = path.join(tmpDir, 'dest_Y');
    await fs.mkdir(destW, { recursive: true });
    await fs.mkdir(destX, { recursive: true });
    await fs.mkdir(destY, { recursive: true });

    const plan = {
      totalBytes: 2 * MB,
      discs: [{ id: 'DISC_001', label: 'DISC_001', totalBytes: 2 * MB, files: [{ path: f1.path, name: f1.name, sizeBytes: f1.sizeBytes }] }]
    };

    const result = await executeBuild({
      plan,
      outputPath: path.join(destW, 'Project'),
      projectName: 'Project',
      sourceFolders: [sourceDir],
      destinations: [
        { id: 'dest_w', path: destW, order: 0 },
        { id: 'dest_x', path: destX, order: 1 },
        { id: 'dest_y', path: destY, order: 2 },
      ],
      checkCapacity: true,
      options: {
        _writtenBytesByDest: {
          [path.resolve(destW).toLowerCase()]: 1000000000000,
          [path.resolve(destX).toLowerCase()]: 1000000000000,
        },
      },
    });

    expect(result.success).toBe(true);
    expect(result.destinationMapping.DISC_001.toLowerCase()).toBe(path.resolve(destY).toLowerCase());
    const discFolderY = path.join(destY, 'Project - DISC_001');
    const exists = await fs.stat(discFolderY).then(() => true).catch(() => false);
    expect(exists).toBe(true);
  });

  // CAP-REG-004: No configured destination can accommodate next work -> Destination Exhaustion
  it('CAP-REG-004: No destination can fit next disc -> pauses safely with DESTINATION_CAPACITY_FAILURE', async () => {
    const f1 = await createSourceFile('file1.bin', 2 * MB, 'A');
    const destW = path.join(tmpDir, 'dest_W');
    await fs.mkdir(destW, { recursive: true });

    process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES = String(500 * 1024);

    const plan = {
      totalBytes: 2 * MB,
      projectedTotalBytes: 2 * MB,
      discs: [{
        id: 'DISC_001',
        label: 'DISC_001',
        totalBytes: 2 * MB,
        projectedTotalBytes: 2 * MB,
        files: [{ path: f1.path, name: f1.name, sizeBytes: f1.sizeBytes }],
      }],
    };

    let progressEvent = null;
    let thrownError = null;

    try {
      await executeBuild({
        plan,
        outputPath: path.join(destW, 'Project'),
        sourceFolders: [sourceDir],
        destinations: [{ id: 'dest_w', path: destW, order: 0 }],
        onProgress: (p) => { progressEvent = p; },
      });
    } catch (err) {
      thrownError = err;
    }

    expect(thrownError).toBeDefined();
    expect(thrownError.needsNewDestination).toBe(true);
    expect(thrownError.code).toBe(BUILD_ERROR_CODES.DESTINATION_CAPACITY_FAILURE);
  });

  // CAP-REG-005: A single file genuinely cannot fit any configured destination -> LARGE_FILE_INTERVENTION (Case B)
  it('CAP-REG-005: Single file exceeding all destinations produces CASE_B BLOCKING conflict', async () => {
    const hugeFile = await createSourceFile('huge.bin', 100 * MB, 'X');
    const destW = path.join(tmpDir, 'dest_W');
    await fs.mkdir(destW, { recursive: true });

    const plan = planEngine.buildArchivePlan({
      files: [hugeFile],
      profileKey: 'custom',
      destinations: [{ id: 'dest_w', path: destW, order: 0, usableBytes: 10 * MB, usableCapacity: 10 * MB }],
      options: {
        customSize: 50,
        customSizeUnit: 'MB',
        safetyMargin: 0,
        destinations: [{ id: 'dest_w', path: destW, order: 0, usableBytes: 10 * MB, usableCapacity: 10 * MB }],
      },
    });

    const result = await validatePreBuild({
      plan,
      sourceFolders: [sourceDir],
      destinations: [{ id: 'dest_w', path: destW, order: 0 }],
    });

    // Genuinely unstoreable single file MUST block (Case B)
    expect(result.valid).toBe(false);
    expect(result.canProceed).toBe(false);
    const caseB = result.conflicts.find((c) => c.code === CONFLICT_CODES.CASE_B_EXCEEDS_DESTINATION_CAPACITY);
    expect(caseB).toBeDefined();
    expect(caseB?.severity).toBe(VALIDATION_SEVERITY.BLOCKING);
  });

  // CAP-REG-006: Continuation: DISC_001 completed, DISC_002 completed, DISC_003 incomplete. DISC_003 -> X
  it('CAP-REG-006: Continuation starts at incomplete disc without rewriting completed discs', async () => {
    const { computeSourceFingerprint, computePlanFingerprint } = require('../buildIdentity.cjs');
    const f1 = await createSourceFile('disc1.bin', 1 * MB, '1');
    const f2 = await createSourceFile('disc2.bin', 1 * MB, '2');
    const f3 = await createSourceFile('disc3.bin', 1 * MB, '3');

    const destW = path.join(tmpDir, 'dest_W');
    const destX = path.join(tmpDir, 'dest_X');
    await fs.mkdir(destW, { recursive: true });
    await fs.mkdir(destX, { recursive: true });

    const projectName = 'Project';
    const disc1Dir = path.join(destW, projectName + ' - DISC_001');
    const disc2Dir = path.join(destW, projectName + ' - DISC_002');
    await fs.mkdir(disc1Dir, { recursive: true });
    await fs.mkdir(disc2Dir, { recursive: true });
    await fs.writeFile(path.join(disc1Dir, 'disc1.bin'), Buffer.alloc(1 * MB, '1'));
    await fs.writeFile(path.join(disc2Dir, 'disc2.bin'), Buffer.alloc(1 * MB, '2'));

    const plan = {
      totalBytes: 3 * MB,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', totalBytes: 1 * MB, files: [{ path: f1.path, name: f1.name, sizeBytes: f1.sizeBytes }] },
        { id: 'DISC_002', label: 'DISC_002', totalBytes: 1 * MB, files: [{ path: f2.path, name: f2.name, sizeBytes: f2.sizeBytes }] },
        { id: 'DISC_003', label: 'DISC_003', totalBytes: 1 * MB, files: [{ path: f3.path, name: f3.name, sizeBytes: f3.sizeBytes }] },
      ]
    };

    const statePathW = path.join(destW, projectName, '.archive-state.json');
    await fs.mkdir(path.join(destW, projectName), { recursive: true });
    const mockState = {
      buildId: 'build_test_123',
      projectId: 'proj_test',
      projectName,
      outputPath: path.join(destW, projectName),
      completed: false,
      discStartIndex: 2, // DISC_001 and DISC_002 completed
      copied: [f1.path, f2.path],
      copiedBytes: 2 * MB,
      filesCopied: 2,
      sourceFingerprint: computeSourceFingerprint(plan),
      planFingerprint: computePlanFingerprint(plan),
      destinationMapping: {
        DISC_001: destW,
        DISC_002: destW,
      },
      plan,
    };
    await fs.writeFile(statePathW, JSON.stringify(mockState), 'utf8');

    const res = await executeBuild({
      plan,
      outputPath: path.join(destX, projectName),
      projectName,
      projectId: 'proj_test',
      sourceFolders: [sourceDir],
      destinations: [
        { id: 'dest_w', path: destW, order: 0 },
        { id: 'dest_x', path: destX, order: 1 },
      ],
      checkCapacity: true,
      continuationStatePath: statePathW,
      options: {
        _writtenBytesByDest: { [path.resolve(destW).toLowerCase()]: 1000000000000 },
      },
    });

    expect(res.success).toBe(true);

    // Verify DISC_003 was written to destX
    const disc3File = path.join(destX, 'Project - DISC_003', 'disc3.bin');
    const exists3 = await fs.stat(disc3File).then(() => true).catch(() => false);
    expect(exists3).toBe(true);

    // Verify completed discs on W were NOT touched/deleted
    const exists1 = await fs.stat(path.join(disc1Dir, 'disc1.bin')).then(() => true).catch(() => false);
    const exists2 = await fs.stat(path.join(disc2Dir, 'disc2.bin')).then(() => true).catch(() => false);
    expect(exists1).toBe(true);
    expect(exists2).toBe(true);
  });
});
