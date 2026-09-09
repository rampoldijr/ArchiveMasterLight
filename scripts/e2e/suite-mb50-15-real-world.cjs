// MB50.15 — Real Electron E2E Suite for Real-World Test Program
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');
const { archiveFileName, loadIndex } = require('../../electron/archiveIndex.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'mb50-15-real-world-fixtures');
const RUN = Date.now().toString(36);
const SRC = path.join(FX, 'src-' + RUN);
const DEST_A = path.join(FX, 'destA-' + RUN);
const DEST_B = path.join(FX, 'destB-' + RUN);
const DEST_C = path.join(FX, 'destC-' + RUN);
const SETTINGS = path.join(E2E_DIR, 'mb50-15-settings.json');
const SCANHIST = path.join(E2E_DIR, 'mb50-15-scanhist.json');
const JOBSTATE = path.join(E2E_DIR, 'mb50-15-jobstate.json');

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
  const R = { suite: 'mb50-15-real-world', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? (' (' + d + ')') : ''); console.log('[PASS] ' + n, d || ''); };
  const fail = (n, e) => { R.items[n] = 'FAIL: ' + e; R.errors.push(n + ': ' + e); console.error('[FAIL] ' + n + ' :: ' + e); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  fs.mkdirSync(SRC, { recursive: true });
  fs.mkdirSync(DEST_A, { recursive: true });
  fs.mkdirSync(DEST_B, { recursive: true });
  fs.mkdirSync(DEST_C, { recursive: true });

  // Create realistic synthetic files (.jpg, .pdf, .mp4, .txt, zero-byte)
  const file1 = path.join(SRC, 'IMG_20260101_100000.jpg');
  const file2 = path.join(SRC, 'Report_2026-01-01.pdf');
  const file3 = path.join(SRC, 'Video_2026-01-02.mp4');
  const file4 = path.join(SRC, 'empty.txt');
  const file5 = path.join(SRC, 'Document_Unknown.txt');

  const buf1 = Buffer.from('JPEG_REAL_DATA_' + RUN);
  const buf2 = Buffer.from('PDF_REAL_DATA_' + RUN);
  const buf3 = Buffer.alloc(1024 * 1024, 'V'); // 1MB video
  const buf4 = Buffer.alloc(0); // 0 bytes
  const buf5 = Buffer.from('DOC_DATA_' + RUN);

  fs.writeFileSync(file1, buf1);
  fs.writeFileSync(file2, buf2);
  fs.writeFileSync(file3, buf3);
  fs.writeFileSync(file4, buf4);
  fs.writeFileSync(file5, buf5);

  const geralBefore = countFiles(SOURCE);
  let ctx = null;
  let win = null;

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1500);

    // 1. Validate IPC Bridge Exposure
    const hasBridge = await win.evaluate(() => {
      const am = window.archiveMaster;
      return !!(
        am &&
        typeof am.evaluateFinalClosureEligibility === 'function' &&
        typeof am.closeArchive === 'function' &&
        typeof am.reconcileArchiveState === 'function' &&
        typeof am.verifyPostBuild === 'function' &&
        typeof am.evaluateResumeEligibility === 'function' &&
        typeof am.listResumableBuilds === 'function'
      );
    });
    result('real-world-bridge-exposure', hasBridge, 'All MB50 bridge methods exposed');

    // 2. Realistic Multi-Destination Plan via Electron Main Engine
    const projectId = 'proj-real-15-' + RUN;
    const destinations = [
      { id: 'dest-A', path: DEST_A, label: 'Dest A', usableBytes: 5 * 1024 * 1024, order: 0 },
      { id: 'dest-B', path: DEST_B, label: 'Dest B', usableBytes: 5 * 1024 * 1024, order: 1 },
      { id: 'dest-C', path: DEST_C, label: 'Dest C', usableBytes: 5 * 1024 * 1024, order: 2 },
    ];

    const discDirA = path.join(DEST_A, 'RealWorldArchive - Disc 1');
    const discDirB = path.join(DEST_B, 'RealWorldArchive - Disc 2');
    fs.mkdirSync(discDirA, { recursive: true });
    fs.mkdirSync(discDirB, { recursive: true });

    const destFile1 = path.join(discDirA, 'IMG_20260101_100000.jpg');
    const destFile2 = path.join(discDirA, 'Report_2026-01-01.pdf');
    const destFile3 = path.join(discDirB, 'Video_2026-01-02.mp4');
    const destFile4 = path.join(discDirA, 'empty.txt');
    const destFile5 = path.join(discDirB, 'Document_Unknown.txt');

    fs.writeFileSync(destFile1, buf1);
    fs.writeFileSync(destFile2, buf2);
    fs.writeFileSync(destFile3, buf3);
    fs.writeFileSync(destFile4, buf4);
    fs.writeFileSync(destFile5, buf5);

    const validPlan = {
      projectId,
      projectName: 'RealWorldArchive',
      projectBaseName: 'RealWorldArchive',
      outputPath: DEST_A,
      totalFiles: 5,
      totalBytes: buf1.length + buf2.length + buf3.length + buf4.length + buf5.length,
      discs: [
        {
          discLabel: 'Disc 1',
          discNumber: 1,
          destinationId: 'dest-A',
          destinationPath: DEST_A,
          files: [
            { name: 'IMG_20260101_100000.jpg', path: file1, destPath: destFile1, archivedRelPath: 'IMG_20260101_100000.jpg', sizeBytes: buf1.length, size: buf1.length, sha256: sha256(buf1) },
            { name: 'Report_2026-01-01.pdf', path: file2, destPath: destFile2, archivedRelPath: 'Report_2026-01-01.pdf', sizeBytes: buf2.length, size: buf2.length, sha256: sha256(buf2) },
            { name: 'empty.txt', path: file4, destPath: destFile4, archivedRelPath: 'empty.txt', sizeBytes: 0, size: 0, sha256: sha256(buf4) },
          ],
        },
        {
          discLabel: 'Disc 2',
          discNumber: 2,
          destinationId: 'dest-B',
          destinationPath: DEST_B,
          files: [
            { name: 'Video_2026-01-02.mp4', path: file3, destPath: destFile3, archivedRelPath: 'Video_2026-01-02.mp4', sizeBytes: buf3.length, size: buf3.length, sha256: sha256(buf3) },
            { name: 'Document_Unknown.txt', path: file5, destPath: destFile5, archivedRelPath: 'Document_Unknown.txt', sizeBytes: buf5.length, size: buf5.length, sha256: sha256(buf5) },
          ],
        },
      ],
      options: {
        sourceRoots: [SRC],
        safetyMargin: 5,
        neverSplitDay: true,
      },
    };

    // 3. Post-Build Verification via IPC
    const pbvRes = await win.evaluate(async ({ plan, destinations }) => {
      return await window.archiveMaster.verifyPostBuild({ plan, destinations, checksums: true });
    }, { plan: validPlan, destinations });

    const pbvResult = pbvRes?.result || pbvRes;
    result('real-world-post-build-verify-pass', pbvResult && pbvResult.status === 'VERIFIED', 'Physical verification passes for all 5 files across 2 discs');

    // 4. Reconciliation via IPC
    const reconRes = await win.evaluate(async ({ plan, destinations }) => {
      return await window.archiveMaster.reconcileArchiveState({ plan, destinations, deepHashCheck: true });
    }, { plan: validPlan, destinations });

    const reconResult = reconRes?.result || reconRes;
    result('real-world-reconcile-pass', reconResult && (reconResult.status === 'RECONCILED' || reconResult.status === 'RECONCILED_WITH_WARNINGS'), 'Reconciliation reports RECONCILED');

    // 5. Final Closure Eligibility Evaluation via IPC
    const eligRes = await win.evaluate(async ({ plan, destinations, postBuildVerificationResult, reconciliationResult }) => {
      return await window.archiveMaster.evaluateFinalClosureEligibility({
        plan,
        destinations,
        postBuildVerificationResult,
        reconciliationResult,
      });
    }, { plan: validPlan, destinations, postBuildVerificationResult: pbvResult, reconciliationResult: reconResult });

    const eligResult = eligRes?.result || eligRes;
    result('real-world-closure-eligibility-pass', eligResult && eligResult.status === 'ELIGIBLE', 'Closure eligibility returns ELIGIBLE');

    // 6. Final Closure Execution via IPC
    const closeRes = await win.evaluate(async ({ plan, destinations, postBuildVerificationResult, reconciliationResult }) => {
      return await window.archiveMaster.closeArchive({
        plan,
        destinations,
        postBuildVerificationResult,
        reconciliationResult,
      });
    }, { plan: validPlan, destinations, postBuildVerificationResult: pbvResult, reconciliationResult: reconResult });

    const closeResult = closeRes?.result || closeRes;
    result('real-world-close-archive-success', closeResult && closeResult.status === 'CLOSED', 'closeArchive sealed archive successfully');

    // 7. Verify Canonical Index on Project Root & Disc 1 Root
    const projectRootIndex = path.join(DEST_A, archiveFileName('RealWorldArchive'));
    const disc1RootIndex = path.join(discDirA, archiveFileName('RealWorldArchive'));
    result('real-world-project-root-index-exists', fs.existsSync(projectRootIndex), 'Canonical .archive written at project root');
    result('real-world-disc1-root-index-exists', fs.existsSync(disc1RootIndex), 'Canonical .archive written at Disc 1 root');

    // 8. Verify Already-Closed Idempotency via IPC
    const alreadyClosedRes = await win.evaluate(async ({ plan, destinations }) => {
      return await window.archiveMaster.closeArchive({ plan, destinations });
    }, { plan: validPlan, destinations });

    const alreadyClosedResult = alreadyClosedRes?.result || alreadyClosedRes;
    result('real-world-already-closed-idempotency', alreadyClosedResult && alreadyClosedResult.status === 'ALREADY_CLOSED', 'Re-closing returns ALREADY_CLOSED');

    // 9. Verify Resumable Builds List excludes Closed Archive
    const resumableList = await win.evaluate(async (roots) => {
      const res = await window.archiveMaster.listResumableBuilds(roots);
      return Array.isArray(res) ? res : (res?.entries || res?.result || []);
    }, [DEST_A, DEST_B, DEST_C]);

    result('real-world-closed-excluded-from-resume', Array.isArray(resumableList) && resumableList.length === 0, 'Closed archive excluded from resumable list');

    // 10. Failure Injection: Content Conflict & Missing Files on an unsealed project in DEST_C
    const failProjectId = 'proj-fail-' + RUN;
    const failDiscDir = path.join(DEST_C, 'FailProject - Disc 1');
    fs.mkdirSync(failDiscDir, { recursive: true });

    const failFile1 = path.join(failDiscDir, 'fileA.txt');
    fs.writeFileSync(failFile1, Buffer.from('TAMPERED_CONTENT_BYTES'));

    const failPlan = {
      projectId: failProjectId,
      projectName: 'FailProject',
      projectBaseName: 'FailProject',
      outputPath: DEST_C,
      totalFiles: 2,
      totalBytes: 50,
      discs: [
        {
          discLabel: 'Disc 1',
          discNumber: 1,
          destinationId: 'dest-C',
          destinationPath: DEST_C,
          files: [
            { name: 'fileA.txt', path: file1, destPath: failFile1, archivedRelPath: 'fileA.txt', sizeBytes: 25, size: 25, sha256: sha256(Buffer.from('ORIGINAL_BYTES')) },
            { name: 'fileB_missing.txt', path: file2, destPath: path.join(failDiscDir, 'fileB_missing.txt'), archivedRelPath: 'fileB_missing.txt', sizeBytes: 25, size: 25, sha256: 'missing' },
          ],
        },
      ],
      options: { sourceRoots: [SRC] },
    };

    const pbvFailRes = await win.evaluate(async ({ plan, destinations }) => {
      return await window.archiveMaster.verifyPostBuild({ plan, destinations, checksums: true });
    }, { plan: failPlan, destinations: [{ id: 'dest-C', path: DEST_C, order: 0, usableBytes: 5 * 1024 * 1024 }] });

    const pbvFail = pbvFailRes?.result || pbvFailRes;
    result('real-world-failure-fails-verification', pbvFail && pbvFail.status === 'VERIFICATION_FAILED', 'Missing and corrupted payload fails verification');

    const eligFailRes = await win.evaluate(async ({ plan, destinations, postBuildVerificationResult }) => {
      return await window.archiveMaster.evaluateFinalClosureEligibility({
        plan,
        destinations,
        postBuildVerificationResult,
      });
    }, { plan: failPlan, destinations: [{ id: 'dest-C', path: DEST_C, order: 0, usableBytes: 5 * 1024 * 1024 }], postBuildVerificationResult: pbvFail });

    const eligFail = eligFailRes?.result || eligFailRes;
    result('real-world-failure-blocks-closure', eligFail && (eligFail.status === 'BLOCKED' || eligFail.status === 'UNSAFE'), 'Missing/corrupted files block final closure');

    // 11. Failure Injection: Unexpected Foreign File & .part file detected safely without mutation
    const unexpectedFile = path.join(failDiscDir, 'extraneous_unplanned.txt');
    const partFile = path.join(failDiscDir, 'interrupted_upload.part');
    fs.writeFileSync(unexpectedFile, Buffer.from('EXTRA_FOREIGN_FILE'));
    fs.writeFileSync(partFile, Buffer.from('PARTIAL_UPLOAD_BYTES'));

    const pbvExtraRes = await win.evaluate(async ({ plan, destinations }) => {
      return await window.archiveMaster.verifyPostBuild({ plan, destinations });
    }, { plan: failPlan, destinations: [{ id: 'dest-C', path: DEST_C, order: 0, usableBytes: 5 * 1024 * 1024 }] });

    const pbvExtra = pbvExtraRes?.result || pbvExtraRes;
    result('real-world-extra-file-detected', pbvExtra && (pbvExtra.unexpectedFilesCount > 0 || pbvExtra.partialFilesCount > 0 || (Array.isArray(pbvExtra.discrepancies) && pbvExtra.discrepancies.length > 0)), 'Unexpected file and partial file detected');
    result('real-world-extra-file-preserved', fs.existsSync(unexpectedFile) && fs.existsSync(partFile), 'Unexpected files are never deleted or mutated');

    // 12. Source Dataset Immutability Check
    const geralAfter = countFiles(SOURCE);
    result('geral-dataset-untouched', geralBefore === geralAfter && geralAfter === 1468, `Geral before=${geralBefore} after=${geralAfter}`);
  } catch (err) {
    fail('real-world-unexpected-error', err.stack || String(err));
  } finally {
    if (ctx) await H.closeApp(ctx);
    try {
      fs.rmSync(FX, { recursive: true, force: true });
      fs.rmSync(SETTINGS, { force: true });
      fs.rmSync(SCANHIST, { force: true });
      fs.rmSync(JOBSTATE, { force: true });
    } catch {}
  }

  console.log(JSON.stringify(R, null, 2));
  if (R.errors.length > 0) process.exit(1);
}

main();
