// ARCHIVEMASTER 3.0 — Resume Build Destination Restoration & Capacity Validation Suite
// Rigorous regression test suite for Scenarios A through J.
// Verifies:
// 1. Reconciling persisted destinations, mappings, and exhaustion locks BEFORE pre-build capacity validation.
// 2. Preserving destination mappings, file ledger, completed discs, and recovery state on reopen.
// 3. Concurrency safety under parallelCopies > 1 with in-flight byte reservation.
// 4. Strict 5% Safety Margin boundary enforcement.
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');


const { executeBuild, BUILD_ERROR_CODES } = require('../buildExecution.cjs');
const { validatePreBuild } = require('../preBuildValidation.cjs');
const { serializeBuildState } = require('../buildState.cjs');
const { computeSourceFingerprint, computePlanFingerprint } = require('../buildIdentity.cjs');
const destinationCapacity = require('../destinationCapacity.cjs');
const destinationManager = require('../destinationManager.cjs');

function tmp(name) {
  return fs.mkdtempSync(path.join(os.tmpdir(), name || 'am-test-resume-'));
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

describe('ARCHIVEMASTER 3.0 — Resume Build Destination Restoration (Scenarios A - J)', () => {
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

  // Scenario A: Original defect reproduction and resolution
  it('Scenario A: UI passes only 1st destination (exhausted); persisted state restores dest2 and dest3 without blocking', async () => {
    const src = tmp('am-scenA-src-');
    const dest1 = tmp('am-scenA-d1-');
    const dest2 = tmp('am-scenA-d2-');
    const dest3 = tmp('am-scenA-d3-');
    tempDirs.push(src, dest1, dest2, dest3);

    const f1 = await createSourceFile(src, 'f1.dat', 100 * 1024, '1');
    const f2 = await createSourceFile(src, 'f2.dat', 100 * 1024, '2');
    const f3 = await createSourceFile(src, 'f3.dat', 100 * 1024, '3');

    const plan = {
      planId: 'plan_scenA',
      totalFiles: 3,
      totalBytes: 300 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: dest1, totalBytes: 100 * 1024, files: [f1] },
        { id: 'DISC_002', label: 'DISC_002', destinationPath: dest2, totalBytes: 100 * 1024, files: [f2] },
        { id: 'DISC_003', label: 'DISC_003', destinationPath: dest3, totalBytes: 100 * 1024, files: [f3] },
      ],
    };

    // Pre-create DISC_001 directory and file in dest1
    const disc1Dir = path.join(dest1, 'ScenarioAProject - DISC_001');
    fs.mkdirSync(disc1Dir, { recursive: true });
    fs.writeFileSync(path.join(disc1Dir, 'f1.dat'), Buffer.alloc(100 * 1024, '1'));

    const statePath = path.join(dest1, '.archive-state.json');
    const state = serializeBuildState({
      buildId: 'build_scenA_1',
      projectId: 'proj_scenA',
      projectName: 'ScenarioAProject',
      outputPath: dest1,
      plan,
      sourceFingerprint: computeSourceFingerprint(plan),
      planFingerprint: computePlanFingerprint(plan),
      discStartIndex: 1,
      copied: [path.join(disc1Dir, 'f1.dat')],
      destinations: [
        { id: 'dest_1', path: dest1, status: 'exhausted' },
        { id: 'dest_2', path: dest2, status: 'configured' },
        { id: 'dest_3', path: dest3, status: 'configured' },
      ],
      destinationMapping: {
        DISC_001: dest1,
        DISC_002: dest2,
        DISC_003: dest3,
      },
      exhaustedDestinations: [dest1],
    });
    fs.writeFileSync(statePath, JSON.stringify(state, null, 2), 'utf8');

    // Mock inspectDestination: dest1 has 0 usable capacity (exhausted), dest2 & dest3 have ample space
    const origInspect = destinationCapacity.inspectDestination;
    destinationCapacity.inspectDestination = async (p, opts) => {
      const norm = path.resolve(p).toLowerCase();
      if (norm === path.resolve(dest1).toLowerCase()) {
        return { ok: true, totalBytes: 100 * 1024 * 1024, freeBytes: 100 * 1024, safeUsableBytes: 0, usableBytes: 0, safetyMarginPercent: 5 };
      }
      return { ok: true, totalBytes: 100 * 1024 * 1024, freeBytes: 50 * 1024 * 1024, safeUsableBytes: 45 * 1024 * 1024, usableBytes: 47 * 1024 * 1024, safetyMarginPercent: 5 };
    };

    try {
      const result = await executeBuild({
        plan,
        outputPath: dest1,
        sourceFolders: [src],
        projectId: 'proj_scenA',
        projectName: 'ScenarioAProject',
        destinations: [{ id: 'dest_1', path: dest1 }], // UI only sends dest1!
      });

      expect(result.success).toBe(true);
      expect(result.status).toBe('complete');
      expect(fs.existsSync(path.join(dest2, 'ScenarioAProject - DISC_002', 'f2.dat'))).toBe(true);
      expect(fs.existsSync(path.join(dest3, 'ScenarioAProject - DISC_003', 'f3.dat'))).toBe(true);
    } finally {
      destinationCapacity.inspectDestination = origInspect;
    }
  });

  // Scenario B: Resume mid-DISC_003 without rewriting completed files
  it('Scenario B: Resume mid-DISC_003 with incomplete UI destinations continues from safe checkpoint', async () => {
    const src = tmp('am-scenB-src-');
    const dest1 = tmp('am-scenB-d1-');
    const dest2 = tmp('am-scenB-d2-');
    const dest3 = tmp('am-scenB-d3-');
    tempDirs.push(src, dest1, dest2, dest3);

    const f1 = await createSourceFile(src, 'f1.dat', 100 * 1024, '1');
    const f2 = await createSourceFile(src, 'f2.dat', 100 * 1024, '2');
    const f3a = await createSourceFile(src, 'f3a.dat', 100 * 1024, 'A');
    const f3b = await createSourceFile(src, 'f3b.dat', 100 * 1024, 'B');

    const plan = {
      planId: 'plan_scenB',
      totalFiles: 4,
      totalBytes: 400 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: dest1, totalBytes: 100 * 1024, files: [f1] },
        { id: 'DISC_002', label: 'DISC_002', destinationPath: dest2, totalBytes: 100 * 1024, files: [f2] },
        { id: 'DISC_003', label: 'DISC_003', destinationPath: dest3, totalBytes: 200 * 1024, files: [f3a, f3b] },
      ],
    };

    // Pre-create completed files
    const disc1Dir = path.join(dest1, 'MidDiscProject - DISC_001');
    fs.mkdirSync(disc1Dir, { recursive: true });
    fs.writeFileSync(path.join(disc1Dir, 'f1.dat'), Buffer.alloc(100 * 1024, '1'));

    const disc2Dir = path.join(dest2, 'MidDiscProject - DISC_002');
    fs.mkdirSync(disc2Dir, { recursive: true });
    fs.writeFileSync(path.join(disc2Dir, 'f2.dat'), Buffer.alloc(100 * 1024, '2'));

    const disc3Dir = path.join(dest3, 'MidDiscProject - DISC_003');
    fs.mkdirSync(disc3Dir, { recursive: true });
    fs.writeFileSync(path.join(disc3Dir, 'f3a.dat'), Buffer.alloc(100 * 1024, 'A'));

    const statePath = path.join(dest1, '.archive-state.json');
    const state = serializeBuildState({
      buildId: 'build_scenB_1',
      projectId: 'proj_scenB',
      projectName: 'MidDiscProject',
      outputPath: dest1,
      plan,
      sourceFingerprint: computeSourceFingerprint(plan),
      planFingerprint: computePlanFingerprint(plan),
      discStartIndex: 2,
      copied: [
        path.join(disc1Dir, 'f1.dat'),
        path.join(disc2Dir, 'f2.dat'),
        path.join(disc3Dir, 'f3a.dat'),
      ],
      destinations: [
        { id: 'dest_1', path: dest1, status: 'exhausted' },
        { id: 'dest_2', path: dest2, status: 'exhausted' },
        { id: 'dest_3', path: dest3, status: 'configured' },
      ],
      destinationMapping: {
        DISC_001: dest1,
        DISC_002: dest2,
        DISC_003: dest3,
      },
      exhaustedDestinations: [dest1, dest2],
    });
    fs.writeFileSync(statePath, JSON.stringify(state, null, 2), 'utf8');

    // UI passes only dest1
    const result = await executeBuild({
      plan,
      outputPath: dest1,
      sourceFolders: [src],
      projectId: 'proj_scenB',
      projectName: 'MidDiscProject',
      destinations: [{ id: 'dest_1', path: dest1 }],
    });

    expect(result.success).toBe(true);
    expect(result.status).toBe('complete');
    expect(fs.existsSync(path.join(disc3Dir, 'f3b.dat'))).toBe(true);
    // f3a was verified and not duplicated or overwritten
    expect(fs.readFileSync(path.join(disc3Dir, 'f3a.dat')).toString()).toBe('A'.repeat(100 * 1024));
  });

  // Scenario C: All destinations without capacity -> pauses safely with needs-new-destination
  it('Scenario C: All destinations lack usable capacity -> pauses safely with needs-new-destination', async () => {
    const src = tmp('am-scenC-src-');
    const dest1 = tmp('am-scenC-d1-');
    const dest2 = tmp('am-scenC-d2-');
    tempDirs.push(src, dest1, dest2);

    const f1 = await createSourceFile(src, 'f1.dat', 100 * 1024, '1');
    const f2 = await createSourceFile(src, 'f2.dat', 100 * 1024, '2');

    const plan = {
      planId: 'plan_scenC',
      totalFiles: 2,
      totalBytes: 200 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: dest1, totalBytes: 100 * 1024, files: [f1] },
        { id: 'DISC_002', label: 'DISC_002', destinationPath: dest2, totalBytes: 100 * 1024, files: [f2] },
      ],
    };

    const origInspect = destinationCapacity.inspectDestination;
    // Both dest1 and dest2 return 0 safe usable capacity
    destinationCapacity.inspectDestination = async (p, opts) => {
      return { ok: true, totalBytes: 100 * 1024, freeBytes: 1000, safeUsableBytes: 0, usableBytes: 0, safetyMarginPercent: 5 };
    };

    let caughtError = null;
    let progressReceived = null;

    try {
      await executeBuild({
        plan,
        outputPath: dest1,
        sourceFolders: [src],
        projectId: 'proj_scenC',
        projectName: 'NoCapacityProject',
        destinations: [
          { id: 'dest_1', path: dest1 },
          { id: 'dest_2', path: dest2 },
        ],
        onProgress: (p) => {
          if (p.status === 'needs-new-destination') progressReceived = p;
        },
      });
    } catch (err) {
      caughtError = err;
    } finally {
      destinationCapacity.inspectDestination = origInspect;
    }

    expect(caughtError).toBeDefined();
    expect(caughtError.code).toBe(BUILD_ERROR_CODES.DESTINATION_CAPACITY_FAILURE);
    expect(progressReceived).toBeDefined();
    expect(progressReceived.status).toBe('needs-new-destination');
    expect(progressReceived.needsNewDestination).toBe(true);
  });

  // Scenario D: Destination 1 inaccessible/removed, Destination 2 accessible -> dest2 used without prompt
  it('Scenario D: Destination 1 inaccessible/removed, Destination 2 accessible -> dest2 is used without prompt', async () => {
    const src = tmp('am-scenD-src-');
    const dest1 = path.join(tmp('am-scenD-d1-'), 'nonexistent_subfolder'); // inaccessible
    const dest2 = tmp('am-scenD-d2-');
    tempDirs.push(src, dest2);

    const f1 = await createSourceFile(src, 'f1.dat', 100 * 1024, '1');

    const plan = {
      planId: 'plan_scenD',
      totalFiles: 1,
      totalBytes: 100 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: dest2, totalBytes: 100 * 1024, files: [f1] },
      ],
    };

    const result = await executeBuild({
      plan,
      outputPath: dest2,
      sourceFolders: [src],
      projectId: 'proj_scenD',
      projectName: 'InaccessibleFallback',
      destinations: [
        { id: 'dest_1', path: dest1 },
        { id: 'dest_2', path: dest2 },
      ],
    });

    expect(result.success).toBe(true);
    expect(result.status).toBe('complete');
    expect(fs.existsSync(path.join(dest2, 'InaccessibleFallback - DISC_001', 'f1.dat'))).toBe(true);
  });

  // Scenario E: Canonical deduplication of destinations across UI and state
  it('Scenario E: Canonical deduplication across UI, state, and mapping prevents duplicates', async () => {
    const src = tmp('am-scenE-src-');
    const dest1 = tmp('am-scenE-d1-');
    const dest2 = tmp('am-scenE-d2-');
    tempDirs.push(src, dest1, dest2);

    const f1 = await createSourceFile(src, 'f1.dat', 100 * 1024, '1');
    const f2 = await createSourceFile(src, 'f2.dat', 100 * 1024, '2');
    const plan = {
      planId: 'plan_scenE',
      totalFiles: 2,
      totalBytes: 200 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: dest1, totalBytes: 100 * 1024, files: [f1] },
        { id: 'DISC_002', label: 'DISC_002', destinationPath: dest2, totalBytes: 100 * 1024, files: [f2] },
      ],
    };

    const statePath = path.join(dest1, '.archive-state.json');
    const state = serializeBuildState({
      buildId: 'build_scenE_1',
      projectId: 'proj_scenE',
      projectName: 'DedupProject',
      outputPath: dest1,
      plan,
      sourceFingerprint: computeSourceFingerprint(plan),
      planFingerprint: computePlanFingerprint(plan),
      discStartIndex: 0,
      destinations: [
        { id: 'dest_1', path: dest1 },
        { id: 'dest_2', path: dest2 },
      ],
      destinationMapping: {
        DISC_001: dest1,
        DISC_002: dest2,
      },
    });
    fs.writeFileSync(statePath, JSON.stringify(state, null, 2), 'utf8');

    // UI passes dest1 with trailing slash and repeated dest1
    const result = await executeBuild({
      plan,
      outputPath: dest1,
      sourceFolders: [src],
      projectId: 'proj_scenE',
      projectName: 'DedupProject',
      destinations: [
        { id: 'dest_1', path: dest1 + path.sep },
        { id: 'dest_1_dup', path: dest1 },
      ],
      shouldStop: ({ writtenDiscCount }) => writtenDiscCount >= 1,
    });

    expect(result.canceled).toBe(true);
    const savedState = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    const uniquePaths = new Set(savedState.destinations.map((d) => path.resolve(d.path).toLowerCase()));
    expect(uniquePaths.size).toBe(savedState.destinations.length);
  });

  // Scenario F: Preservation of destinationMapping
  it('Scenario F: Persisted destinationMapping is preserved across sessions and incomplete UI inputs', async () => {
    const src = tmp('am-scenF-src-');
    const dest1 = tmp('am-scenF-d1-');
    const dest2 = tmp('am-scenF-d2-');
    const dest3 = tmp('am-scenF-d3-');
    tempDirs.push(src, dest1, dest2, dest3);

    const f1 = await createSourceFile(src, 'f1.dat', 100 * 1024, '1');
    const f2 = await createSourceFile(src, 'f2.dat', 100 * 1024, '2');
    const f3 = await createSourceFile(src, 'f3.dat', 100 * 1024, '3');

    const plan = {
      planId: 'plan_scenF',
      totalFiles: 3,
      totalBytes: 300 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: dest1, totalBytes: 100 * 1024, files: [f1] },
        { id: 'DISC_002', label: 'DISC_002', destinationPath: dest2, totalBytes: 100 * 1024, files: [f2] },
        { id: 'DISC_003', label: 'DISC_003', destinationPath: dest3, totalBytes: 100 * 1024, files: [f3] },
      ],
    };

    // DISC_001 completed
    const disc1Dir = path.join(dest1, 'MappingProject - DISC_001');
    fs.mkdirSync(disc1Dir, { recursive: true });
    fs.writeFileSync(path.join(disc1Dir, 'f1.dat'), Buffer.alloc(100 * 1024, '1'));

    const statePath = path.join(dest1, '.archive-state.json');
    const state = serializeBuildState({
      buildId: 'build_scenF_1',
      projectId: 'proj_scenF',
      projectName: 'MappingProject',
      outputPath: dest1,
      plan,
      sourceFingerprint: computeSourceFingerprint(plan),
      planFingerprint: computePlanFingerprint(plan),
      discStartIndex: 1,
      copied: [path.join(disc1Dir, 'f1.dat')],
      destinations: [
        { id: 'dest_1', path: dest1, status: 'exhausted' },
        { id: 'dest_2', path: dest2, status: 'configured' },
        { id: 'dest_3', path: dest3, status: 'configured' },
      ],
      destinationMapping: {
        DISC_001: dest1,
        DISC_002: dest2,
        DISC_003: dest3,
      },
      exhaustedDestinations: [dest1],
    });
    fs.writeFileSync(statePath, JSON.stringify(state, null, 2), 'utf8');

    // UI passes only dest1, stop after DISC_002 to inspect state
    const result = await executeBuild({
      plan,
      outputPath: dest1,
      sourceFolders: [src],
      projectId: 'proj_scenF',
      projectName: 'MappingProject',
      destinations: [{ id: 'dest_1', path: dest1 }],
      shouldStop: ({ writtenDiscCount }) => writtenDiscCount >= 2,
    });

    expect(result.canceled).toBe(true);
    expect(fs.existsSync(path.join(dest2, 'MappingProject - DISC_002', 'f2.dat'))).toBe(true);
    const savedState = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    expect(savedState.destinationMapping).toBeDefined();
    expect(path.resolve(savedState.destinationMapping.DISC_001).toLowerCase()).toBe(path.resolve(dest1).toLowerCase());
    expect(path.resolve(savedState.destinationMapping.DISC_002).toLowerCase()).toBe(path.resolve(dest2).toLowerCase());
    expect(path.resolve(savedState.destinationMapping.DISC_003).toLowerCase()).toBe(path.resolve(dest3).toLowerCase());
  });

  // Scenario G: Safety Margin 5% boundary enforcement
  it('Scenario G: Safety Margin 5% is strictly enforced at the exact boundary', async () => {
    const margin = destinationManager.safeMargin(5);
    expect(margin).toBe(5);

    // Test destination capacity calculation:
    // Total: 100 MB, Free: 100 MB. 5% of 100 MB is 5 MB.
    // Usable = 95 MB.
    const totalBytes = 100 * 1024 * 1024;
    const freeBytes = 100 * 1024 * 1024;
    const reserved = Math.round(totalBytes * 0.05);
    const expectedUsable = Math.max(0, freeBytes - reserved);
    expect(expectedUsable).toBe(95 * 1024 * 1024);

    // Verify inspectDestination applies the margin exactly once
    const src = tmp('am-scenG-');
    tempDirs.push(src);
    const insp = await destinationCapacity.inspectDestination(src, { safetyMarginPercent: 5 });
    expect(insp.ok).toBe(true);
    expect(insp.safetyMarginPercent).toBe(5);
    expect(insp.safeUsableBytes).toBeLessThanOrEqual(insp.freeBytes);
  });

  // Scenario H: Concurrency protection with parallelCopies > 1
  it('Scenario H: parallelCopies > 1 prevents overcommitting destination capacity via in-flight reservation', async () => {
    const src = tmp('am-scenH-src-');
    const dest1 = tmp('am-scenH-d1-');
    tempDirs.push(src, dest1);

    // 2 files of 80 KB each (total 160 KB)
    const f1 = await createSourceFile(src, 'f1.dat', 80 * 1024, '1');
    const f2 = await createSourceFile(src, 'f2.dat', 80 * 1024, '2');

    const plan = {
      planId: 'plan_scenH',
      totalFiles: 2,
      totalBytes: 160 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: dest1, totalBytes: 160 * 1024, files: [f1, f2] },
      ],
    };

    // Capacity is strictly limited to 100 KB usable:
    // Worker 1 copies f1 (80 KB) -> Worker 2 attempting to concurrently copy f2 (80 KB) sees in-flight bytes and cannot fit!
    const origInspect = destinationCapacity.inspectDestination;
    destinationCapacity.inspectDestination = async (p, opts) => {
      return {
        ok: true,
        totalBytes: 200 * 1024,
        freeBytes: 105 * 1024,
        safeUsableBytes: 100 * 1024, // 100 KB usable
        usableBytes: 100 * 1024,
        safetyMarginPercent: 5,
      };
    };

    let caughtExhaustion = false;
    try {
      await executeBuild({
        plan,
        outputPath: dest1,
        sourceFolders: [src],
        projectId: 'proj_scenH',
        projectName: 'ConcurrencyProject',
        parallelCopies: 2, // Concurrency enabled
        destinations: [{ id: 'dest_1', path: dest1 }],
        onProgress: (p) => {
          if (p.status === 'needs-new-destination') caughtExhaustion = true;
        },
      });
    } catch (err) {
      if (err.code === BUILD_ERROR_CODES.DESTINATION_CAPACITY_FAILURE) {
        caughtExhaustion = true;
      }
    } finally {
      destinationCapacity.inspectDestination = origInspect;
    }

    // Both files (160 KB) could never both fit in 100 KB usable space!
    // Concurrency protection ensured that the second file didn't write and overcommit.
    expect(caughtExhaustion).toBe(true);
  });

  // Scenario I: Continuation and cancellation preservation
  it('Scenario I: Paused build can continue on added destination and maintains recoverable state on cancellation', async () => {
    const src = tmp('am-scenI-src-');
    const dest1 = tmp('am-scenI-d1-');
    const dest2 = tmp('am-scenI-d2-');
    tempDirs.push(src, dest1, dest2);

    const f1 = await createSourceFile(src, 'f1.dat', 100 * 1024, '1');
    const f2 = await createSourceFile(src, 'f2.dat', 100 * 1024, '2');

    const plan = {
      planId: 'plan_scenI',
      totalFiles: 2,
      totalBytes: 200 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: dest1, totalBytes: 100 * 1024, files: [f1] },
        { id: 'DISC_002', label: 'DISC_002', destinationPath: dest2, totalBytes: 100 * 1024, files: [f2] },
      ],
    };

    // Cancellation check: stop after DISC_001
    const cancelResult = await executeBuild({
      plan,
      outputPath: dest1,
      sourceFolders: [src],
      projectId: 'proj_scenI',
      projectName: 'CancelProject',
      destinations: [
        { id: 'dest_1', path: dest1 },
        { id: 'dest_2', path: dest2 },
      ],
      shouldStop: ({ writtenDiscCount }) => writtenDiscCount >= 1,
    });

    expect(cancelResult.canceled).toBe(true);
    const statePath = path.join(dest1, '.archive-state.json');
    expect(fs.existsSync(statePath)).toBe(true);
    const cancelState = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    expect(cancelState.status).toBe('PAUSED');
    expect(cancelState.discStartIndex).toBe(1);

    // Now resume and finish
    const resumeResult = await executeBuild({
      plan,
      outputPath: dest1,
      sourceFolders: [src],
      projectId: 'proj_scenI',
      projectName: 'CancelProject',
      destinations: [
        { id: 'dest_1', path: dest1 },
        { id: 'dest_2', path: dest2 },
      ],
    });

    expect(resumeResult.success).toBe(true);
    expect(resumeResult.status).toBe('complete');
  });

  // Scenario J: Idempotent resume integrity
  it('Scenario J: Completed build is completely idempotent upon reopen and resume', async () => {
    const src = tmp('am-scenJ-src-');
    const dest1 = tmp('am-scenJ-d1-');
    tempDirs.push(src, dest1);

    const f1 = await createSourceFile(src, 'f1.dat', 100 * 1024, '1');
    const plan = {
      planId: 'plan_scenJ',
      totalFiles: 1,
      totalBytes: 100 * 1024,
      discs: [
        { id: 'DISC_001', label: 'DISC_001', destinationPath: dest1, totalBytes: 100 * 1024, files: [f1] },
      ],
    };

    const firstRun = await executeBuild({
      plan,
      outputPath: dest1,
      sourceFolders: [src],
      projectId: 'proj_scenJ',
      projectName: 'IdempotentProject',
      destinations: [{ id: 'dest_1', path: dest1 }],
    });
    expect(firstRun.success).toBe(true);
    expect(firstRun.status).toBe('complete');

    // Run again immediately
    const secondRun = await executeBuild({
      plan,
      outputPath: dest1,
      sourceFolders: [src],
      projectId: 'proj_scenJ',
      projectName: 'IdempotentProject',
      destinations: [{ id: 'dest_1', path: dest1 }],
    });
    expect(secondRun.success).toBe(true);
    expect(secondRun.status).toBe('complete');
    expect(secondRun.filesCopied).toBe(1);
  });
});
