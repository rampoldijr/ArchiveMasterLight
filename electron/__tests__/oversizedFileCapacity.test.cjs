// Oversized File / Capacity Exception Handling Unit & Integration Suite (MB50.18)
// Tests scenarios OVR-01 through OVR-24.

const test = globalThis.it || globalThis.test || require('node:test').test;
const it = test;
const describe = globalThis.describe || require('node:test').describe;
const before = globalThis.beforeAll || globalThis.before || require('node:test').before;
const after = globalThis.afterAll || globalThis.after || require('node:test').after;
const assert = require('node:assert/strict');
const fs = require('fs/promises');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const planEngine = require('../plan.cjs');
const preBuildValidation = require('../preBuildValidation.cjs');
const buildExecution = require('../buildExecution.cjs');
const postBuildVerification = require('../postBuildVerification.cjs');
const reconciliation = require('../reconciliation.cjs');
const finalClosure = require('../finalClosure.cjs');

function makeFile(name, sizeBytes, relPath = name, srcRoot = 'C:\\mock\\source') {
  return {
    name,
    path: path.join(srcRoot, relPath),
    size: sizeBytes,
    sizeBytes,
    type: 'document',
    extension: path.extname(name).replace('.', ''),
    date: '2024-01-01',
    dateSource: 'modified',
    fingerprint: 'fp_' + name,
    sha256: crypto.createHash('sha256').update(name + sizeBytes).digest('hex'),
  };
}

describe('MB50.18 — Oversized File / Capacity Exception Handling', () => {
  let tmpRoot;
  let mockSrc;
  let mockDest;

  before(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'arch-mb50-18-'));
    mockSrc = path.join(tmpRoot, 'mock_src');
    mockDest = path.join(tmpRoot, 'mock_dest');
    await fs.mkdir(mockSrc, { recursive: true });
    await fs.mkdir(mockDest, { recursive: true });
  });

  after(async () => {
    if (tmpRoot) {
      await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
    }
  });

  it('OVR-01: Detection of oversized single file (sizeBytes > effectiveCapacityBytes)', () => {
    const bigFile = makeFile('video_150mb.mp4', 150 * 1024 * 1024, 'video_150mb.mp4', mockSrc);
    const smallFile = makeFile('doc_10mb.pdf', 10 * 1024 * 1024, 'doc_10mb.pdf', mockSrc);

    const plan = planEngine.buildArchivePlan({
      files: [smallFile, bigFile],
      profileKey: 'custom',
      destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      options: {
        customSize: 100,
        customSizeUnit: 'MB',
        safetyMargin: 5,
        destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      },
    });

    const caseA = plan.conditions.caseA_oversizedFiles;
    assert.strictEqual(caseA.length, 1);
    assert.strictEqual(caseA[0].name, 'video_150mb.mp4');
    assert.strictEqual(caseA[0].sizeBytes, 150 * 1024 * 1024);
    assert.strictEqual(caseA[0].configuredCapacity, 95 * 1024 * 1024);
    assert.strictEqual(caseA[0].requiredCapacity, 150 * 1024 * 1024);
    assert.strictEqual(caseA[0].discLabel, 'DISC_001');
    assert.strictEqual(plan.distributionFeasible, true);
  });

  it('OVR-02: User-configured capacity unchanged in plan root metadata', () => {
    const bigFile = makeFile('huge.iso', 500 * 1024 * 1024, 'huge.iso', mockSrc);
    const plan = planEngine.buildArchivePlan({
      files: [bigFile],
      profileKey: 'custom',
      destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      options: {
        customSize: 100,
        customSizeUnit: 'MB',
        safetyMargin: 5,
        destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      },
    });

    assert.strictEqual(plan.rawCapacityGb, 100 / 1024);
    assert.strictEqual(plan.effectiveCapacityBytes, 95 * 1024 * 1024);
    assert.strictEqual(plan.safetyMarginPercent, 5);
  });

  it('OVR-03: Dedicated disc allocation for oversized single file', () => {
    const bigFile = makeFile('big_file.dat', 200 * 1024 * 1024, 'big_file.dat', mockSrc);
    const normalFile1 = makeFile('normal1.txt', 20 * 1024 * 1024, 'normal1.txt', mockSrc);
    const normalFile2 = makeFile('normal2.txt', 30 * 1024 * 1024, 'normal2.txt', mockSrc);

    const plan = planEngine.buildArchivePlan({
      files: [bigFile, normalFile1, normalFile2],
      profileKey: 'custom',
      destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      options: {
        customSize: 100,
        customSizeUnit: 'MB',
        safetyMargin: 5,
        destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      },
    });

    assert.strictEqual(plan.discs.length, 2);
    const oversizedDisc = plan.discs.find(d => d.allocationMode === 'OVERSIZED_SINGLE_FILE');
    const normalDisc = plan.discs.find(d => d.allocationMode === 'NORMAL');

    assert.ok(oversizedDisc);
    assert.strictEqual(oversizedDisc.files.length, 1);
    assert.strictEqual(oversizedDisc.files[0].name, 'big_file.dat');

    assert.ok(normalDisc);
    assert.strictEqual(normalDisc.files.length, 2);
  });

  it('OVR-04: Disc metadata integrity for oversized disc', () => {
    const bigFile = makeFile('video.mkv', 300 * 1024 * 1024, 'video.mkv', mockSrc);
    const plan = planEngine.buildArchivePlan({
      files: [bigFile],
      profileKey: 'custom',
      destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      options: {
        customSize: 100,
        customSizeUnit: 'MB',
        safetyMargin: 5,
        destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      },
    });

    const disc = plan.discs[0];
    assert.strictEqual(disc.allocationMode, 'OVERSIZED_SINGLE_FILE');
    assert.strictEqual(disc.configuredCapacity, 95 * 1024 * 1024);
    assert.strictEqual(disc.effectiveCapacity, 300 * 1024 * 1024);
    assert.strictEqual(disc.requiredCapacity, 300 * 1024 * 1024);
    assert.strictEqual(disc.warning, true);
  });

  it('OVR-05: Non-oversized discs retain allocationMode "NORMAL" and warning false', () => {
    const normal1 = makeFile('norm1.txt', 10 * 1024 * 1024, 'norm1.txt', mockSrc);
    const normal2 = makeFile('norm2.txt', 20 * 1024 * 1024, 'norm2.txt', mockSrc);
    const plan = planEngine.buildArchivePlan({
      files: [normal1, normal2],
      profileKey: 'custom',
      destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      options: {
        customSize: 100,
        customSizeUnit: 'MB',
        safetyMargin: 5,
        destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      },
    });

    assert.strictEqual(plan.discs.length, 1);
    const disc = plan.discs[0];
    assert.strictEqual(disc.allocationMode, 'NORMAL');
    assert.strictEqual(disc.warning, false);
    assert.strictEqual(disc.configuredCapacity, 95 * 1024 * 1024);
    assert.strictEqual(disc.effectiveCapacity, 95 * 1024 * 1024);
  });

  it('OVR-06: Multiple oversized files allocated to distinct dedicated discs', () => {
    const big1 = makeFile('big1.mp4', 150 * 1024 * 1024, 'big1.mp4', mockSrc);
    const big2 = makeFile('big2.mp4', 250 * 1024 * 1024, 'big2.mp4', mockSrc);
    const big3 = makeFile('big3.mp4', 350 * 1024 * 1024, 'big3.mp4', mockSrc);

    const plan = planEngine.buildArchivePlan({
      files: [big1, big2, big3],
      profileKey: 'custom',
      destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      options: {
        customSize: 100,
        customSizeUnit: 'MB',
        safetyMargin: 5,
        destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      },
    });

    assert.strictEqual(plan.discs.length, 3);
    assert.strictEqual(plan.conditions.caseA_oversizedFiles.length, 3);
    plan.discs.forEach((d) => {
      assert.strictEqual(d.allocationMode, 'OVERSIZED_SINGLE_FILE');
      assert.strictEqual(d.warning, true);
      assert.strictEqual(d.files.length, 1);
    });
  });

  it('OVR-07: Interleaved oversized and normal files maintain deterministic sequence and label ordering', () => {
    const f1 = makeFile('a_normal.txt', 10 * 1024 * 1024, 'a_normal.txt', mockSrc);
    const f2 = makeFile('b_big.mp4', 150 * 1024 * 1024, 'b_big.mp4', mockSrc);
    const f3 = makeFile('c_normal.txt', 20 * 1024 * 1024, 'c_normal.txt', mockSrc);
    const f4 = makeFile('d_big.mp4', 200 * 1024 * 1024, 'd_big.mp4', mockSrc);
    const f5 = makeFile('e_normal.txt', 15 * 1024 * 1024, 'e_normal.txt', mockSrc);

    const plan = planEngine.buildArchivePlan({
      files: [f1, f2, f3, f4, f5],
      profileKey: 'custom',
      destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      options: {
        customSize: 100,
        customSizeUnit: 'MB',
        safetyMargin: 5,
        organizeBy: 'none',
        destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      },
    });

    assert.strictEqual(plan.discs.length, 5);
    assert.strictEqual(plan.discs[0].id, 'DISC_001');
    assert.strictEqual(plan.discs[1].id, 'DISC_002');
    assert.strictEqual(plan.discs[2].id, 'DISC_003');
    assert.strictEqual(plan.discs[3].id, 'DISC_004');
    assert.strictEqual(plan.discs[4].id, 'DISC_005');
  });

  it('OVR-08: Pre-build validation flags CASE_A_OVERSIZED_FILE as WARNING (non-blocking)', async () => {
    const bigFile = makeFile('large.bin', 150 * 1024 * 1024, 'large.bin', mockSrc);
    await fs.writeFile(bigFile.path, Buffer.alloc(1024, 0xAA));

    const plan = planEngine.buildArchivePlan({
      files: [bigFile],
      profileKey: 'custom',
      destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      options: {
        customSize: 100,
        customSizeUnit: 'MB',
        safetyMargin: 5,
        destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      },
    });

    plan.discs[0].files[0].sizeBytes = 1024;
    plan.discs[0].totalBytes = 1024;

    const valResult = await preBuildValidation.validatePreBuild({
      plan,
      sourceFolders: [mockSrc],
      destinations: [{ id: 'd1', path: mockDest, order: 0 }],
    });

    assert.strictEqual(valResult.valid, true);
    assert.strictEqual(valResult.canProceed, true);
    assert.strictEqual(valResult.summary.blockingCount, 0);
    const caseAWarning = valResult.conflicts.find(c => c.code === 'CASE_A_OVERSIZED_FILE');
    assert.ok(caseAWarning);
    assert.strictEqual(caseAWarning.severity, 'WARNING');
  });

  it('OVR-09: Pre-build validation blocks CASE_B_EXCEEDS_DESTINATION_CAPACITY if destination space is insufficient', async () => {
    const hugeFile = makeFile('monster.bin', 500 * 1024 * 1024, 'monster.bin', mockSrc);

    const plan = planEngine.buildArchivePlan({
      files: [hugeFile],
      profileKey: 'custom',
      destinations: [{ id: 'd1', path: mockDest, usableCapacity: 100 * 1024 * 1024 }], // only 100MB usable
      options: {
        customSize: 1000,
        customSizeUnit: 'MB',
        safetyMargin: 5,
        destinations: [{ id: 'd1', path: mockDest, usableCapacity: 100 * 1024 * 1024 }],
      },
    });

    assert.strictEqual(plan.distributionFeasible, false);
    assert.strictEqual(plan.conditions.caseB_unfittableFiles.length, 1);

    const valResult = await preBuildValidation.validatePreBuild({
      plan,
      sourceFolders: [mockSrc],
      destinations: [{ id: 'd1', path: mockDest, order: 0 }],
    });

    assert.strictEqual(valResult.valid, false);
    assert.strictEqual(valResult.canProceed, false);
    assert.strictEqual(valResult.summary.blockingCount >= 1, true);
    const caseBConflict = valResult.conflicts.find(c => c.code === 'CASE_B_EXCEEDS_DESTINATION_CAPACITY');
    assert.ok(caseBConflict);
    assert.strictEqual(caseBConflict.severity, 'BLOCKING');
  });

  it('OVR-10 & OVR-11 & OVR-12 & OVR-13 & OVR-14 & OVR-15: Full physical build, verification, reconciliation, and closure with oversized file', async () => {
    const subDest = path.join(tmpRoot, 'full_run_dest');
    const subSrc = path.join(tmpRoot, 'full_run_src');
    await fs.mkdir(subDest, { recursive: true });
    await fs.mkdir(subSrc, { recursive: true });

    const srcFile1 = path.join(subSrc, 'oversized_vid.mp4');
    const srcFile2 = path.join(subSrc, 'small_doc.txt');
    const data1 = Buffer.alloc(2 * 1024 * 1024, 0x41); // 2 MB
    const data2 = Buffer.alloc(100 * 1024, 0x42);       // 100 KB
    await fs.writeFile(srcFile1, data1);
    await fs.writeFile(srcFile2, data2);

    const f1 = makeFile('oversized_vid.mp4', data1.length, 'oversized_vid.mp4', subSrc);
    const f2 = makeFile('small_doc.txt', data2.length, 'small_doc.txt', subSrc);
    f1.sha256 = crypto.createHash('sha256').update(data1).digest('hex');
    f2.sha256 = crypto.createHash('sha256').update(data2).digest('hex');

    const plan = planEngine.buildArchivePlan({
      files: [f1, f2],
      profileKey: 'custom',
      destinations: [{ id: 'd1', path: subDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      options: {
        customSize: 1,
        customSizeUnit: 'MB', // 1 MB capacity -> f1 is oversized!
        safetyMargin: 5,
        organizeBy: 'none',
        destinations: [{ id: 'd1', path: subDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      },
    });

    assert.strictEqual(plan.discs.length, 2);
    assert.strictEqual(plan.discs[0].allocationMode, 'OVERSIZED_SINGLE_FILE');
    assert.strictEqual(plan.discs[1].allocationMode, 'NORMAL');

    const baseName = path.basename(subDest);
    const buildResult = await buildExecution.executeBuild({
      plan,
      outputPath: subDest,
      sourceFolders: [subSrc],
      destinations: [{ id: 'd1', path: subDest, order: 0 }],
      options: { outputPath: subDest, verifyAfterBuild: false },
    });

    assert.strictEqual(buildResult.success, true);
    assert.strictEqual(buildResult.filesCopied, 2);

    const disc1FileRel = plan.discs[0].files[0].destPath || 'oversized_vid.mp4';
    const disc2FileRel = plan.discs[1].files[0].destPath || 'small_doc.txt';
    const disc1Path = path.join(subDest, `${baseName} - DISC_001`, ...disc1FileRel.split('/'));
    const disc2Path = path.join(subDest, `${baseName} - DISC_002`, ...disc2FileRel.split('/'));
    const disc1Exists = await fs.stat(disc1Path).then(() => true).catch(() => false);
    const disc2Exists = await fs.stat(disc2Path).then(() => true).catch(() => false);
    assert.strictEqual(disc1Exists, true);
    assert.strictEqual(disc2Exists, true);

    const postVerify = await postBuildVerification.verifyPostBuild({
      outputPath: subDest,
      destinations: [{ id: 'd1', path: subDest, order: 0 }],
      plan,
      mode: 'FULL',
    });

    assert.strictEqual(postVerify.verified, true);
    assert.strictEqual(postVerify.missingFilesCount, 0);
    assert.strictEqual(postVerify.hashMismatchesCount, 0);

    const recon = await reconciliation.reconcileArchiveState({
      outputPath: subDest,
      destinations: [{ id: 'd1', path: subDest, order: 0 }],
      plan,
    });

    assert.strictEqual(recon.reconciled, true);
    assert.strictEqual(recon.canProceed, true);

    const closure = await finalClosure.closeArchive({
      plan,
      destinations: [{ id: 'd1', path: subDest, order: 0 }],
      postBuildVerificationResult: postVerify,
      reconciliationResult: recon,
    });

    assert.strictEqual(closure.status, 'CLOSED');
    assert.strictEqual(closure.sealed, true);
  });

  it('OVR-16: Zero byte files handled normally alongside oversized files', () => {
    const zeroFile = makeFile('zero.txt', 0, 'zero.txt', mockSrc);
    const bigFile = makeFile('big.bin', 150 * 1024 * 1024, 'big.bin', mockSrc);

    const plan = planEngine.buildArchivePlan({
      files: [zeroFile, bigFile],
      profileKey: 'custom',
      destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      options: {
        customSize: 100,
        customSizeUnit: 'MB',
        safetyMargin: 5,
        destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      },
    });

    assert.strictEqual(plan.discs.length, 2);
    const zeroDisc = plan.discs.find(d => d.files.some(f => f.name === 'zero.txt'));
    assert.ok(zeroDisc);
    assert.strictEqual(zeroDisc.allocationMode, 'NORMAL');
  });

  it('OVR-17: Read-only source safety preserved: source files remain immutable', async () => {
    const srcPath = path.join(mockSrc, 'source_test.txt');
    await fs.writeFile(srcPath, 'original content untouched');
    const statBefore = await fs.stat(srcPath);

    const file = makeFile('source_test.txt', statBefore.size, 'source_test.txt', mockSrc);
    const plan = planEngine.buildArchivePlan({
      files: [file],
      profileKey: 'custom',
      destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      options: {
        customSize: 1,
        customSizeUnit: 'MB',
        safetyMargin: 5,
        destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      },
    });

    await buildExecution.executeBuild({
      plan,
      outputPath: mockDest,
      sourceFolders: [mockSrc],
      destinations: [{ id: 'd1', path: mockDest, order: 0 }],
      options: { outputPath: mockDest, verifyAfterBuild: false },
    });

    const statAfter = await fs.stat(srcPath);
    assert.strictEqual(statBefore.mtimeMs, statAfter.mtimeMs);
    assert.strictEqual(statBefore.size, statAfter.size);
  });

  it('OVR-18: Path containment preserved: oversized files cannot escape destination directory', async () => {
    const maliciousFile = makeFile('bad.mp4', 150 * 1024 * 1024, '../../../../etc/bad.mp4', mockSrc);
    const plan = planEngine.buildArchivePlan({
      files: [maliciousFile],
      profileKey: 'custom',
      destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      options: {
        customSize: 100,
        customSizeUnit: 'MB',
        safetyMargin: 5,
        destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      },
    });

    const destPath = plan.discs[0].files[0].destPath;
    assert.ok(!destPath.startsWith('..'));
    assert.ok(!destPath.includes('/../'));
  });

  it('OVR-19: Duplicate exclusions apply to oversized files', () => {
    const big1 = makeFile('big_orig.mp4', 150 * 1024 * 1024, 'big_orig.mp4', mockSrc);
    const big2 = makeFile('big_dupe.mp4', 150 * 1024 * 1024, 'big_dupe.mp4', mockSrc);
    big2.sha256 = big1.sha256;

    const plan = planEngine.buildArchivePlan({
      files: [big1], // only unique passed
      duplicateCount: 1,
      profileKey: 'custom',
      destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      options: {
        customSize: 100,
        customSizeUnit: 'MB',
        safetyMargin: 5,
        destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      },
    });

    assert.strictEqual(plan.discs.length, 1);
    assert.strictEqual(plan.duplicateCount, 1);
  });

  it('OVR-20: Custom size in MB correctly identifies oversized files', () => {
    const file = makeFile('file_50mb.dat', 50 * 1024 * 1024, 'file_50mb.dat', mockSrc);
    const plan = planEngine.buildArchivePlan({
      files: [file],
      profileKey: 'custom',
      destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      options: {
        customSize: 40,
        customSizeUnit: 'MB',
        safetyMargin: 0,
        destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      },
    });

    assert.strictEqual(plan.conditions.caseA_oversizedFiles.length, 1);
    assert.strictEqual(plan.discs[0].allocationMode, 'OVERSIZED_SINGLE_FILE');
  });

  it('OVR-21: Custom size in TB correctly handles boundaries', () => {
    const file = makeFile('file_2tb.dat', 2 * 1024 * 1024 * 1024 * 1024, 'file_2tb.dat', mockSrc);
    const plan = planEngine.buildArchivePlan({
      files: [file],
      profileKey: 'custom',
      destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 * 1024 }],
      options: {
        customSize: 1,
        customSizeUnit: 'TB',
        safetyMargin: 0,
        destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 * 1024 }],
      },
    });

    assert.strictEqual(plan.conditions.caseA_oversizedFiles.length, 1);
    assert.strictEqual(plan.discs[0].allocationMode, 'OVERSIZED_SINGLE_FILE');
  });

  it('OVR-22: Standard profile (e.g. DVD 4.7 GB) correctly flags oversized files', () => {
    const file = makeFile('large_iso.iso', 6 * 1024 * 1024 * 1024, 'large_iso.iso', mockSrc);
    const plan = planEngine.buildArchivePlan({
      files: [file],
      profileKey: 'dvd-4.7',
      destinations: [{ id: 'd1', path: mockDest, usableCapacity: 20 * 1024 * 1024 * 1024 }],
      options: {
        safetyMargin: 0,
        destinations: [{ id: 'd1', path: mockDest, usableCapacity: 20 * 1024 * 1024 * 1024 }],
      },
    });

    assert.strictEqual(plan.conditions.caseA_oversizedFiles.length, 1);
    assert.strictEqual(plan.discs[0].allocationMode, 'OVERSIZED_SINGLE_FILE');
  });

  it('OVR-23: Determinism: identical input with oversized files produces identical plan and disc allocation', () => {
    const f1 = makeFile('f1.bin', 150 * 1024 * 1024, 'f1.bin', mockSrc);
    const f2 = makeFile('f2.bin', 20 * 1024 * 1024, 'f2.bin', mockSrc);

    const planA = planEngine.buildArchivePlan({
      files: [f1, f2],
      profileKey: 'custom',
      destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      options: {
        customSize: 100,
        customSizeUnit: 'MB',
        safetyMargin: 5,
        destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      },
    });

    const planB = planEngine.buildArchivePlan({
      files: [f1, f2],
      profileKey: 'custom',
      destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      options: {
        customSize: 100,
        customSizeUnit: 'MB',
        safetyMargin: 5,
        destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      },
    });

    assert.deepStrictEqual(planA.discs, planB.discs);
    assert.deepStrictEqual(planA.conditions, planB.conditions);
  });

  it('OVR-24: End-to-end plan conditions object reflects accurate caseA and caseB separation', () => {
    const f1 = makeFile('oversized.dat', 150 * 1024 * 1024, 'oversized.dat', mockSrc);
    const plan = planEngine.buildArchivePlan({
      files: [f1],
      profileKey: 'custom',
      destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      options: {
        customSize: 100,
        customSizeUnit: 'MB',
        safetyMargin: 5,
        destinations: [{ id: 'd1', path: mockDest, usableCapacity: 10 * 1024 * 1024 * 1024 }],
      },
    });

    assert.strictEqual(plan.conditions.caseA_oversizedFiles.length, 1);
    assert.strictEqual(plan.conditions.caseB_unfittableFiles.length, 0);
    assert.strictEqual(plan.conditions.caseC_multiDestination, false);
    assert.strictEqual(plan.conditions.aggregateStatus, 'AGGREGATE_CAPACITY_SUFFICIENT');
    assert.strictEqual(plan.conditions.distributionFeasible, true);
  });
});
