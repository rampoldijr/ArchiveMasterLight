// MB50.13 — Real Electron E2E Suite for Reconciliation Engine
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');
const { archiveFileName } = require('../../electron/archiveIndex.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'mb50-13-reconciliation-fixtures');
const RUN = Date.now().toString(36);
const SRC = path.join(FX, 'src-' + RUN);
const DEST_A = path.join(FX, 'destA-' + RUN);
const DEST_B = path.join(FX, 'destB-' + RUN);
const SETTINGS = path.join(E2E_DIR, 'mb50-13-settings.json');
const SCANHIST = path.join(E2E_DIR, 'mb50-13-scanhist.json');
const JOBSTATE = path.join(E2E_DIR, 'mb50-13-jobstate.json');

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
  const R = { suite: 'mb50-13-reconciliation', items: {}, errors: [] };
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

    // Setup physical disc folder in DEST_A
    const discDirA = path.join(DEST_A, 'Project13 - Disc 1');
    fs.mkdirSync(discDirA, { recursive: true });
    const destFile1 = path.join(discDirA, 'file1.txt');
    const destFile2 = path.join(discDirA, 'file2.jpg');
    fs.writeFileSync(destFile1, buf1);
    fs.writeFileSync(destFile2, buf2);

    const validPlan = {
      projectId: 'proj-13-' + RUN,
      projectName: 'Project13',
      totalFiles: 2,
      totalBytes: buf1.length + buf2.length,
      discs: [
        {
          discLabel: 'Disc 1',
          discNumber: 1,
          destinationId: 'dest-1',
          destinationPath: DEST_A,
          files: [
            { name: 'file1.txt', path: file1, destPath: destFile1, sizeBytes: buf1.length, size: buf1.length, sha256: hash1 },
            { name: 'file2.jpg', path: file2, destPath: destFile2, sizeBytes: buf2.length, size: buf2.length, sha256: hash2 },
          ],
        },
      ],
      options: { sourceRoots: [SRC] },
    };

    // 1. reconciliation-perfect-match
    const res1 = await win.evaluate(async (args) => {
      return await window.archiveMaster.reconcileArchiveState({
        plan: args.plan,
        destinations: [{ id: 'dest-1', path: args.destA, order: 0 }],
        projectId: args.plan.projectId,
        outputPath: args.destA,
      });
    }, { plan: validPlan, destA: DEST_A });
    result('reconciliation-perfect-match', res1?.ok && res1.result?.status === 'RECONCILED' && res1.result?.summary?.matchesCount === 2);

    // 2. reconciliation-persistence-mismatch (physical complete, persisted incomplete)
    const statePath = path.join(DEST_A, '.archive-state.json');
    const incompleteState = {
      schemaVersion: 1,
      buildId: 'build-e2e-incomplete-' + RUN,
      lifecycleStatus: 'RUNNING',
      outputPath: DEST_A,
      projectId: validPlan.projectId,
      projectName: 'Project13',
      plan: validPlan,
      destinations: [{ id: 'dest-1', path: DEST_A, order: 0 }],
      completedFiles: [], // Empty in persisted state
    };
    fs.writeFileSync(statePath, JSON.stringify(incompleteState, null, 2));

    const res2 = await win.evaluate(async (args) => {
      return await window.archiveMaster.reconcileArchiveState({
        buildState: args.statePath,
        plan: args.plan,
        destinations: [{ id: 'dest-1', path: args.destA, order: 0 }],
        projectId: args.plan.projectId,
        outputPath: args.destA,
      });
    }, { statePath, plan: validPlan, destA: DEST_A });
    result('reconciliation-persistence-mismatch', res2?.ok && res2.result?.status === 'RECONCILED' && res2.result?.summary?.persistenceMismatchCount === 2);

    // 3. reconciliation-missing-file
    fs.unlinkSync(destFile2);
    const res3 = await win.evaluate(async (args) => {
      return await window.archiveMaster.reconcileArchiveState({
        plan: args.plan,
        destinations: [{ id: 'dest-1', path: args.destA, order: 0 }],
        projectId: args.plan.projectId,
        outputPath: args.destA,
      });
    }, { plan: validPlan, destA: DEST_A });
    result('reconciliation-missing-file', res3?.ok && res3.result?.status === 'INCOMPLETE' && res3.result?.summary?.missingCount === 1);

    // 4. reconciliation-file-conflict (hash mismatch)
    fs.writeFileSync(destFile2, Buffer.from('CORRUPTED_DIFFERENT_CONTENT'));
    const res4 = await win.evaluate(async (args) => {
      return await window.archiveMaster.reconcileArchiveState({
        plan: args.plan,
        destinations: [{ id: 'dest-1', path: args.destA, order: 0 }],
        projectId: args.plan.projectId,
        outputPath: args.destA,
      });
    }, { plan: validPlan, destA: DEST_A });
    result('reconciliation-file-conflict', res4?.ok && res4.result?.status === 'BLOCKED' && res4.result?.summary?.conflictCount === 1);

    // Restore destFile2
    fs.writeFileSync(destFile2, buf2);

    // 5. reconciliation-unexpected-file
    const unexpFile = path.join(discDirA, 'extra_unexpected.txt');
    fs.writeFileSync(unexpFile, 'extra unexpected');
    const res5 = await win.evaluate(async (args) => {
      return await window.archiveMaster.reconcileArchiveState({
        plan: args.plan,
        destinations: [{ id: 'dest-1', path: args.destA, order: 0 }],
        projectId: args.plan.projectId,
        outputPath: args.destA,
      });
    }, { plan: validPlan, destA: DEST_A });
    result('reconciliation-unexpected-file', res5?.ok && res5.result?.status === 'RECONCILED_WITH_WARNINGS' && res5.result?.summary?.unexpectedCount === 1 && fs.existsSync(unexpFile));

    // Cleanup extra file
    fs.unlinkSync(unexpFile);

    // 6. reconciliation-foreign-archive
    const foreignArchivePath = path.join(DEST_B, archiveFileName('ForeignProject'));
    fs.writeFileSync(foreignArchivePath, JSON.stringify({ schemaVersion: 1, projectId: 'foreign-id-999', projectName: 'ForeignProject' }));
    const res6 = await win.evaluate(async (args) => {
      return await window.archiveMaster.reconcileArchiveState({
        plan: args.plan,
        destinations: [{ id: 'dest-1', path: args.destB, order: 0 }],
        projectId: args.plan.projectId,
        outputPath: args.destB,
      });
    }, { plan: validPlan, destB: DEST_B });
    result('reconciliation-foreign-archive', res6?.ok && res6.result?.status === 'UNSAFE');

    if (fs.existsSync(foreignArchivePath)) {
      fs.unlinkSync(foreignArchivePath);
    }

    // 7. reconciliation-identity-mismatch
    const res7 = await win.evaluate(async (args) => {
      return await window.archiveMaster.reconcileArchiveState({
        plan: args.plan,
        destinations: [{ id: 'dest-1', path: args.destA, order: 0, mediaId: 'changed_media_id_99999' }],
        projectId: args.plan.projectId,
        outputPath: args.destA,
      });
    }, { plan: validPlan, destA: DEST_A });
    result('reconciliation-identity-mismatch', res7?.ok && res7.result?.status === 'UNSAFE');

    // 8. reconciliation-unavailable-destination
    const missingFolder = path.join(FX, 'non_existent_folder_xyz');
    const res8 = await win.evaluate(async (args) => {
      return await window.archiveMaster.reconcileArchiveState({
        plan: args.plan,
        destinations: [{ id: 'dest-1', path: args.missingFolder, order: 0 }],
        projectId: args.plan.projectId,
        outputPath: args.missingFolder,
      });
    }, { plan: validPlan, missingFolder });
    result('reconciliation-unavailable-destination', res8?.ok && res8.result?.status === 'REQUIRES_ACTION');

    // 9. reconciliation-completed-work-preserved
    const mtimeBefore = fs.statSync(destFile1).mtimeMs;
    const res9 = await win.evaluate(async (args) => {
      return await window.archiveMaster.reconcileArchiveState({
        plan: args.plan,
        destinations: [{ id: 'dest-1', path: args.destA, order: 0 }],
        projectId: args.plan.projectId,
        outputPath: args.destA,
      });
    }, { plan: validPlan, destA: DEST_A });
    const mtimeAfter = fs.statSync(destFile1).mtimeMs;
    result('reconciliation-completed-work-preserved', res9?.ok && res9.result?.status === 'RECONCILED' && mtimeBefore === mtimeAfter);

    // 10. reconciliation-unfinished-work-detected
    const unfinishedPlan = {
      ...validPlan,
      totalFiles: 3,
      discs: [{
        ...validPlan.discs[0],
        files: [
          ...validPlan.discs[0].files,
          { name: 'file3_missing.txt', path: path.join(SRC, 'file3.txt'), destPath: path.join(discDirA, 'file3.txt'), sizeBytes: 10, size: 10, sha256: 'fake' },
        ],
      }],
    };
    const res10 = await win.evaluate(async (args) => {
      return await window.archiveMaster.reconcileArchiveState({
        plan: args.unfinishedPlan,
        destinations: [{ id: 'dest-1', path: args.destA, order: 0 }],
        projectId: args.unfinishedPlan.projectId,
        outputPath: args.destA,
      });
    }, { unfinishedPlan, destA: DEST_A });
    result('reconciliation-unfinished-work-detected', res10?.ok && res10.result?.status === 'INCOMPLETE' && res10.result?.summary?.matchesCount === 2 && res10.result?.summary?.missingCount === 1);

    // 11. reconciliation-part-file
    const partPath = path.join(discDirA, 'partfile.dat.part');
    fs.writeFileSync(partPath, 'partial');
    const partPlan = {
      ...validPlan,
      totalFiles: 3,
      discs: [{
        ...validPlan.discs[0],
        files: [
          ...validPlan.discs[0].files,
          { name: 'partfile.dat', path: path.join(SRC, 'partfile.dat'), destPath: path.join(discDirA, 'partfile.dat'), sizeBytes: 50, size: 50, sha256: 'fake' },
        ],
      }],
    };
    const res11 = await win.evaluate(async (args) => {
      return await window.archiveMaster.reconcileArchiveState({
        plan: args.partPlan,
        destinations: [{ id: 'dest-1', path: args.destA, order: 0 }],
        projectId: args.partPlan.projectId,
        outputPath: args.destA,
      });
    }, { partPlan, destA: DEST_A });
    result('reconciliation-part-file', res11?.ok && res11.result?.status === 'INCOMPLETE' && res11.result?.missing?.some((m) => m.subcode === 'PARTIAL_FILE'));

    if (fs.existsSync(partPath)) {
      fs.unlinkSync(partPath);
    }

    // 12. reconciliation-multi-destination
    const discDirB = path.join(DEST_B, 'Project13 - Disc 2');
    fs.mkdirSync(discDirB, { recursive: true });
    const destFile3 = path.join(discDirB, 'file3.txt');
    const buf3 = Buffer.from('CONTENT_FILE3_' + RUN);
    fs.writeFileSync(destFile3, buf3);
    const hash3 = sha256(buf3);

    const multiPlan = {
      projectId: 'proj-multi-' + RUN,
      projectName: 'Project13',
      totalFiles: 3,
      discs: [
        {
          discLabel: 'Disc 1',
          discNumber: 1,
          destinationId: 'dest-1',
          destinationPath: DEST_A,
          files: validPlan.discs[0].files,
        },
        {
          discLabel: 'Disc 2',
          discNumber: 2,
          destinationId: 'dest-2',
          destinationPath: DEST_B,
          files: [
            { name: 'file3.txt', path: path.join(SRC, 'file3.txt'), destPath: destFile3, sizeBytes: buf3.length, size: buf3.length, sha256: hash3 },
          ],
        },
      ],
    };

    const res12 = await win.evaluate(async (args) => {
      return await window.archiveMaster.reconcileArchiveState({
        plan: args.multiPlan,
        destinations: [
          { id: 'dest-1', path: args.destA, order: 0 },
          { id: 'dest-2', path: args.destB, order: 1 },
        ],
        projectId: args.multiPlan.projectId,
      });
    }, { multiPlan, destA: DEST_A, destB: DEST_B });
    result('reconciliation-multi-destination', res12?.ok && res12.result?.status === 'RECONCILED' && res12.result?.summary?.matchesCount === 3);

    // 13. reconciliation-path-traversal-blocked
    const traversalPlan = {
      ...validPlan,
      discs: [{
        ...validPlan.discs[0],
        files: [{ name: 'evil.txt', path: file1, destPath: '../escape/evil.txt', sizeBytes: 10 }],
      }],
    };
    const res13 = await win.evaluate(async (args) => {
      return await window.archiveMaster.reconcileArchiveState({
        plan: args.traversalPlan,
        destinations: [{ id: 'dest-1', path: args.destA, order: 0 }],
        projectId: args.traversalPlan.projectId,
        outputPath: args.destA,
      });
    }, { traversalPlan, destA: DEST_A });
    result('reconciliation-path-traversal-blocked', res13?.ok && res13.result?.status === 'UNSAFE');

    // 14. reconciliation-no-false-completion
    const failingPlan = {
      ...validPlan,
      discs: [{
        ...validPlan.discs[0],
        files: [{ name: 'missing.txt', path: file1, destPath: path.join(discDirA, 'missing.txt'), sizeBytes: 10, sha256: 'missing' }],
      }],
    };
    const res14 = await win.evaluate(async (args) => {
      return await window.archiveMaster.reconcileArchiveState({
        plan: args.failingPlan,
        destinations: [{ id: 'dest-1', path: args.destA, order: 0 }],
        projectId: args.failingPlan.projectId,
        outputPath: args.destA,
      });
    }, { failingPlan, destA: DEST_A });
    result('reconciliation-no-false-completion', res14?.ok && res14.result?.status !== 'RECONCILED' && res14.result?.reconciled === false);

    // 15. reconciliation-source-unchanged
    const src1Stat = fs.statSync(file1);
    const src2Stat = fs.statSync(file2);
    result('reconciliation-source-unchanged', src1Stat.size === buf1.length && src2Stat.size === buf2.length);

    // 16. geral-unchanged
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
  console.log(`Suite MB50.13 Summary: ${passed}/${total} passed`);
  console.log(`========================================\n`);
  if (R.errors.length > 0) {
    console.error('Errors:\n' + R.errors.join('\n'));
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Fatal error in suite-mb50-13:', err);
  process.exit(1);
});
