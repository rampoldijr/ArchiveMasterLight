const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const {
  evaluateFinalClosureEligibility,
  closeArchive,
  CLOSURE_STATUS,
  CLOSURE_CODES,
} = require('../finalClosure.cjs');

const archiveIndex = require('../archiveIndex.cjs');
const buildPersistence = require('../buildPersistence.cjs');
const postBuildVerification = require('../postBuildVerification.cjs');
const reconciliation = require('../reconciliation.cjs');

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

describe('MB50.14 — Final .archive Closure Engine', () => {
  let tmpRoot;
  let srcDir;
  let destA;
  let destB;
  let disc1Dir;

  let file1;
  let file2;
  let buf1;
  let buf2;
  let hash1;
  let hash2;

  let destFile1;
  let destFile2;

  let validPlan;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'am-closure-unit-'));
    srcDir = path.join(tmpRoot, 'source');
    destA = path.join(tmpRoot, 'destA');
    destB = path.join(tmpRoot, 'destB');
    disc1Dir = path.join(destA, 'TestProject - Disc 1');

    fs.mkdirSync(srcDir, { recursive: true });
    fs.mkdirSync(destA, { recursive: true });
    fs.mkdirSync(destB, { recursive: true });
    fs.mkdirSync(disc1Dir, { recursive: true });

    file1 = path.join(srcDir, 'photo1.jpg');
    file2 = path.join(srcDir, 'doc2.pdf');
    buf1 = Buffer.from('TEST_PHOTO_1_CONTENT');
    buf2 = Buffer.from('TEST_DOC_2_CONTENT');
    fs.writeFileSync(file1, buf1);
    fs.writeFileSync(file2, buf2);

    hash1 = sha256(buf1);
    hash2 = sha256(buf2);

    destFile1 = path.join(disc1Dir, 'photo1.jpg');
    destFile2 = path.join(disc1Dir, 'doc2.pdf');
    fs.writeFileSync(destFile1, buf1);
    fs.writeFileSync(destFile2, buf2);

    validPlan = {
      projectId: 'proj-closure-1',
      projectName: 'TestProject',
      projectBaseName: 'TestProject',
      outputPath: destA,
      totalFiles: 2,
      totalBytes: buf1.length + buf2.length,
      discs: [
        {
          discLabel: 'Disc 1',
          discNumber: 1,
          destinationId: 'dest-1',
          destinationPath: destA,
          files: [
            {
              name: 'photo1.jpg',
              path: file1,
              destPath: destFile1,
              archivedRelPath: 'photo1.jpg',
              sizeBytes: buf1.length,
              size: buf1.length,
              sha256: hash1,
              date: '2026-09-09',
            },
            {
              name: 'doc2.pdf',
              path: file2,
              destPath: destFile2,
              archivedRelPath: 'doc2.pdf',
              sizeBytes: buf2.length,
              size: buf2.length,
              sha256: hash2,
              date: '2026-09-09',
            },
          ],
        },
      ],
    };
  });

  afterEach(() => {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {}
  });

  // Test 1: Fully valid archive → closure eligible
  it('Test 1: Fully valid archive → closure eligible', async () => {
    const report = await evaluateFinalClosureEligibility({
      plan: validPlan,
      destinations: [{ id: 'dest-1', path: destA, order: 0 }],
      projectId: validPlan.projectId,
      outputPath: destA,
    });

    expect(report.ok).toBe(true);
    expect(report.status).toBe(CLOSURE_STATUS.ELIGIBLE);
    expect(report.eligible).toBe(true);
    expect(report.alreadyClosed).toBe(false);
  });

  // Test 2: Fully valid archive → final closure succeeds
  it('Test 2: Fully valid archive → final closure succeeds', async () => {
    const result = await closeArchive({
      plan: validPlan,
      destinations: [{ id: 'dest-1', path: destA, order: 0 }],
      projectId: validPlan.projectId,
      outputPath: destA,
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe(CLOSURE_STATUS.CLOSED);
    expect(result.sealed).toBe(true);
    expect(result.alreadyClosed).toBe(false);
    expect(result.archivePath).toBeTruthy();
    expect(fs.existsSync(result.archivePath)).toBe(true);

    const index = await archiveIndex.loadIndex(result.archivePath);
    expect(index.project.status).toBe('closed');
    expect(index.closure.sealed).toBe(true);
    expect(index.closure.projectId).toBe(validPlan.projectId);
  });

  // Test 3: Already closed archive → idempotent safe result
  it('Test 3: Already closed archive → idempotent safe result', async () => {
    const firstResult = await closeArchive({
      plan: validPlan,
      destinations: [{ id: 'dest-1', path: destA, order: 0 }],
      projectId: validPlan.projectId,
      outputPath: destA,
    });
    expect(firstResult.ok).toBe(true);

    // Second call should return ALREADY_CLOSED safely
    const secondResult = await closeArchive({
      plan: validPlan,
      destinations: [{ id: 'dest-1', path: destA, order: 0 }],
      projectId: validPlan.projectId,
      outputPath: destA,
    });

    expect(secondResult.ok).toBe(true);
    expect(secondResult.status).toBe(CLOSURE_STATUS.ALREADY_CLOSED);
    expect(secondResult.alreadyClosed).toBe(true);
    expect(secondResult.sealed).toBe(true);
  });

  // Test 4: Incomplete build → closure blocked
  it('Test 4: Incomplete build → closure blocked', async () => {
    const incompletePlan = {
      ...validPlan,
      totalFiles: 3,
      discs: [
        {
          ...validPlan.discs[0],
          files: [
            ...validPlan.discs[0].files,
            {
              name: 'missing.txt',
              path: path.join(srcDir, 'missing.txt'),
              destPath: path.join(disc1Dir, 'missing.txt'),
              sizeBytes: 100,
              sha256: 'fakehash',
            },
          ],
        },
      ],
    };

    const report = await evaluateFinalClosureEligibility({
      plan: incompletePlan,
      destinations: [{ id: 'dest-1', path: destA, order: 0 }],
      projectId: incompletePlan.projectId,
      outputPath: destA,
    });

    expect(report.ok).toBe(false);
    expect(report.status).toBe(CLOSURE_STATUS.BLOCKED);
    expect(report.eligible).toBe(false);
  });

  // Test 5: Missing required file → closure blocked
  it('Test 5: Missing required file → closure blocked', async () => {
    fs.unlinkSync(destFile1);

    const report = await evaluateFinalClosureEligibility({
      plan: validPlan,
      destinations: [{ id: 'dest-1', path: destA, order: 0 }],
      projectId: validPlan.projectId,
      outputPath: destA,
    });

    expect(report.ok).toBe(false);
    expect(report.status).toBe(CLOSURE_STATUS.BLOCKED);
  });

  // Test 6: SHA-256 conflict → closure blocked
  it('Test 6: SHA-256 conflict → closure blocked', async () => {
    fs.writeFileSync(destFile1, Buffer.from('TAMPERED_CONTENT_CORRUPTED'));

    const report = await evaluateFinalClosureEligibility({
      plan: validPlan,
      destinations: [{ id: 'dest-1', path: destA, order: 0 }],
      projectId: validPlan.projectId,
      outputPath: destA,
    });

    expect(report.ok).toBe(false);
    expect(report.status).toBe(CLOSURE_STATUS.BLOCKED);
  });

  // Test 7: Size mismatch → closure blocked
  it('Test 7: Size mismatch → closure blocked', async () => {
    fs.writeFileSync(destFile2, Buffer.from('SHORT'));

    const report = await evaluateFinalClosureEligibility({
      plan: validPlan,
      destinations: [{ id: 'dest-1', path: destA, order: 0 }],
      projectId: validPlan.projectId,
      outputPath: destA,
    });

    expect(report.ok).toBe(false);
    expect(report.status).toBe(CLOSURE_STATUS.BLOCKED);
  });

  // Test 8: Unexpected physical file → correct closure behavior according to reconciliation policy
  it('Test 8: Unexpected physical file → reconciled with warnings allows closure with non-blocking warning', async () => {
    const unexp = path.join(disc1Dir, 'extra_note.txt');
    fs.writeFileSync(unexp, 'extra content');

    const report = await evaluateFinalClosureEligibility({
      plan: validPlan,
      destinations: [{ id: 'dest-1', path: destA, order: 0 }],
      projectId: validPlan.projectId,
      outputPath: destA,
    });

    expect(report.ok).toBe(true);
    expect(report.status).toBe(CLOSURE_STATUS.ELIGIBLE);
  });

  // Test 9: .part file remains → closure blocked
  it('Test 9: .part file remains → closure blocked', async () => {
    const partFile = path.join(disc1Dir, 'unfinished.dat.part');
    fs.writeFileSync(partFile, 'half written');

    const report = await evaluateFinalClosureEligibility({
      plan: {
        ...validPlan,
        totalFiles: 3,
        discs: [{
          ...validPlan.discs[0],
          files: [
            ...validPlan.discs[0].files,
            { name: 'unfinished.dat', path: path.join(srcDir, 'unfinished.dat'), destPath: path.join(disc1Dir, 'unfinished.dat'), sizeBytes: 100, sha256: 'fake' },
          ],
        }],
      },
      destinations: [{ id: 'dest-1', path: destA, order: 0 }],
      projectId: validPlan.projectId,
      outputPath: destA,
    });

    expect(report.ok).toBe(false);
    expect(report.status).toBe(CLOSURE_STATUS.BLOCKED);
  });

  // Test 10: Persistence mismatch → closure blocked
  it('Test 10: Persistence mismatch → closure blocked', async () => {
    const stateFile = path.join(destA, '.archive-state.json');
    fs.writeFileSync(stateFile, JSON.stringify({
      schemaVersion: 1,
      buildId: 'build-diff',
      projectId: 'FOREIGN_PROJECT_ID',
      projectName: 'ForeignProject',
      plan: validPlan,
    }));

    const report = await evaluateFinalClosureEligibility({
      plan: validPlan,
      destinations: [{ id: 'dest-1', path: destA, order: 0 }],
      projectId: validPlan.projectId,
      outputPath: destA,
      buildState: stateFile,
    });

    expect(report.ok).toBe(false);
    expect(['BLOCKED', 'UNSAFE']).toContain(report.status);
  });

  // Test 11: Destination unavailable → closure blocked
  it('Test 11: Destination unavailable → closure blocked', async () => {
    const nonExistent = path.join(tmpRoot, 'does_not_exist_folder');

    const report = await evaluateFinalClosureEligibility({
      plan: validPlan,
      destinations: [{ id: 'dest-1', path: nonExistent, order: 0 }],
      projectId: validPlan.projectId,
      outputPath: nonExistent,
    });

    expect(report.ok).toBe(false);
    expect(report.status).toBe(CLOSURE_STATUS.BLOCKED);
  });

  // Test 12: Destination physical identity changed → closure blocked
  it('Test 12: Destination physical identity changed → closure blocked', async () => {
    const report = await evaluateFinalClosureEligibility({
      plan: validPlan,
      destinations: [{ id: 'dest-1', path: destA, order: 0, mediaId: 'changed_media_uuid_xyz' }],
      projectId: validPlan.projectId,
      outputPath: destA,
    });

    expect(report.ok).toBe(false);
    expect(report.status).toBe(CLOSURE_STATUS.UNSAFE);
  });

  // Test 13: Foreign .archive → closure blocked
  it('Test 13: Foreign .archive → closure blocked', async () => {
    const foreignArchive = path.join(destA, archiveIndex.archiveFileName('ForeignProject'));
    fs.writeFileSync(foreignArchive, JSON.stringify({
      schemaVersion: 1,
      projectId: 'foreign-id-999',
      projectName: 'ForeignProject',
    }));

    const report = await evaluateFinalClosureEligibility({
      plan: validPlan,
      destinations: [{ id: 'dest-1', path: destA, order: 0 }],
      projectId: validPlan.projectId,
      outputPath: destA,
    });

    expect(report.ok).toBe(false);
    expect(report.status).toBe(CLOSURE_STATUS.UNSAFE);
  });

  // Test 14: Plan identity mismatch → closure blocked
  it('Test 14: Plan identity mismatch → closure blocked', async () => {
    const invalidPlan = { ...validPlan, discs: [] };

    const report = await evaluateFinalClosureEligibility({
      plan: invalidPlan,
      destinations: [{ id: 'dest-1', path: destA, order: 0 }],
      projectId: validPlan.projectId,
      outputPath: destA,
    });

    expect(report.ok).toBe(false);
    expect(report.status).toBe(CLOSURE_STATUS.INVALID_STATE);
  });

  // Test 15: Source identity mismatch → closure blocked
  it('Test 15: Source identity mismatch → closure blocked when files altered', async () => {
    const report = await evaluateFinalClosureEligibility({
      plan: validPlan,
      destinations: [{ id: 'dest-1', path: destA, order: 0 }],
      projectId: validPlan.projectId,
      outputPath: destA,
      sourceFingerprint: 'different_source_fingerprint_xyz',
    });

    expect(report.ok).toBe(false);
    expect(report.status).toBe(CLOSURE_STATUS.BLOCKED);
    expect(report.issues.some((i) => i.code === CLOSURE_CODES.SOURCE_IDENTITY_MISMATCH)).toBe(true);
  });

  // Test 16: Reconciliation RECONCILED → eligible where all other evidence is valid
  it('Test 16: Reconciliation RECONCILED → eligible where all other evidence is valid', async () => {
    const rResult = await reconciliation.reconcileArchiveState({
      plan: validPlan,
      destinations: [{ id: 'dest-1', path: destA, order: 0 }],
      projectId: validPlan.projectId,
      outputPath: destA,
    });
    expect(rResult.status).toBe(reconciliation.RECONCIATION_STATUS?.RECONCILED || 'RECONCILED');

    const report = await evaluateFinalClosureEligibility({
      plan: validPlan,
      destinations: [{ id: 'dest-1', path: destA, order: 0 }],
      projectId: validPlan.projectId,
      outputPath: destA,
      reconciliationResult: rResult,
    });

    expect(report.ok).toBe(true);
    expect(report.status).toBe(CLOSURE_STATUS.ELIGIBLE);
  });

  // Test 17: Reconciliation INCOMPLETE → blocked
  it('Test 17: Reconciliation INCOMPLETE → blocked', async () => {
    const rResult = {
      status: 'INCOMPLETE',
      summary: { missingCount: 1 },
    };

    const report = await evaluateFinalClosureEligibility({
      plan: validPlan,
      destinations: [{ id: 'dest-1', path: destA, order: 0 }],
      projectId: validPlan.projectId,
      outputPath: destA,
      reconciliationResult: rResult,
    });

    expect(report.ok).toBe(false);
    expect(report.status).toBe(CLOSURE_STATUS.BLOCKED);
  });

  // Test 18: Reconciliation REQUIRES_ACTION → blocked
  it('Test 18: Reconciliation REQUIRES_ACTION → blocked', async () => {
    const rResult = {
      status: 'REQUIRES_ACTION',
      summary: { actionRequired: true },
    };

    const report = await evaluateFinalClosureEligibility({
      plan: validPlan,
      destinations: [{ id: 'dest-1', path: destA, order: 0 }],
      projectId: validPlan.projectId,
      outputPath: destA,
      reconciliationResult: rResult,
    });

    expect(report.ok).toBe(false);
    expect(report.status).toBe(CLOSURE_STATUS.BLOCKED);
  });

  // Test 19: Reconciliation UNSAFE → blocked
  it('Test 19: Reconciliation UNSAFE → blocked', async () => {
    const rResult = {
      status: 'UNSAFE',
      summary: { unsafeCount: 1 },
    };

    const report = await evaluateFinalClosureEligibility({
      plan: validPlan,
      destinations: [{ id: 'dest-1', path: destA, order: 0 }],
      projectId: validPlan.projectId,
      outputPath: destA,
      reconciliationResult: rResult,
    });

    expect(report.ok).toBe(false);
    expect(report.status).toBe(CLOSURE_STATUS.UNSAFE);
  });

  // Test 20: Canonical archive index inconsistent → blocked
  it('Test 20: Canonical archive index inconsistent → blocked', async () => {
    const rootArchivePath = path.join(destA, archiveIndex.archiveFileName(validPlan.projectName));
    fs.writeFileSync(rootArchivePath, '{ invalid JSON content');

    const report = await evaluateFinalClosureEligibility({
      plan: validPlan,
      destinations: [{ id: 'dest-1', path: destA, order: 0 }],
      projectId: validPlan.projectId,
      outputPath: destA,
    });

    expect(report.ok).toBe(false);
    expect(report.status).toBe(CLOSURE_STATUS.BLOCKED);
  });

  // Test 21: Excluded duplicate remains excluded
  it('Test 21: Excluded duplicate remains excluded and not counted as missing', async () => {
    const dupPlan = {
      ...validPlan,
      duplicateCount: 1,
      excludedCount: 1,
    };

    const report = await evaluateFinalClosureEligibility({
      plan: dupPlan,
      destinations: [{ id: 'dest-1', path: destA, order: 0 }],
      projectId: dupPlan.projectId,
      outputPath: destA,
    });

    expect(report.ok).toBe(true);
    expect(report.status).toBe(CLOSURE_STATUS.ELIGIBLE);
  });

  // Test 22: Never Split a Day violation → blocked
  it('Test 22: Never Split a Day violation → blocked if reconciliation reports discrepancy', async () => {
    const rResult = {
      status: 'BLOCKED',
      discrepancies: [{ code: 'NEVER_SPLIT_DAY_VIOLATION', message: 'Day split across discs' }],
    };

    const report = await evaluateFinalClosureEligibility({
      plan: validPlan,
      destinations: [{ id: 'dest-1', path: destA, order: 0 }],
      projectId: validPlan.projectId,
      outputPath: destA,
      reconciliationResult: rResult,
    });

    expect(report.ok).toBe(false);
    expect(report.status).toBe(CLOSURE_STATUS.BLOCKED);
  });

  // Test 23: Safety Margin remains represented exactly once
  it('Test 23: Safety Margin remains represented exactly once', async () => {
    const destRecord = {
      id: 'dest-1',
      path: destA,
      order: 0,
      safetyMarginPercent: 5,
    };

    const result = await closeArchive({
      plan: validPlan,
      destinations: [destRecord],
      projectId: validPlan.projectId,
      outputPath: destA,
    });

    expect(result.ok).toBe(true);
    const index = await archiveIndex.loadIndex(result.archivePath);
    expect(index.destinations[0].safetyMarginPercent).toBe(5);
  });

  // Test 24: Completed physical files are not rewritten
  it('Test 24: Completed physical files are not rewritten', async () => {
    const mtime1 = fs.statSync(destFile1).mtimeMs;
    const mtime2 = fs.statSync(destFile2).mtimeMs;

    const result = await closeArchive({
      plan: validPlan,
      destinations: [{ id: 'dest-1', path: destA, order: 0 }],
      projectId: validPlan.projectId,
      outputPath: destA,
    });

    expect(result.ok).toBe(true);
    const afterMtime1 = fs.statSync(destFile1).mtimeMs;
    const afterMtime2 = fs.statSync(destFile2).mtimeMs;

    expect(afterMtime1).toBe(mtime1);
    expect(afterMtime2).toBe(mtime2);
  });

  // Test 25: Source remains unchanged
  it('Test 25: Source remains unchanged', async () => {
    const srcStat1 = fs.statSync(file1);
    const srcStat2 = fs.statSync(file2);

    const result = await closeArchive({
      plan: validPlan,
      destinations: [{ id: 'dest-1', path: destA, order: 0 }],
      projectId: validPlan.projectId,
      outputPath: destA,
    });

    expect(result.ok).toBe(true);
    expect(fs.statSync(file1).size).toBe(srcStat1.size);
    expect(fs.statSync(file2).size).toBe(srcStat2.size);
  });

  // Test 26: Closure writes metadata/index only, not archive content files
  it('Test 26: Closure writes metadata/index only, not archive content files', async () => {
    const filesBefore = fs.readdirSync(disc1Dir);

    const result = await closeArchive({
      plan: validPlan,
      destinations: [{ id: 'dest-1', path: destA, order: 0 }],
      projectId: validPlan.projectId,
      outputPath: destA,
    });

    expect(result.ok).toBe(true);
    const filesAfter = fs.readdirSync(disc1Dir);

    // Only canonical .archive index added to Disc 1, no duplicate payload files
    const contentFiles = filesAfter.filter((f) => !f.endsWith('.archive'));
    expect(contentFiles.sort()).toEqual(filesBefore.sort());
  });

  // Test 27: Closure serialization is atomic
  it('Test 27: Closure serialization is atomic without leaving .tmp files', async () => {
    const result = await closeArchive({
      plan: validPlan,
      destinations: [{ id: 'dest-1', path: destA, order: 0 }],
      projectId: validPlan.projectId,
      outputPath: destA,
    });

    expect(result.ok).toBe(true);
    const rootFiles = fs.readdirSync(destA);
    const tmpFiles = rootFiles.filter((f) => f.endsWith('.tmp'));
    expect(tmpFiles.length).toBe(0);
  });

  // Test 28: Closure state survives process restart
  it('Test 28: Closure state survives process restart (re-loading from disk)', async () => {
    const result = await closeArchive({
      plan: validPlan,
      destinations: [{ id: 'dest-1', path: destA, order: 0 }],
      projectId: validPlan.projectId,
      outputPath: destA,
    });
    expect(result.ok).toBe(true);

    const reloaded = await archiveIndex.loadIndex(result.archivePath);
    expect(reloaded.project.status).toBe('closed');
    expect(reloaded.closure.sealed).toBe(true);
    expect(reloaded.closure.closureHash).toBeTruthy();
  });

  // Test 29: Same input state produces identical eligibility result
  it('Test 29: Same input state produces identical eligibility result', async () => {
    const report1 = await evaluateFinalClosureEligibility({
      plan: validPlan,
      destinations: [{ id: 'dest-1', path: destA, order: 0 }],
      projectId: validPlan.projectId,
      outputPath: destA,
    });

    const report2 = await evaluateFinalClosureEligibility({
      plan: validPlan,
      destinations: [{ id: 'dest-1', path: destA, order: 0 }],
      projectId: validPlan.projectId,
      outputPath: destA,
    });

    expect(report1.status).toBe(report2.status);
    expect(report1.eligible).toBe(report2.eligible);
    expect(report1.sourceFingerprint).toBe(report2.sourceFingerprint);
    expect(report1.planFingerprint).toBe(report2.planFingerprint);
  });

  // Test 30: Malicious archive/destination path traversal is blocked
  it('Test 30: Malicious archive/destination path traversal is blocked', async () => {
    const traversalPlan = {
      ...validPlan,
      discs: [
        {
          ...validPlan.discs[0],
          files: [
            {
              name: 'evil.txt',
              path: file1,
              destPath: '../escape/evil.txt',
              sizeBytes: 10,
            },
          ],
        },
      ],
    };

    const report = await evaluateFinalClosureEligibility({
      plan: traversalPlan,
      destinations: [{ id: 'dest-1', path: destA, order: 0 }],
      projectId: traversalPlan.projectId,
      outputPath: destA,
    });

    expect(report.ok).toBe(false);
    expect(report.status).toBe(CLOSURE_STATUS.UNSAFE);
  });

  // Test 31: Attempt to mutate an already closed archive is blocked
  it('Test 31: Attempt to mutate an already closed archive is blocked in normal build/persistence', async () => {
    await closeArchive({
      plan: validPlan,
      destinations: [{ id: 'dest-1', path: destA, order: 0 }],
      projectId: validPlan.projectId,
      outputPath: destA,
    });

    const resumable = await buildPersistence.listResumableBuilds([destA]);
    expect(resumable.length).toBe(0);
  });

  // Test 32: Failed closure write does not report false completion
  it('Test 32: Failed closure write does not report false completion', async () => {
    // If root output path is a file, atomic write to it as a directory will fail
    const invalidOutputPath = path.join(destA, 'fake_file_as_dir');
    fs.writeFileSync(invalidOutputPath, 'not a dir');

    const result = await closeArchive({
      plan: validPlan,
      destinations: [{ id: 'dest-1', path: invalidOutputPath, order: 0 }],
      projectId: validPlan.projectId,
      outputPath: invalidOutputPath,
    });

    expect(result.ok).toBe(false);
    expect(result.sealed).toBe(false);
  });

  // Test 33: Successful closure re-read confirms canonical closed state
  it('Test 33: Successful closure re-read confirms canonical closed state', async () => {
    const result = await closeArchive({
      plan: validPlan,
      destinations: [{ id: 'dest-1', path: destA, order: 0 }],
      projectId: validPlan.projectId,
      outputPath: destA,
    });

    expect(result.ok).toBe(true);
    expect(result.closureRecord).toBeTruthy();
    expect(result.closureRecord.sealed).toBe(true);
  });

  // Test 34: Closure does not create duplicate .archive indexes
  it('Test 34: Closure does not create duplicate .archive indexes', async () => {
    const result = await closeArchive({
      plan: validPlan,
      destinations: [{ id: 'dest-1', path: destA, order: 0 }],
      projectId: validPlan.projectId,
      outputPath: destA,
    });

    expect(result.ok).toBe(true);
    const rootFiles = fs.readdirSync(destA);
    const archiveFiles = rootFiles.filter((f) => f.endsWith('.archive'));
    expect(archiveFiles.length).toBe(1);
    expect(archiveFiles[0]).toBe(archiveIndex.archiveFileName(validPlan.projectName));
  });
});
