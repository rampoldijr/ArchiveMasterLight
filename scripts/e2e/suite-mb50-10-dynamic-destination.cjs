// MB50.10 — Real Electron E2E Suite for Dynamic Destination Change
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'mb50-10-dynamic-dest-fixtures');
const RUN = Date.now().toString(36);
const SRC = path.join(FX, 'src-' + RUN);
const DEST_A = path.join(FX, 'destA-' + RUN);
const DEST_B = path.join(FX, 'destB-' + RUN);
const DEST_C = path.join(FX, 'destC-' + RUN);
const SETTINGS = path.join(E2E_DIR, 'mb50-10-settings.json');
const SCANHIST = path.join(E2E_DIR, 'mb50-10-scanhist.json');
const JOBSTATE = path.join(E2E_DIR, 'mb50-10-jobstate.json');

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

async function main() {
  const R = { suite: 'mb50-10-dynamic-destination', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? (' (' + d + ')') : ''); console.log('[PASS] ' + n, d || ''); };
  const fail = (n, e) => { R.items[n] = 'FAIL: ' + e; R.errors.push(n + ': ' + e); console.error('[FAIL] ' + n + ' :: ' + e); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  fs.mkdirSync(SRC, { recursive: true });
  fs.mkdirSync(DEST_A, { recursive: true });
  fs.mkdirSync(DEST_B, { recursive: true });
  fs.mkdirSync(DEST_C, { recursive: true });

  const file1 = path.join(SRC, 'doc1.txt');
  const file2 = path.join(SRC, 'photo2.jpg');
  const file3 = path.join(SRC, 'data3.dat');
  fs.writeFileSync(file1, Buffer.from('CONTENT_DOC1_' + RUN));
  fs.writeFileSync(file2, Buffer.from('CONTENT_PHOTO2_' + RUN));
  fs.writeFileSync(file3, Buffer.from('CONTENT_DATA3_' + RUN));

  const geralBefore = countFiles(SOURCE);
  let ctx = null;
  let win = null;

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1500);

    // 1. Evaluate Destination Change via IPC
    const evalRes = await win.evaluate(async (args) => {
      return await window.archiveMaster.evaluateDestinationChange({
        destination: args.destB,
        unwrittenBytes: 5000,
        unwrittenCount: 3,
        options: { safetyMargin: 5 },
      });
    }, { destB: DEST_B });

    result('ipc-evaluate-destination-change', evalRes && evalRes.ok === true && evalRes.status === 'VALID', 'Evaluated destination B: ok=' + evalRes?.ok + ' status=' + evalRes?.status);

    // 2. Detect Destination State Changes via IPC
    const detectRes = await win.evaluate(async (args) => {
      return await window.archiveMaster.detectDestinationStateChanges({
        destinations: [
          { id: 'dest-1', path: args.destA, order: 0 },
          { id: 'dest-2', path: args.destB, order: 1 },
        ],
        previousDestinations: [
          { id: 'dest-1', path: args.destA, order: 0 },
        ],
      });
    }, { destA: DEST_A, destB: DEST_B });

    result('ipc-detect-state-changes', detectRes && detectRes.hasChanges === true && detectRes.destinationStates.length === 2 && detectRes.added.length === 1, 'Detected 1 added destination: ' + JSON.stringify(detectRes?.added?.map(a => a.id)));

    // 3. Replan Unwritten Work via IPC
    const testFiles = [
      { name: 'doc1.txt', path: file1, size: 100, date: '2026-01-10T10:00:00Z', type: 'document', extension: '.txt' },
      { name: 'photo2.jpg', path: file2, size: 200, date: '2026-01-10T11:00:00Z', type: 'image', extension: '.jpg' },
      { name: 'data3.dat', path: file3, size: 300, date: '2026-01-11T12:00:00Z', type: 'archive', extension: '.dat' },
    ];

    const replanRes = await win.evaluate(async (args) => {
      const originalPlan = {
        profileKey: 'custom',
        profileLabel: 'Custom',
        rawCapacityGb: 1,
        effectiveCapacityBytes: 10000,
        options: {
          organizeBy: 'date-year-month-day',
          dateSource: 'file-modified',
          safetyMargin: 5,
          customSize: 10000,
          customSizeUnit: 'B',
          neverSplitDay: true,
        },
        discs: [
          {
            id: 'DISC_001',
            label: 'DISC_001',
            destinationId: 'dest-1',
            destinationPath: args.destA,
            files: [args.files[0], args.files[1]],
            totalBytes: 300,
          },
          {
            id: 'DISC_002',
            label: 'DISC_002',
            destinationId: 'dest-2',
            destinationPath: args.destB,
            files: [args.files[2]],
            totalBytes: 300,
          },
        ],
      };

      const completedFiles = [args.files[0].path, args.files[1].path];
      const newDestinations = [
        { id: 'dest-1', path: args.destA, order: 0, usableBytes: 10000 },
        { id: 'dest-3', path: args.destC, order: 1, usableBytes: 10000 },
      ];

      return await window.archiveMaster.replanUnwrittenWork({
        plan: originalPlan,
        completedFiles,
        destinations: newDestinations,
      });
    }, { destA: DEST_A, destB: DEST_B, destC: DEST_C, files: testFiles });

    result('ipc-replan-unwritten-work', replanRes && Array.isArray(replanRes.discs) && replanRes.discs.length === 2, 'Replanned unwritten work, total discs: ' + replanRes?.discs?.length);
    result('preserves-completed-discs', replanRes && replanRes.discs[0].id === 'DISC_001' && replanRes.discs[0].isCompleted === true, 'Preserved DISC_001 as completed');
    result('allocates-to-new-destination', replanRes && replanRes.discs[1].destinationId === 'dest-3', 'DISC_002 allocated to new destination dest-3');

    // 4. Replace Destination via IPC
    const replaceRes = await win.evaluate(async (args) => {
      const originalPlan = {
        profileKey: 'custom',
        profileLabel: 'Custom',
        rawCapacityGb: 1,
        effectiveCapacityBytes: 10000,
        options: {
          organizeBy: 'date-year-month-day',
          dateSource: 'file-modified',
          safetyMargin: 5,
          customSize: 10000,
          customSizeUnit: 'B',
          neverSplitDay: true,
        },
        destinations: [
          { destinationId: 'dest-1', path: args.destA, order: 0, usableCapacity: 10000 },
          { destinationId: 'dest-2', path: args.destB, order: 1, usableCapacity: 10000 },
        ],
        discs: [
          {
            id: 'DISC_001',
            label: 'DISC_001',
            destinationId: 'dest-1',
            destinationPath: args.destA,
            files: [args.files[0]],
            totalBytes: 100,
          },
          {
            id: 'DISC_002',
            label: 'DISC_002',
            destinationId: 'dest-2',
            destinationPath: args.destB,
            files: [args.files[1], args.files[2]],
            totalBytes: 500,
          },
        ],
      };

      const completedFiles = [args.files[0].path];

      return await window.archiveMaster.replaceDestination({
        plan: originalPlan,
        oldDestinationId: 'dest-2',
        newDestination: { path: args.destC },
        completedFiles,
        allDestinations: [
          { id: 'dest-1', path: args.destA, order: 0 },
          { id: 'dest-2', path: args.destB, order: 1 },
        ],
      });
    }, { destA: DEST_A, destB: DEST_B, destC: DEST_C, files: testFiles });

    result('ipc-replace-destination', replaceRes && replaceRes.ok === true && replaceRes.status === 'VALID', 'Replaced dest-2 with dest-3 at DEST_C');
    result('replace-preserves-completed-work', replaceRes && replaceRes.plan && replaceRes.plan.discs[0].isCompleted === true, 'Preserved completed DISC_001');

    // 5. Integration: Destination change triggers Pre-Build Validation Gate
    const gateEval = await win.evaluate(async (args) => {
      const val = await window.archiveMaster.validatePreBuild({
        plan: {
          discs: [{
            id: 'DISC_001',
            label: 'DISC_001',
            destinationId: 'dest-1',
            destinationPath: args.destA,
            files: [{ name: 'f1.txt', path: args.file1, size: 10 }],
          }],
        },
        sourceFolders: [args.src],
        destinations: [{ id: 'dest-1', path: args.destA, order: 0 }],
      });
      return val && val.valid === true;
    }, { destA: DEST_A, src: SRC, file1 });

    result('prebuild-validation-gate-passed', gateEval === true, 'Pre-build validation passes for valid updated destination');

    // 6. Invariant Checks
    const geralAfter = countFiles(SOURCE);
    result('geral-unchanged', geralBefore === geralAfter, 'Geral dataset remains 100% untouched (' + geralBefore + ' files)');

  } catch (err) {
    fail('unhandled-exception', err.stack || err.message);
  } finally {
    if (ctx) {
      await H.closeApp(ctx);
    }
    const geralFinal = countFiles(SOURCE);
    result('geral-invariant-final', geralBefore === geralFinal, 'Final Geral before=' + geralBefore + ' after=' + geralFinal);
    fs.rmSync(FX, { recursive: true, force: true });
    fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  }

  console.log('MB50-10-DYNAMIC-DESTINATION COMPLETE', JSON.stringify(R.items, null, 2));
  if (R.errors.length > 0) {
    console.error('FAILED ITEMS:', R.errors);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
