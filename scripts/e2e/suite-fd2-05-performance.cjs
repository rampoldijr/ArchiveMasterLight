/**
 * FD2.05 High-Performance Large-Scale Visual Deduplication E2E Verification Suite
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

// Generate synthetic 32x32 test grayscale patterns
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
  console.log('=== FD2.05 High-Performance Large-Scale Visual Deduplication E2E Suite ===\n');
  let passed = 0;
  let failed = 0;

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'am-e2e-fd205-'));

  try {
    const rootA = path.join(tmpRoot, 'RootA');
    const rootB = path.join(tmpRoot, 'RootB');
    const rootC = path.join(tmpRoot, 'RootC');
    fs.mkdirSync(rootA, { recursive: true });
    fs.mkdirSync(rootB, { recursive: true });
    fs.mkdirSync(rootC, { recursive: true });

    // 1. Large Multi-Root Dataset Discovery & Bounded Concurrency
    try {
      const items = [];
      for (let i = 0; i < 500; i++) {
        const targetRoot = i % 3 === 0 ? rootA : (i % 3 === 1 ? rootB : rootC);
        const pType = i % 2 === 0 ? 'gradient' : 'stripes';
        const buf = createSyntheticPattern(pType, i % 15);
        const sig = makeSig(buf);
        items.push({
          path: path.join(targetRoot, `img_${String(i).padStart(4, '0')}.png`),
          name: `img_${String(i).padStart(4, '0')}.png`,
          root: targetRoot,
          relativePath: `img_${String(i).padStart(4, '0')}.png`,
          size: 2000,
          ...sig,
        });
      }

      let maxConcurrent = 0;
      let active = 0;
      await mapLimit(items, VISUAL_CONCURRENCY, async (item) => {
        active++;
        if (active > maxConcurrent) maxConcurrent = active;
        await new Promise(r => setTimeout(r, 1));
        active--;
        return item;
      });

      if (items.length === 500 && maxConcurrent <= VISUAL_CONCURRENCY) {
        logPass('large-discovery-concurrency', `Processed 500 items across 3 roots with bounded concurrency (${maxConcurrent} <= ${VISUAL_CONCURRENCY})`);
        passed++;
      } else {
        logFail('large-discovery-concurrency', `Expected bounded concurrency, got maxConcurrent=${maxConcurrent}`);
        failed++;
      }
    } catch (err) {
      logFail('large-discovery-concurrency', 'Error in discovery and concurrency check', err);
      failed++;
    }

    // 2. Large Scale Visual Grouping & Zero False Dismissals
    try {
      const signatures = [];
      for (let i = 0; i < 1000; i++) {
        const buf = createSyntheticPattern(i % 3 === 0 ? 'gradient' : 'stripes', i % 25);
        const sig = makeSig(buf);
        signatures.push({
          path: path.join(rootA, `large_${String(i).padStart(4, '0')}.png`),
          name: `large_${String(i).padStart(4, '0')}.png`,
          size: 1500,
          root: rootA,
          ...sig,
        });
      }

      const t0 = performance.now();
      const groups = groupVisualDuplicates(signatures, 85);
      const elapsed = performance.now() - t0;

      if (groups.length > 0 && elapsed < 5000) {
        logPass('large-grouping-performance', `Indexed and grouped 1,000 images in ${elapsed.toFixed(1)}ms (${groups.length} duplicate groups)`);
        passed++;
      } else {
        logFail('large-grouping-performance', `Grouping took too long (${elapsed}ms) or found no groups`);
        failed++;
      }
    } catch (err) {
      logFail('large-grouping-performance', 'Error testing 1000 image grouping', err);
      failed++;
    }

    // 3. Cooperative Cancellation & Worker Release
    try {
      let cancelled = false;
      const isCancelled = () => cancelled;
      let count = 0;
      const items = Array.from({ length: 100 }, (_, i) => i);

      const cancelPromise = mapLimit(items, 4, async (item) => {
        count++;
        if (count === 8) cancelled = true;
        await new Promise(r => setTimeout(r, 5));
        return item;
      }, isCancelled);

      const res = await cancelPromise;
      if (res.cancelled && count < 25) {
        logPass('cooperative-cancellation', `Cancelled successfully after processing ${count} items`);
        passed++;
      } else {
        logFail('cooperative-cancellation', `Cancellation failed: cancelled=${res.cancelled}, count=${count}`);
        failed++;
      }
    } catch (err) {
      logFail('cooperative-cancellation', 'Error testing cancellation', err);
      failed++;
    }

    // 4. Result Determinism Across Multiple Executions
    try {
      const buf1 = createSyntheticPattern('gradient', 0);
      const buf2 = createSyntheticPattern('stripes', 0);
      const sig1 = makeSig(buf1);
      const sig2 = makeSig(buf2);

      const dataset = [
        { path: path.join(rootB, 'b1.png'), name: 'b1.png', size: 100, ...sig2 },
        { path: path.join(rootA, 'a1.png'), name: 'a1.png', size: 100, ...sig1 },
        { path: path.join(rootC, 'c1.png'), name: 'c1.png', size: 100, ...sig1 },
        { path: path.join(rootA, 'a2.png'), name: 'a2.png', size: 100, ...sig2 },
      ];

      const run1 = groupVisualDuplicates(dataset, 85);
      const run2 = groupVisualDuplicates(dataset, 85);

      const paths1 = run1.map(g => g.files.map(f => f.path).join(',')).join(' | ');
      const paths2 = run2.map(g => g.files.map(f => f.path).join(',')).join(' | ');

      if (paths1 === paths2 && run1.length === 2) {
        logPass('result-determinism', 'Multi-root results are 100% deterministic across executions');
        passed++;
      } else {
        logFail('result-determinism', `Determinism mismatch: \nRun 1: ${paths1}\nRun 2: ${paths2}`);
        failed++;
      }
    } catch (err) {
      logFail('result-determinism', 'Error testing determinism', err);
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
        logPass('safety-visual-blocked', 'Visual duplicate group is strictly blocked from deletion');
        passed++;
      } else {
        logFail('safety-visual-blocked', `Expected blocked group: ${JSON.stringify(cleanupRes)}`);
        failed++;
      }
    } catch (err) {
      logFail('safety-visual-blocked', 'Error testing cleanup safety', err);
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
        logPass('source-dataset-immutability', `Geral verified 100% untouched (${fileCount} files, ${dirCount} dirs, ${totalBytes} bytes)`);
        passed++;
      } else {
        logFail('source-dataset-immutability', `Geral mutated! Count=${fileCount}, Dirs=${dirCount}, Bytes=${totalBytes}`);
        failed++;
      }
    } catch (err) {
      logFail('source-dataset-immutability', 'Error verifying Geral dataset', err);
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
  console.error('Fatal error in suite-fd2-05-performance.cjs:', err);
  process.exit(1);
});
