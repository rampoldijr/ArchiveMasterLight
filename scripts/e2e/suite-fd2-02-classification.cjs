// FD2.02 — Advanced Classification & UI Representation E2E & Integration Suite
const fs = require('fs');
const path = require('path');
const os = require('os');
const {
  analyzeDuplicates,
  analyzeImageSimilarity,
  analyzeAll,
  createVisualSignature,
  compareVisualSignatures,
  groupVisualDuplicates,
  classifyVisualMatch,
  buildMatchExplanation,
  rotateBuffer90,
  rotateBuffer180,
  rotateBuffer270,
  sensitivityToThreshold,
} = require('../../electron/duplicateEngine.cjs');
const { validateCleanup, executeCleanup } = require('../../electron/duplicateCleanup.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-fd2-02-e2e');
const RUN = Date.now().toString(36);
const SRC = path.join(E2E_DIR, `src-${RUN}`);
const CACHE = path.join(E2E_DIR, `cache-${RUN}`);

process.env.ARCHIVEMASTER_HASH_CACHE_DIR = CACHE;

function createSyntheticPattern(type = 'circle') {
  const buf = Buffer.alloc(1024);
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      let val = 0;
      if (type === 'asymmetric') {
        val = Math.round(x * 5 + y * 3);
      } else if (type === 'circle') {
        const dx = x - 15.5;
        const dy = y - 15.5;
        val = Math.sqrt(dx * dx + dy * dy) < 10 ? 230 : 25;
      } else if (type === 'checkerboard') {
        val = ((Math.floor(x / 4) + Math.floor(y / 4)) % 2 === 0) ? 240 : 15;
      } else if (type === 'gradient') {
        val = Math.round((x + y) * 4);
      } else {
        val = (x * 7 + y * 13) % 256;
      }
      buf[y * 32 + x] = Math.max(0, Math.min(255, val));
    }
  }
  return buf;
}

async function main() {
  const R = { suite: 'suite-fd2-02-classification', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));

  try {
    fs.rmSync(E2E_DIR, { recursive: true, force: true });
    fs.mkdirSync(SRC, { recursive: true });
    fs.mkdirSync(CACHE, { recursive: true });

    console.log('=== FD2.02 Advanced Classification & UI Representation Verification ===\n');

    // 1. Exact Classification (SHA-256 binary identity)
    const exactDir = path.join(SRC, 'exact_test');
    fs.mkdirSync(exactDir, { recursive: true });
    const p1 = path.join(exactDir, 'orig.dat');
    const p2 = path.join(exactDir, 'copy.dat');
    fs.writeFileSync(p1, Buffer.from('EXACT_BINARY_MATCH_DATA_SAMPLE'));
    fs.writeFileSync(p2, Buffer.from('EXACT_BINARY_MATCH_DATA_SAMPLE'));

    const exactRes = await analyzeDuplicates(exactDir);
    result('exact-classification', exactRes.groups.length === 1 && exactRes.groups[0].classification === 'exact' && exactRes.groups[0].similarity === 100, 'Exact SHA-256 group classified as "exact"');
    result('exact-match-reason', Boolean(exactRes.groups[0].matchReason && exactRes.groups[0].matchReason.includes('SHA-256')), 'Exact group includes SHA-256 match reason');

    // 2. Exact Visual Classification (Different resolution, identical visual content)
    const circleBuf = createSyntheticPattern('circle');
    const sigLarge = createVisualSignature({ pixels: circleBuf, width: 3840, height: 2160 });
    const sigSmall = createVisualSignature({ pixels: circleBuf, width: 1920, height: 1080 });
    const cmpExactVis = compareVisualSignatures(sigLarge, sigSmall);

    result('exact-visual-classification', cmpExactVis.classification === 'exact_visual' && cmpExactVis.similarity === 100, 'Same visual content across resolutions classified as "exact_visual"');
    result('exact-visual-confidence', cmpExactVis.confidence === 'high', 'Exact visual classification marked with high confidence');

    // 3. Near Match Classification (90°, 180°, 270° Rotations)
    const asymBuf = createSyntheticPattern('asymmetric');
    const rot90Buf = rotateBuffer90(asymBuf);
    const rot180Buf = rotateBuffer180(asymBuf);
    const rot270Buf = rotateBuffer270(asymBuf);

    const sigOrig = createVisualSignature({ pixels: asymBuf, width: 100, height: 100 });
    const sigRot90 = createVisualSignature({ pixels: rot90Buf, width: 100, height: 100 });
    const sigRot180 = createVisualSignature({ pixels: rot180Buf, width: 100, height: 100 });
    const sigRot270 = createVisualSignature({ pixels: rot270Buf, width: 100, height: 100 });

    const cmp90 = compareVisualSignatures(sigOrig, sigRot90);
    const cmp180 = compareVisualSignatures(sigOrig, sigRot180);
    const cmp270 = compareVisualSignatures(sigOrig, sigRot270);

    result('near-classification-90', cmp90.classification === 'near' && cmp90.bestOrientation === 90, '90° rotation classified as "near" with 90° orientation');
    result('near-classification-180', cmp180.classification === 'near' && cmp180.bestOrientation === 180, '180° rotation classified as "near" with 180° orientation');
    result('near-classification-270', cmp270.classification === 'near' && cmp270.bestOrientation === 270, '270° rotation classified as "near" with 270° orientation');

    // 4. Possible Match Classification (Moderate visual perturbation)
    const bufPerturb = Buffer.alloc(1024);
    for (let i = 0; i < 1024; i++) {
      bufPerturb[i] = Math.max(0, Math.min(255, circleBuf[i] + (i % 5 === 0 ? 55 : 0)));
    }
    const sigPerturb = createVisualSignature({ pixels: bufPerturb, width: 100, height: 100 });
    const cmpPossible = compareVisualSignatures(sigLarge, sigPerturb);

    result('possible-classification', cmpPossible.classification === 'possible', `Moderate visual perturbation classified as "${cmpPossible.classification}" (${cmpPossible.similarity}%)`);

    // 5. Diagnostic Signals Payload Structure
    const signalsOk = Boolean(
      cmp90.signals &&
      typeof cmp90.signals.dctSimilarity === 'number' &&
      typeof cmp90.signals.dHashSimilarity === 'number' &&
      typeof cmp90.signals.combinedSimilarity === 'number' &&
      typeof cmp90.signals.aspectRatioMatch === 'boolean' &&
      typeof cmp90.signals.bestOrientation === 'number' &&
      typeof cmp90.signals.bestOrientationLabel === 'string'
    );
    result('signals-payload-integrity', signalsOk, 'Rich diagnostic signals payload complete with DCT, dHash, AR, and orientation');

    // 6. Cleanup Safety Enforcement (Visual categories BLOCKED)
    const cleanupReq = {
      roots: [SRC],
      groups: [
        {
          groupId: 'g-exact-vis',
          type: 'similar',
          classification: 'exact_visual',
          similarity: 100,
          keeper: { path: p1, name: 'orig.dat', size: 30 },
          candidates: [{ path: p2, name: 'copy.dat', size: 30 }],
        },
        {
          groupId: 'g-near',
          type: 'similar',
          classification: 'near',
          similarity: 94,
          keeper: { path: p1, name: 'orig.dat', size: 30 },
          candidates: [{ path: p2, name: 'copy.dat', size: 30 }],
        },
        {
          groupId: 'g-possible',
          type: 'similar',
          classification: 'possible',
          similarity: 72,
          keeper: { path: p1, name: 'orig.dat', size: 30 },
          candidates: [{ path: p2, name: 'copy.dat', size: 30 }],
        },
      ],
    };

    const cleanupRes = await executeCleanup(cleanupReq);
    result('cleanup-visual-blocked', cleanupRes.status === 'blocked' && cleanupRes.groupsBlocked === 3 && cleanupRes.filesMoved === 0, 'All visual classifications (exact_visual, near, possible) strictly BLOCKED from deletion');

    // 7. Source Immutability
    const hashBefore = fs.readFileSync(p1).toString();
    await analyzeAll(exactDir, null, null, { sensitivity: 85 });
    const hashAfter = fs.readFileSync(p1).toString();
    result('source-immutability', hashBefore === hashAfter, 'Source files 100% bit-for-bit unchanged');

  } catch (err) {
    fail('unexpected-exception', err.message);
  }

  console.log('\n--- Final FD2.02 E2E Summary ---');
  console.log(`Passed: ${Object.values(R.items).filter(v => v.startsWith('PASS')).length}`);
  console.log(`Failed: ${R.errors.length}`);
  if (R.errors.length > 0) {
    console.error('Errors:', R.errors);
    process.exit(1);
  } else {
    console.log('FD2.02 ADVANCED CLASSIFICATION & UI REPRESENTATION E2E SUCCESSFUL!');
  }
}

main();
