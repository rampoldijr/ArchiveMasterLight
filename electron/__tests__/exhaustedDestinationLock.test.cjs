const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { executeBuild, BUILD_ERROR_CODES } = require('../buildExecution.cjs');
const { buildArchivePlan } = require('../plan.cjs');
const { validatePreBuild } = require('../preBuildValidation.cjs');
const { revalidateDestination } = require('../destinationManager.cjs');
const { serializeBuildState } = require('../buildState.cjs');

function tmp(name) {
  return fs.mkdtempSync(path.join(os.tmpdir(), name || 'am-test-exlock-'));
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

describe('ArchiveMaster — Exhausted Destination Lock & Continuation Cursor (AM-GEMINI-003)', () => {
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

  // EXLOCK-001: Destination W exhausts during build -> W marked EXHAUSTED in runtime state and .archive-state.json
  it('EXLOCK-001: Destination W exhausts during build -> W marked EXHAUSTED in runtime state and .archive-state.json', async () => {
    const src = tmp('am-exlock001-src-');
    const destW = tmp('am-exlock001-w-');
    tempDirs.push(src, destW);

    const f1 = await createSourceFile(src, 'f1.dat', 100 * 1024, '1');
    const f2 = await createSourceFile(src, 'f2.dat', 100 * 1024, '2');

    const plan = {
      planId: 'plan_exlock001',
      totalFiles: 2,
      totalBytes: 200 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: destW, totalBytes: 100 * 1024, files: [f1] },
        { id: 'DISC_002', label: 'DISC_002', destinationPath: destW, totalBytes: 100 * 1024, files: [f2] },
      ],
    };

    // Phase 1: W completes DISC_001
    await executeBuild({
      plan,
      outputPath: destW,
      projectName: 'ExlockTest001',
      projectId: 'proj_exlock001',
      sourceFolders: [src],
      destinations: [{ id: 'dest_w', path: destW, order: 0 }],
      shouldStop: () => fs.existsSync(path.join(destW, 'ExlockTest001 - DISC_001')),
      onLog: () => {},
      onProgress: () => {},
    });

    expect(fs.existsSync(path.join(destW, 'ExlockTest001 - DISC_001'))).toBe(true);

    // Phase 2: Resume where W has exhausted space before DISC_002
    let errorThrown = null;
    try {
      await executeBuild({
        plan,
        outputPath: destW,
        projectName: 'ExlockTest001',
        projectId: 'proj_exlock001',
        sourceFolders: [src],
        destinations: [{ id: 'dest_w', path: destW, order: 0 }],
        continuationStatePath: path.join(destW, '.archive-state.json'),
        checkCapacity: true,
        options: {
          _writtenBytesByDest: {
            [path.resolve(destW).toLowerCase()]: 100 * 1024 * 1024 * 1024, // W full
          },
        },
      });
    } catch (err) {
      errorThrown = err;
    }

    expect(errorThrown).not.toBeNull();
    expect(errorThrown.code).toBe(BUILD_ERROR_CODES.DESTINATION_CAPACITY_FAILURE);
    expect(errorThrown.needsNewDestination).toBe(true);
    expect(errorThrown.exhaustedDestinations).toBeDefined();

    // Verify W is recorded in exhausted destinations
    const normW = destW.trim().replace(/[\\/]+$/, '').toLowerCase();
    const hasW = errorThrown.exhaustedDestinations.some(
      (e) => e.trim().replace(/[\\/]+$/, '').toLowerCase() === normW
    );
    expect(hasW).toBe(true);

    // Verify .archive-state.json contains exhaustedDestinations
    const stateFile = path.join(destW, '.archive-state.json');
    expect(fs.existsSync(stateFile)).toBe(true);
    const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    expect(Array.isArray(state.exhaustedDestinations)).toBe(true);
    expect(
      state.exhaustedDestinations.some((e) => e.trim().replace(/[\\/]+$/, '').toLowerCase() === normW)
    ).toBe(true);
  });

  // EXLOCK-002: Exhausted destination lock: W cannot be re-selected for subsequent discs
  it('EXLOCK-002: Exhausted destination lock: W cannot be re-selected for subsequent discs', async () => {
    const src = tmp('am-exlock002-src-');
    const destW = tmp('am-exlock002-w-');
    const destX = tmp('am-exlock002-x-');
    tempDirs.push(src, destW, destX);

    const f1 = await createSourceFile(src, 'f1.dat', 100 * 1024, '1');

    const plan = {
      planId: 'plan_exlock002',
      totalFiles: 1,
      totalBytes: 100 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: destX, totalBytes: 100 * 1024, files: [f1] },
      ],
    };

    const res = await executeBuild({
      plan,
      outputPath: destX,
      projectName: 'ExlockTest002',
      projectId: 'proj_exlock002',
      sourceFolders: [src],
      destinations: [
        { id: 'dest_w', path: destW, order: 0, status: 'exhausted', usableBytes: 0 },
        { id: 'dest_x', path: destX, order: 1, status: 'validated' },
      ],
      exhaustedDestinations: [destW],
      checkCapacity: false,
    });

    expect(res.status).toBe('complete');
    // W must never have received any disc directory
    const wEntries = fs.readdirSync(destW);
    const wDiscs = wEntries.filter((e) => e.includes('DISC_'));
    expect(wDiscs.length).toBe(0);

    // X must have received the disc
    const xEntries = fs.readdirSync(destX);
    const xDiscs = xEntries.filter((e) => e.includes('DISC_'));
    expect(xDiscs.length).toBe(1);
  });

  // EXLOCK-003: Exhausted destination lock survives capacity refresh
  it('EXLOCK-003: Exhausted destination lock survives capacity refresh: revalidateDestination preserves status: exhausted and usableBytes: 0', async () => {
    const destW = tmp('am-exlock003-w-');
    tempDirs.push(destW);

    const existingDest = {
      id: 'dest_w',
      path: destW,
      order: 0,
      status: 'exhausted',
      usableBytes: 0,
    };

    const res = await revalidateDestination([existingDest], existingDest.id, { safetyMarginPercent: 5 });
    expect(res.ok).toBe(true);
    expect(res.record.status).toBe('exhausted');
    expect(res.record.usableBytes).toBe(0);
  });

  // EXLOCK-004: Continuation with new destination X: next incomplete disc is assigned to X, completed discs on W are untouched
  it('EXLOCK-004: Continuation with new destination X: next incomplete disc is assigned to X, completed discs on W are untouched', async () => {
    const src = tmp('am-exlock004-src-');
    const destW = tmp('am-exlock004-w-');
    const destX = tmp('am-exlock004-x-');
    tempDirs.push(src, destW, destX);

    const f1 = await createSourceFile(src, 'f1.dat', 100 * 1024, '1');
    const f2 = await createSourceFile(src, 'f2.dat', 100 * 1024, '2');

    const plan = {
      planId: 'plan_exlock004',
      totalFiles: 2,
      totalBytes: 200 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: destW, totalBytes: 100 * 1024, files: [f1] },
        { id: 'DISC_002', label: 'DISC_002', destinationPath: destW, totalBytes: 100 * 1024, files: [f2] },
      ],
    };

    // Step 1: Write DISC_001 on W, then stop
    await executeBuild({
      plan,
      outputPath: destW,
      projectName: 'Exlock004',
      projectId: 'proj_exlock004',
      sourceFolders: [src],
      destinations: [{ id: 'dest_w', path: destW, order: 0 }],
      shouldStop: () => fs.existsSync(path.join(destW, 'Exlock004 - DISC_001')),
    });

    const disc1OnW = path.join(destW, 'Exlock004 - DISC_001');
    expect(fs.existsSync(disc1OnW)).toBe(true);
    const f1Copied = path.join(disc1OnW, 'f1.dat');
    expect(fs.existsSync(f1Copied)).toBe(true);
    const hashW1 = crypto.createHash('sha256').update(fs.readFileSync(f1Copied)).digest('hex');
    expect(hashW1).toBe(f1.sha256);

    // Step 2: Continue build on destination X with W marked EXHAUSTED
    const continuationRes = await executeBuild({
      plan,
      outputPath: destX,
      projectName: 'Exlock004',
      projectId: 'proj_exlock004',
      sourceFolders: [src],
      destinations: [
        { id: 'dest_w', path: destW, order: 0, status: 'exhausted', usableBytes: 0 },
        { id: 'dest_x', path: destX, order: 1, status: 'validated' },
      ],
      exhaustedDestinations: [destW],
      continuationStatePath: path.join(destW, '.archive-state.json'),
      checkCapacity: false,
    });

    expect(continuationRes.status).toBe('complete');

    // Verify DISC_002 is on X
    const disc2OnX = path.join(destX, 'Exlock004 - DISC_002');
    expect(fs.existsSync(disc2OnX)).toBe(true);
    const f2Copied = path.join(disc2OnX, 'f2.dat');
    expect(fs.existsSync(f2Copied)).toBe(true);

    // Verify DISC_001 on W was untouched
    const hashW1After = crypto.createHash('sha256').update(fs.readFileSync(f1Copied)).digest('hex');
    expect(hashW1After).toBe(hashW1);

    // Verify DISC_001 was NOT duplicated on X
    expect(fs.existsSync(path.join(destX, 'Exlock004 - DISC_001'))).toBe(false);
  });

  // EXLOCK-005: Multi-destination chain continuation: W exhausts -> X added -> X exhausts -> Y added -> completes across W, X, Y
  it('EXLOCK-005: Multi-destination chain continuation: W exhausts -> X added -> X exhausts -> Y added -> completes across W, X, Y', async () => {
    const src = tmp('am-exlock005-src-');
    const destW = tmp('am-exlock005-w-');
    const destX = tmp('am-exlock005-x-');
    const destY = tmp('am-exlock005-y-');
    tempDirs.push(src, destW, destX, destY);

    const f1 = await createSourceFile(src, 'f1.dat', 100 * 1024, '1');
    const f2 = await createSourceFile(src, 'f2.dat', 100 * 1024, '2');
    const f3 = await createSourceFile(src, 'f3.dat', 100 * 1024, '3');

    const plan = {
      planId: 'plan_exlock005',
      totalFiles: 3,
      totalBytes: 300 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: destW, totalBytes: 100 * 1024, files: [f1] },
        { id: 'DISC_002', label: 'DISC_002', destinationPath: destX, totalBytes: 100 * 1024, files: [f2] },
        { id: 'DISC_003', label: 'DISC_003', destinationPath: destY, totalBytes: 100 * 1024, files: [f3] },
      ],
    };

    // Phase 1: W completes DISC_001
    await executeBuild({
      plan,
      outputPath: destW,
      projectName: 'Exlock005',
      projectId: 'proj_exlock005',
      sourceFolders: [src],
      destinations: [{ id: 'dest_w', path: destW, order: 0 }],
      shouldStop: () => fs.existsSync(path.join(destW, 'Exlock005 - DISC_001')),
    });

    expect(fs.existsSync(path.join(destW, 'Exlock005 - DISC_001'))).toBe(true);

    // Phase 2: Continue on X, complete DISC_002
    await executeBuild({
      plan,
      outputPath: destX,
      projectName: 'Exlock005',
      projectId: 'proj_exlock005',
      sourceFolders: [src],
      destinations: [
        { id: 'dest_w', path: destW, order: 0, status: 'exhausted', usableBytes: 0 },
        { id: 'dest_x', path: destX, order: 1, status: 'validated' },
      ],
      exhaustedDestinations: [destW],
      continuationStatePath: path.join(destW, '.archive-state.json'),
      shouldStop: () => fs.existsSync(path.join(destX, 'Exlock005 - DISC_002')),
      checkCapacity: false,
    });

    expect(fs.existsSync(path.join(destX, 'Exlock005 - DISC_002'))).toBe(true);

    // Phase 3: Continue on Y (W and X both exhausted), complete project
    const res = await executeBuild({
      plan,
      outputPath: destY,
      projectName: 'Exlock005',
      projectId: 'proj_exlock005',
      sourceFolders: [src],
      destinations: [
        { id: 'dest_w', path: destW, order: 0, status: 'exhausted', usableBytes: 0 },
        { id: 'dest_x', path: destX, order: 1, status: 'exhausted', usableBytes: 0 },
        { id: 'dest_y', path: destY, order: 2, status: 'validated' },
      ],
      exhaustedDestinations: [destW, destX],
      continuationStatePath: path.join(destX, '.archive-state.json'),
      checkCapacity: false,
    });

    expect(res.status).toBe('complete');
    expect(fs.existsSync(path.join(destY, 'Exlock005 - DISC_003'))).toBe(true);

    // Verify all 3 discs exist in their respective destinations
    expect(fs.existsSync(path.join(destW, 'Exlock005 - DISC_001', 'f1.dat'))).toBe(true);
    expect(fs.existsSync(path.join(destX, 'Exlock005 - DISC_002', 'f2.dat'))).toBe(true);
    expect(fs.existsSync(path.join(destY, 'Exlock005 - DISC_003', 'f3.dat'))).toBe(true);
  });

  // EXLOCK-006: Pre-build validation: exhausted destinations do not block build with ZERO_USABLE_CAPACITY if active destinations exist
  it('EXLOCK-006: Pre-build validation: exhausted destinations do not block build with ZERO_USABLE_CAPACITY if active destinations exist', async () => {
    const src = tmp('am-exlock006-src-');
    const destW = tmp('am-exlock006-w-');
    const destX = tmp('am-exlock006-x-');
    tempDirs.push(src, destW, destX);

    const f1 = await createSourceFile(src, 'f1.dat', 100 * 1024, '1');

    const plan = {
      planId: 'plan_exlock006',
      totalFiles: 1,
      totalBytes: 100 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: destX, totalBytes: 100 * 1024, files: [f1] },
      ],
    };

    const validation = await validatePreBuild({
      plan,
      sourceFolders: [src],
      destinations: [
        { id: 'dest_w', path: destW, order: 0, status: 'exhausted', usableBytes: 0 },
        { id: 'dest_x', path: destX, order: 1, status: 'validated' },
      ],
      exhaustedDestinations: [destW],
    });

    expect(validation.canProceed).toBe(true);
    expect(validation.summary.blockingCount).toBe(0);

    // Check that W generated an INFORMATIONAL DESTINATION_EXHAUSTED conflict, not a BLOCKING ZERO_USABLE_CAPACITY
    const wConflict = validation.conflicts.find((c) => c.target === destW);
    expect(wConflict).toBeDefined();
    expect(wConflict.severity).toBe('INFORMATIONAL');
    expect(wConflict.code).toBe('DESTINATION_EXHAUSTED');
  });

  // EXLOCK-007: Exhausted destination lock survives app restart / state restore from .archive-state.json
  it('EXLOCK-007: Exhausted destination lock survives app restart / state restore from .archive-state.json', async () => {
    const statePath = path.join(tmp('am-exlock007-'), '.archive-state.json');
    tempDirs.push(path.dirname(statePath));

    const stateObj = serializeBuildState({
      buildId: 'build_exlock007',
      projectId: 'proj_exlock007',
      projectName: 'TestRestart',
      outputPath: path.dirname(statePath),
      plan: { discs: [], totalFiles: 0, totalBytes: 0 },
      copied: new Set(),
      destinations: [
        { id: 'dest_w', path: 'W:\\Archive', order: 0, status: 'exhausted', usableBytes: 0 },
        { id: 'dest_x', path: 'X:\\Archive', order: 1, status: 'validated' },
      ],
      exhaustedDestinations: ['W:\\Archive'],
      discStartIndex: 1,
    });

    fs.writeFileSync(statePath, JSON.stringify(stateObj, null, 2), 'utf8');

    const loaded = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    expect(Array.isArray(loaded.exhaustedDestinations)).toBe(true);
    expect(loaded.exhaustedDestinations).toContain('W:\\Archive');
    expect(loaded.destinations.find((d) => d.path === 'W:\\Archive').status).toBe('exhausted');
  });

  // EXLOCK-008: Plan generation excludes exhausted destinations from new disc allocations
  it('EXLOCK-008: Plan generation excludes exhausted destinations from new disc allocations', () => {
    const destW = 'W:\\Archive';
    const destX = 'X:\\Archive';

    const f1 = { path: 'C:\\data\\f1.txt', name: 'f1.txt', sizeBytes: 1024, modifiedAt: new Date().toISOString() };
    const f2 = { path: 'C:\\data\\f2.txt', name: 'f2.txt', sizeBytes: 1024, modifiedAt: new Date().toISOString() };

    const plan = buildArchivePlan({
      files: [f1, f2],
      profileKey: 'custom',
      options: {
        customSize: 2048,
        customSizeUnit: 'B',
        safetyMargin: 0,
        destinations: [
          { id: 'dest_w', path: destW, order: 0, status: 'exhausted', usableBytes: 0 },
          { id: 'dest_x', path: destX, order: 1, status: 'validated', usableBytes: 10 * 1024 * 1024 },
        ],
      },
    });

    // None of the discs should be assigned to W
    for (const disc of plan.discs) {
      expect(disc.destinationPath).not.toBe(destW);
    }
  });

  // EXLOCK-009: Destination status in state updates reflects locked state
  it('EXLOCK-009: Destination status in state updates reflects locked state', async () => {
    const destW = tmp('am-exlock009-w-');
    tempDirs.push(destW);

    const stateObj = serializeBuildState({
      buildId: 'build_exlock009',
      projectId: 'proj_exlock009',
      projectName: 'StateUpdateTest',
      outputPath: destW,
      plan: { discs: [], totalFiles: 0, totalBytes: 0 },
      copied: new Set(),
      destinations: [
        { id: 'dest_w', path: destW, order: 0, status: 'exhausted', usableBytes: 0 },
      ],
      exhaustedDestinations: [destW],
      discStartIndex: 0,
    });

    expect(stateObj.destinations[0].status).toBe('exhausted');
    expect(stateObj.destinations[0].usableBytes).toBe(0);
    expect(stateObj.exhaustedDestinations).toContain(destW);
  });

  // EXLOCK-010: Physical file verification: files on W remain bit-for-bit intact after continuation on X, no duplicate copies on X
  it('EXLOCK-010: Physical file verification: files on W remain bit-for-bit intact after continuation on X, no duplicate copies on X', async () => {
    const src = tmp('am-exlock010-src-');
    const destW = tmp('am-exlock010-w-');
    const destX = tmp('am-exlock010-x-');
    tempDirs.push(src, destW, destX);

    const f1 = await createSourceFile(src, 'f1.dat', 100 * 1024, '1');
    const f2 = await createSourceFile(src, 'f2.dat', 100 * 1024, '2');

    const plan = {
      planId: 'plan_exlock010',
      totalFiles: 2,
      totalBytes: 200 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: destW, totalBytes: 100 * 1024, files: [f1] },
        { id: 'DISC_002', label: 'DISC_002', destinationPath: destX, totalBytes: 100 * 1024, files: [f2] },
      ],
    };

    // Phase 1: W completes DISC_001
    await executeBuild({
      plan,
      outputPath: destW,
      projectName: 'Exlock010',
      projectId: 'proj_exlock010',
      sourceFolders: [src],
      destinations: [{ id: 'dest_w', path: destW, order: 0 }],
      shouldStop: () => fs.existsSync(path.join(destW, 'Exlock010 - DISC_001')),
    });

    const disc1OnW = path.join(destW, 'Exlock010 - DISC_001');
    const f1W = path.join(disc1OnW, 'f1.dat');
    expect(fs.existsSync(f1W)).toBe(true);
    const hashW1 = crypto.createHash('sha256').update(fs.readFileSync(f1W)).digest('hex');

    // Phase 2: Continue on X with W marked exhausted
    const res = await executeBuild({
      plan,
      outputPath: destX,
      projectName: 'Exlock010',
      projectId: 'proj_exlock010',
      sourceFolders: [src],
      destinations: [
        { id: 'dest_w', path: destW, order: 0, status: 'exhausted', usableBytes: 0 },
        { id: 'dest_x', path: destX, order: 1, status: 'validated' },
      ],
      exhaustedDestinations: [destW],
      continuationStatePath: path.join(destW, '.archive-state.json'),
      checkCapacity: false,
    });

    expect(res.status).toBe('complete');

    // Hash check on W: must match perfectly
    const hashW1After = crypto.createHash('sha256').update(fs.readFileSync(f1W)).digest('hex');
    expect(hashW1After).toBe(hashW1);
    expect(hashW1After).toBe(f1.sha256);

    // Verify DISC_001 is NOT on X
    expect(fs.existsSync(path.join(destX, 'Exlock010 - DISC_001'))).toBe(false);

    // Verify DISC_002 is on X and valid
    const f2X = path.join(destX, 'Exlock010 - DISC_002', 'f2.dat');
    expect(fs.existsSync(f2X)).toBe(true);
    const hashX2 = crypto.createHash('sha256').update(fs.readFileSync(f2X)).digest('hex');
    expect(hashX2).toBe(f2.sha256);
  });
});
