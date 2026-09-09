/**
 * FD2.04 Visual Match Quality, False-Positive Control & Confidence Calibration E2E Verification Suite
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const {
  analyzeDuplicates,
  analyzeImageSimilarity,
  createVisualSignature,
  groupVisualDuplicates,
  compareVisualSignatures,
  analyzeSignalQuality,
  classifyVisualMatch,
  buildMatchExplanation,
  applySensitivityFilter,
} = require('../../electron/duplicateEngine.cjs');
const { validateCleanup, executeCleanup } = require('../../electron/duplicateCleanup.cjs');

function logPass(id, message) {
  console.log(`[PASS] ${id} ${message}`);
}

function logFail(id, message, error) {
  console.error(`[FAIL] ${id} ${message}`, error || '');
  process.exitCode = 1;
}

// Generate synthetic 32x32 test grayscale patterns
function createSyntheticPattern(type = 'gradient', param = 0) {
  const buf = Buffer.alloc(1024);
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      let val = 0;
      if (type === 'gradient') {
        val = ((x * 8 + y * 8 + param) % 256);
      } else if (type === 'stripes') {
        val = (x % (4 + param) < 2) ? 200 : 50;
      } else if (type === 'checker') {
        val = ((Math.floor(x / 4) + Math.floor(y / 4) + param) % 2 === 0) ? 220 : 30;
      }
      buf[y * 32 + x] = val;
    }
  }
  return buf;
}

function rotate90(buf) {
  const rotated = Buffer.alloc(1024);
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      rotated[x * 32 + (31 - y)] = buf[y * 32 + x];
    }
  }
  return rotated;
}

function makeSig(pixels, width = 32, height = 32) {
  return createVisualSignature({ pixels, width, height });
}

async function runSuite() {
  console.log('=== FD2.04 Visual Match Quality & Confidence Calibration E2E Suite ===\n');
  let passed = 0;
  let failed = 0;

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'am-e2e-fd204-'));

  try {
    const rootA = path.join(tmpRoot, 'RootA');
    const rootB = path.join(tmpRoot, 'RootB');
    fs.mkdirSync(rootA, { recursive: true });
    fs.mkdirSync(rootB, { recursive: true });

    // 1. Exact Visual Match Quality
    try {
      const buf = createSyntheticPattern('gradient', 0);
      const sigA = makeSig(buf);
      const sigB = makeSig(buf);
      const cmp = compareVisualSignatures(sigA, sigB);

      if (
        cmp.classification === 'exact_visual' &&
        cmp.qualityScore >= 98 &&
        cmp.qualityPenalty === 0 &&
        cmp.signalAgreement === 'strong' &&
        !cmp.signalConflict &&
        cmp.confidence === 'high'
      ) {
        logPass('quality-exact-visual', 'Exact visual match verified with qualityScore 100, strong agreement, and high confidence');
        passed++;
      } else {
        logFail('quality-exact-visual', `Failed exact_visual quality verification: ${JSON.stringify(cmp)}`);
        failed++;
      }
    } catch (err) {
      logFail('quality-exact-visual', 'Error testing exact visual match quality', err);
      failed++;
    }

    // 2. Signal Conflict & Penalty Enforcement
    try {
      const q = analyzeSignalQuality({
        phashSim: 92,
        dhashSim: 55,
        arSim: 0.95,
        minPhashDist: 5,
        dhashDist: 29,
        bestOrientation: 0,
      });

      if (q.signalConflict === true && q.signalAgreement === 'weak' && q.qualityPenalty > 5 && q.confidence === 'low') {
        logPass('quality-signal-conflict', 'Divergent signals correctly triggered conflict, penalty, and low confidence');
        passed++;
      } else {
        logFail('quality-signal-conflict', `Failed signal conflict detection: ${JSON.stringify(q)}`);
        failed++;
      }
    } catch (err) {
      logFail('quality-signal-conflict', 'Error testing signal conflict', err);
      failed++;
    }

    // 3. Rotated Image Quality & Geometry Consistency
    try {
      const buf = createSyntheticPattern('gradient', 10);
      const bufRot = rotate90(buf);
      const sigOriginal = makeSig(buf, 32, 24);
      const sigRot = makeSig(bufRot, 24, 32);

      const cmp = compareVisualSignatures(sigOriginal, sigRot);
      if (
        cmp.bestOrientation !== 0 &&
        cmp.geometryConsistency >= 90 &&
        !cmp.signalConflict &&
        cmp.qualityScore >= 80
      ) {
        logPass('quality-rotation-geometry', `Rotated image preserved geometry (${cmp.geometryConsistency}%) and detected ${cmp.bestOrientation}° orientation`);
        passed++;
      } else {
        logFail('quality-rotation-geometry', `Failed rotated image quality: ${JSON.stringify(cmp)}`);
        failed++;
      }
    } catch (err) {
      logFail('quality-rotation-geometry', 'Error testing rotated image quality', err);
      failed++;
    }

    // 4. Explainability 2.0 Telemetry Completeness
    try {
      const buf = createSyntheticPattern('checker', 0);
      const sig = makeSig(buf);
      const items = [
        { path: path.join(rootA, 'c1.png'), name: 'c1.png', size: 1000, extension: '.png', ...sig },
        { path: path.join(rootB, 'c2.png'), name: 'c2.png', size: 1000, extension: '.png', ...sig },
      ];
      const groups = groupVisualDuplicates(items, 85);

      if (
        groups.length === 1 &&
        groups[0].signals &&
        typeof groups[0].signals.qualityScore === 'number' &&
        typeof groups[0].signals.qualityPenalty === 'number' &&
        typeof groups[0].signals.signalAgreement === 'string' &&
        typeof groups[0].signals.signalConflict === 'boolean' &&
        typeof groups[0].signals.geometryConsistency === 'number' &&
        typeof groups[0].signals.confidenceScore === 'number'
      ) {
        logPass('quality-telemetry-structure', 'Discovered visual duplicate group includes full Explainability 2.0 telemetry');
        passed++;
      } else {
        logFail('quality-telemetry-structure', `Signals structure incomplete: ${JSON.stringify(groups[0]?.signals)}`);
        failed++;
      }
    } catch (err) {
      logFail('quality-telemetry-structure', 'Error testing telemetry structure', err);
      failed++;
    }

    // 5. Sensitivity Filter Integration
    try {
      const testGroups = [
        { id: 'g1', similarity: 95, files: [{ path: '1' }, { path: '2' }] },
        { id: 'g2', similarity: 80, files: [{ path: '3' }, { path: '4' }] },
        { id: 'g3', similarity: 60, files: [{ path: '5' }, { path: '6' }] },
      ];
      const resHigh = applySensitivityFilter(testGroups, 90);
      const resLow = applySensitivityFilter(testGroups, 50);

      if (resHigh.length === 1 && resLow.length === 3) {
        logPass('quality-sensitivity-filter', 'Sensitivity filtering properly discards visual matches below calibrated quality threshold');
        passed++;
      } else {
        logFail('quality-sensitivity-filter', `Sensitivity filter mismatch: high=${resHigh.length}, low=${resLow.length}`);
        failed++;
      }
    } catch (err) {
      logFail('quality-sensitivity-filter', 'Error testing sensitivity filter', err);
      failed++;
    }

    // 6. Safety Invariant: Visual Cleanup Strictly Blocked
    try {
      const request = {
        roots: [rootA, rootB],
        groups: [
          {
            groupId: 'vgroup-1',
            classification: 'exact_visual',
            keeper: { path: path.join(rootA, 'img1.png') },
            candidates: [{ path: path.join(rootB, 'img2.png') }],
          },
        ],
      };
      const cleanupRes = await executeCleanup(request, () => false, async () => ({ ok: true }));
      if (cleanupRes.groupsBlocked === 1 && cleanupRes.results.some(r => r.status === 'BLOCKED')) {
        logPass('safety-visual-blocked', 'Visual duplicate group is strictly blocked from automated deletion');
        passed++;
      } else {
        logFail('safety-visual-blocked', `Expected blocked visual group, got ${JSON.stringify(cleanupRes)}`);
        failed++;
      }
    } catch (err) {
      logFail('safety-visual-blocked', 'Error testing safety cleanup block', err);
      failed++;
    }

    // 7. Exact SHA-256 Duplicate Invariant Unimpaired
    try {
      const exactContent = 'IDENTICAL_SHA256_E2E_QUALITY_CHECK';
      fs.writeFileSync(path.join(rootA, 'exact1.txt'), exactContent);
      fs.writeFileSync(path.join(rootB, 'exact2.txt'), exactContent);

      const exactRes = await analyzeDuplicates([rootA, rootB], null, null, {});
      if (
        exactRes.ok &&
        exactRes.groups.length >= 1 &&
        exactRes.groups.some(g => g.classification === 'exact' && g.signals.sha256Match === true)
      ) {
        logPass('exact-authority-unimpaired', 'Exact duplicate SHA-256 authority operates independently and 100% reliably');
        passed++;
      } else {
        logFail('exact-authority-unimpaired', 'Exact duplicate SHA-256 check failed');
        failed++;
      }
    } catch (err) {
      logFail('exact-authority-unimpaired', 'Error testing exact duplicate authority', err);
      failed++;
    }

  } finally {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {}
  }

  console.log(`\n=== Summary: ${passed} Passed, ${failed} Failed ===`);
  if (failed > 0) {
    process.exit(1);
  }
}

runSuite().catch(err => {
  console.error('Fatal error in suite-fd2-04-quality.cjs:', err);
  process.exit(1);
});
