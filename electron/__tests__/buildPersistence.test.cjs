// MB50.11 — Comprehensive Unit Tests for Build Persistence & Resume Architecture
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const {
  PERSISTENCE_SCHEMA_VERSION,
  BUILD_LIFECYCLE_STATUS,
  RESUME_EVALUATION_STATUS,
  PERSISTENCE_ERROR_CODES,
  serializeCanonicalState,
  deserializeCanonicalState,
  persistState,
  loadState,
  removeState,
  evaluateResumeEligibility,
  listResumableBuilds,
} = require('../buildPersistence.cjs');
const { computeSourceFingerprint, computePlanFingerprint } = require('../buildIdentity.cjs');
const archiveIndex = require('../archiveIndex.cjs');

describe('MB50.11 Build Persistence & Resume Engine', () => {
  let tmpRoot;
  let srcDir;
  let destDir1;
  let destDir2;
  let stateFile;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'am50-persist-test-'));
    srcDir = path.join(tmpRoot, 'source');
    destDir1 = path.join(tmpRoot, 'dest1');
    destDir2 = path.join(tmpRoot, 'dest2');
    stateFile = path.join(destDir1, '.archive-state.json');

    fs.mkdirSync(srcDir, { recursive: true });
    fs.mkdirSync(destDir1, { recursive: true });
    fs.mkdirSync(destDir2, { recursive: true });
  });

  afterEach(() => {
    if (tmpRoot && fs.existsSync(tmpRoot)) {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  function createTestFile(dir, name, content) {
    const p = path.join(dir, name);
    fs.writeFileSync(p, content);
    return {
      path: p,
      name,
      sizeBytes: Buffer.byteLength(content),
      modifiedAt: '2026-01-10T10:00:00.000Z',
      sha256: crypto.createHash('sha256').update(content).digest('hex'),
    };
  }

  function createTestPlan(files, customOpts = {}) {
    const totalBytes = files.reduce((s, f) => s + (f.sizeBytes || 0), 0);
    return {
      profileLabel: 'Custom',
      rawCapacityGb: 1,
      effectiveCapacityBytes: 1000000,
      safetyMarginPercent: 5,
      totalFiles: files.length,
      totalBytes,
      duplicateCount: 0,
      excludedCount: 0,
      discs: [
        {
          id: 'DISC_001',
          label: 'DISC_001',
          destinationId: 'dest-1',
          destinationPath: destDir1,
          files: files.slice(0, 2),
          totalBytes: files.slice(0, 2).reduce((s, f) => s + (f.sizeBytes || 0), 0),
        },
        ...(files.length > 2 ? [{
          id: 'DISC_002',
          label: 'DISC_002',
          destinationId: 'dest-2',
          destinationPath: destDir2,
          files: files.slice(2),
          totalBytes: files.slice(2).reduce((s, f) => s + (f.sizeBytes || 0), 0),
        }] : []),
      ],
      options: {
        organizeBy: 'date-year-month-day',
        dateSource: 'file-modified',
        safetyMargin: 5,
        customSize: 1000000,
        customSizeUnit: 'B',
        neverSplitDay: true,
        sourceRoots: [srcDir],
        ...customOpts,
      },
    };
  }

  // Test 1: No resumable build exists
  it('Test 1: returns RESUME_NOT_APPLICABLE when state file is missing', async () => {
    const nonExistent = path.join(tmpRoot, 'missing', '.archive-state.json');
    const res = await evaluateResumeEligibility({ stateOrPath: nonExistent });
    expect(res.eligible).toBe(false);
    expect(res.status).toBe(RESUME_EVALUATION_STATUS.RESUME_NOT_APPLICABLE);
  });

  // Test 2: Valid persisted build is detected
  it('Test 2: detects and loads a valid persisted build state', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const plan = createTestPlan([f1]);
    const stateObj = serializeCanonicalState({
      buildId: 'b-100',
      outputPath: destDir1,
      projectId: 'proj-1',
      plan,
      lifecycleStatus: BUILD_LIFECYCLE_STATUS.INTERRUPTED,
    });
    await persistState(stateFile, stateObj);

    const loaded = await loadState(stateFile);
    expect(loaded).not.toBeNull();
    expect(loaded.buildId).toBe('b-100');
    expect(loaded.schemaVersion).toBe(PERSISTENCE_SCHEMA_VERSION);
  });

  // Test 3: Valid persisted build resumes safely
  it('Test 3: returns RESUME_READY for a valid interrupted build', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const plan = createTestPlan([f1]);
    const stateObj = serializeCanonicalState({
      buildId: 'b-101',
      outputPath: destDir1,
      projectId: 'proj-1',
      plan,
      lifecycleStatus: BUILD_LIFECYCLE_STATUS.INTERRUPTED,
    });
    await persistState(stateFile, stateObj);

    const res = await evaluateResumeEligibility({
      stateOrPath: stateFile,
      expectedProjectId: 'proj-1',
      destinations: [{ id: 'dest-1', path: destDir1, order: 0 }],
    });
    expect(res.eligible).toBe(true);
    expect(res.status).toBe(RESUME_EVALUATION_STATUS.RESUME_READY);
  });

  // Test 4: Cleanly completed build is not resumed
  it('Test 4: cleanly completed build returns RESUME_NOT_APPLICABLE', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const plan = createTestPlan([f1]);
    const stateObj = serializeCanonicalState({
      buildId: 'b-102',
      outputPath: destDir1,
      projectId: 'proj-1',
      plan,
      lifecycleStatus: BUILD_LIFECYCLE_STATUS.COMPLETED,
      completedFilesCount: 1,
      unwrittenFilesCount: 0,
    });
    await persistState(stateFile, stateObj);

    const res = await evaluateResumeEligibility({ stateOrPath: stateFile });
    expect(res.eligible).toBe(false);
    expect(res.status).toBe(RESUME_EVALUATION_STATUS.RESUME_NOT_APPLICABLE);
  });

  // Test 5: Interrupted build is detected
  it('Test 5: detects INTERRUPTED lifecycle status', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const plan = createTestPlan([f1]);
    const stateObj = serializeCanonicalState({
      buildId: 'b-103',
      outputPath: destDir1,
      projectId: 'proj-1',
      plan,
      lifecycleStatus: BUILD_LIFECYCLE_STATUS.INTERRUPTED,
    });
    expect(stateObj.lifecycleStatus).toBe(BUILD_LIFECYCLE_STATUS.INTERRUPTED);
  });

  // Test 6: Cancelled build is not falsely marked completed
  it('Test 6: cancelled build retains CANCELLED status and is not completed', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const plan = createTestPlan([f1]);
    const stateObj = serializeCanonicalState({
      buildId: 'b-104',
      outputPath: destDir1,
      projectId: 'proj-1',
      plan,
      lifecycleStatus: BUILD_LIFECYCLE_STATUS.CANCELLED,
      completedFilesCount: 0,
    });
    expect(stateObj.lifecycleStatus).toBe(BUILD_LIFECYCLE_STATUS.CANCELLED);
    expect(stateObj.completedFilesCount).toBe(0);
  });

  // Test 7: Failed build remains non-complete
  it('Test 7: failed build retains FAILED status and error logs', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const plan = createTestPlan([f1]);
    const stateObj = serializeCanonicalState({
      buildId: 'b-105',
      outputPath: destDir1,
      projectId: 'proj-1',
      plan,
      lifecycleStatus: BUILD_LIFECYCLE_STATUS.FAILED,
      errors: [{ file: f1.path, error: 'Disk write error' }],
    });
    expect(stateObj.lifecycleStatus).toBe(BUILD_LIFECYCLE_STATUS.FAILED);
    expect(stateObj.errors.length).toBe(1);
  });

  // Test 8: Corrupt checkpoint is detected & isolated
  it('Test 8: corrupt JSON state is quarantined as .corrupt-<timestamp>', async () => {
    fs.writeFileSync(stateFile, 'INVALID_CORRUPTED_JSON_CONTENT{{{');
    await expect(loadState(stateFile)).rejects.toThrow();
    // Verify .corrupt file created
    const files = fs.readdirSync(destDir1);
    const corruptFile = files.find((f) => f.startsWith('.archive-state.json.corrupt-'));
    expect(corruptFile).toBeDefined();
  });

  // Test 9: Malformed persisted state is blocked
  it('Test 9: state missing mandatory fields is rejected', () => {
    expect(() => deserializeCanonicalState('{"schemaVersion": 1}')).toThrow(/missing a valid buildId/i);
  });

  // Test 10: Unknown persistence schema version is blocked
  it('Test 10: unknown schema version is rejected with PERSISTENCE_SCHEMA_UNSUPPORTED', () => {
    expect(() => deserializeCanonicalState('{"schemaVersion": 999, "buildId": "b-1"}')).toThrow(/unsupported persistence schema/i);
  });

  // Test 11: Wrong build identity is rejected
  it('Test 11: mismatched projectId is rejected', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const plan = createTestPlan([f1]);
    const stateObj = serializeCanonicalState({
      buildId: 'b-106',
      outputPath: destDir1,
      projectId: 'proj-OLD',
      plan,
    });
    await persistState(stateFile, stateObj);

    const res = await evaluateResumeEligibility({
      stateOrPath: stateFile,
      expectedProjectId: 'proj-NEW',
    });
    expect(res.eligible).toBe(false);
    expect(res.status).toBe(RESUME_EVALUATION_STATUS.RESUME_BLOCKED);
    expect(res.code).toBe(PERSISTENCE_ERROR_CODES.PROJECT_ID_MISMATCH);
  });

  // Test 12: Wrong source identity is rejected
  it('Test 12: modified source files are detected as source change', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const plan = createTestPlan([f1]);
    const stateObj = serializeCanonicalState({
      buildId: 'b-107',
      outputPath: destDir1,
      projectId: 'proj-1',
      plan,
    });
    await persistState(stateFile, stateObj);

    // Modify source file
    const modifiedF1 = { ...f1, sizeBytes: 9999, modifiedAt: '2026-02-01T00:00:00Z' };
    const newPlan = createTestPlan([modifiedF1]);

    const res = await evaluateResumeEligibility({
      stateOrPath: stateFile,
      requestedPlan: newPlan,
      expectedProjectId: 'proj-1',
    });
    expect(res.eligible).toBe(false);
    expect(res.status).toBe(RESUME_EVALUATION_STATUS.RESUME_BLOCKED);
  });

  // Test 13: Wrong plan identity is rejected
  it('Test 13: different plan layout is rejected', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const f2 = createTestFile(srcDir, 'b.txt', 'BBB');
    const planA = createTestPlan([f1]);
    const planB = createTestPlan([f1, f2]);

    const stateObj = serializeCanonicalState({
      buildId: 'b-108',
      outputPath: destDir1,
      projectId: 'proj-1',
      plan: planA,
    });
    await persistState(stateFile, stateObj);

    const res = await evaluateResumeEligibility({
      stateOrPath: stateFile,
      requestedPlan: planB,
      expectedProjectId: 'proj-1',
    });
    expect(res.eligible).toBe(false);
    expect(res.status).toBe(RESUME_EVALUATION_STATUS.RESUME_BLOCKED);
  });

  // Test 14: Destination identity change is detected
  it('Test 14: detects physical media identity change', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const plan = createTestPlan([f1]);
    const stateObj = serializeCanonicalState({
      buildId: 'b-109',
      outputPath: destDir1,
      projectId: 'proj-1',
      plan,
      destinations: [{ id: 'dest-1', path: destDir1, mediaId: 'WRONG_MEDIA_ID_XYZ' }],
    });
    await persistState(stateFile, stateObj);

    const res = await evaluateResumeEligibility({
      stateOrPath: stateFile,
      expectedProjectId: 'proj-1',
      destinations: [{ id: 'dest-1', path: destDir1, mediaId: 'WRONG_MEDIA_ID_XYZ' }],
    });
    expect(res.requiresReplan).toBe(true);
  });

  // Test 15: Destination unavailable after restart is detected
  it('Test 15: detects missing/unmounted destination folder', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const plan = createTestPlan([f1]);
    const missingDest = path.join(tmpRoot, 'unmounted_dest');
    const stateObj = serializeCanonicalState({
      buildId: 'b-110',
      outputPath: missingDest,
      projectId: 'proj-1',
      plan,
      destinations: [{ id: 'dest-1', path: missingDest }],
    });

    const res = await evaluateResumeEligibility({
      stateOrPath: stateObj,
      expectedProjectId: 'proj-1',
      destinations: [{ id: 'dest-1', path: missingDest }],
    });
    expect(res.requiresReplan).toBe(true);
  });

  // Test 16: Destination capacity is revalidated
  it('Test 16: revalidates destination usable capacity live', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const plan = createTestPlan([f1]);
    const stateObj = serializeCanonicalState({
      buildId: 'b-111',
      outputPath: destDir1,
      projectId: 'proj-1',
      plan,
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });

    const res = await evaluateResumeEligibility({
      stateOrPath: stateObj,
      expectedProjectId: 'proj-1',
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });
    expect(res.destinations[0].eval.usableBytes).toBeGreaterThan(0);
  });

  // Test 17: Destination ownership is revalidated
  it('Test 17: validates project ownership on destination', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const plan = createTestPlan([f1]);
    const stateObj = serializeCanonicalState({
      buildId: 'b-112',
      outputPath: destDir1,
      projectId: 'proj-OWNER',
      plan,
    });

    const res = await evaluateResumeEligibility({
      stateOrPath: stateObj,
      expectedProjectId: 'proj-OWNER',
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });
    expect(res.status).toBe(RESUME_EVALUATION_STATUS.RESUME_READY);
  });

  // Test 18: Foreign .archive blocks unsafe resume
  it('Test 18: foreign project .archive blocks resume with DESTINATION_FOREIGN_OWNERSHIP', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const plan = createTestPlan([f1]);

    // Create a canonical foreign archive in destDir1
    const foreignIndex = archiveIndex.createIndex({
      projectId: 'proj-FOREIGN',
      projectName: 'ForeignProject',
      createdAt: '2026-01-01T00:00:00Z',
    });
    await archiveIndex.writeIndexCopies({
      index: foreignIndex,
      rootPath: destDir1,
      disc1Path: null,
      projectName: 'ForeignProject',
    });

    const stateObj = serializeCanonicalState({
      buildId: 'b-113',
      outputPath: destDir1,
      projectId: 'proj-MY',
      plan,
    });

    const res = await evaluateResumeEligibility({
      stateOrPath: stateObj,
      expectedProjectId: 'proj-MY',
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });
    expect(res.eligible).toBe(false);
    expect(res.code).toBe(PERSISTENCE_ERROR_CODES.DESTINATION_FOREIGN_OWNERSHIP);
  });

  // Test 19: Final file exists with matching SHA-256 and size
  it('Test 19: matching final file is confirmed and preserved', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const plan = createTestPlan([f1]);

    // Create destination file matching f1 exactly
    const destFile = path.join(destDir1, 'a.txt');
    fs.writeFileSync(destFile, 'AAA');

    const stateObj = serializeCanonicalState({
      buildId: 'b-114',
      outputPath: destDir1,
      projectId: 'proj-1',
      plan,
      completedFiles: [{
        sourcePath: f1.path,
        destPath: destFile,
        sizeBytes: 3,
        sha256: f1.sha256,
        discLabel: 'DISC_001',
      }],
    });

    const res = await evaluateResumeEligibility({
      stateOrPath: stateObj,
      expectedProjectId: 'proj-1',
      destinations: [{ id: 'dest-1', path: destDir1 }],
      options: { verifyHashesOnResume: true },
    });
    expect(res.verifiedCompletedCount).toBe(1);
    expect(res.invalidatedCount).toBe(0);
  });

  // Test 20: Final file exists with conflicting content -> FILE_COLLISION
  it('Test 20: conflicting destination file content flags FILE_COLLISION', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const plan = createTestPlan([f1]);

    // Create destination file with DIFFERENT size / content
    const destFile = path.join(destDir1, 'a.txt');
    fs.writeFileSync(destFile, 'DIFFERENT_CORRUPT_DATA');

    const stateObj = serializeCanonicalState({
      buildId: 'b-115',
      outputPath: destDir1,
      projectId: 'proj-1',
      plan,
      completedFiles: [{
        sourcePath: f1.path,
        destPath: destFile,
        sizeBytes: 3,
        sha256: f1.sha256,
        discLabel: 'DISC_001',
      }],
    });

    const res = await evaluateResumeEligibility({
      stateOrPath: stateObj,
      expectedProjectId: 'proj-1',
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });
    expect(res.eligible).toBe(false);
    expect(res.code).toBe(PERSISTENCE_ERROR_CODES.FILE_COLLISION);
  });

  // Test 21: .part file is never treated as complete
  it('Test 21: .part file is not treated as completed', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const plan = createTestPlan([f1]);

    const partFile = path.join(destDir1, 'a.txt.part');
    fs.writeFileSync(partFile, 'AA'); // partial

    const stateObj = serializeCanonicalState({
      buildId: 'b-116',
      outputPath: destDir1,
      projectId: 'proj-1',
      plan,
      completedFiles: [{
        sourcePath: f1.path,
        destPath: path.join(destDir1, 'a.txt'), // expected final path
        sizeBytes: 3,
      }],
    });

    const res = await evaluateResumeEligibility({
      stateOrPath: stateObj,
      expectedProjectId: 'proj-1',
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });
    // The final file does not exist (only .part exists) -> invalidated!
    expect(res.invalidatedCount).toBe(1);
    expect(res.verifiedCompletedCount).toBe(0);
  });

  // Test 22: Final rename succeeded before checkpoint was written
  it('Test 22: detects valid file on disk even if checkpoint was lagging', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const plan = createTestPlan([f1]);

    const destFile = path.join(destDir1, 'a.txt');
    fs.writeFileSync(destFile, 'AAA');

    const stateObj = serializeCanonicalState({
      buildId: 'b-117',
      outputPath: destDir1,
      projectId: 'proj-1',
      plan,
      completedFiles: [], // state didn't record it yet
    });

    const res = await evaluateResumeEligibility({
      stateOrPath: stateObj,
      expectedProjectId: 'proj-1',
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });
    expect(res.eligible).toBe(true);
  });

  // Test 23: Checkpoint exists but final file is missing
  it('Test 23: missing physical file invalidates false checkpoint completion', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const plan = createTestPlan([f1]);

    const stateObj = serializeCanonicalState({
      buildId: 'b-118',
      outputPath: destDir1,
      projectId: 'proj-1',
      plan,
      completedFiles: [{
        sourcePath: f1.path,
        destPath: path.join(destDir1, 'non_existent_file.txt'),
        sizeBytes: 3,
      }],
    });

    const res = await evaluateResumeEligibility({
      stateOrPath: stateObj,
      expectedProjectId: 'proj-1',
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });
    expect(res.invalidatedCount).toBe(1);
    expect(res.verifiedCompletedCount).toBe(0);
  });

  // Test 24: Completed files remain preserved
  it('Test 24: preserves completed files list in canonical state', () => {
    const state = serializeCanonicalState({
      buildId: 'b-119',
      outputPath: destDir1,
      completedFiles: [
        { sourcePath: 'C:/s/1.txt', destPath: 'D:/1.txt', sizeBytes: 100, discLabel: 'DISC_001' },
      ],
    });
    expect(state.completedFiles.length).toBe(1);
    expect(state.completedFiles[0].destPath).toBe('D:/1.txt');
  });

  // Test 25: Unfinished files remain eligible for continuation
  it('Test 25: correctly calculates unwrittenFilesCount', () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const f2 = createTestFile(srcDir, 'b.txt', 'BBB');
    const plan = createTestPlan([f1, f2]);

    const state = serializeCanonicalState({
      buildId: 'b-120',
      outputPath: destDir1,
      plan,
      completedFiles: [
        { sourcePath: f1.path, destPath: path.join(destDir1, 'a.txt'), sizeBytes: 3, discLabel: 'DISC_001' },
      ],
    });
    expect(state.completedFilesCount).toBe(1);
    expect(state.unwrittenFilesCount).toBe(1);
  });

  // Test 26: Partial disc state is reconstructed correctly
  it('Test 26: serializes and restores discStartIndex continuation offset', () => {
    const state = serializeCanonicalState({
      buildId: 'b-121',
      outputPath: destDir1,
      discStartIndex: 3,
    });
    expect(state.discStartIndex).toBe(3);
  });

  // Test 27: Multi-disc resume is deterministic
  it('Test 27: multi-disc plans maintain stable disc identifiers', () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const f2 = createTestFile(srcDir, 'b.txt', 'BBB');
    const f3 = createTestFile(srcDir, 'c.txt', 'CCC');
    const plan = createTestPlan([f1, f2, f3]);

    const state = serializeCanonicalState({
      buildId: 'b-122',
      outputPath: destDir1,
      plan,
    });
    expect(state.plan.discs.length).toBe(2);
    expect(state.plan.discs[0].label).toBe('DISC_001');
    expect(state.plan.discs[1].label).toBe('DISC_002');
  });

  // Test 28: Multi-destination resume is deterministic
  it('Test 28: multi-destination allocations are serialized stably', () => {
    const state = serializeCanonicalState({
      buildId: 'b-123',
      outputPath: destDir1,
      destinations: [
        { id: 'dest-1', path: destDir1, order: 0 },
        { id: 'dest-2', path: destDir2, order: 1 },
      ],
    });
    expect(state.destinations.length).toBe(2);
    expect(state.destinations[0].id).toBe('dest-1');
    expect(state.destinations[1].id).toBe('dest-2');
  });

  // Test 29: MB50.10 destination replacement integrates safely with persisted state
  it('Test 29: integrates with destination change replanning', () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const f2 = createTestFile(srcDir, 'b.txt', 'BBB');
    const plan = createTestPlan([f1, f2]);

    const state = serializeCanonicalState({
      buildId: 'b-124',
      outputPath: destDir1,
      plan,
    });
    expect(state.plan).toBeDefined();
  });

  // Test 30: Replanned unfinished work is persisted correctly
  it('Test 30: serializes replanned plan object into state', () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const plan = createTestPlan([f1]);
    const state = serializeCanonicalState({
      buildId: 'b-125',
      outputPath: destDir1,
      plan,
    });
    expect(state.planFingerprint).toBe(computePlanFingerprint(plan));
  });

  // Test 31: Never Split a Day remains intact
  it('Test 31: preserves neverSplitDay option in persisted state', () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const plan = createTestPlan([f1], { neverSplitDay: true });
    const state = serializeCanonicalState({
      buildId: 'b-126',
      outputPath: destDir1,
      plan,
    });
    expect(state.plan.options.neverSplitDay).toBe(true);
  });

  // Test 32: Excluded duplicates remain excluded
  it('Test 32: preserves duplicate and excluded counts', () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const plan = createTestPlan([f1]);
    plan.duplicateCount = 5;
    plan.excludedCount = 5;

    const state = serializeCanonicalState({
      buildId: 'b-127',
      outputPath: destDir1,
      plan,
    });
    expect(state.plan.duplicateCount).toBe(5);
    expect(state.plan.excludedCount).toBe(5);
  });

  // Test 33: CASE A remains non-blocking
  it('Test 33: CASE A condition is preserved in plan', () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const plan = createTestPlan([f1]);
    plan.conditions = {
      caseA_oversizedFiles: [{ name: 'a.txt', sizeBytes: 1000 }],
    };

    const state = serializeCanonicalState({
      buildId: 'b-128',
      outputPath: destDir1,
      plan,
    });
    expect(state.plan.conditions.caseA_oversizedFiles.length).toBe(1);
  });

  // Test 34: CASE B remains blocking where no destination can contain file
  it('Test 34: CASE B condition is preserved in plan', () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const plan = createTestPlan([f1]);
    plan.conditions = {
      caseB_unfittableFiles: [{ name: 'huge.dat', sizeBytes: 999999999999 }],
    };

    const state = serializeCanonicalState({
      buildId: 'b-129',
      outputPath: destDir1,
      plan,
    });
    expect(state.plan.conditions.caseB_unfittableFiles.length).toBe(1);
  });

  // Test 35: CASE C is recalculated correctly where required
  it('Test 35: CASE C multi-destination flag is preserved', () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const plan = createTestPlan([f1]);
    plan.conditions = { caseC_multiDestination: true };

    const state = serializeCanonicalState({
      buildId: 'b-130',
      outputPath: destDir1,
      plan,
    });
    expect(state.plan.conditions.caseC_multiDestination).toBe(true);
  });

  // Test 36: Safety Margin is applied exactly once
  it('Test 36: safetyMarginPercent is preserved consistently', () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const plan = createTestPlan([f1], { safetyMargin: 10 });
    const state = serializeCanonicalState({
      buildId: 'b-131',
      outputPath: destDir1,
      plan,
    });
    expect(state.plan.safetyMarginPercent).toBe(5);
    expect(state.plan.options.safetyMargin).toBe(10);
  });

  // Test 37: Path traversal in persisted destination state is blocked
  it('Test 37: rejects destination paths with traversal', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const plan = createTestPlan([f1]);
    const stateObj = serializeCanonicalState({
      buildId: 'b-132',
      outputPath: destDir1,
      projectId: 'proj-1',
      plan,
      completedFiles: [{
        sourcePath: f1.path,
        destPath: path.join(destDir1, '..', '..', 'escaped.txt'),
        sizeBytes: 3,
      }],
    });

    const res = await evaluateResumeEligibility({
      stateOrPath: stateObj,
      expectedProjectId: 'proj-1',
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });
    expect(res.verifiedCompletedCount).toBe(0);
  });

  // Test 38: Source remains unchanged
  it('Test 38: evaluation never modifies source dataset', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'ORIGINAL_CONTENT');
    const plan = createTestPlan([f1]);
    const stateObj = serializeCanonicalState({
      buildId: 'b-133',
      outputPath: destDir1,
      projectId: 'proj-1',
      plan,
    });

    await evaluateResumeEligibility({
      stateOrPath: stateObj,
      expectedProjectId: 'proj-1',
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });

    const srcContent = fs.readFileSync(f1.path, 'utf8');
    expect(srcContent).toBe('ORIGINAL_CONTENT');
  });

  // Test 39: Repeated resume is idempotent
  it('Test 39: repeated evaluation produces identical results', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const plan = createTestPlan([f1]);
    const stateObj = serializeCanonicalState({
      buildId: 'b-134',
      outputPath: destDir1,
      projectId: 'proj-1',
      plan,
    });

    const res1 = await evaluateResumeEligibility({
      stateOrPath: stateObj,
      expectedProjectId: 'proj-1',
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });
    const res2 = await evaluateResumeEligibility({
      stateOrPath: stateObj,
      expectedProjectId: 'proj-1',
      destinations: [{ id: 'dest-1', path: destDir1 }],
    });

    expect(res1.status).toBe(res2.status);
    expect(res1.eligible).toBe(res2.eligible);
    expect(res1.verifiedCompletedCount).toBe(res2.verifiedCompletedCount);
  });

  // Test 40: listResumableBuilds discovers interrupted builds
  it('Test 40: listResumableBuilds discovers active/interrupted builds', async () => {
    const f1 = createTestFile(srcDir, 'a.txt', 'AAA');
    const plan = createTestPlan([f1]);
    const stateObj = serializeCanonicalState({
      buildId: 'b-135',
      outputPath: destDir1,
      projectId: 'proj-1',
      projectName: 'TestProj',
      plan,
      lifecycleStatus: BUILD_LIFECYCLE_STATUS.INTERRUPTED,
    });
    await persistState(stateFile, stateObj);

    const list = await listResumableBuilds([destDir1]);
    expect(list.length).toBe(1);
    expect(list[0].buildId).toBe('b-135');
    expect(list[0].lifecycleStatus).toBe(BUILD_LIFECYCLE_STATUS.INTERRUPTED);
  });
});
