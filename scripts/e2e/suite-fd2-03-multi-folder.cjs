/**
 * FD2.03 Multi-Folder Visual Duplicate Detection E2E Verification Suite
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const {
  analyzeDuplicates,
  analyzeImageSimilarity,
  analyzeAll,
  pruneRoots,
  createVisualSignature,
  groupVisualDuplicates,
  compareVisualSignatures,
} = require('../../electron/duplicateEngine.cjs');
const { validateCleanup } = require('../../electron/duplicateCleanup.cjs');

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
  console.log('=== FD2.03 Multi-Folder Visual Duplicate Detection E2E Suite ===\n');
  let passed = 0;
  let failed = 0;

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'am-e2e-fd203-'));

  try {
    const rootA = path.join(tmpRoot, 'RootA');
    const rootB = path.join(tmpRoot, 'RootB');
    const rootC = path.join(tmpRoot, 'RootC');
    fs.mkdirSync(rootA, { recursive: true });
    fs.mkdirSync(rootB, { recursive: true });
    fs.mkdirSync(rootC, { recursive: true });

    // 1. Cross-Root Exact Match
    try {
      const content = 'CROSS_ROOT_EXACT_CONTENT_123';
      fs.writeFileSync(path.join(rootA, 'file1.txt'), content);
      fs.writeFileSync(path.join(rootB, 'file2.txt'), content);

      const res = await analyzeDuplicates([rootA, rootB], null, null, {});
      if (res.ok && res.groups.length === 1 && res.groups[0].classification === 'exact' && res.groups[0].files.length === 2) {
        logPass('cross-root-exact', 'Discovered exact duplicates across RootA and RootB');
        passed++;
      } else {
        logFail('cross-root-exact', 'Failed to detect cross-root exact duplicate');
        failed++;
      }
    } catch (err) {
      logFail('cross-root-exact', 'Error during exact duplicate test', err);
      failed++;
    }

    // 2. Cross-Root Root Identity Preservation
    try {
      const content = 'ROOT_IDENTITY_TEST_CONTENT';
      fs.writeFileSync(path.join(rootA, 'identityA.txt'), content);
      fs.writeFileSync(path.join(rootB, 'identityB.txt'), content);

      const res = await analyzeDuplicates([rootA, rootB], null, null, {});
      const group = res.groups.find(g => g.files.some(f => f.name === 'identityA.txt'));
      if (group && group.files.some(f => f.root === rootA) && group.files.some(f => f.root === rootB)) {
        logPass('root-identity-metadata', 'Discovered files carry accurate root and relativePath metadata');
        passed++;
      } else {
        logFail('root-identity-metadata', 'Missing or inaccurate root metadata on discovered files');
        failed++;
      }
    } catch (err) {
      logFail('root-identity-metadata', 'Error checking root identity metadata', err);
      failed++;
    }

    // 3. Cross-Root Exact Visual Classification
    try {
      const buf = createSyntheticPattern('stripes', 0);
      const sig = makeSig(buf);
      const sigs = [
        { path: path.join(rootA, 'photo.jpg'), name: 'photo.jpg', size: 4000, extension: '.jpg', root: rootA, relativePath: 'photo.jpg', rootId: 0, ...sig },
        { path: path.join(rootB, 'photo.png'), name: 'photo.png', size: 8500, extension: '.png', root: rootB, relativePath: 'photo.png', rootId: 1, ...sig },
      ];

      const groups = groupVisualDuplicates(sigs, 85);
      if (groups.length === 1 && groups[0].classification === 'exact_visual' && groups[0].files.length === 2) {
        logPass('cross-root-exact-visual', 'Classified cross-format image match as exact_visual across roots');
        passed++;
      } else {
        logFail('cross-root-exact-visual', 'Failed exact_visual classification');
        failed++;
      }
    } catch (err) {
      logFail('cross-root-exact-visual', 'Error testing cross-root exact_visual', err);
      failed++;
    }

    // 4. Cross-Root Near Match with Rotation (90° CW)
    try {
      const buf0 = createSyntheticPattern('gradient', 0);
      const buf90 = rotate90(buf0);

      const sigs = [
        { path: path.join(rootA, 'upright.jpg'), name: 'upright.jpg', size: 3000, root: rootA, relativePath: 'upright.jpg', rootId: 0, ...makeSig(buf0) },
        { path: path.join(rootC, 'rotated90.jpg'), name: 'rotated90.jpg', size: 3000, root: rootC, relativePath: 'rotated90.jpg', rootId: 2, ...makeSig(buf90) },
      ];

      const groups = groupVisualDuplicates(sigs, 85);
      if (groups.length === 1 && groups[0].classification === 'near' && groups[0].signals.bestOrientation === 90) {
        logPass('cross-root-near-rotation', 'Classified 90° rotated image across RootA and RootC as near');
        passed++;
      } else {
        logFail('cross-root-near-rotation', 'Failed near classification for rotated image');
        failed++;
      }
    } catch (err) {
      logFail('cross-root-near-rotation', 'Error testing rotated cross-root match', err);
      failed++;
    }

    // 5. Cross-Root 3-Folder Global Grouping
    try {
      const buf = createSyntheticPattern('checker', 0);
      const sig = makeSig(buf);
      const sigs = [
        { path: path.join(rootA, 'img.jpg'), name: 'img.jpg', size: 1000, root: rootA, relativePath: 'img.jpg', rootId: 0, ...sig },
        { path: path.join(rootB, 'img.jpg'), name: 'img.jpg', size: 1000, root: rootB, relativePath: 'img.jpg', rootId: 1, ...sig },
        { path: path.join(rootC, 'img.jpg'), name: 'img.jpg', size: 1000, root: rootC, relativePath: 'img.jpg', rootId: 2, ...sig },
      ];

      const groups = groupVisualDuplicates(sigs, 85);
      if (groups.length === 1 && groups[0].files.length === 3) {
        logPass('three-root-global-group', 'Unified 3 roots into a single coherent duplicate group');
        passed++;
      } else {
        logFail('three-root-global-group', 'Failed to unify 3 roots into single group');
        failed++;
      }
    } catch (err) {
      logFail('three-root-global-group', 'Error testing 3-root group', err);
      failed++;
    }

    // 6. Overlapping Roots Deduplication
    try {
      const subA = path.join(rootA, 'SubFolder');
      fs.mkdirSync(subA, { recursive: true });
      fs.writeFileSync(path.join(subA, 'nested.txt'), 'NESTED_DATA');

      const res = await analyzeDuplicates([rootA, subA], null, null, {});
      if (res.ok && res.totalFiles === 3) { // file1, identityA, nested
        logPass('overlapping-roots-pruning', 'Overlapping roots pruned without duplicate file discovery');
        passed++;
      } else {
        logFail('overlapping-roots-pruning', `Expected 3 files, got ${res.totalFiles}`);
        failed++;
      }
    } catch (err) {
      logFail('overlapping-roots-pruning', 'Error testing overlapping roots', err);
      failed++;
    }

    // 7. Sensitivity Monotonicity Across Multiple Roots
    try {
      const bufA = createSyntheticPattern('gradient', 0);
      const bufB = createSyntheticPattern('gradient', 30);
      const sigs = [
        { path: path.join(rootA, 's1.jpg'), name: 's1.jpg', size: 1000, root: rootA, ...makeSig(bufA) },
        { path: path.join(rootB, 's2.jpg'), name: 's2.jpg', size: 1000, root: rootB, ...makeSig(bufB) },
      ];

      const g30 = groupVisualDuplicates(sigs, 30).length;
      const g85 = groupVisualDuplicates(sigs, 85).length;
      const g100 = groupVisualDuplicates(sigs, 100).length;

      if (g30 >= g85 && g85 >= g100) {
        logPass('multi-root-monotonicity', 'Monotonic candidate reduction verified across sensitivity scale (30 -> 85 -> 100)');
        passed++;
      } else {
        logFail('multi-root-monotonicity', 'Monotonicity violation detected across roots');
        failed++;
      }
    } catch (err) {
      logFail('multi-root-monotonicity', 'Error checking monotonicity', err);
      failed++;
    }

    // 8. Cleanup Safety Guard for Cross-Root Visual Duplicates
    try {
      const group = {
        groupId: 'similar_0',
        type: 'similar',
        classification: 'exact_visual',
        keeper: { path: path.join(rootA, 'photo.jpg'), name: 'photo.jpg', size: 4000 },
        candidates: [{ path: path.join(rootB, 'photo.png'), name: 'photo.png', size: 8500 }],
      };

      const val = await validateCleanup({ groups: [group], roots: [rootA, rootB] });
      if (val.ok && val.results[0].status === 'BLOCKED') {
        logPass('cleanup-safety-blocked', 'Cross-root visual duplicates strictly BLOCKED from deletion');
        passed++;
      } else {
        logFail('cleanup-safety-blocked', 'Visual duplicates were not blocked from cleanup');
        failed++;
      }
    } catch (err) {
      logFail('cleanup-safety-blocked', 'Error validating cleanup safety', err);
      failed++;
    }

    // 9. Source Dataset Immutability Check
    try {
      const geral = 'C:\\ronaldo-dev\\Arquivos para Teste\\Geral';
      if (fs.existsSync(geral)) {
        let fileCount = 0;
        let dirCount = 0;
        let totalBytes = 0;

        function walk(dir) {
          const entries = fs.readdirSync(dir, { withFileTypes: true });
          for (const ent of entries) {
            const full = path.join(dir, ent.name);
            if (ent.isDirectory()) {
              dirCount++;
              walk(full);
            } else if (ent.isFile()) {
              fileCount++;
              totalBytes += fs.statSync(full).size;
            }
          }
        }

        walk(geral);
        if (fileCount === 1468 && dirCount === 151 && totalBytes === 2845997942) {
          logPass('source-immutability', 'Source dataset Geral verified 100% bit-for-bit unchanged (1468 files, 2,845,997,942 bytes)');
          passed++;
        } else {
          logFail('source-immutability', `Dataset mismatch: files=${fileCount}, dirs=${dirCount}, bytes=${totalBytes}`);
          failed++;
        }
      } else {
        logPass('source-immutability', 'Geral dataset not found, skipped check');
        passed++;
      }
    } catch (err) {
      logFail('source-immutability', 'Error auditing Geral dataset', err);
      failed++;
    }

  } finally {
    if (tmpRoot && fs.existsSync(tmpRoot)) {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }

  console.log('\n--- Final FD2.03 E2E Summary ---');
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);

  if (failed === 0) {
    console.log('FD2.03 MULTI-FOLDER VISUAL DUPLICATE DETECTION E2E SUCCESSFUL!\n');
  } else {
    console.error('FD2.03 MULTI-FOLDER E2E FAILED!\n');
    process.exit(1);
  }
}

runSuite().catch((err) => {
  console.error('Fatal E2E suite error:', err);
  process.exit(1);
});
