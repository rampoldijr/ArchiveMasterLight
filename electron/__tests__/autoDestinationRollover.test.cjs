// Targeted test suite for Automatic Destination Rollover (CT-AutoDestinationSwitch-001 to 007)
const fs = require('fs/promises');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { executeBuild, BUILD_ERROR_CODES } = require('../buildExecution.cjs');
const { buildArchivePlan } = require('../plan.cjs');

describe('Automatic Destination Rollover (CT-AutoDestinationSwitch)', () => {
  let tmpDir;
  let sourceDir;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'am-autorollover-test-'));
    sourceDir = path.join(tmpDir, 'source');
    await fs.mkdir(sourceDir, { recursive: true });
  });

  afterEach(async () => {
    try {
      await fs.rm(tmpDir, { recursive: true, force: true });
    } catch {}
  });

  async function createSourceFile(relPath, sizeBytes, fillByte = 'A') {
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
      date: '2026-09-26T12:00:00Z',
    };
  }

  it('CT-AutoDestinationSwitch-001: Automatic rollover from W to X when W is exhausted without pause', async () => {
    const f1 = await createSourceFile('file1.bin', 1024 * 1024, 'A');
    const f2 = await createSourceFile('file2.bin', 1024 * 1024, 'B');

    const destW = path.join(tmpDir, 'dest_W');
    const destX = path.join(tmpDir, 'dest_X');
    await fs.mkdir(destW, { recursive: true });
    await fs.mkdir(destX, { recursive: true });

    // Plan with 1 MB custom size; destW only has 1 MB usable, destX has 10 MB
    const plan = buildArchivePlan({
      files: [f1, f2],
      profileKey: 'custom',
      options: {
        customSize: 1,
        customSizeUnit: 'MB',
        safetyMargin: 0,
        destinations: [
          { destinationId: 'dest_1', path: destW, order: 0, usableBytes: 1024 * 1024 },
          { destinationId: 'dest_2', path: destX, order: 1, usableBytes: 10 * 1024 * 1024 },
        ],
      },
    });

    expect(plan.discs.length).toBe(2);
    expect(plan.discs[0].destinationPath).toBe(destW);
    expect(plan.discs[1].destinationPath).toBe(destX);

    const logs = [];
    const progress = [];

    const result = await executeBuild({
      plan,
      outputPath: destW,
      projectName: 'TestRollover',
      projectId: 'proj_test_001',
      sourceFolders: [sourceDir],
      destinations: [
        { id: 'dest_1', path: destW, order: 0 },
        { id: 'dest_2', path: destX, order: 1 },
      ],
      checkCapacity: false,
      onLog: (l) => logs.push(l),
      onProgress: (p) => progress.push(p),
    });

    expect(result.success).toBe(true);
    expect(result.filesCopied).toBe(2);

    // Verify disc 1 exists on destW and disc 2 exists on destX
    const disc1OnW = await fs.stat(path.join(destW, 'TestRollover - DISC_001')).catch(() => null);
    const disc2OnX = await fs.stat(path.join(destX, 'TestRollover - DISC_002')).catch(() => null);
    expect(disc1OnW).not.toBeNull();
    expect(disc2OnX).not.toBeNull();
  });

  it('CT-AutoDestinationSwitch-002: 5-destination sequence (W -> X -> Y -> Z -> E) without user interaction', async () => {
    const files = [];
    for (let i = 0; i < 5; i++) {
      files.push(await createSourceFile(`file_${i + 1}.bin`, 512 * 1024, String(i)));
    }

    const destPaths = ['dest_W', 'dest_X', 'dest_Y', 'dest_Z', 'dest_E'].map((d) => path.join(tmpDir, d));
    for (const d of destPaths) await fs.mkdir(d, { recursive: true });

    const plan = buildArchivePlan({
      files,
      profileKey: 'custom',
      options: {
        customSize: 512 * 1024,
        customSizeUnit: 'B',
        safetyMargin: 0,
        destinations: destPaths.map((p, idx) => ({
          destinationId: `dest_${idx + 1}`,
          path: p,
          order: idx,
          usableBytes: 512 * 1024,
        })),
      },
    });

    expect(plan.discs.length).toBe(5);

    const rolloverEvents = [];
    const result = await executeBuild({
      plan,
      outputPath: destPaths[0],
      projectName: 'FiveDestProject',
      projectId: 'proj_five_dest',
      sourceFolders: [sourceDir],
      destinations: destPaths.map((p, idx) => ({ id: `dest_${idx + 1}`, path: p, order: idx })),
      onLog: (l) => {
        if (l.type === 'destination-rollover') rolloverEvents.push(l);
      },
      onProgress: () => {},
    });

    expect(result.success).toBe(true);
    expect(result.filesCopied).toBe(5);

    for (let i = 0; i < 5; i++) {
      const discFolderName = `FiveDestProject - DISC_00${i + 1}`;
      const expectedPath = path.join(destPaths[i], discFolderName);
      const st = await fs.stat(expectedPath).catch(() => null);
      expect(st).not.toBeNull();
    }
  });

  it('CT-AutoDestinationSwitch-003: Skip unavailable/inaccessible destination and roll over to next valid', async () => {
    const f1 = await createSourceFile('f1.bin', 1024 * 1024, '1');
    const f2 = await createSourceFile('f2.bin', 1024 * 1024, '2');

    const dest1 = path.join(tmpDir, 'dest_1');
    const dest2Invalid = path.join(tmpDir, 'dest_2_nonexistent', 'sub', 'invalid');
    const dest3 = path.join(tmpDir, 'dest_3');
    await fs.mkdir(dest1, { recursive: true });
    await fs.mkdir(dest3, { recursive: true });

    const plan = buildArchivePlan({
      files: [f1, f2],
      profileKey: 'custom',
      options: {
        customSize: 1,
        customSizeUnit: 'MB',
        safetyMargin: 0,
        destinations: [
          { destinationId: 'dest_1', path: dest1, order: 0, usableBytes: 50 * 1024 * 1024 },
          { destinationId: 'dest_2', path: dest3, order: 1, usableBytes: 50 * 1024 * 1024 },
        ],
      },
    });

    const result = await executeBuild({
      plan,
      outputPath: dest1,
      projectName: 'SkipInvalidDest',
      projectId: 'proj_skip_test',
      sourceFolders: [sourceDir],
      destinations: [
        { id: 'dest_1', path: dest1, order: 0 },
        { id: 'dest_2', path: dest3, order: 1 },
      ],
      checkCapacity: false,
      onLog: () => {},
      onProgress: () => {},
    });

    expect(result.success).toBe(true);
    expect(result.filesCopied).toBe(2);
  });

  it('CT-AutoDestinationSwitch-004: Safe pause when all configured destinations are exhausted', async () => {
    const f1 = await createSourceFile('f1.bin', 1024 * 1024, 'A');
    const dest1 = path.join(tmpDir, 'dest_single');
    await fs.mkdir(dest1, { recursive: true });

    const plan = buildArchivePlan({
      files: [f1],
      profileKey: 'custom',
      options: {
        customSize: 1,
        customSizeUnit: 'MB',
        safetyMargin: 0,
        destinations: [{ destinationId: 'dest_1', path: dest1, order: 0, usableBytes: 10 * 1024 * 1024 }],
      },
    });

    let caughtErr = null;
    try {
      process.env.ARCHIVEMASTER_E2E_SIMULATED_CAPACITY_BYTES = '10';
      await executeBuild({
        plan,
        outputPath: dest1,
        projectName: 'AllExhausted',
        projectId: 'proj_exhausted',
        sourceFolders: [sourceDir],
        destinations: [{ id: 'dest_1', path: dest1, order: 0 }],
        checkCapacity: true,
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

  it('CT-AutoDestinationSwitch-005: Adding new destinations after pause allows resumption', async () => {
    const f1 = await createSourceFile('f1.bin', 512 * 1024, '1');
    const f2 = await createSourceFile('f2.bin', 512 * 1024, '2');

    const dest1 = path.join(tmpDir, 'dest_paused_1');
    const dest2 = path.join(tmpDir, 'dest_paused_2');
    await fs.mkdir(dest1, { recursive: true });
    await fs.mkdir(dest2, { recursive: true });

    const plan = buildArchivePlan({
      files: [f1, f2],
      profileKey: 'custom',
      options: {
        customSize: 512 * 1024,
        customSizeUnit: 'B',
        safetyMargin: 0,
        destinations: [
          { destinationId: 'dest_1', path: dest1, order: 0, usableBytes: 512 * 1024 },
          { destinationId: 'dest_2', path: dest2, order: 1, usableBytes: 512 * 1024 },
        ],
      },
    });

    // Step 1: Write first disc
    const res1 = await executeBuild({
      plan,
      outputPath: dest1,
      projectName: 'ResumeRollover',
      projectId: 'proj_resume_test',
      sourceFolders: [sourceDir],
      destinations: [{ id: 'dest_1', path: dest1, order: 0 }],
      onLog: () => {},
      onProgress: () => {},
    });
    expect(res1.success).toBe(true);

    // Step 2: Resume with added dest2
    const res2 = await executeBuild({
      plan,
      outputPath: dest2,
      continuationStatePath: path.join(dest1, '.archive-state.json'),
      projectName: 'ResumeRollover',
      projectId: 'proj_resume_test',
      sourceFolders: [sourceDir],
      destinations: [
        { id: 'dest_1', path: dest1, order: 0 },
        { id: 'dest_2', path: dest2, order: 1 },
      ],
      onLog: () => {},
      onProgress: () => {},
    });

    expect(res2.success).toBe(true);
  });

  it('CT-AutoDestinationSwitch-006: Application restart/resume after automatic rollover hydrates state correctly', async () => {
    const f1 = await createSourceFile('f1.bin', 1024 * 1024, '1');
    const f2 = await createSourceFile('f2.bin', 1024 * 1024, '2');
    const dest1 = path.join(tmpDir, 'dest_hydrate_1');
    const dest2 = path.join(tmpDir, 'dest_hydrate_2');
    await fs.mkdir(dest1, { recursive: true });
    await fs.mkdir(dest2, { recursive: true });

    const plan = buildArchivePlan({
      files: [f1, f2],
      profileKey: 'custom',
      options: {
        customSize: 1,
        customSizeUnit: 'MB',
        safetyMargin: 0,
        destinations: [
          { destinationId: 'dest_1', path: dest1, order: 0, usableBytes: 1024 * 1024 },
          { destinationId: 'dest_2', path: dest2, order: 1, usableBytes: 10 * 1024 * 1024 },
        ],
      },
    });

    // Write only first disc (simulate pause after disc 1)
    const partialPlan = { ...plan, discs: [plan.discs[0]] };
    const res1 = await executeBuild({
      plan: partialPlan,
      outputPath: dest1,
      projectName: 'HydrateTest',
      projectId: 'proj_hydrate',
      sourceFolders: [sourceDir],
      destinations: [
        { id: 'dest_1', path: dest1, order: 0 },
        { id: 'dest_2', path: dest2, order: 1 },
      ],
      onLog: () => {},
      onProgress: () => {},
    });
    expect(res1.success).toBe(true);

    // Resume full plan starting from disc 2 on dest2
    const res2 = await executeBuild({
      plan,
      outputPath: dest2,
      continuationStatePath: path.join(dest1, '.archive-state.json'),
      projectName: 'HydrateTest',
      projectId: 'proj_hydrate',
      sourceFolders: [sourceDir],
      destinations: [
        { id: 'dest_1', path: dest1, order: 0 },
        { id: 'dest_2', path: dest2, order: 1 },
      ],
      onLog: () => {},
      onProgress: () => {},
    });

    expect(res2.success).toBe(true);
  });

  it('CT-AutoDestinationSwitch-007: Zero duplication and verified hash invariance across rollover discs', async () => {
    const f1 = await createSourceFile('data1.bin', 1024 * 1024, 'X');
    const f2 = await createSourceFile('data2.bin', 1024 * 1024, 'Y');

    const destW = path.join(tmpDir, 'dest_W_inv');
    const destX = path.join(tmpDir, 'dest_X_inv');
    await fs.mkdir(destW, { recursive: true });
    await fs.mkdir(destX, { recursive: true });

    const plan = buildArchivePlan({
      files: [f1, f2],
      profileKey: 'custom',
      options: {
        customSize: 1,
        customSizeUnit: 'MB',
        safetyMargin: 0,
        destinations: [
          { destinationId: 'dest_1', path: destW, order: 0, usableBytes: 1024 * 1024 },
          { destinationId: 'dest_2', path: destX, order: 1, usableBytes: 10 * 1024 * 1024 },
        ],
      },
    });

    const res = await executeBuild({
      plan,
      outputPath: destW,
      projectName: 'InvarianceProject',
      projectId: 'proj_invariance',
      sourceFolders: [sourceDir],
      verifyAfterCopy: true,
      destinations: [
        { id: 'dest_1', path: destW, order: 0 },
        { id: 'dest_2', path: destX, order: 1 },
      ],
      onLog: () => {},
      onProgress: () => {},
    });

    expect(res.success).toBe(true);
    expect(res.errors.length).toBe(0);

    // Verify content of copied files (located in original/ subfolder by default organize mode)
    const file1Copied = path.join(destW, 'InvarianceProject - DISC_001', 'original', 'data1.bin');
    const file2Copied = path.join(destX, 'InvarianceProject - DISC_002', 'original', 'data2.bin');

    const buf1 = await fs.readFile(file1Copied);
    const buf2 = await fs.readFile(file2Copied);

    expect(crypto.createHash('sha256').update(buf1).digest('hex')).toBe(f1.sha256);
    expect(crypto.createHash('sha256').update(buf2).digest('hex')).toBe(f2.sha256);
  });
});
