const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { executeBuild, BUILD_ERROR_CODES } = require('../buildExecution.cjs');
const destinationCapacity = require('../destinationCapacity.cjs');
const destinationManager = require('../destinationManager.cjs');

function tmp(name) {
  return fs.mkdtempSync(path.join(os.tmpdir(), name || 'am-test-fex-'));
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

describe('AM-GEMINI-005 — Definitive False Destination Exhaustion Prevention', { timeout: 20000 }, () => {
  let tempDirs = [];
  const originalInspect = destinationCapacity.inspectDestination;

  afterEach(() => {
    destinationCapacity.inspectDestination = originalInspect;
    for (const d of tempDirs) {
      try {
        fs.rmSync(d, { recursive: true, force: true });
      } catch {}
    }
    tempDirs = [];
  });

  // FEX-001: Destination with 996 MB capacity, 452 MB used, 543 MB free writes multiple consecutive 85 MB discs sequentially
  it('FEX-001: Destination with 996 MB capacity, 452 MB used, 543 MB free writes multiple consecutive 85 MB discs sequentially without premature exhaustion', async () => {
    const src = tmp('am-fex001-src-');
    const destX = tmp('am-fex001-x-');
    tempDirs.push(src, destX);

    // Create files for 4 discs
    const filesD1 = [await createSourceFile(src, 'd1_f0.dat', 5 * 1024 * 1024, '1')];
    const filesD2 = [await createSourceFile(src, 'd2_f0.dat', 5 * 1024 * 1024, '2')];
    const filesD3 = [await createSourceFile(src, 'd3_f0.dat', 5 * 1024 * 1024, '3')];
    const filesD4 = [await createSourceFile(src, 'd4_f0.dat', 5 * 1024 * 1024, '4')];

    const plan = {
      planId: 'plan_fex001',
      totalFiles: 4,
      totalBytes: 20 * 1024 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: destX, totalBytes: 5 * 1024 * 1024, files: filesD1 },
        { id: 'DISC_002', label: 'DISC_002', destinationPath: destX, totalBytes: 5 * 1024 * 1024, files: filesD2 },
        { id: 'DISC_003', label: 'DISC_003', destinationPath: destX, totalBytes: 5 * 1024 * 1024, files: filesD3 },
        { id: 'DISC_004', label: 'DISC_004', destinationPath: destX, totalBytes: 5 * 1024 * 1024, files: filesD4 },
      ],
    };

    // Simulate realistic dynamic filesystem capacity for X:
    // Drive X: Total = 996 MB, initial free = 543 MB (452 MB already used by other files)
    const totalBytes = 996 * 1024 * 1024;
    let dynamicFree = 543 * 1024 * 1024;

    destinationCapacity.inspectDestination = async (dirPath, opts = {}) => {
      const norm = path.resolve(dirPath).toLowerCase();
      const normX = path.resolve(destX).toLowerCase();
      if (norm === normX || norm.startsWith(normX + path.sep)) {
        const margin = opts.safetyMarginPercent ?? 5;
        const reserved = Math.ceil(dynamicFree * (margin / 100));
        const usable = Math.max(0, dynamicFree - reserved);
        return {
          ok: true,
          totalBytes,
          freeBytes: dynamicFree,
          reservedBytes: reserved,
          safeUsableBytes: usable,
          usableBytes: usable,
          safetyMarginPercent: margin,
          fsTypeLabel: 'NTFS',
        };
      }
      return originalInspect(dirPath, opts);
    };

    // Track write events to decrement dynamicFree as real files are copied
    const logs = [];
    const result = await executeBuild({
      plan,
      outputPath: destX,
      projectName: 'FexTest001',
      projectId: 'proj_fex001',
      sourceFolders: [src],
      destinations: [{ id: 'dest_x', path: destX, order: 0 }],
      options: {
        checkCapacity: true,
      },
      onLog: (evt) => {
        logs.push(evt);
        if (evt.type === 'disc-completed') {
          // Decrement dynamic free space by the size of the completed disc (~85 MB)
          dynamicFree -= (85 * 1024 * 1024);
        }
      },
      onProgress: () => {},
    });

    expect(result.success).toBe(true);
    expect(result.status).toBe('complete');
    expect(result.filesCopied).toBe(4);

    // Verify all 4 DISCs were physically written on destX sequentially
    expect(fs.existsSync(path.join(destX, 'FexTest001 - DISC_001'))).toBe(true);
    expect(fs.existsSync(path.join(destX, 'FexTest001 - DISC_002'))).toBe(true);
    expect(fs.existsSync(path.join(destX, 'FexTest001 - DISC_003'))).toBe(true);
    expect(fs.existsSync(path.join(destX, 'FexTest001 - DISC_004'))).toBe(true);

    // Confirm that at no point was destX falsely declared exhausted
    const exhaustionLogs = logs.filter((l) => l.type === 'destination-exhausted');
    expect(exhaustionLogs.length).toBe(0);
  });

  // FEX-002: Genuine exhaustion occurs only when next disc cost exceeds safeUsableBytes
  it('FEX-002: Genuine exhaustion occurs only when next disc cost exceeds safeUsableBytes', async () => {
    const src = tmp('am-fex002-src-');
    const destX = tmp('am-fex002-x-');
    tempDirs.push(src, destX);

    const f1 = await createSourceFile(src, 'f1.dat', 50 * 1024 * 1024, '1');
    const f2 = await createSourceFile(src, 'f2.dat', 50 * 1024 * 1024, '2');

    const plan = {
      planId: 'plan_fex002',
      totalFiles: 2,
      totalBytes: 100 * 1024 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: destX, totalBytes: 50 * 1024 * 1024, files: [f1] },
        { id: 'DISC_002', label: 'DISC_002', destinationPath: destX, totalBytes: 50 * 1024 * 1024, files: [f2] },
      ],
    };

    // Free space starts at 80 MB (fits DISC_001 ~55 MB, but after DISC_001 only 25 MB remains, which cannot fit DISC_002 ~55 MB)
    let dynamicFree = 80 * 1024 * 1024;

    destinationCapacity.inspectDestination = async (dirPath, opts = {}) => {
      const norm = path.resolve(dirPath).toLowerCase();
      const normX = path.resolve(destX).toLowerCase();
      if (norm === normX || norm.startsWith(normX + path.sep)) {
        const margin = opts.safetyMarginPercent ?? 5;
        const reserved = Math.ceil(dynamicFree * (margin / 100));
        const usable = Math.max(0, dynamicFree - reserved);
        return {
          ok: true,
          totalBytes: 200 * 1024 * 1024,
          freeBytes: dynamicFree,
          reservedBytes: reserved,
          safeUsableBytes: usable,
          usableBytes: usable,
          safetyMarginPercent: margin,
          fsTypeLabel: 'NTFS',
        };
      }
      return originalInspect(dirPath, opts);
    };

    let caughtError = null;
    try {
      await executeBuild({
        plan,
        outputPath: destX,
        projectName: 'FexTest002',
        projectId: 'proj_fex002',
        sourceFolders: [src],
        destinations: [{ id: 'dest_x', path: destX, order: 0 }],
        options: { checkCapacity: true },
        onLog: (evt) => {
          if (evt.type === 'disc-completed') {
            dynamicFree -= (55 * 1024 * 1024); // 80 - 55 = 25 MB left
          }
        },
        onProgress: () => {},
      });
    } catch (err) {
      caughtError = err;
    }

    expect(caughtError).not.toBeNull();
    expect(caughtError.code).toBe(BUILD_ERROR_CODES.DESTINATION_CAPACITY_FAILURE);
    expect(caughtError.needsNewDestination).toBe(true);
    expect(caughtError.discLabel).toBe('DISC_002');
    expect(caughtError.exhaustedDestinations).toContain(path.resolve(destX));

    // DISC_001 was completed, DISC_002 paused
    expect(fs.existsSync(path.join(destX, 'FexTest002 - DISC_001'))).toBe(true);
  });

  // FEX-003: Multi-destination continuation: W exhausted -> X added -> X writes multiple discs sequentially -> W remains locked
  it('FEX-003: Multi-destination continuation: W exhausted -> X added -> X writes multiple discs sequentially -> W remains locked', async () => {
    const src = tmp('am-fex003-src-');
    const destW = tmp('am-fex003-w-');
    const destX = tmp('am-fex003-x-');
    tempDirs.push(src, destW, destX);

    const f1 = await createSourceFile(src, 'f1.dat', 10 * 1024 * 1024, '1');
    const f2 = await createSourceFile(src, 'f2.dat', 10 * 1024 * 1024, '2');
    const f3 = await createSourceFile(src, 'f3.dat', 10 * 1024 * 1024, '3');

    const plan = {
      planId: 'plan_fex003',
      totalFiles: 3,
      totalBytes: 30 * 1024 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: destW, totalBytes: 10 * 1024 * 1024, files: [f1] },
        { id: 'DISC_002', label: 'DISC_002', destinationPath: destW, totalBytes: 10 * 1024 * 1024, files: [f2] },
        { id: 'DISC_003', label: 'DISC_003', destinationPath: destW, totalBytes: 10 * 1024 * 1024, files: [f3] },
      ],
    };

    // Phase 1: W completes DISC_001
    await executeBuild({
      plan,
      outputPath: destW,
      projectName: 'FexTest003',
      projectId: 'proj_fex003',
      sourceFolders: [src],
      destinations: [{ id: 'dest_w', path: destW, order: 0 }],
      shouldStop: () => fs.existsSync(path.join(destW, 'FexTest003 - DISC_001')),
      onLog: () => {},
      onProgress: () => {},
    });

    const statePathW = path.join(destW, '.archive-state.json');
    expect(fs.existsSync(statePathW)).toBe(true);

    // Simulate W exhaustion before DISC_002
    let errorThrown = null;
    let dynamicFreeW = 100 * 1024; // W has only 100 KB left (cannot fit 10 MB DISC_002)
    let dynamicFreeX = 500 * 1024 * 1024; // X has 500 MB free

    destinationCapacity.inspectDestination = async (dirPath, opts = {}) => {
      const norm = path.resolve(dirPath).toLowerCase();
      const normW = path.resolve(destW).toLowerCase();
      const normX = path.resolve(destX).toLowerCase();
      if (norm === normW || norm.startsWith(normW + path.sep)) {
        return {
          ok: true,
          totalBytes: 100 * 1024 * 1024,
          freeBytes: dynamicFreeW,
          reservedBytes: 0,
          safeUsableBytes: dynamicFreeW,
          usableBytes: dynamicFreeW,
          safetyMarginPercent: 5,
          fsTypeLabel: 'NTFS',
        };
      }
      if (norm === normX || norm.startsWith(normX + path.sep)) {
        const margin = opts.safetyMarginPercent ?? 5;
        const reserved = Math.ceil(dynamicFreeX * (margin / 100));
        const usable = Math.max(0, dynamicFreeX - reserved);
        return {
          ok: true,
          totalBytes: 1000 * 1024 * 1024,
          freeBytes: dynamicFreeX,
          reservedBytes: reserved,
          safeUsableBytes: usable,
          usableBytes: usable,
          safetyMarginPercent: margin,
          fsTypeLabel: 'NTFS',
        };
      }
      return originalInspect(dirPath, opts);
    };

    try {
      await executeBuild({
        plan,
        outputPath: destW,
        projectName: 'FexTest003',
        projectId: 'proj_fex003',
        sourceFolders: [src],
        destinations: [{ id: 'dest_w', path: destW, order: 0 }],
        continuationStatePath: statePathW,
        options: { checkCapacity: true },
        onLog: () => {},
        onProgress: () => {},
      });
    } catch (err) {
      errorThrown = err;
    }

    expect(errorThrown).not.toBeNull();
    expect(errorThrown.code).toBe(BUILD_ERROR_CODES.DESTINATION_CAPACITY_FAILURE);
    expect(errorThrown.needsNewDestination).toBe(true);

    // Phase 3: Add X to destinations -> [W, X]
    // Continuation resumes: DISC_002 and DISC_003 MUST both be written to X sequentially!
    const continuationResult = await executeBuild({
      plan,
      outputPath: destW,
      projectName: 'FexTest003',
      projectId: 'proj_fex003',
      sourceFolders: [src],
      destinations: [
        { id: 'dest_w', path: destW, order: 0, status: 'exhausted' },
        { id: 'dest_x', path: destX, order: 1 },
      ],
      continuationStatePath: statePathW,
      options: { checkCapacity: true },
      onLog: () => {},
      onProgress: () => {},
    });

    expect(continuationResult.success).toBe(true);
    expect(continuationResult.status).toBe('complete');

    // DISC_001 is on W
    expect(fs.existsSync(path.join(destW, 'FexTest003 - DISC_001'))).toBe(true);
    // DISC_002 and DISC_003 are on X
    expect(fs.existsSync(path.join(destX, 'FexTest003 - DISC_002'))).toBe(true);
    expect(fs.existsSync(path.join(destX, 'FexTest003 - DISC_003'))).toBe(true);
    // DISC_002 and DISC_003 were NOT written to W
    expect(fs.existsSync(path.join(destW, 'FexTest003 - DISC_002'))).toBe(false);
    expect(fs.existsSync(path.join(destW, 'FexTest003 - DISC_003'))).toBe(false);
  });

  // FEX-004: Pure physical filesystem test (real fs.statfs, NO mock) writing multiple discs sequentially
  it('FEX-004: Pure physical filesystem test (real fs.statfs, NO mock) writing multiple discs sequentially without double-counting', async () => {
    const src = tmp('am-fex004-src-');
    const dest = tmp('am-fex004-dest-');
    tempDirs.push(src, dest);

    // Create 3 discs with real files (each ~500 KB)
    const f1 = await createSourceFile(src, 'f1.dat', 500 * 1024, 'A');
    const f2 = await createSourceFile(src, 'f2.dat', 500 * 1024, 'B');
    const f3 = await createSourceFile(src, 'f3.dat', 500 * 1024, 'C');

    const plan = {
      planId: 'plan_fex004',
      totalFiles: 3,
      totalBytes: 1500 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: dest, totalBytes: 500 * 1024, files: [f1] },
        { id: 'DISC_002', label: 'DISC_002', destinationPath: dest, totalBytes: 500 * 1024, files: [f2] },
        { id: 'DISC_003', label: 'DISC_003', destinationPath: dest, totalBytes: 500 * 1024, files: [f3] },
      ],
    };

    // Notice: destinationCapacity.inspectDestination is NOT mocked here!
    // It queries the real OS filesystem via fs.statfs.
    const result = await executeBuild({
      plan,
      outputPath: dest,
      projectName: 'FexTest004',
      projectId: 'proj_fex004',
      sourceFolders: [src],
      destinations: [{ id: 'dest_0', path: dest, order: 0 }],
      options: { checkCapacity: true },
      onLog: () => {},
      onProgress: () => {},
    });

    expect(result.success).toBe(true);
    expect(result.status).toBe('complete');
    expect(result.filesCopied).toBe(3);

    // All 3 discs written to dest
    expect(fs.existsSync(path.join(dest, 'FexTest004 - DISC_001', 'f1.dat'))).toBe(true);
    expect(fs.existsSync(path.join(dest, 'FexTest004 - DISC_002', 'f2.dat'))).toBe(true);
    expect(fs.existsSync(path.join(dest, 'FexTest004 - DISC_003', 'f3.dat'))).toBe(true);
  });

  // FEX-005: Case B: Automatic rollover to next active destination when current does not fit, and old destination is never reactivated
  it('FEX-005: Case B: Automatic rollover to next active destination when current does not fit, and old destination is never reactivated', async () => {
    const src = tmp('am-fex005-src-');
    const destW = tmp('am-fex005-w-');
    const destX = tmp('am-fex005-x-');
    tempDirs.push(src, destW, destX);

    const f1 = await createSourceFile(src, 'f1.dat', 10 * 1024 * 1024, '1');
    const f2 = await createSourceFile(src, 'f2.dat', 10 * 1024 * 1024, '2');

    const plan = {
      planId: 'plan_fex005',
      totalFiles: 2,
      totalBytes: 20 * 1024 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: destW, totalBytes: 10 * 1024 * 1024, files: [f1] },
        { id: 'DISC_002', label: 'DISC_002', destinationPath: destW, totalBytes: 10 * 1024 * 1024, files: [f2] },
      ],
    };

    // Both W and X are configured initially: [W, X]
    // W has space for DISC_001 (~12 MB cost, W has ~19 MB safe)
    // X has plenty of space for DISC_002 (~50 MB safe)
    let dynamicFreeW = 20 * 1024 * 1024;
    let dynamicFreeX = 50 * 1024 * 1024;

    destinationCapacity.inspectDestination = async (dirPath, opts = {}) => {
      const norm = path.resolve(dirPath).toLowerCase();
      const normW = path.resolve(destW).toLowerCase();
      const normX = path.resolve(destX).toLowerCase();
      if (norm === normW || norm.startsWith(normW + path.sep)) {
        const margin = opts.safetyMarginPercent ?? 5;
        const reserved = Math.ceil(dynamicFreeW * (margin / 100));
        const usable = Math.max(0, dynamicFreeW - reserved);
        return {
          ok: true,
          totalBytes: 50 * 1024 * 1024,
          freeBytes: dynamicFreeW,
          reservedBytes: reserved,
          safeUsableBytes: usable,
          usableBytes: usable,
          safetyMarginPercent: margin,
          fsTypeLabel: 'NTFS',
        };
      }
      if (norm === normX || norm.startsWith(normX + path.sep)) {
        const margin = opts.safetyMarginPercent ?? 5;
        const reserved = Math.ceil(dynamicFreeX * (margin / 100));
        const usable = Math.max(0, dynamicFreeX - reserved);
        return {
          ok: true,
          totalBytes: 100 * 1024 * 1024,
          freeBytes: dynamicFreeX,
          reservedBytes: reserved,
          safeUsableBytes: usable,
          usableBytes: usable,
          safetyMarginPercent: margin,
          fsTypeLabel: 'NTFS',
        };
      }
      return originalInspect(dirPath, opts);
    };

    const rolloverEvents = [];
    const result = await executeBuild({
      plan,
      outputPath: destW,
      projectName: 'FexTest005',
      projectId: 'proj_fex005',
      sourceFolders: [src],
      destinations: [
        { id: 'dest_w', path: destW, order: 0 },
        { id: 'dest_x', path: destX, order: 1 },
      ],
      options: { checkCapacity: true },
      onLog: (evt) => {
        if (evt.type === 'destination-rollover') rolloverEvents.push(evt);
        if (evt.type === 'disc-completed' && evt.meta?.discLabel === 'DISC_001') {
          dynamicFreeW -= (11 * 1024 * 1024); // W now has only 1 MB left (< 10 MB needed for DISC_002)
        }
      },
      onProgress: () => {},
    });

    expect(result.success).toBe(true);
    expect(result.status).toBe('complete');
    expect(rolloverEvents.length).toBe(1);
    expect(rolloverEvents[0].meta.discLabel).toBe('DISC_002');
    expect(rolloverEvents[0].meta.toDestination).toBe(destX);

    // DISC_001 on W, DISC_002 on X
    expect(fs.existsSync(path.join(destW, 'FexTest005 - DISC_001'))).toBe(true);
    expect(fs.existsSync(path.join(destX, 'FexTest005 - DISC_002'))).toBe(true);
  });
});
