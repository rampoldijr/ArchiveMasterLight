/**
 * FD2.06 Next-Generation Visual Deduplication Evolution E2E Verification Suite
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const {
  loadVisualSignatureCache,
  saveVisualSignatureCache,
  clearVisualSignatureCache,
  getCachedVisualSignature,
  setCachedVisualSignature,
  createVisualSignature,
  groupVisualDuplicates,
  compareVisualSignatures,
  computeRootPairSummary,
  buildResult,
  mapLimit,
  VISUAL_CONCURRENCY,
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
  console.log('=== FD2.06 Next-Generation Visual Deduplication Evolution E2E Suite ===\n');
  let passed = 0;
  let failed = 0;

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'am-e2e-fd206-'));

  try {
    const rootA = path.join(tmpRoot, 'RootA');
    const rootB = path.join(tmpRoot, 'RootB');
    const rootC = path.join(tmpRoot, 'RootC');
    fs.mkdirSync(rootA, { recursive: true });
    fs.mkdirSync(rootB, { recursive: true });
    fs.mkdirSync(rootC, { recursive: true });

    // 1. Persistent Cache Warm vs Cold Cycle
    try {
      clearVisualSignatureCache(true);
      const p1 = path.join(rootA, 'photo1.jpg');
      const p2 = path.join(rootB, 'photo2.jpg');
      fs.writeFileSync(p1, 'dummy-content-1');
      fs.writeFileSync(p2, 'dummy-content-2');
      const st1 = fs.statSync(p1);
      const st2 = fs.statSync(p2);

      const sig1 = makeSig(createSyntheticPattern('gradient', 10));
      const sig2 = makeSig(createSyntheticPattern('checker', 5));

      // Cold state
      if (getCachedVisualSignature(p1, st1.size, st1.mtime.getTime()) !== null) {
        throw new Error('Cold cache must return null');
      }

      // Populate cache
      setCachedVisualSignature(p1, st1.size, st1.mtime.getTime(), 'visual_v2', sig1);
      setCachedVisualSignature(p2, st2.size, st2.mtime.getTime(), 'visual_v2', sig2);
      await saveVisualSignatureCache();

      // Clear memory without deleting disk file
      clearVisualSignatureCache(false);
      if (getCachedVisualSignature(p1, st1.size, st1.mtime.getTime()) !== null) {
        throw new Error('In-memory clear must empty active map');
      }

      // Reload from persistent disk store
      await loadVisualSignatureCache();
      const loaded1 = getCachedVisualSignature(p1, st1.size, st1.mtime.getTime());
      const loaded2 = getCachedVisualSignature(p2, st2.size, st2.mtime.getTime());

      if (!loaded1 || loaded1.phash !== sig1.phash || !loaded2 || loaded2.phash !== sig2.phash) {
        throw new Error('Loaded cache does not match saved visual signatures');
      }

      logPass('FD206-E2E-01', 'Persistent Visual Signature Cache roundtrip validated');
      passed++;
    } catch (err) {
      logFail('FD206-E2E-01', 'Persistent cache validation failed', err);
      failed++;
    }

    // 2. Cache Invalidation on File Modification (mtime / size)
    try {
      const pMod = path.join(rootA, 'mod_test.jpg');
      fs.writeFileSync(pMod, 'version-1');
      const stA = fs.statSync(pMod);
      const sigA = makeSig(createSyntheticPattern('stripes', 2));
      setCachedVisualSignature(pMod, stA.size, stA.mtime.getTime(), 'visual_v2', sigA);

      // Modify file
      fs.writeFileSync(pMod, 'version-2-modified-longer-content');
      const stB = fs.statSync(pMod);

      const hitNew = getCachedVisualSignature(pMod, stB.size, stB.mtime.getTime());

      if (hitNew !== null) {
        throw new Error('Modified file should not hit cache with new stat');
      }

      logPass('FD206-E2E-02', 'Cache invalidation on file modification verified');
      passed++;
    } catch (err) {
      logFail('FD206-E2E-02', 'Cache invalidation failed', err);
      failed++;
    }

    // 3. Multi-Folder Root Pair Matrix Telemetry
    try {
      const groups = [
        {
          id: 'g-1',
          files: [
            { path: path.join(rootA, 'p1.jpg'), root: rootA },
            { path: path.join(rootB, 'p1_edit.png'), root: rootB },
          ],
        },
        {
          id: 'g-2',
          files: [
            { path: path.join(rootA, 'p2.jpg'), root: rootA },
            { path: path.join(rootA, 'sub', 'p2.jpg'), root: rootA },
          ],
        },
        {
          id: 'g-3',
          files: [
            { path: path.join(rootC, 'pic.jpg'), root: rootC },
            { path: path.join(rootA, 'pic.jpg'), root: rootA },
          ],
        },
      ];

      const summary = computeRootPairSummary(groups);
      const crossAB = summary.find(s => s.pair.includes(rootA) && s.pair.includes(rootB));
      const crossAC = summary.find(s => s.pair.includes(rootA) && s.pair.includes(rootC));
      const internalA = summary.find(s => s.pair.includes('(Internal)'));

      if (!crossAB || !crossAB.crossRoot || crossAB.count !== 1) {
        throw new Error('Cross-folder pair RootA <-> RootB summary mismatch');
      }
      if (!crossAC || !crossAC.crossRoot || crossAC.count !== 1) {
        throw new Error('Cross-folder pair RootA <-> RootC summary mismatch');
      }
      if (!internalA || internalA.crossRoot || internalA.count !== 1) {
        throw new Error('Internal folder pair summary mismatch');
      }

      logPass('FD206-E2E-03', 'Cross-Root pair matrix telemetry verified');
      passed++;
    } catch (err) {
      logFail('FD206-E2E-03', 'Cross-root matrix telemetry failed', err);
      failed++;
    }

    // 4. Scale Verification (600 synthetic signatures with multi-index candidate indexing)
    try {
      const population = [];
      for (let i = 0; i < 600; i++) {
        const pat = (i % 30 === 0) ? createSyntheticPattern('gradient', 50) : createSyntheticPattern('stripes', i);
        const targetRoot = i % 2 === 0 ? rootA : rootB;
        population.push({
          path: path.join(targetRoot, `img_${i}.jpg`),
          name: `img_${i}.jpg`,
          root: targetRoot,
          size: 1000 + i,
          ...makeSig(pat),
        });
      }

      const t0 = performance.now();
      const groups = groupVisualDuplicates(population, 85);
      const elapsed = performance.now() - t0;

      if (!Array.isArray(groups) || groups.length === 0) {
        throw new Error('Expected visual groups in large population');
      }

      logPass('FD206-E2E-04', `Large-scale visual deduplication completed (${groups.length} groups found in ${elapsed.toFixed(1)}ms)`);
      passed++;
    } catch (err) {
      logFail('FD206-E2E-04', 'Scale verification failed', err);
      failed++;
    }

    // 5. Safety Invariants: Visual Cleanup Strictly Blocked
    try {
      const req = {
        roots: [rootA, rootB],
        groups: [
          {
            groupId: 'sim-1',
            classification: 'exact_visual',
            keeper: { path: path.join(rootA, 'k.png') },
            candidates: [{ path: path.join(rootB, 'c.png') }],
          },
        ],
      };
      const cleanupRes = await executeCleanup(req, () => false, async () => ({ ok: true }));
      if (cleanupRes.groupsBlocked === 1 && cleanupRes.results.some(r => r.status === 'BLOCKED')) {
        logPass('FD206-E2E-05', 'Visual duplicate group is strictly blocked from deletion');
        passed++;
      } else {
        logFail('FD206-E2E-05', `Expected blocked group: ${JSON.stringify(cleanupRes)}`);
        failed++;
      }
    } catch (err) {
      logFail('FD206-E2E-05', 'Error testing cleanup safety', err);
      failed++;
    }

    // 6. Source Dataset Immutability Check
    try {
      const geralPath = 'C:/ronaldo-dev/Arquivos para Teste/Geral';
      let fileCount = 0, dirCount = 0, totalBytes = 0;

      function walk(d) {
        const entries = fs.readdirSync(d, { withFileTypes: true });
        for (const e of entries) {
          const full = path.join(d, e.name);
          if (e.isDirectory()) {
            dirCount++;
            walk(full);
          } else if (e.isFile()) {
            fileCount++;
            totalBytes += fs.statSync(full).size;
          }
        }
      }

      walk(geralPath);
      if (fileCount === 1468 && dirCount === 151 && totalBytes === 2845997942) {
        logPass('FD206-E2E-06', `Geral verified 100% untouched (${fileCount} files, ${dirCount} dirs, ${totalBytes} bytes)`);
        passed++;
      } else {
        logFail('FD206-E2E-06', `Geral mutated! Count=${fileCount}, Dirs=${dirCount}, Bytes=${totalBytes}`);
        failed++;
      }
    } catch (err) {
      logFail('FD206-E2E-06', 'Error verifying Geral dataset', err);
      failed++;
    }

  } finally {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {}
    clearVisualSignatureCache(true);
  }

  console.log(`\n=== Summary: ${passed} Passed, ${failed} Failed ===`);
  if (failed > 0) {
    process.exit(1);
  }
}

runSuite().catch(err => {
  console.error('Fatal error in suite-fd2-06-evolution.cjs:', err);
  process.exit(1);
});
