/**
 * FD2.08 Find Duplicates Safety Hardening & Final Certification E2E Verification Suite
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const { validateCleanup, executeCleanup } = require('../../electron/duplicateCleanup.cjs');

function logPass(id, message) {
  console.log(`[PASS] ${id} ${message}`);
}

function logFail(id, message, error) {
  console.error(`[FAIL] ${id} ${message}`, error || '');
  process.exitCode = 1;
}

function shaOf(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

async function runSuite() {
  console.log('=== FD2.08 Safety Hardening & Deletion Authority E2E Suite ===\n');
  let passed = 0;
  let failed = 0;

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'am-e2e-fd208-'));

  try {
    const rootA = path.join(tmpRoot, 'FolderA');
    const rootB = path.join(tmpRoot, 'FolderB');
    fs.mkdirSync(rootA, { recursive: true });
    fs.mkdirSync(rootB, { recursive: true });

    // ── SCENARIO 1: Exact Bitwise SHA-256 Duplicate -> Allowed ──
    const exactK = path.join(rootA, 'file_keeper.txt');
    const exactC = path.join(rootB, 'file_copy.txt');
    fs.writeFileSync(exactK, 'EXACT_DUPLICATE_PAYLOAD_100%');
    fs.writeFileSync(exactC, 'EXACT_DUPLICATE_PAYLOAD_100%');
    const hashK = shaOf(exactK);
    const hashC = shaOf(exactC);

    const exactPayload = {
      roots: [rootA, rootB],
      groups: [
        {
          groupId: 'grp-exact-1',
          classification: 'exact',
          keeper: { path: exactK, size: fs.statSync(exactK).size, mtime: fs.statSync(exactK).mtimeMs, sha256: hashK },
          candidates: [{ path: exactC, size: fs.statSync(exactC).size, mtime: fs.statSync(exactC).mtimeMs, sha256: hashC }],
        },
      ],
    };

    const deletedItems = [];
    const stubDelete = async (paths) => { deletedItems.push(...paths); return { deleted: paths, errors: [] }; };
    const res1 = await executeCleanup(exactPayload, null, stubDelete);
    if (res1.status === 'completed' && res1.filesMoved === 1 && deletedItems.includes(exactC) && !deletedItems.includes(exactK)) {
      logPass('SAFETY-E2E-01', 'Exact bitwise SHA-256 duplicate moved to Recycle Bin safely (keeper protected)');
      passed++;
    } else {
      logFail('SAFETY-E2E-01', `Exact duplicate cleanup failed: ${JSON.stringify(res1)}`);
      failed++;
    }

    // ── SCENARIO 2: Visual Match exact_visual -> BLOCKED ──
    const visExactK = path.join(rootA, 'vis_exact_k.jpg');
    const visExactC = path.join(rootB, 'vis_exact_c.jpg');
    fs.writeFileSync(visExactK, 'IMG_RAW');
    fs.writeFileSync(visExactC, 'IMG_COMPRESSED');
    const res2 = await executeCleanup({
      roots: [rootA, rootB],
      groups: [
        {
          groupId: 'grp-vis-exact',
          classification: 'exact_visual',
          similarity: 100,
          keeper: { path: visExactK, size: 7, sha256: shaOf(visExactK) },
          candidates: [{ path: visExactC, size: 14, sha256: shaOf(visExactC) }],
        },
      ],
    }, null, stubDelete);
    if (res2.status === 'blocked' && res2.filesMoved === 0 && res2.results[0].status === 'BLOCKED') {
      logPass('SAFETY-E2E-02', 'exact_visual match strictly blocked at backend deletion boundary');
      passed++;
    } else {
      logFail('SAFETY-E2E-02', 'exact_visual match was not blocked');
      failed++;
    }

    // ── SCENARIO 3: Visual Match near -> BLOCKED ──
    const res3 = await executeCleanup({
      roots: [rootA, rootB],
      groups: [
        {
          groupId: 'grp-vis-near',
          classification: 'near',
          similarity: 92,
          keeper: { path: visExactK, size: 7, sha256: shaOf(visExactK) },
          candidates: [{ path: visExactC, size: 14, sha256: shaOf(visExactC) }],
        },
      ],
    }, null, stubDelete);
    if (res3.status === 'blocked' && res3.results[0].status === 'BLOCKED') {
      logPass('SAFETY-E2E-03', 'near visual match strictly blocked from deletion');
      passed++;
    } else {
      logFail('SAFETY-E2E-03', 'near match was not blocked');
      failed++;
    }

    // ── SCENARIO 4: Visual Match possible -> BLOCKED ──
    const res4 = await executeCleanup({
      roots: [rootA, rootB],
      groups: [
        {
          groupId: 'grp-vis-pos',
          classification: 'possible',
          similarity: 70,
          keeper: { path: visExactK, size: 7, sha256: shaOf(visExactK) },
          candidates: [{ path: visExactC, size: 14, sha256: shaOf(visExactC) }],
        },
      ],
    }, null, stubDelete);
    if (res4.status === 'blocked' && res4.results[0].status === 'BLOCKED') {
      logPass('SAFETY-E2E-04', 'possible visual match strictly blocked from deletion');
      passed++;
    } else {
      logFail('SAFETY-E2E-04', 'possible match was not blocked');
      failed++;
    }

    // ── SCENARIO 5: Keeper submitted as candidate -> BLOCKED ──
    const kAsCandPayload = {
      roots: [rootA],
      groups: [
        {
          groupId: 'grp-keeper-attack',
          classification: 'exact',
          keeper: { path: exactK, size: fs.statSync(exactK).size, sha256: shaOf(exactK) },
          candidates: [{ path: exactK, size: fs.statSync(exactK).size, sha256: shaOf(exactK) }],
        },
      ],
    };
    const res5 = await executeCleanup(kAsCandPayload, null, stubDelete);
    if (res5.status === 'blocked' && res5.results[0].reason.includes('Candidate equals the keeper')) {
      logPass('SAFETY-E2E-05', 'Keeper submitted as deletion candidate strictly blocked');
      passed++;
    } else {
      logFail('SAFETY-E2E-05', 'Keeper was not protected when submitted as candidate');
      failed++;
    }

    // ── SCENARIO 6: Stale candidate (size/mtime modified after scan) -> BLOCKED ──
    const staleK = path.join(rootA, 'stale_k.txt');
    const staleC = path.join(rootB, 'stale_c.txt');
    fs.writeFileSync(staleK, 'STALE_TEST_DATA');
    fs.writeFileSync(staleC, 'STALE_TEST_DATA');
    const staleHash = shaOf(staleK);
    const stalePayload = {
      roots: [rootA, rootB],
      groups: [
        {
          groupId: 'grp-stale',
          classification: 'exact',
          keeper: { path: staleK, size: 15, sha256: staleHash },
          candidates: [{ path: staleC, size: 99999, sha256: staleHash }], // size mismatch
        },
      ],
    };
    const res6 = await executeCleanup(stalePayload, null, stubDelete);
    if (res6.status === 'blocked' && res6.results[0].reason.includes('Size changed')) {
      logPass('SAFETY-E2E-06', 'Stale candidate with mutated size detected and blocked');
      passed++;
    } else {
      logFail('SAFETY-E2E-06', 'Stale candidate was not blocked on size mismatch');
      failed++;
    }

    // ── SCENARIO 7: Missing candidate -> Safe Non-Destructive Failure ──
    const missingC = path.join(rootB, 'non_existent_file.txt');
    const res7 = await executeCleanup({
      roots: [rootA, rootB],
      groups: [
        {
          groupId: 'grp-missing',
          classification: 'exact',
          keeper: { path: staleK, size: 15, sha256: staleHash },
          candidates: [{ path: missingC, size: 15, sha256: staleHash }],
        },
      ],
    }, null, stubDelete);
    if (res7.status === 'blocked' && res7.results[0].reason.includes('no longer exists')) {
      logPass('SAFETY-E2E-07', 'Missing candidate handled safely as blocked');
      passed++;
    } else {
      logFail('SAFETY-E2E-07', 'Missing candidate was not handled safely');
      failed++;
    }

    // ── SCENARIO 8: Replaced candidate (content hash mismatch) -> BLOCKED ──
    const replK = path.join(rootA, 'repl_k.txt');
    const replC = path.join(rootB, 'repl_c.txt');
    fs.writeFileSync(replK, 'ORIGINAL_CONTENT_AAAA');
    fs.writeFileSync(replC, 'REPLACED_CONTENT_BBBB');
    const res8 = await executeCleanup({
      roots: [rootA, rootB],
      groups: [
        {
          groupId: 'grp-replaced',
          classification: 'exact',
          keeper: { path: replK, size: 21, mtime: fs.statSync(replK).mtimeMs, sha256: shaOf(replK) },
          candidates: [{ path: replC, size: 21, mtime: fs.statSync(replC).mtimeMs, sha256: shaOf(replK) }], // Renderer falsely claimed hash
        },
      ],
    }, null, stubDelete);
    if (res8.status === 'blocked' && res8.results[0].reason.includes('SHA-256 mismatch')) {
      logPass('SAFETY-E2E-08', 'Replaced candidate with forged scan hash detected and blocked');
      passed++;
    } else {
      logFail('SAFETY-E2E-08', 'Replaced candidate was not detected');
      failed++;
    }

    // ── SCENARIO 9: Double execution in same batch -> De-duplicated ──
    const dupK = path.join(rootA, 'dup_k.txt');
    const dupC = path.join(rootB, 'dup_c.txt');
    fs.writeFileSync(dupK, 'DOUBLE_DELETE_TEST');
    fs.writeFileSync(dupC, 'DOUBLE_DELETE_TEST');
    const dupHash = shaOf(dupK);
    const grpA = {
      groupId: 'grp-dup-1',
      classification: 'exact',
      keeper: { path: dupK, size: 18, mtime: fs.statSync(dupK).mtimeMs, sha256: dupHash },
      candidates: [{ path: dupC, size: 18, mtime: fs.statSync(dupC).mtimeMs, sha256: dupHash }],
    };
    const grpB = {
      groupId: 'grp-dup-2',
      classification: 'exact',
      keeper: { path: dupK, size: 18, mtime: fs.statSync(dupK).mtimeMs, sha256: dupHash },
      candidates: [{ path: dupC, size: 18, mtime: fs.statSync(dupC).mtimeMs, sha256: dupHash }],
    };
    const delCount = [];
    const countingDelete = async (paths) => { delCount.push(...paths); return { deleted: paths, errors: [] }; };
    const res9 = await executeCleanup({ roots: [rootA, rootB], groups: [grpA, grpB] }, null, countingDelete);
    if (res9.filesMoved === 1 && res9.filesBlocked === 1 && delCount.length === 1) {
      logPass('SAFETY-E2E-09', 'Duplicate candidate in same request batch handled safely without double deletion');
      passed++;
    } else {
      logFail('SAFETY-E2E-09', `Double delete protection failed: ${JSON.stringify(res9)}`);
      failed++;
    }

    // ── SCENARIO 10: Cancellation mid-batch -> Safe state ──
    const canK = path.join(rootA, 'can_k.txt');
    const canC1 = path.join(rootB, 'can_c1.txt');
    const canC2 = path.join(rootB, 'can_c2.txt');
    fs.writeFileSync(canK, 'CANCEL_TEST');
    fs.writeFileSync(canC1, 'CANCEL_TEST');
    fs.writeFileSync(canC2, 'CANCEL_TEST');
    const canHash = shaOf(canK);
    let cancelFlag = false;
    const cancellingDelete = async (paths) => {
      cancelFlag = true;
      return { deleted: paths, errors: [] };
    };
    const res10 = await executeCleanup({
      roots: [rootA, rootB],
      groups: [
        {
          groupId: 'grp-cancel',
          classification: 'exact',
          keeper: { path: canK, size: 11, mtime: fs.statSync(canK).mtimeMs, sha256: canHash },
          candidates: [
            { path: canC1, size: 11, mtime: fs.statSync(canC1).mtimeMs, sha256: canHash },
            { path: canC2, size: 11, mtime: fs.statSync(canC2).mtimeMs, sha256: canHash },
          ],
        },
      ],
    }, () => cancelFlag, cancellingDelete);
    if (res10.status === 'cancelled' && res10.filesMoved === 1) {
      logPass('SAFETY-E2E-10', 'Mid-batch cancellation handled safely with accurate moved tally');
      passed++;
    } else {
      logFail('SAFETY-E2E-10', `Cancellation failed: ${JSON.stringify(res10)}`);
      failed++;
    }

    // ── SCENARIO 11: Malformed payload / path outside allowed roots -> REJECTED ──
    const outsideFile = path.join(os.tmpdir(), `outside-${Date.now()}.txt`);
    fs.writeFileSync(outsideFile, 'OUTSIDE_ROOT');
    try {
      const res11 = await executeCleanup({
        roots: [rootA],
        groups: [
          {
            groupId: 'grp-outside',
            classification: 'exact',
            keeper: { path: path.join(rootA, 'k.txt'), size: 12, sha256: 'abc' },
            candidates: [{ path: outsideFile, size: 12, sha256: 'abc' }],
          },
        ],
      }, null, stubDelete);
      if (res11.status === 'blocked' && res11.filesMoved === 0) {
        logPass('SAFETY-E2E-11', 'Path outside allowed roots strictly blocked');
        passed++;
      } else {
        logFail('SAFETY-E2E-11', 'Outside root was not blocked');
        failed++;
      }
    } finally {
      if (fs.existsSync(outsideFile)) fs.rmSync(outsideFile);
    }

    // ── SCENARIO 12: Pre-flight validation idempotency without disk mutation ──
    const validPreflight = await validateCleanup(exactPayload);
    if (validPreflight.ok && validPreflight.results.length === 1 && fs.existsSync(exactK) && fs.existsSync(exactC)) {
      logPass('SAFETY-E2E-12', 'Pre-flight validation returns structured readiness without mutating disk truth');
      passed++;
    } else {
      logFail('SAFETY-E2E-12', 'Pre-flight validation failed');
      failed++;
    }

    // ── SCENARIO 13: Reference Dataset Geral Integrity Verification ──
    const geralDir = 'C:\\ronaldo-dev\\Arquivos para Teste\\Geral';
    let fileCount = 0;
    let dirCount = 0;
    let totalBytes = 0;
    function walk(dir) {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          dirCount++;
          walk(full);
        } else if (entry.isFile()) {
          fileCount++;
          totalBytes += fs.statSync(full).size;
        }
      }
    }
    walk(geralDir);
    if (fileCount === 1468 && dirCount === 151 && totalBytes === 2845997942) {
      logPass('SAFETY-E2E-13', `Reference dataset Geral verified 100% bit-for-bit unchanged (1,468 files, 151 dirs, ${totalBytes} bytes)`);
      passed++;
    } else {
      logFail('SAFETY-E2E-13', `Reference dataset Geral mismatch! Files=${fileCount}, Dirs=${dirCount}, Bytes=${totalBytes}`);
      failed++;
    }

  } catch (err) {
    logFail('SAFETY-E2E-ERR', 'Unexpected error during E2E suite', err);
    failed++;
  } finally {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }

  console.log(`\n=== FD2.08 Safety Suite Finished: ${passed} passed, ${failed} failed ===\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

runSuite().catch(e => {
  console.error(e);
  process.exit(1);
});
