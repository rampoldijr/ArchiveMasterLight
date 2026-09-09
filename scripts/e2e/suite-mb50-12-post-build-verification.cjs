// MB50.12 — Real Electron E2E Suite for Post-Build Physical Verification
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');
const { createIndex, writeIndexCopies } = require('../../electron/archiveIndex.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'mb50-12-verification-fixtures');
const RUN = Date.now().toString(36);
const SRC = path.join(FX, 'src-' + RUN);
const DEST_A = path.join(FX, 'destA-' + RUN);
const DEST_B = path.join(FX, 'destB-' + RUN);
const SETTINGS = path.join(E2E_DIR, 'mb50-12-settings.json');
const SCANHIST = path.join(E2E_DIR, 'mb50-12-scanhist.json');
const JOBSTATE = path.join(E2E_DIR, 'mb50-12-jobstate.json');

process.env.ARCHIVEMASTER_SETTINGS_PATH = SETTINGS;
process.env.ARCHIVEMASTER_SCAN_HISTORY_PATH = SCANHIST;
process.env.ARCHIVEMASTER_JOB_STATE_PATH = JOBSTATE;

function countFiles(dir) {
  let n = 0;
  if (!fs.existsSync(dir)) return 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) walk(path.join(d, e.name));
      else n += 1;
    }
  };
  walk(dir);
  return n;
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function main() {
  const R = { suite: 'mb50-12-post-build-verification', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? (' (' + d + ')') : ''); console.log('[PASS] ' + n, d || ''); };
  const fail = (n, e) => { R.items[n] = 'FAIL: ' + e; R.errors.push(n + ': ' + e); console.error('[FAIL] ' + n + ' :: ' + e); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  fs.mkdirSync(SRC, { recursive: true });
  fs.mkdirSync(DEST_A, { recursive: true });
  fs.mkdirSync(DEST_B, { recursive: true });

  const file1 = path.join(SRC, 'doc1.txt');
  const file2 = path.join(SRC, 'photo2.jpg');
  const buf1 = Buffer.from('CONTENT_DOC1_' + RUN);
  const buf2 = Buffer.from('CONTENT_PHOTO2_' + RUN);
  fs.writeFileSync(file1, buf1);
  fs.writeFileSync(file2, buf2);

  const hash1 = sha256(buf1);
  const hash2 = sha256(buf2);

  const geralBefore = countFiles(SOURCE);
  let ctx = null;
  let win = null;

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1500);

    // Setup physical disc in DEST_A
    const discDirA = path.join(DEST_A, 'Project12 - DISC_001');
    fs.mkdirSync(discDirA, { recursive: true });
    const destFile1 = path.join(discDirA, 'doc1.txt');
    const destFile2 = path.join(discDirA, 'photo2.jpg');
    fs.writeFileSync(destFile1, buf1);
    fs.writeFileSync(destFile2, buf2);

    const validPlan = {
      projectId: 'proj-12-' + RUN,
      projectName: 'Project12',
      totalFiles: 2,
      totalBytes: buf1.length + buf2.length,
      discs: [
        {
          discLabel: 'DISC_001',
          discNumber: 1,
          destinationId: 'dest-1',
          destinationPath: DEST_A,
          files: [
            { name: 'doc1.txt', path: file1, destPath: destFile1, sizeBytes: buf1.length, size: buf1.length, sha256: hash1 },
            { name: 'photo2.jpg', path: file2, destPath: destFile2, sizeBytes: buf2.length, size: buf2.length, sha256: hash2 },
          ],
        },
      ],
      options: { sourceRoots: [SRC] },
    };

    // 1. post-build-verification-valid
    const validRes = await win.evaluate(async (args) => {
      return await window.archiveMaster.verifyPostBuild({
        plan: args.plan,
        projectId: args.projectId,
        destinations: [{ id: 'dest-1', path: args.destA }],
        outputPath: args.destA,
      });
    }, { plan: validPlan, projectId: 'proj-12-' + RUN, destA: DEST_A });

    result(
      'post-build-verification-valid',
      validRes?.ok === true && validRes.result?.verified === true && validRes.result?.status === 'VERIFIED' && validRes.result?.verifiedFilesCount === 2,
      'Valid archive verified: status=' + validRes?.result?.status + ' verified=' + validRes?.result?.verifiedFilesCount
    );

    // 2. post-build-verification-missing-file
    fs.unlinkSync(destFile2);
    const missingRes = await win.evaluate(async (args) => {
      return await window.archiveMaster.verifyPostBuild({
        plan: args.plan,
        projectId: args.projectId,
        destinations: [{ id: 'dest-1', path: args.destA }],
      });
    }, { plan: validPlan, projectId: 'proj-12-' + RUN, destA: DEST_A });

    result(
      'post-build-verification-missing-file',
      missingRes?.ok === true && missingRes.result?.verified === false && missingRes.result?.missingFilesCount === 1,
      'Detected missing file: count=' + missingRes?.result?.missingFilesCount
    );

    // Restore destFile2 for next tests
    fs.writeFileSync(destFile2, buf2);

    // 3. post-build-verification-hash-mismatch
    fs.writeFileSync(destFile1, Buffer.from('TAMPERED_SAME_SIZE_X'));
    const hashMismatchPlan = {
      ...validPlan,
      discs: [{
        ...validPlan.discs[0],
        files: [
          { ...validPlan.discs[0].files[0], sizeBytes: 20, size: 20, sha256: hash1 },
          validPlan.discs[0].files[1],
        ],
      }],
    };
    const hashRes = await win.evaluate(async (args) => {
      return await window.archiveMaster.verifyPostBuild({
        plan: args.plan,
        projectId: args.projectId,
        destinations: [{ id: 'dest-1', path: args.destA }],
      });
    }, { plan: hashMismatchPlan, projectId: 'proj-12-' + RUN, destA: DEST_A });

    result(
      'post-build-verification-hash-mismatch',
      hashRes?.ok === true && hashRes.result?.verified === false && hashRes.result?.hashMismatchesCount === 1,
      'Detected hash mismatch: count=' + hashRes?.result?.hashMismatchesCount
    );

    // Restore destFile1
    fs.writeFileSync(destFile1, buf1);

    // 4. post-build-verification-unexpected-file
    const unexpectedFilePath = path.join(discDirA, 'extra_unexpected.dat');
    fs.writeFileSync(unexpectedFilePath, Buffer.from('UNEXPECTED'));
    const unexpRes = await win.evaluate(async (args) => {
      return await window.archiveMaster.verifyPostBuild({
        plan: args.plan,
        projectId: args.projectId,
        destinations: [{ id: 'dest-1', path: args.destA }],
      });
    }, { plan: validPlan, projectId: 'proj-12-' + RUN, destA: DEST_A });

    result(
      'post-build-verification-unexpected-file',
      unexpRes?.ok === true && unexpRes.result?.verified === false && unexpRes.result?.unexpectedFilesCount === 1,
      'Detected unexpected file: count=' + unexpRes?.result?.unexpectedFilesCount
    );

    // Remove extra file
    fs.unlinkSync(unexpectedFilePath);

    // 5. post-build-verification-partial-file
    const partFilePath = path.join(discDirA, 'incomplete.zip.part');
    fs.writeFileSync(partFilePath, Buffer.from('PARTIAL_BYTES'));
    const partRes = await win.evaluate(async (args) => {
      return await window.archiveMaster.verifyPostBuild({
        plan: args.plan,
        projectId: args.projectId,
        destinations: [{ id: 'dest-1', path: args.destA }],
      });
    }, { plan: validPlan, projectId: 'proj-12-' + RUN, destA: DEST_A });

    result(
      'post-build-verification-partial-file',
      partRes?.ok === true && partRes.result?.verified === false && partRes.result?.partialFilesCount === 1,
      'Detected .part file: count=' + partRes?.result?.partialFilesCount
    );

    // Clean up .part
    fs.unlinkSync(partFilePath);

    // 6. post-build-verification-ownership-protection
    const foreignIndex = createIndex({ projectId: 'FOREIGN_PROJECT_777', projectName: 'Foreign' });
    await writeIndexCopies({ index: foreignIndex, rootPath: DEST_B, disc1Path: null, projectName: 'Foreign' });

    const ownerRes = await win.evaluate(async (args) => {
      return await window.archiveMaster.verifyPostBuild({
        plan: args.plan,
        projectId: args.projectId,
        destinations: [{ id: 'dest-2', path: args.destB }],
      });
    }, { plan: validPlan, projectId: 'proj-12-' + RUN, destB: DEST_B });

    result(
      'post-build-verification-ownership-protection',
      ownerRes?.ok === true && ownerRes.result?.verified === false && ownerRes.result?.ownershipIssues?.length >= 1,
      'Blocked foreign ownership: issues=' + ownerRes?.result?.ownershipIssues?.length
    );

    // 7. post-build-verification-read-only
    const filesBefore = countFiles(FX);
    await win.evaluate(async (args) => {
      return await window.archiveMaster.verifyPostBuild({
        plan: args.plan,
        projectId: args.projectId,
        destinations: [{ id: 'dest-1', path: args.destA }],
      });
    }, { plan: validPlan, projectId: 'proj-12-' + RUN, destA: DEST_A });
    const filesAfter = countFiles(FX);

    result(
      'post-build-verification-read-only',
      filesBefore === filesAfter,
      'Read-only verified: files before=' + filesBefore + ' after=' + filesAfter
    );

    // 8. Geral source integrity check
    const geralAfter = countFiles(SOURCE);
    result('geral-unchanged', geralBefore === geralAfter && geralBefore === 1468, 'Source dataset untouched: before=' + geralBefore + ' after=' + geralAfter);

  } catch (err) {
    fail('unhandled-e2e-error', err.message);
  } finally {
    if (ctx) {
      await H.closeApp(ctx);
    }
  }

  const outPath = path.join(E2E_DIR, 'mb50-12-post-build-verification-result.json');
  fs.writeFileSync(outPath, JSON.stringify(R, null, 2));
  console.log('MB50.12 E2E Result:', JSON.stringify(R, null, 2));
  if (R.errors.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Fatal E2E error:', err);
  process.exit(1);
});
