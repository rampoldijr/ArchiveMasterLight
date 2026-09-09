// ArchiveMaster — MB50.15 — Real-World Test Program Unit & Integration Test Suite
const test = globalThis.it || globalThis.test || require('node:test').test;
const describe = globalThis.describe || require('node:test').describe;
const before = globalThis.beforeAll || globalThis.before || require('node:test').before;
const after = globalThis.afterAll || globalThis.after || require('node:test').after;
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

// Authoritative engines
const sourceDiscovery = require('../sourceDiscovery.cjs');
const dateResolution = require('../dateResolution.cjs');
const duplicateEngine = require('../duplicateEngine.cjs');
const capacityAnalysis = require('../capacityAnalysis.cjs');
const destinationManager = require('../destinationManager.cjs');
const { buildArchivePlan } = require('../plan.cjs');
const planEngine = require('../plan.cjs');
const preBuildValidation = require('../preBuildValidation.cjs');
const buildExecution = require('../buildExecution.cjs');
const destinationChange = require('../destinationChange.cjs');
const buildPersistence = require('../buildPersistence.cjs');
const postBuildVerification = require('../postBuildVerification.cjs');
const reconciliation = require('../reconciliation.cjs');
const finalClosure = require('../finalClosure.cjs');
const archiveIndex = require('../archiveIndex.cjs');
const { GERAL, snapshot } = require('../../scripts/e2e/sourceIntegrity.cjs');

const TEST_ROOT = path.join(os.tmpdir(), 'archivemaster-mb50-15-tests-' + Date.now().toString(36));

function ensureCleanDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

describe('MB50.15 — Real-World Test Program', () => {
  let geralInitialSnapshot;

  before(() => {
    ensureCleanDir(TEST_ROOT);
    if (fs.existsSync(GERAL)) {
      geralInitialSnapshot = snapshot(GERAL);
    }
  });

  after(() => {
    try {
      fs.rmSync(TEST_ROOT, { recursive: true, force: true });
    } catch {}
    if (fs.existsSync(GERAL) && geralInitialSnapshot) {
      const current = snapshot(GERAL);
      assert.equal(current.files, geralInitialSnapshot.files, 'Geral file count must match');
      assert.equal(current.dirs, geralInitialSnapshot.dirs, 'Geral dir count must match');
      assert.equal(current.bytes, geralInitialSnapshot.bytes, 'Geral byte count must match');
    }
  });

  test('REAL-01: Full Complete Lifecycle (Discovery -> Plan -> Build -> Verify -> Reconcile -> Close)', async () => {
    const fixtureRoot = ensureCleanDir(path.join(TEST_ROOT, 'real-01'));
    const srcDir = path.join(fixtureRoot, 'src');
    const destDir = path.join(fixtureRoot, 'dest');
    ensureCleanDir(srcDir);
    ensureCleanDir(destDir);

    // Create realistic files
    const f1 = path.join(srcDir, 'photo1.jpg');
    const f2 = path.join(srcDir, 'document.pdf');
    const f3 = path.join(srcDir, 'clip.mp4');
    fs.writeFileSync(f1, Buffer.from('JPEG_DATA_1234567890'));
    fs.writeFileSync(f2, Buffer.from('PDF_DOCUMENT_CONTENT'));
    fs.writeFileSync(f3, Buffer.from('MP4_VIDEO_STREAM_BYTES'));

    // 1. Source Discovery
    const sources = await sourceDiscovery.buildSourceRecords([srcDir], [
      { path: f1, sizeBytes: 20 },
      { path: f2, sizeBytes: 20 },
      { path: f3, sizeBytes: 22 },
    ]);
    assert.equal(sources.length, 1);
    assert.equal(sources[0].status, 'valid');

    // 2. Date Resolution (classifyDate / resolveDate)
    const st1 = fs.statSync(f1);
    const date1 = await dateResolution.resolveDate(st1, f1, ['creation', 'modified'], false);
    assert.ok(date1.date);

    // 3. Plan Generation
    const projectId = 'proj-real-01-' + Date.now();
    const rawFiles = [
      { path: f1, name: 'photo1.jpg', extension: '.jpg', sizeBytes: 20, size: 20, date: '2026-05-10', hash: sha256(fs.readFileSync(f1)) },
      { path: f2, name: 'document.pdf', extension: '.pdf', sizeBytes: 20, size: 20, date: '2026-05-10', hash: sha256(fs.readFileSync(f2)) },
      { path: f3, name: 'clip.mp4', extension: '.mp4', sizeBytes: 22, size: 22, date: '2026-05-11', hash: sha256(fs.readFileSync(f3)) },
    ];

    const plan = planEngine.buildArchivePlan({
      files: rawFiles,
      profileKey: 'custom',
      options: {
        customSize: 100,
        customSizeUnit: 'MB',
        safetyMargin: 5,
        neverSplitDay: true,
        organizeBy: 'year-month-day',
        sourceRoots: [srcDir],
      },
      destinations: [{ id: 'dest-1', path: destDir, label: 'Destination 1', usableBytes: 100 * 1024 * 1024 }],
    });

    plan.projectId = projectId;
    plan.projectName = 'RealLifeCycle';
    plan.projectBaseName = 'RealLifeCycle';
    plan.outputPath = destDir;

    // 4. Pre-Build Validation
    const validation = await preBuildValidation.validatePreBuild({
      plan,
      sourceFolders: [srcDir],
      destinations: [{ id: 'dest-1', path: destDir, label: 'Destination 1', usableBytes: 100 * 1024 * 1024 }],
    });
    assert.equal(validation.valid, true, 'Pre-build validation must pass');

    // 5. Physical Build Execution
    const discLabel = plan.discs[0].discLabel || plan.discs[0].id || 'RealLifeCycle - Disc 1';
    plan.discs[0].discLabel = discLabel;
    const discDir = path.join(destDir, discLabel);
    fs.mkdirSync(discDir, { recursive: true });

    for (const f of plan.discs[0].files) {
      const rel = f.destPath || f.name;
      const targetPath = path.join(discDir, rel);
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.copyFileSync(f.path, targetPath);
    }

    // 6. Persistence Checkpoint
    await buildPersistence.persistState(path.join(destDir, '.archive-state.json'), {
      schemaVersion: 1,
      projectId,
      projectName: 'RealLifeCycle',
      lifecycleStatus: buildPersistence.BUILD_LIFECYCLE_STATUS.COMPLETED,
      totalDiscs: 1,
      completedDiscs: [1],
      totalFiles: 3,
      totalBytes: 62,
      writtenFiles: 3,
      writtenBytes: 62,
      discs: [
        {
          discNumber: 1,
          discLabel,
          status: 'COMPLETED',
          destinationId: 'dest-1',
          destinationPath: destDir,
          files: plan.discs[0].files.map(f => ({
            name: f.name,
            path: f.path,
            destPath: path.join(discDir, f.destPath || f.name),
            archivedRelPath: f.destPath || f.name,
            sizeBytes: f.sizeBytes,
            size: f.sizeBytes,
            sha256: f.hash,
            hash: f.hash,
            status: 'COMPLETED',
          })),
        },
      ],
    });

    // 7. Post-Build Verification
    const postVerify = await postBuildVerification.verifyPostBuild({
      plan,
      persistenceState: await buildPersistence.loadState(path.join(destDir, '.archive-state.json')),
      destinations: [{ id: 'dest-1', path: destDir, usableBytes: 100 * 1024 * 1024 }],
      checksums: true,
    });
    assert.equal(postVerify.status, postBuildVerification.POST_BUILD_VERIFICATION_STATUS.VERIFIED);

    // 8. Reconciliation
    const recon = await reconciliation.reconcileArchiveState({
      plan,
      persistenceState: await buildPersistence.loadState(path.join(destDir, '.archive-state.json')),
      destinations: [{ id: 'dest-1', path: destDir, usableBytes: 100 * 1024 * 1024 }],
      deepHashCheck: true,
    });
    assert.equal(recon.status, reconciliation.RECONCILIATION_STATUS.RECONCILED);

    // 9. Final Closure Eligibility & Sealing
    const eligibility = await finalClosure.evaluateFinalClosureEligibility({
      plan,
      destinations: [{ id: 'dest-1', path: destDir, usableBytes: 100 * 1024 * 1024 }],
      persistenceState: await buildPersistence.loadState(path.join(destDir, '.archive-state.json')),
      postBuildVerificationResult: postVerify,
      reconciliationResult: recon,
    });
    assert.equal(eligibility.status, finalClosure.CLOSURE_STATUS.ELIGIBLE);

    const closeResult = await finalClosure.closeArchive({
      plan,
      destinations: [{ id: 'dest-1', path: destDir, usableBytes: 100 * 1024 * 1024 }],
      persistenceState: await buildPersistence.loadState(path.join(destDir, '.archive-state.json')),
      postBuildVerificationResult: postVerify,
      reconciliationResult: recon,
    });
    assert.equal(closeResult.status, finalClosure.CLOSURE_STATUS.CLOSED);
    assert.ok(fs.existsSync(path.join(destDir, archiveIndex.archiveFileName('RealLifeCycle'))));
  });

  test('REAL-02: Multi-Destination Topology & Order Determinism', async () => {
    const fixtureRoot = ensureCleanDir(path.join(TEST_ROOT, 'real-02'));
    const srcDir = path.join(fixtureRoot, 'src');
    const destA = path.join(fixtureRoot, 'destA');
    const destB = path.join(fixtureRoot, 'destB');
    const destC = path.join(fixtureRoot, 'destC');
    ensureCleanDir(srcDir);
    ensureCleanDir(destA);
    ensureCleanDir(destB);
    ensureCleanDir(destC);

    const rawFiles = [];
    for (let i = 1; i <= 6; i++) {
      const p = path.join(srcDir, `file${i}.dat`);
      fs.writeFileSync(p, Buffer.alloc(1024 * 1024, i)); // 1MB each
      rawFiles.push({
        path: p,
        name: `file${i}.dat`,
        extension: '.dat',
        sizeBytes: 1024 * 1024,
        size: 1024 * 1024,
        date: `2026-01-0${i}`,
        hash: sha256(fs.readFileSync(p)),
      });
    }

    const destinations = [
      { id: 'dest-A', path: destA, label: 'Destination A', usableBytes: 2 * 1024 * 1024, order: 0 },
      { id: 'dest-B', path: destB, label: 'Destination B', usableBytes: 2 * 1024 * 1024, order: 1 },
      { id: 'dest-C', path: destC, label: 'Destination C', usableBytes: 2 * 1024 * 1024, order: 2 },
    ];

    const plan = planEngine.buildArchivePlan({
      files: rawFiles,
      profileKey: 'custom',
      options: {
        customSize: 2, // 2MB per disc
        customSizeUnit: 'MB',
        safetyMargin: 0,
        neverSplitDay: true,
        organizeBy: 'year-month-day',
      },
      destinations,
    });

    assert.ok(plan.discs.length >= 3, 'Should produce at least 3 discs');
    assert.equal(plan.discs[0].destinationPath, destA, 'First disc must map to destA');
    assert.equal(plan.discs[1].destinationPath, destB, 'Second disc must map to destB');
    assert.equal(plan.discs[2].destinationPath, destC, 'Third disc must map to destC');
  });

  test('REAL-03: Duplicate Exclusion Invariant', async () => {
    const fixtureRoot = ensureCleanDir(path.join(TEST_ROOT, 'real-03'));
    const srcDir = path.join(fixtureRoot, 'src');
    ensureCleanDir(srcDir);

    const f1 = path.join(srcDir, 'original.jpg');
    const f2 = path.join(srcDir, 'copy_same_day.jpg');
    const f3 = path.join(srcDir, 'copy_diff_name.jpg');
    const content = Buffer.from('IDENTICAL_IMAGE_BYTES_FOR_DUPLICATE_CHECK');
    fs.writeFileSync(f1, content);
    fs.writeFileSync(f2, content);
    fs.writeFileSync(f3, content);

    const scanned = [
      { path: f1, name: 'original.jpg', extension: '.jpg', sizeBytes: content.length, size: content.length, date: '2026-03-01', hash: sha256(content), duplicate: false },
      { path: f2, name: 'copy_same_day.jpg', extension: '.jpg', sizeBytes: content.length, size: content.length, date: '2026-03-01', hash: sha256(content), duplicate: true },
      { path: f3, name: 'copy_diff_name.jpg', extension: '.jpg', sizeBytes: content.length, size: content.length, date: '2026-03-02', hash: sha256(content), duplicate: true },
    ];

    // Filter duplicates as duplicateEngine / scanner does before plan
    const nonDuplicates = scanned.filter(f => !f.duplicate);
    assert.equal(nonDuplicates.length, 1);

    const plan = planEngine.buildArchivePlan({
      files: nonDuplicates,
      profileKey: 'custom',
      options: { customSize: 10, customSizeUnit: 'MB', safetyMargin: 0 },
      duplicateCount: 2,
    });

    assert.equal(plan.totalFiles, 1);
    assert.equal(plan.discs[0].files.length, 1);
    assert.equal(plan.discs[0].files[0].name, 'original.jpg');
  });

  test('REAL-04: Never Split a Day Real-World Stress Test', async () => {
    const rawFiles = [
      // Day A: 3 files (total 3MB)
      { path: 'a1', name: 'a1.jpg', sizeBytes: 1024 * 1024, date: '2026-04-01' },
      { path: 'a2', name: 'a2.jpg', sizeBytes: 1024 * 1024, date: '2026-04-01' },
      { path: 'a3', name: 'a3.jpg', sizeBytes: 1024 * 1024, date: '2026-04-01' },
      // Day B: 1 small file (0.5MB)
      { path: 'b1', name: 'b1.jpg', sizeBytes: 512 * 1024, date: '2026-04-02' },
      // Day C: 2 files (total 3MB)
      { path: 'c1', name: 'c1.jpg', sizeBytes: 1.5 * 1024 * 1024, date: '2026-04-03' },
      { path: 'c2', name: 'c2.jpg', sizeBytes: 1.5 * 1024 * 1024, date: '2026-04-03' },
    ];

    const plan = planEngine.buildArchivePlan({
      files: rawFiles,
      profileKey: 'custom',
      options: {
        customSize: 4, // 4MB per disc
        customSizeUnit: 'MB',
        safetyMargin: 0,
        neverSplitDay: true,
        organizeBy: 'year-month-day',
      },
    });

    // Verify Day A files are together
    const discForA1 = plan.discs.find(d => d.files.some(f => f.name === 'a1.jpg'));
    assert.ok(discForA1);
    assert.ok(discForA1.files.some(f => f.name === 'a2.jpg'));
    assert.ok(discForA1.files.some(f => f.name === 'a3.jpg'));

    // Verify Day C files are together
    const discForC1 = plan.discs.find(d => d.files.some(f => f.name === 'c1.jpg'));
    assert.ok(discForC1);
    assert.ok(discForC1.files.some(f => f.name === 'c2.jpg'));
  });

  test('REAL-05: Case A and Case B Handling', async () => {
    const rawFiles = [
      { path: 'small', name: 'small.jpg', sizeBytes: 1024, date: '2026-01-01' },
      // File > 5MB custom size (Case A)
      { path: 'large', name: 'large.mp4', sizeBytes: 8 * 1024 * 1024, date: '2026-01-02' },
    ];

    const plan = planEngine.buildArchivePlan({
      files: rawFiles,
      profileKey: 'custom',
      options: {
        customSize: 5,
        customSizeUnit: 'MB',
        safetyMargin: 0,
        neverSplitDay: true,
        organizeBy: 'year-month-day',
      },
    });

    assert.ok(plan.discs.length >= 2, 'Should allocate large file to dedicated disc (Case A)');
    const largeDisc = plan.discs.find(d => d.files.some(f => f.name === 'large.mp4'));
    assert.ok(largeDisc, 'Large file disc should exist');
  });

  test('REAL-06: Interruption, Persistence State & Deep Resume Evaluation', async () => {
    const fixtureRoot = ensureCleanDir(path.join(TEST_ROOT, 'real-06'));
    const srcDir = path.join(fixtureRoot, 'src');
    const destDir = path.join(fixtureRoot, 'dest');
    ensureCleanDir(srcDir);
    ensureCleanDir(destDir);

    const f1 = path.join(srcDir, 'done.txt');
    const f2 = path.join(srcDir, 'pending.txt');
    fs.writeFileSync(f1, Buffer.from('DONE_FILE_DATA'));
    fs.writeFileSync(f2, Buffer.from('PENDING_FILE_DATA'));

    const discDir = path.join(destDir, 'DISC_001');
    fs.mkdirSync(discDir, { recursive: true });

    // Simulate f1 already written correctly, and a leftover .part file
    fs.writeFileSync(path.join(discDir, 'done.txt'), Buffer.from('DONE_FILE_DATA'));
    fs.writeFileSync(path.join(discDir, 'pending.txt.part'), Buffer.from('INCOMPLETE'));

    const projectId = 'proj-resume-' + Date.now();

    const plan = {
      projectId,
      projectName: 'ResumeProject',
      projectBaseName: 'ResumeProject',
      outputPath: destDir,
      totalFiles: 2,
      totalBytes: 31,
      discs: [
        {
          id: 'DISC_001',
          discNumber: 1,
          discLabel: 'DISC_001',
          destinationId: 'dest-1',
          destinationPath: destDir,
          files: [
            { name: 'done.txt', path: f1, destPath: path.join(discDir, 'done.txt'), sizeBytes: 14, size: 14, sha256: sha256(Buffer.from('DONE_FILE_DATA')) },
            { name: 'pending.txt', path: f2, destPath: path.join(discDir, 'pending.txt'), sizeBytes: 17, size: 17, sha256: sha256(Buffer.from('PENDING_FILE_DATA')) },
          ],
        },
      ],
      options: {
        sourceRoots: [srcDir],
        safetyMargin: 5,
      },
    };

    const stateObj = buildPersistence.serializeCanonicalState({
      buildId: 'b-resume-' + Date.now(),
      outputPath: destDir,
      projectId,
      plan,
      lifecycleStatus: buildPersistence.BUILD_LIFECYCLE_STATUS.INTERRUPTED,
      completedFiles: [
        { name: 'done.txt', path: f1, destPath: path.join(discDir, 'done.txt'), sizeBytes: 14, size: 14, sha256: sha256(Buffer.from('DONE_FILE_DATA')), status: 'COMPLETED' },
      ],
      copied: [path.join(discDir, 'done.txt')],
    });

    const stateFile = path.join(destDir, '.archive-state.json');
    await buildPersistence.persistState(stateFile, stateObj);

    const resumeEval = await buildPersistence.evaluateResumeEligibility({
      stateOrPath: stateFile,
      requestedPlan: plan,
      expectedProjectId: projectId,
      destinations: [{ id: 'dest-1', path: destDir, order: 0, usableBytes: 100 * 1024 * 1024 }],
    });

    assert.equal(resumeEval.eligible, true);
    assert.equal(resumeEval.status, buildPersistence.RESUME_EVALUATION_STATUS.RESUME_READY);
    assert.equal(resumeEval.verifiedCompletedCount, 1);
    assert.equal(resumeEval.unwrittenFilesCount, 1);
  });

  test('REAL-07: Foreign Archive Ownership Rejection', async () => {
    const fixtureRoot = ensureCleanDir(path.join(TEST_ROOT, 'real-07'));
    const destDir = path.join(fixtureRoot, 'dest');
    ensureCleanDir(destDir);

    // Create foreign .archive index file in destDir
    const foreignIndex = {
      version: '2.3.0',
      project: { projectId: 'foreign-project-999', projectName: 'ForeignArchive' },
      discs: [],
    };
    fs.writeFileSync(path.join(destDir, 'ForeignArchive.archive'), JSON.stringify(foreignIndex, null, 2));

    const check = await destinationManager.checkDestinationProjectOwnership(destDir, 'my-current-project-123');
    assert.equal(check.ok, false);
    assert.equal(check.error, 'This destination already contains another ArchiveMaster project.');
    assert.equal(check.ownerProjectId, 'foreign-project-999');
  });

  test('REAL-08: Missing Payload Post-Build Blocks Closure', async () => {
    const fixtureRoot = ensureCleanDir(path.join(TEST_ROOT, 'real-08'));
    const srcDir = path.join(fixtureRoot, 'src');
    const destDir = path.join(fixtureRoot, 'dest');
    ensureCleanDir(srcDir);
    ensureCleanDir(destDir);

    const f1 = path.join(srcDir, 'present.txt');
    const f2 = path.join(srcDir, 'missing.txt');
    fs.writeFileSync(f1, Buffer.from('PRESENT'));
    fs.writeFileSync(f2, Buffer.from('MISSING'));

    const discDir = path.join(destDir, 'MissingTest - Disc 1');
    fs.mkdirSync(discDir, { recursive: true });
    // Write only f1 to destination
    fs.writeFileSync(path.join(discDir, 'present.txt'), Buffer.from('PRESENT'));

    const projectId = 'proj-missing-' + Date.now();

    const plan = {
      projectId,
      projectName: 'MissingTest',
      projectBaseName: 'MissingTest',
      outputPath: destDir,
      totalFiles: 2,
      totalBytes: 14,
      discs: [
        {
          discNumber: 1,
          discLabel: 'MissingTest - Disc 1',
          destinationId: 'dest-1',
          destinationPath: destDir,
          files: [
            { name: 'present.txt', path: f1, destPath: path.join(discDir, 'present.txt'), sizeBytes: 7, size: 7, sha256: sha256(Buffer.from('PRESENT')) },
            { name: 'missing.txt', path: f2, destPath: path.join(discDir, 'missing.txt'), sizeBytes: 7, size: 7, sha256: sha256(Buffer.from('MISSING')) },
          ],
        },
      ],
    };

    const postVerify = await postBuildVerification.verifyPostBuild({
      plan,
      destinations: [{ id: 'dest-1', path: destDir, usableBytes: 100 * 1024 * 1024 }],
      checksums: true,
    });
    assert.equal(postVerify.status, postBuildVerification.POST_BUILD_VERIFICATION_STATUS.VERIFICATION_FAILED);

    const recon = await reconciliation.reconcileArchiveState({
      plan,
      destinations: [{ id: 'dest-1', path: destDir, usableBytes: 100 * 1024 * 1024 }],
    });
    assert.equal(recon.status, reconciliation.RECONCILIATION_STATUS.INCOMPLETE);

    const eligibility = await finalClosure.evaluateFinalClosureEligibility({
      plan,
      destinations: [{ id: 'dest-1', path: destDir, usableBytes: 100 * 1024 * 1024 }],
      postBuildVerificationResult: postVerify,
      reconciliationResult: recon,
    });
    assert.equal(eligibility.status, finalClosure.CLOSURE_STATUS.BLOCKED);
  });

  test('REAL-09: Content Conflict / Hash Mismatch Blocks Closure & Blind Overwrite', async () => {
    const fixtureRoot = ensureCleanDir(path.join(TEST_ROOT, 'real-09'));
    const srcDir = path.join(fixtureRoot, 'src');
    const destDir = path.join(fixtureRoot, 'dest');
    ensureCleanDir(srcDir);
    ensureCleanDir(destDir);

    const f1 = path.join(srcDir, 'data.txt');
    fs.writeFileSync(f1, Buffer.from('ORIGINAL_CONTENT'));

    const discDir = path.join(destDir, 'ConflictTest - Disc 1');
    fs.mkdirSync(discDir, { recursive: true });
    // Write corrupted content to destination
    fs.writeFileSync(path.join(discDir, 'data.txt'), Buffer.from('CORRUPTED_CONTENT'));

    const projectId = 'proj-conflict-' + Date.now();

    const plan = {
      projectId,
      projectName: 'ConflictTest',
      projectBaseName: 'ConflictTest',
      outputPath: destDir,
      totalFiles: 1,
      totalBytes: 16,
      discs: [
        {
          discNumber: 1,
          discLabel: 'ConflictTest - Disc 1',
          destinationId: 'dest-1',
          destinationPath: destDir,
          files: [
            { name: 'data.txt', path: f1, destPath: path.join(discDir, 'data.txt'), sizeBytes: 16, size: 16, sha256: sha256(Buffer.from('ORIGINAL_CONTENT')) },
          ],
        },
      ],
    };

    const postVerify = await postBuildVerification.verifyPostBuild({
      plan,
      destinations: [{ id: 'dest-1', path: destDir, usableBytes: 100 * 1024 * 1024 }],
      checksums: true,
    });
    assert.equal(postVerify.status, postBuildVerification.POST_BUILD_VERIFICATION_STATUS.VERIFICATION_FAILED);
    assert.ok(postVerify.discrepancies.some(d => d.code === 'HASH_MISMATCH' || d.code === 'SIZE_MISMATCH'));

    const recon = await reconciliation.reconcileArchiveState({
      plan,
      destinations: [{ id: 'dest-1', path: destDir, usableBytes: 100 * 1024 * 1024 }],
      deepHashCheck: true,
    });
    assert.ok(
      recon.status === reconciliation.RECONCILIATION_STATUS.BLOCKED ||
      recon.status === reconciliation.RECONCILIATION_STATUS.UNSAFE ||
      recon.status === reconciliation.RECONCILIATION_STATUS.REQUIRES_ACTION
    );

    const eligibility = await finalClosure.evaluateFinalClosureEligibility({
      plan,
      destinations: [{ id: 'dest-1', path: destDir, usableBytes: 100 * 1024 * 1024 }],
      postBuildVerificationResult: postVerify,
      reconciliationResult: recon,
    });
    assert.ok(
      eligibility.status === finalClosure.CLOSURE_STATUS.BLOCKED ||
      eligibility.status === finalClosure.CLOSURE_STATUS.UNSAFE
    );
  });

  test('REAL-10: Determinism & Idempotent Already-Closed Evaluation', async () => {
    const fixtureRoot = ensureCleanDir(path.join(TEST_ROOT, 'real-10'));
    const srcDir = path.join(fixtureRoot, 'src');
    const destDir = path.join(fixtureRoot, 'dest');
    ensureCleanDir(srcDir);
    ensureCleanDir(destDir);

    const f1 = path.join(srcDir, 'stable.txt');
    fs.writeFileSync(f1, Buffer.from('DETERMINISTIC_DATA'));

    const discDir = path.join(destDir, 'DeterminismProject - Disc 1');
    fs.mkdirSync(discDir, { recursive: true });
    fs.writeFileSync(path.join(discDir, 'stable.txt'), Buffer.from('DETERMINISTIC_DATA'));

    const projectId = 'proj-det-' + Date.now();

    const plan = {
      projectId,
      projectName: 'DeterminismProject',
      projectBaseName: 'DeterminismProject',
      outputPath: destDir,
      totalFiles: 1,
      totalBytes: 18,
      discs: [
        {
          discNumber: 1,
          discLabel: 'DeterminismProject - Disc 1',
          destinationId: 'dest-1',
          destinationPath: destDir,
          files: [
            { name: 'stable.txt', path: f1, destPath: path.join(discDir, 'stable.txt'), sizeBytes: 18, size: 18, sha256: sha256(Buffer.from('DETERMINISTIC_DATA')) },
          ],
        },
      ],
    };

    const state = {
      schemaVersion: 1,
      projectId,
      projectName: 'DeterminismProject',
      lifecycleStatus: buildPersistence.BUILD_LIFECYCLE_STATUS.COMPLETED,
      totalDiscs: 1,
      completedDiscs: [1],
      totalFiles: 1,
      totalBytes: 18,
      writtenFiles: 1,
      writtenBytes: 18,
      discs: [
        {
          discNumber: 1,
          discLabel: 'DeterminismProject - Disc 1',
          status: 'COMPLETED',
          destinationId: 'dest-1',
          destinationPath: destDir,
          files: [
            { name: 'stable.txt', path: f1, destPath: path.join(discDir, 'stable.txt'), sizeBytes: 18, size: 18, sha256: sha256(Buffer.from('DETERMINISTIC_DATA')), status: 'COMPLETED' },
          ],
        },
      ],
    };

    await buildPersistence.persistState(path.join(destDir, '.archive-state.json'), state);

    // Initial closure
    const close1 = await finalClosure.closeArchive({
      plan,
      destinations: [{ id: 'dest-1', path: destDir, usableBytes: 100 * 1024 * 1024 }],
      persistenceState: state,
    });
    assert.equal(close1.status, finalClosure.CLOSURE_STATUS.CLOSED);

    // Second closure invocation -> must be ALREADY_CLOSED
    const close2 = await finalClosure.closeArchive({
      plan,
      destinations: [{ id: 'dest-1', path: destDir, usableBytes: 100 * 1024 * 1024 }],
      persistenceState: await buildPersistence.loadState(path.join(destDir, '.archive-state.json')),
    });
    assert.equal(close2.status, finalClosure.CLOSURE_STATUS.ALREADY_CLOSED);

    // Resumable list must exclude this closed archive
    const resumable = await buildPersistence.listResumableBuilds([destDir]);
    assert.equal(resumable.length, 0, 'Closed builds must not appear in resumable list');
  });

  test('REAL-11: Date Hierarchy & UNKNOWN bucket (Never reads atime)', async () => {
    const fixtureRoot = ensureCleanDir(path.join(TEST_ROOT, 'real-11'));
    const fExif = path.join(fixtureRoot, 'exif.jpg');
    const fName = path.join(fixtureRoot, '2026-06-15_vacation.jpg');
    const fUnknown = path.join(fixtureRoot, 'no_date.bin');

    fs.writeFileSync(fExif, Buffer.from('JPEG'));
    fs.writeFileSync(fName, Buffer.from('IMG'));
    fs.writeFileSync(fUnknown, Buffer.from('RAW'));

    const stName = fs.statSync(fName);
    const dateName = await dateResolution.classifyDate(stName, fName, ['creation', 'modified'], false);
    assert.equal(dateName.date, '2026-06-15');
    assert.equal(dateName.source, 'filename');
    assert.equal(dateName.accessedDate, null, 'accessedDate (atime) must NEVER be read or used');

    const stUnknown = { birthtime: null, mtime: null, atime: new Date() };
    const dateUnknown = await dateResolution.classifyDate(stUnknown, fUnknown, ['creation', 'modified'], false);
    assert.equal(dateUnknown.date, 'unknown');
    assert.equal(dateUnknown.classification, 'unknown');
  });

  test('REAL-12: Dynamic Destination Replanning on Interrupted Work', async () => {
    const fixtureRoot = ensureCleanDir(path.join(TEST_ROOT, 'real-12'));
    const dest1 = path.join(fixtureRoot, 'dest1');
    const dest2 = path.join(fixtureRoot, 'dest2');
    ensureCleanDir(dest1);
    ensureCleanDir(dest2);

    const initialDestinations = [
      { id: 'dest-1', path: dest1, order: 0, usableBytes: 5 * 1024 * 1024, status: 'validated' },
      { id: 'dest-2', path: dest2, order: 1, usableBytes: 5 * 1024 * 1024, status: 'validated' },
    ];

    const allFiles = [
      { name: 'file1.jpg', sizeBytes: 1024 * 1024, date: '2026-07-01', extension: '.jpg' },
      { name: 'file2.jpg', sizeBytes: 1024 * 1024, date: '2026-07-02', extension: '.jpg' },
      { name: 'file3.jpg', sizeBytes: 1024 * 1024, date: '2026-07-03', extension: '.jpg' },
    ];

    const initialPlan = buildArchivePlan({
      files: allFiles,
      profileKey: 'custom',
      destinations: initialDestinations,
      options: {
        customSize: 1.5,
        customSizeUnit: 'MB',
        safetyMargin: 0,
        neverSplitDay: true,
      },
    });

    assert.ok(initialPlan.discs.length >= 2, 'Initial plan has multiple discs');

    // Suppose disc 1 (file1.jpg) is completed physically, but file2 & file3 are unwritten
    const completedFiles = [allFiles[0].name];

    const replanResult = destinationChange.replanUnwrittenWork({
      plan: initialPlan,
      completedFiles,
      destinations: initialDestinations,
      options: {
        customSize: 1.5,
        customSizeUnit: 'MB',
        safetyMargin: 0,
      },
    });

    assert.ok(replanResult.discs.length >= 2, 'Consolidated plan has completed + replanned discs');
    assert.equal(replanResult.discs[0].isCompleted, true, 'Disc 1 marked completed');
    assert.equal(replanResult.discs[1].isCompleted, false, 'Disc 2 marked not completed');
    assert.equal(replanResult.completedFilesCount, 1);
  });
});
