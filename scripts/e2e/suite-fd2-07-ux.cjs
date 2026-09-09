/**
 * FD2.07 Visual Duplicate UX & Results Experience E2E Verification Suite
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const {
  createVisualSignature,
  groupVisualDuplicates,
  compareVisualSignatures,
  computeRootPairSummary,
  buildResult,
} = require('../../electron/duplicateEngine.cjs');
const { validateCleanup, executeCleanup } = require('../../electron/duplicateCleanup.cjs');

function logPass(id, message) {
  console.log(`[PASS] ${id} ${message}`);
}

function logFail(id, message, error) {
  console.error(`[FAIL] ${id} ${message}`, error || '');
  process.exitCode = 1;
}

function createSyntheticPattern(type = 'gradient', param = 0) {
  const buf = Buffer.alloc(1024);
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      let val = 0;
      if (type === 'gradient') val = ((x * 8 + y * 8 + param) % 256);
      else if (type === 'stripes') val = (x % (4 + (param % 4)) < 2) ? 200 : 50;
      else if (type === 'checker') val = ((Math.floor(x / 4) + Math.floor(y / 4) + param) % 2 === 0) ? 220 : 30;
      buf[y * 32 + x] = val;
    }
  }
  return buf;
}

function makeSig(pixels, width = 32, height = 32) {
  return createVisualSignature({ pixels, width, height });
}

async function runSuite() {
  console.log('=== FD2.07 Visual Duplicate UX & Results Experience E2E Suite ===\n');
  let passed = 0;
  let failed = 0;

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'am-e2e-fd207-'));

  try {
    const rootPhotos = path.join(tmpRoot, 'Photos');
    const rootBackup = path.join(tmpRoot, 'Backup');
    fs.mkdirSync(rootPhotos, { recursive: true });
    fs.mkdirSync(rootBackup, { recursive: true });

    // 1. Create Exact Duplicate Pair
    const exact1 = path.join(rootPhotos, 'img_exact1.jpg');
    const exact2 = path.join(rootBackup, 'img_exact2.jpg');
    fs.writeFileSync(exact1, 'SHARED_CONTENT_IDENTICAL_12345');
    fs.writeFileSync(exact2, 'SHARED_CONTENT_IDENTICAL_12345');
    const exactStat1 = fs.statSync(exact1);
    const exactStat2 = fs.statSync(exact2);

    // 2. Create Visual Duplicate Pairs (Pair 1: Gradient, Pair 2: Checkerboard)
    const pat1 = createSyntheticPattern('gradient', 0);
    const pat2 = createSyntheticPattern('gradient', 0); // Exact Visual
    const pat3 = createSyntheticPattern('checker', 0);
    const pat4 = createSyntheticPattern('checker', 0); // Exact Visual

    const sig1 = makeSig(pat1);
    const sig2 = makeSig(pat2);
    const sig3 = makeSig(pat3);
    const sig4 = makeSig(pat4);

    const pic1Path = path.join(rootPhotos, 'pic1.jpg');
    const pic1TwinPath = path.join(rootBackup, 'pic1_twin.jpg');
    const pic2Path = path.join(rootPhotos, 'pic2.jpg');
    const pic2TwinPath = path.join(rootBackup, 'pic2_var.jpg');

    fs.writeFileSync(pic1Path, 'DUMMY_pic1');
    fs.writeFileSync(pic1TwinPath, 'DUMMY_pic1_twin');
    fs.writeFileSync(pic2Path, 'DUMMY_pic2');
    fs.writeFileSync(pic2TwinPath, 'DUMMY_pic2_var');

    const statPic1 = fs.statSync(pic1Path);
    const statPic1Twin = fs.statSync(pic1TwinPath);
    const statPic2 = fs.statSync(pic2Path);
    const statPic2Twin = fs.statSync(pic2TwinPath);

    const candidateFiles = [
      { path: pic1Path, name: 'pic1.jpg', size: statPic1.size, mtime: statPic1.mtimeMs, root: rootPhotos, rootId: 0, relativePath: 'pic1.jpg', ...sig1 },
      { path: pic1TwinPath, name: 'pic1_twin.jpg', size: statPic1Twin.size, mtime: statPic1Twin.mtimeMs, root: rootBackup, rootId: 1, relativePath: 'pic1_twin.jpg', ...sig2 },
      { path: pic2Path, name: 'pic2.jpg', size: statPic2.size, mtime: statPic2.mtimeMs, root: rootPhotos, rootId: 0, relativePath: 'pic2.jpg', ...sig3 },
      { path: pic2TwinPath, name: 'pic2_var.jpg', size: statPic2Twin.size, mtime: statPic2Twin.mtimeMs, root: rootBackup, rootId: 1, relativePath: 'pic2_var.jpg', ...sig4 },
    ];

    // TEST 1: Visual Deduplication Grouping & Explainability Output
    const visualGroups = groupVisualDuplicates(candidateFiles, { sensitivity: 85 });
    if (visualGroups.length >= 2) {
      logPass('UX-E2E-01', `Visual grouping generated ${visualGroups.length} distinct groups`);
      passed++;
    } else {
      logFail('UX-E2E-01', `Expected at least 2 visual groups, got ${visualGroups.length}`);
      failed++;
    }

    // TEST 2: Verify Explainability Signals, Quality Score & Confidence
    const sampleVisualGroup = visualGroups[0];
    if (sampleVisualGroup && sampleVisualGroup.signals && typeof sampleVisualGroup.signals.qualityScore === 'number') {
      logPass('UX-E2E-02', `Group signals populated: Quality=${sampleVisualGroup.signals.qualityScore}%, Confidence=${sampleVisualGroup.signals.confidence}, Agreement=${sampleVisualGroup.signals.signalAgreement}`);
      passed++;
    } else {
      logFail('UX-E2E-02', 'Group signals missing or incomplete');
      failed++;
    }

    // TEST 3: Multi-Root Origin & Cross-Root Pair Distribution
    const crossSummary = computeRootPairSummary(visualGroups);
    const crossRootPair = crossSummary.find(p => p.crossRoot);
    if (crossRootPair && crossRootPair.count > 0) {
      logPass('UX-E2E-03', `Cross-root summary computed correctly: ${crossRootPair.pair} (${crossRootPair.count} groups)`);
      passed++;
    } else {
      logFail('UX-E2E-03', 'Cross-root pair summary did not detect cross-root relationships');
      failed++;
    }

    // TEST 4: Cleanup Safety Invariant — Visual Groups Remain Strictly Blocked
    const keeperFile = sampleVisualGroup.files[0];
    const candFile = sampleVisualGroup.files[1];
    const kStat = fs.statSync(keeperFile.path);
    const cStat = fs.statSync(candFile.path);

    const cleanupVisualPayload = {
      roots: [rootPhotos, rootBackup],
      groups: [
        {
          groupId: sampleVisualGroup.id,
          classification: sampleVisualGroup.classification,
          keeper: { path: keeperFile.path, size: kStat.size, mtime: kStat.mtimeMs },
          candidates: [
            { path: candFile.path, size: cStat.size, mtime: cStat.mtimeMs }
          ]
        }
      ]
    };

    const visualExecRes = await executeCleanup(cleanupVisualPayload);
    const isVisualBlocked = visualExecRes.groupsBlocked === 1 && visualExecRes.results[0] && visualExecRes.results[0].status === 'BLOCKED';
    if (isVisualBlocked) {
      logPass('UX-E2E-04', `Visual duplicate cleanup successfully blocked: status=${visualExecRes.results[0].status} reason="${visualExecRes.results[0].reason}"`);
      passed++;
    } else {
      logFail('UX-E2E-04', `Visual duplicate was not blocked during cleanup! Result: ${JSON.stringify(visualExecRes)}`);
      failed++;
    }

    // TEST 5: Exact Duplicate Execution Authority
    const crypto = require('crypto');
    const exactHash = crypto.createHash('sha256').update(fs.readFileSync(exact1)).digest('hex');

    const exactCleanupPayload = {
      roots: [rootPhotos, rootBackup],
      groups: [
        {
          groupId: 'exact-group-1',
          classification: 'exact',
          keeper: { path: exact1, size: exactStat1.size, mtime: exactStat1.mtimeMs, sha256: exactHash },
          candidates: [
            { path: exact2, size: exactStat2.size, mtime: exactStat2.mtimeMs, sha256: exactHash }
          ]
        }
      ]
    };

    const stubDelete = (paths) => Promise.resolve({ deleted: paths, errors: [] });
    const exactExecRes = await executeCleanup(exactCleanupPayload, null, stubDelete);
    if (exactExecRes.status === 'completed' && exactExecRes.filesMoved === 1) {
      logPass('UX-E2E-05', `Exact duplicate cleanup succeeded: 1 candidate moved to Recycle Bin`);
      passed++;
    } else {
      logFail('UX-E2E-05', `Exact duplicate cleanup failed: ${JSON.stringify(exactExecRes)}`);
      failed++;
    }

  } catch (err) {
    logFail('UX-E2E-ERR', 'Unexpected error during E2E suite', err);
    failed++;
  } finally {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }

  console.log(`\n=== FD2.07 UX Suite Finished: ${passed} passed, ${failed} failed ===\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

runSuite().catch(e => {
  console.error(e);
  process.exit(1);
});
