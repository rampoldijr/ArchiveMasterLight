// FD2.00 — Visual Duplicate Engine Modernization E2E & Integration Suite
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
  computeDCTpHash64,
  computeDHash64,
  rotateBuffer90,
  applySensitivityFilter,
} = require('../../electron/duplicateEngine.cjs');
const { validateCleanup, executeCleanup } = require('../../electron/duplicateCleanup.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-fd2-e2e');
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
      } else {
        val = (x * 7 + y * 13) % 256;
      }
      buf[y * 32 + x] = Math.max(0, Math.min(255, val));
    }
  }
  return buf;
}

async function main() {
  const R = { suite: 'suite-fd2-visual-engine', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));

  try {
    fs.rmSync(E2E_DIR, { recursive: true, force: true });
    fs.mkdirSync(SRC, { recursive: true });
    fs.mkdirSync(CACHE, { recursive: true });

    console.log('--- FD2.00 Visual Duplicate Engine Verification ---');

    // 1. DCT pHash & dHash Algorithm Precision
    const circleBuf = createSyntheticPattern('circle');
    const pHash = computeDCTpHash64(circleBuf);
    const dHash = computeDHash64(circleBuf);
    result('phash-64bit', typeof pHash === 'string' && pHash.length === 64, '64-bit DCT pHash generated');
    result('dhash-64bit', typeof dHash === 'string' && dHash.length === 64, '64-bit gradient dHash generated');

    // 2. Rotation Invariance (0, 90, 180, 270)
    const asymBuf = createSyntheticPattern('asymmetric');
    const rot90Buf = rotateBuffer90(asymBuf);
    const sigA = createVisualSignature({ pixels: asymBuf, width: 32, height: 32 });
    const sigB = createVisualSignature({ pixels: rot90Buf, width: 32, height: 32 });
    const rotCmp = compareVisualSignatures(sigA, sigB);
    result('rotation-tolerance', rotCmp.similarity >= 95 && rotCmp.bestOrientation === 90, `90° rotation detected with ${rotCmp.similarity}% similarity`);
    result('rotation-classification', rotCmp.classification === 'near', `Rotated image classified as ${rotCmp.classification}`);

    // 3. Multi-Signal Taxonomy & Explainability
    const sigExact1 = createVisualSignature({ pixels: createSyntheticPattern('checkerboard'), width: 100, height: 100 });
    const sigExact2 = createVisualSignature({ pixels: createSyntheticPattern('checkerboard'), width: 200, height: 200 });
    const exactCmp = compareVisualSignatures(sigExact1, sigExact2);
    result('exact-visual-classification', exactCmp.classification === 'exact_visual' && exactCmp.similarity === 100, 'Exact visual duplicate classified with 100% similarity');
    result('explainability-signals', Boolean(exactCmp.signals && exactCmp.signals.dctSimilarity && exactCmp.signals.aspectRatioMatch), 'Explainability signals attached');

    // 4. Monotonic Dynamic Sensitivity
    const sigSet = [
      sigExact1,
      sigExact2,
      sigA,
      sigB,
      createVisualSignature({ pixels: createSyntheticPattern('circle'), width: 100, height: 100 }),
    ];
    const g50 = groupVisualDuplicates(sigSet, 50);
    const g85 = groupVisualDuplicates(sigSet, 85);
    const g95 = groupVisualDuplicates(sigSet, 95);
    const g100 = groupVisualDuplicates(sigSet, 100);

    const countFiles = (groups) => groups.reduce((acc, g) => acc + g.files.length, 0);
    const monotonic = countFiles(g50) >= countFiles(g85) && countFiles(g85) >= countFiles(g95) && countFiles(g95) >= countFiles(g100);
    result('sensitivity-monotonicity', monotonic, `g50(${countFiles(g50)}) >= g85(${countFiles(g85)}) >= g95(${countFiles(g95)}) >= g100(${countFiles(g100)})`);

    // 5. Cleanup Safety Guard
    const safetyReq = {
      roots: [SRC],
      groups: [
        {
          groupId: 'similar_0',
          type: 'similar',
          classification: 'near',
          similarity: 95,
          keeper: { path: path.join(SRC, 'keep.jpg'), name: 'keep.jpg', size: 10 },
          candidates: [{ path: path.join(SRC, 'cand.jpg'), name: 'cand.jpg', size: 10 }],
        },
      ],
    };
    fs.writeFileSync(path.join(SRC, 'keep.jpg'), 'AAA');
    fs.writeFileSync(path.join(SRC, 'cand.jpg'), 'BBB');
    const execSafety = await executeCleanup(safetyReq);
    result('cleanup-exact-only-safety', execSafety.status === 'blocked' && execSafety.results[0].status === 'BLOCKED', 'Visual similarity matches blocked from deletion');

    console.log('\n--- Summary ---');
    console.log(`Passed: ${Object.keys(R.items).filter((k) => R.items[k].startsWith('PASS')).length}/${Object.keys(R.items).length}`);
    if (R.errors.length > 0) {
      console.error('Errors:', R.errors);
      process.exit(1);
    }
  } finally {
    fs.rmSync(E2E_DIR, { recursive: true, force: true });
    delete process.env.ARCHIVEMASTER_HASH_CACHE_DIR;
  }
}

main().catch((err) => {
  console.error('Fatal E2E error:', err);
  process.exit(1);
});
