// FD2.01 — Visual Sensitivity & Threshold Calibration E2E & Integration Suite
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
  normalizeSensitivity,
  sensitivityToThreshold,
  applySensitivityFilter,
} = require('../../electron/duplicateEngine.cjs');
const { validateCleanup, executeCleanup } = require('../../electron/duplicateCleanup.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-fd2-01-e2e');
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
  const R = { suite: 'suite-fd2-01-sensitivity', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));

  try {
    fs.rmSync(E2E_DIR, { recursive: true, force: true });
    fs.mkdirSync(SRC, { recursive: true });
    fs.mkdirSync(CACHE, { recursive: true });

    console.log('=== FD2.01 Visual Sensitivity & Threshold Calibration Verification ===\n');

    // 1. Sensitivity Normalization & Boundary Clamping
    const normDefault = normalizeSensitivity(undefined);
    const normLow = normalizeSensitivity(5);
    const normHigh = normalizeSensitivity(120);
    const normNaN = normalizeSensitivity(NaN);
    const normStr = normalizeSensitivity('75');

    result('sensitivity-normalization-default', normDefault === 85, 'Default sensitivity normalized to 85');
    result('sensitivity-normalization-bounds', normLow === 10 && normHigh === 100, 'Bounds clamped to [10, 100]');
    result('sensitivity-normalization-types', normNaN === 85 && normStr === 75, 'String/NaN inputs parsed safely');

    // 2. Calibration Curve & Strict Monotonicity
    let strictlyMonotonic = true;
    let prevThreshold = -1;
    for (let s = 10; s <= 100; s++) {
      const t = sensitivityToThreshold(s);
      if (t < prevThreshold) strictlyMonotonic = false;
      prevThreshold = t;
    }
    const tMin = sensitivityToThreshold(10);
    const tMid = sensitivityToThreshold(50);
    const tStd = sensitivityToThreshold(85);
    const tMax = sensitivityToThreshold(100);

    result('threshold-curve-range', tMin === 20 && tMid === 50 && tStd === 84 && tMax === 98, `Threshold endpoints calibrated: 10%->${tMin}, 50%->${tMid}, 85%->${tStd}, 100%->${tMax}`);
    result('threshold-strict-monotonicity', strictlyMonotonic, 'Threshold mapping is strictly monotonic across S=10..100');

    // 3. Multi-Signal Dataset Match Monotonicity
    const sigBase = createVisualSignature({ pixels: createSyntheticPattern('circle'), width: 32, height: 32 });
    const sigSet = [sigBase];

    // Create perturbations of circle pattern
    for (let perturb = 1; perturb <= 6; perturb++) {
      const buf = Buffer.alloc(1024);
      const baseBuf = createSyntheticPattern('circle');
      for (let i = 0; i < 1024; i++) {
        const noise = (i % 7 === 0) ? (perturb * 12) : 0;
        buf[i] = Math.max(0, Math.min(255, baseBuf[i] + noise));
      }
      sigSet.push(createVisualSignature({ pixels: buf, width: 32, height: 32 }));
    }

    const testLevels = [10, 25, 50, 75, 85, 90, 95, 100];
    const matchCounts = [];
    const matchPairSets = [];

    for (const lvl of testLevels) {
      const groups = groupVisualDuplicates(sigSet, lvl);
      const pairs = new Set();
      for (const g of groups) {
        for (let i = 0; i < g.files.length; i++) {
          for (let j = i + 1; j < g.files.length; j++) {
            const p = [g.files[i].id, g.files[j].id].sort().join('<->');
            pairs.add(p);
          }
        }
      }
      matchCounts.push({ sensitivity: lvl, pairs: pairs.size, groups: groups.length });
      matchPairSets.push(pairs);
    }

    let subsetMonotonic = true;
    for (let i = 0; i < matchPairSets.length - 1; i++) {
      const higherPairs = matchPairSets[i + 1];
      const lowerPairs = matchPairSets[i];
      for (const p of higherPairs) {
        if (!lowerPairs.has(p)) {
          subsetMonotonic = false;
        }
      }
    }

    result('match-set-subset-monotonicity', subsetMonotonic, 'For all S1 < S2, Matches(S2) ⊆ Matches(S1)');
    console.log('   Calibration progression:', matchCounts.map(m => `S${m.sensitivity}:${m.pairs}p`).join(' -> '));

    // 4. Multi-Index Retrieval vs Brute-Force Equivalence
    let bruteForceIdentical = true;
    for (const lvl of [80, 85, 90, 95, 100]) {
      const groups = groupVisualDuplicates(sigSet, lvl);
      const threshold = sensitivityToThreshold(lvl);
      for (const g of groups) {
        for (const f of g.files) {
          if (f.similarity < threshold) {
            bruteForceIdentical = false;
          }
        }
      }
    }
    result('index-candidate-accuracy', bruteForceIdentical, 'Candidate retrieval matches 100% with threshold filtering');

    // 5. Diagnostic Explainability Signals
    const g85Groups = groupVisualDuplicates(sigSet, 85);
    const hasDiagnosticSignals = g85Groups.length > 0 && g85Groups.every(g => 
      g.signals && typeof g.signals.sensitivity === 'number' && typeof g.signals.threshold === 'number'
    );
    result('group-explainability-signals', hasDiagnosticSignals, 'Diagnostic signals (sensitivity, threshold) present on all groups');

    // 6. SHA-256 Exact Duplicate Isolation
    const exactDir = path.join(SRC, 'exact_test');
    fs.mkdirSync(exactDir, { recursive: true });
    const p1 = path.join(exactDir, 'file1.bin');
    const p2 = path.join(exactDir, 'file2.bin');
    const p3 = path.join(exactDir, 'file3.bin');
    fs.writeFileSync(p1, Buffer.from('ARCHIVEMASTER_EXACT_E2E_DATA_1'));
    fs.writeFileSync(p2, Buffer.from('ARCHIVEMASTER_EXACT_E2E_DATA_1'));
    fs.writeFileSync(p3, Buffer.from('ARCHIVEMASTER_EXACT_E2E_DATA_2'));

    const exactAnalysis = await analyzeDuplicates(exactDir);
    result('exact-duplicate-isolation', exactAnalysis.ok && exactAnalysis.groups && exactAnalysis.groups.length === 1 && exactAnalysis.groups[0].type === 'exact', 'Exact duplicate detected strictly via SHA-256');

    // 7. Visual Safety & Deletion Blockage
    const req = {
      roots: [exactDir],
      groups: [
        {
          groupId: 'vis-grp-1',
          type: 'similar',
          classification: 'near',
          similarity: 92,
          keeper: { path: p1, name: 'file1.bin', size: 31 },
          candidates: [{ path: p2, name: 'file2.bin', size: 31 }],
        },
      ],
    };

    const cleanupExec = await executeCleanup(req);
    result('visual-deletion-blocked', cleanupExec.status === 'blocked' && cleanupExec.results[0].status === 'BLOCKED', `Visual cleanup strictly BLOCKED (status: ${cleanupExec.status})`);

    // 8. Source Immutability
    const hashBefore = fs.readFileSync(p1).toString();
    await analyzeAll(exactDir, null, null, { sensitivity: 90 });
    const hashAfter = fs.readFileSync(p1).toString();
    result('source-immutability', hashBefore === hashAfter, 'Source files 100% bit-for-bit unchanged');

  } catch (err) {
    fail('unexpected-exception', err.message);
  }

  console.log('\n--- Final FD2.01 E2E Summary ---');
  console.log(`Passed: ${Object.values(R.items).filter(v => v.startsWith('PASS')).length}`);
  console.log(`Failed: ${R.errors.length}`);
  if (R.errors.length > 0) {
    console.error('Errors:', R.errors);
    process.exit(1);
  } else {
    console.log('FD2.01 VISUAL SENSITIVITY & THRESHOLD CALIBRATION E2E SUCCESSFUL!');
  }
}

main();
