// MB50.14 — Real Electron E2E Suite for Final .archive Closure Engine
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');
const { archiveFileName, loadIndex } = require('../../electron/archiveIndex.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'mb50-14-closure-fixtures');
const RUN = Date.now().toString(36);
const SRC = path.join(FX, 'src-' + RUN);
const DEST_A = path.join(FX, 'destA-' + RUN);
const DEST_B = path.join(FX, 'destB-' + RUN);
const SETTINGS = path.join(E2E_DIR, 'mb50-14-settings.json');
const SCANHIST = path.join(E2E_DIR, 'mb50-14-scanhist.json');
const JOBSTATE = path.join(E2E_DIR, 'mb50-14-jobstate.json');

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
  const R = { suite: 'mb50-14-final-closure', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? (' (' + d + ')') : ''); console.log('[PASS] ' + n, d || ''); };
  const fail = (n, e) => { R.items[n] = 'FAIL: ' + e; R.errors.push(n + ': ' + e); console.error('[FAIL] ' + n + ' :: ' + e); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  fs.mkdirSync(SRC, { recursive: true });
  fs.mkdirSync(DEST_A, { recursive: true });
  fs.mkdirSync(DEST_B, { recursive: true });

  const file1 = path.join(SRC, 'file1.txt');
  const file2 = path.join(SRC, 'file2.jpg');
  const buf1 = Buffer.from('CONTENT_FILE1_' + RUN);
  const buf2 = Buffer.from('CONTENT_FILE2_' + RUN);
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

    const discDirA = path.join(DEST_A, 'Project14 - Disc 1');
    fs.mkdirSync(discDirA, { recursive: true });

    const destFile1 = path.join(discDirA, 'file1.txt');
    const destFile2 = path.join(discDirA, 'file2.jpg');
    fs.writeFileSync(destFile1, buf1);
    fs.writeFileSync(destFile2, buf2);

    const validPlan = {
      projectId: 'proj-14-' + RUN,
      projectName: 'Project14',
      projectBaseName: 'Project14',
      outputPath: DEST_A,
      totalFiles: 2,
      totalBytes: buf1.length + buf2.length,
      discs: [
        {
          discLabel: 'Disc 1',
          discNumber: 1,
          destinationId: 'dest-1',
          destinationPath: DEST_A,
          files: [
            {
              name: 'file1.txt',
              path: file1,
              destPath: destFile1,
              archivedRelPath: 'file1.txt',
              sizeBytes: buf1.length,
              size: buf1.length,
              sha256: hash1,
            },
            {
              name: 'file2.jpg',
              path: file2,
              destPath: destFile2,
              archivedRelPath: 'file2.jpg',
              sizeBytes: buf2.length,
              size: buf2.length,
              sha256: hash2,
            },
          ],
        },
      ],
    };

    // 1. final-closure-eligible
    const res1 = await win.evaluate(async (args) => {
      return await window.archiveMaster.evaluateFinalClosureEligibility({
        plan: args.plan,
        destinations: [{ id: 'dest-1', path: args.destA, order: 0 }],
        projectId: args.plan.projectId,
        outputPath: args.destA,
      });
    }, { plan: validPlan, destA: DEST_A });
    result('final-closure-eligible', res1?.ok && res1.result?.status === 'ELIGIBLE' && res1.result?.eligible === true);

    // 2. final-closure-success
    const res2 = await win.evaluate(async (args) => {
      return await window.archiveMaster.closeArchive({
        plan: args.plan,
        destinations: [{ id: 'dest-1', path: args.destA, order: 0 }],
        projectId: args.plan.projectId,
        outputPath: args.destA,
      });
    }, { plan: validPlan, destA: DEST_A });
    result('final-closure-success', res2?.ok && res2.result?.status === 'CLOSED' && res2.result?.sealed === true && fs.existsSync(res2.result?.archivePath));

    // 3. final-closure-already-closed
    const res3 = await win.evaluate(async (args) => {
      return await window.archiveMaster.closeArchive({
        plan: args.plan,
        destinations: [{ id: 'dest-1', path: args.destA, order: 0 }],
        projectId: args.plan.projectId,
        outputPath: args.destA,
      });
    }, { plan: validPlan, destA: DEST_A });
    result('final-closure-already-closed', res3?.ok && res3.result?.status === 'ALREADY_CLOSED' && res3.result?.alreadyClosed === true);

    // 4. final-closure-incomplete-blocked
    const incompletePlan = {
      ...validPlan,
      projectId: 'proj-inc-' + RUN,
      projectName: 'ProjectInc',
      outputPath: DEST_B,
      totalFiles: 3,
      discs: [
        {
          discLabel: 'Disc 1',
          discNumber: 1,
          destinationId: 'dest-2',
          destinationPath: DEST_B,
          files: [
            { name: 'file1.txt', path: file1, destPath: path.join(DEST_B, 'ProjectInc - Disc 1', 'file1.txt'), sizeBytes: buf1.length, sha256: hash1 },
            { name: 'missing.txt', path: path.join(SRC, 'missing.txt'), destPath: path.join(DEST_B, 'ProjectInc - Disc 1', 'missing.txt'), sizeBytes: 10, sha256: 'missing' },
          ],
        },
      ],
    };
    fs.mkdirSync(path.join(DEST_B, 'ProjectInc - Disc 1'), { recursive: true });
    fs.writeFileSync(path.join(DEST_B, 'ProjectInc - Disc 1', 'file1.txt'), buf1);

    const res4 = await win.evaluate(async (args) => {
      return await window.archiveMaster.evaluateFinalClosureEligibility({
        plan: args.incompletePlan,
        destinations: [{ id: 'dest-2', path: args.destB, order: 0 }],
        projectId: args.incompletePlan.projectId,
        outputPath: args.destB,
      });
    }, { incompletePlan, destB: DEST_B });
    result('final-closure-incomplete-blocked', res4?.ok && res4.result?.status === 'BLOCKED' && res4.result?.eligible === false);

    // 5. final-closure-missing-file-blocked
    const missingPlan = {
      ...validPlan,
      projectId: 'proj-miss-' + RUN,
      projectName: 'ProjectMiss',
      outputPath: DEST_B,
      discs: [
        {
          discLabel: 'Disc 1',
          discNumber: 1,
          destinationId: 'dest-2',
          destinationPath: DEST_B,
          files: [
            { name: 'nofile.txt', path: path.join(SRC, 'nofile.txt'), destPath: path.join(DEST_B, 'ProjectMiss - Disc 1', 'nofile.txt'), sizeBytes: 10, sha256: 'hash' },
          ],
        },
      ],
    };
    const res5 = await win.evaluate(async (args) => {
      return await window.archiveMaster.evaluateFinalClosureEligibility({
        plan: args.missingPlan,
        destinations: [{ id: 'dest-2', path: args.destB, order: 0 }],
        projectId: args.missingPlan.projectId,
        outputPath: args.destB,
      });
    }, { missingPlan, destB: DEST_B });
    result('final-closure-missing-file-blocked', res5?.ok && res5.result?.status === 'BLOCKED');

    // 6. final-closure-conflict-blocked
    const conflictDiscDir = path.join(DEST_B, 'ProjectConflict - Disc 1');
    fs.mkdirSync(conflictDiscDir, { recursive: true });
    fs.writeFileSync(path.join(conflictDiscDir, 'file1.txt'), Buffer.from('TAMPERED_CONFLICT_DATA'));
    const conflictPlan = {
      ...validPlan,
      projectId: 'proj-conflict-' + RUN,
      projectName: 'ProjectConflict',
      outputPath: DEST_B,
      discs: [
        {
          discLabel: 'Disc 1',
          discNumber: 1,
          destinationId: 'dest-2',
          destinationPath: DEST_B,
          files: [
            { name: 'file1.txt', path: file1, destPath: path.join(conflictDiscDir, 'file1.txt'), sizeBytes: buf1.length, sha256: hash1 },
          ],
        },
      ],
    };
    const res6 = await win.evaluate(async (args) => {
      return await window.archiveMaster.evaluateFinalClosureEligibility({
        plan: args.conflictPlan,
        destinations: [{ id: 'dest-2', path: args.destB, order: 0 }],
        projectId: args.conflictPlan.projectId,
        outputPath: args.destB,
      });
    }, { conflictPlan, destB: DEST_B });
    result('final-closure-conflict-blocked', res6?.ok && res6.result?.status === 'BLOCKED');

    // 7. final-closure-part-blocked
    const partDiscDir = path.join(DEST_B, 'ProjectPart - Disc 1');
    fs.mkdirSync(partDiscDir, { recursive: true });
    fs.writeFileSync(path.join(partDiscDir, 'partfile.dat.part'), 'partial');
    const partPlan = {
      ...validPlan,
      projectId: 'proj-part-' + RUN,
      projectName: 'ProjectPart',
      outputPath: DEST_B,
      discs: [
        {
          discLabel: 'Disc 1',
          discNumber: 1,
          destinationId: 'dest-2',
          destinationPath: DEST_B,
          files: [
            { name: 'partfile.dat', path: path.join(SRC, 'partfile.dat'), destPath: path.join(partDiscDir, 'partfile.dat'), sizeBytes: 20, sha256: 'part' },
          ],
        },
      ],
    };
    const res7 = await win.evaluate(async (args) => {
      return await window.archiveMaster.evaluateFinalClosureEligibility({
        plan: args.partPlan,
        destinations: [{ id: 'dest-2', path: args.destB, order: 0 }],
        projectId: args.partPlan.projectId,
        outputPath: args.destB,
      });
    }, { partPlan, destB: DEST_B });
    result('final-closure-part-blocked', res7?.ok && res7.result?.status === 'BLOCKED');

    // 8. final-closure-persistence-mismatch-blocked
    const persistDir = path.join(DEST_B, 'ProjectPersist');
    fs.mkdirSync(persistDir, { recursive: true });
    const stateFile = path.join(persistDir, '.archive-state.json');
    fs.writeFileSync(stateFile, JSON.stringify({
      schemaVersion: 1,
      buildId: 'diff-build-id',
      projectId: 'DIFFERENT_PROJECT_ID',
      projectName: 'DifferentProject',
    }));
    const res8 = await win.evaluate(async (args) => {
      return await window.archiveMaster.evaluateFinalClosureEligibility({
        plan: args.plan,
        destinations: [{ id: 'dest-2', path: args.persistDir, order: 0 }],
        projectId: args.plan.projectId,
        outputPath: args.persistDir,
        buildState: args.stateFile,
      });
    }, { plan: validPlan, persistDir, stateFile });
    result('final-closure-persistence-mismatch-blocked', res8?.ok && (res8.result?.status === 'BLOCKED' || res8.result?.status === 'UNSAFE'));

    // 9. final-closure-destination-identity-blocked
    const res9 = await win.evaluate(async (args) => {
      return await window.archiveMaster.evaluateFinalClosureEligibility({
        plan: args.plan,
        destinations: [{ id: 'dest-1', path: args.destA, order: 0, mediaId: 'changed_media_uuid_999' }],
        projectId: args.plan.projectId,
        outputPath: args.destA,
      });
    }, { plan: validPlan, destA: DEST_A });
    result('final-closure-destination-identity-blocked', res9?.ok && res9.result?.status === 'UNSAFE');

    // 10. final-closure-foreign-archive-blocked
    const foreignDir = path.join(DEST_B, 'ForeignDest');
    fs.mkdirSync(foreignDir, { recursive: true });
    const foreignArchive = path.join(foreignDir, archiveFileName('ForeignProject'));
    fs.writeFileSync(foreignArchive, JSON.stringify({
      schemaVersion: 1,
      projectId: 'foreign-id-888',
      projectName: 'ForeignProject',
    }));
    const res10 = await win.evaluate(async (args) => {
      return await window.archiveMaster.evaluateFinalClosureEligibility({
        plan: args.plan,
        destinations: [{ id: 'dest-2', path: args.foreignDir, order: 0 }],
        projectId: args.plan.projectId,
        outputPath: args.foreignDir,
      });
    }, { plan: validPlan, foreignDir });
    result('final-closure-foreign-archive-blocked', res10?.ok && res10.result?.status === 'UNSAFE');

    // 11. final-closure-plan-identity-blocked
    const res11 = await win.evaluate(async (args) => {
      return await window.archiveMaster.evaluateFinalClosureEligibility({
        plan: { ...args.plan, discs: [] },
        destinations: [{ id: 'dest-1', path: args.destA, order: 0 }],
        projectId: args.plan.projectId,
        outputPath: args.destA,
      });
    }, { plan: validPlan, destA: DEST_A });
    result('final-closure-plan-identity-blocked', res11?.ok && res11.result?.status === 'INVALID_STATE');

    // 12. final-closure-source-identity-blocked
    const freshDir = path.join(FX, 'freshDir');
    const freshDiscDir = path.join(freshDir, 'ProjectFresh - Disc 1');
    fs.mkdirSync(freshDiscDir, { recursive: true });
    fs.writeFileSync(path.join(freshDiscDir, 'file1.txt'), buf1);
    const freshPlan = {
      projectId: 'fresh-proj-' + RUN,
      projectName: 'ProjectFresh',
      outputPath: freshDir,
      totalFiles: 1,
      discs: [{
        discLabel: 'Disc 1',
        discNumber: 1,
        destinationPath: freshDir,
        files: [{ name: 'file1.txt', path: file1, destPath: path.join(freshDiscDir, 'file1.txt'), sizeBytes: buf1.length, sha256: hash1 }],
      }],
    };

    const res12 = await win.evaluate(async (args) => {
      return await window.archiveMaster.evaluateFinalClosureEligibility({
        plan: args.freshPlan,
        destinations: [{ id: 'dest-fresh', path: args.freshDir, order: 0 }],
        projectId: args.freshPlan.projectId,
        outputPath: args.freshDir,
        sourceFingerprint: 'source_fingerprint_mismatch_hash',
      });
    }, { freshPlan, freshDir });
    result('final-closure-source-identity-blocked', res12?.ok && res12.result?.status === 'BLOCKED');

    // 13. final-closure-reconciliation-blocked
    const res13 = await win.evaluate(async (args) => {
      return await window.archiveMaster.evaluateFinalClosureEligibility({
        plan: args.freshPlan,
        destinations: [{ id: 'dest-fresh', path: args.freshDir, order: 0 }],
        projectId: args.freshPlan.projectId,
        outputPath: args.freshDir,
        reconciliationResult: { status: 'UNSAFE', summary: { unsafeCount: 1 } },
      });
    }, { freshPlan, freshDir });
    result('final-closure-reconciliation-blocked', res13?.ok && res13.result?.status === 'UNSAFE');

    // 14. final-closure-preserves-completed-files
    const mtime1 = fs.statSync(destFile1).mtimeMs;
    const mtime2 = fs.statSync(destFile2).mtimeMs;
    await win.evaluate(async (args) => {
      return await window.archiveMaster.closeArchive({
        plan: args.plan,
        destinations: [{ id: 'dest-1', path: args.destA, order: 0 }],
        projectId: args.plan.projectId,
        outputPath: args.destA,
      });
    }, { plan: validPlan, destA: DEST_A });
    const afterMtime1 = fs.statSync(destFile1).mtimeMs;
    const afterMtime2 = fs.statSync(destFile2).mtimeMs;
    result('final-closure-preserves-completed-files', mtime1 === afterMtime1 && mtime2 === afterMtime2);

    // 15. final-closure-no-physical-content-rewrite
    const disc1Files = fs.readdirSync(discDirA);
    const nonArchiveFiles = disc1Files.filter((f) => !f.endsWith('.archive'));
    result('final-closure-no-physical-content-rewrite', nonArchiveFiles.length === 2 && nonArchiveFiles.includes('file1.txt') && nonArchiveFiles.includes('file2.jpg'));

    // 16. final-closure-source-unchanged
    const srcStat1 = fs.statSync(file1);
    const srcStat2 = fs.statSync(file2);
    result('final-closure-source-unchanged', srcStat1.size === buf1.length && srcStat2.size === buf2.length);

    // 17. final-closure-no-false-completion
    const failingResult = await win.evaluate(async (args) => {
      return await window.archiveMaster.closeArchive({
        plan: args.failingPlan,
        destinations: [{ id: 'dest-2', path: args.destB, order: 0 }],
        projectId: args.failingPlan.projectId,
        outputPath: args.destB,
      });
    }, { failingPlan: missingPlan, destB: DEST_B });
    result('final-closure-no-false-completion', failingResult?.ok && failingResult.result?.ok === false && failingResult.result?.sealed !== true);

    // 18. final-closure-atomic-state
    const rootFiles = fs.readdirSync(DEST_A);
    const tmpFiles = rootFiles.filter((f) => f.endsWith('.tmp'));
    result('final-closure-atomic-state', tmpFiles.length === 0);

    // 19. final-closure-restart-state
    const archivePath = path.join(DEST_A, archiveFileName(validPlan.projectName));
    const reloadedIndex = await loadIndex(archivePath);
    result('final-closure-restart-state', reloadedIndex?.project?.status === 'closed' && reloadedIndex?.closure?.sealed === true);

    // 20. final-closure-path-traversal-blocked
    const traversalPlan = {
      ...validPlan,
      discs: [{
        ...validPlan.discs[0],
        files: [{ name: 'evil.txt', path: file1, destPath: '../escape/evil.txt', sizeBytes: 10 }],
      }],
    };
    const res20 = await win.evaluate(async (args) => {
      return await window.archiveMaster.evaluateFinalClosureEligibility({
        plan: args.traversalPlan,
        destinations: [{ id: 'dest-1', path: args.destA, order: 0 }],
        projectId: args.traversalPlan.projectId,
        outputPath: args.destA,
      });
    }, { traversalPlan, destA: DEST_A });
    result('final-closure-path-traversal-blocked', res20?.ok && res20.result?.status === 'UNSAFE');

    // 21. geral-unchanged
    const geralAfter = countFiles(SOURCE);
    result('geral-unchanged', geralBefore === geralAfter, 'Geral file count: ' + geralBefore + ' -> ' + geralAfter);

  } catch (err) {
    fail('unhandled-exception', err instanceof Error ? err.stack || err.message : String(err));
  } finally {
    if (ctx && ctx.app) {
      try {
        await ctx.app.close();
      } catch {}
    }
  }

  const passed = Object.values(R.items).filter((s) => s.startsWith('PASS')).length;
  const total = Object.keys(R.items).length;
  console.log(`\n========================================`);
  console.log(`Suite MB50.14 Summary: ${passed}/${total} passed`);
  console.log(`========================================\n`);
  if (R.errors.length > 0) {
    console.error('Errors:\n' + R.errors.join('\n'));
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Fatal error in suite-mb50-14:', err);
  process.exit(1);
});
