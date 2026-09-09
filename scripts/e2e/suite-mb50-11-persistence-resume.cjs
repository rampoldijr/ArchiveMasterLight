// MB50.11 — Real Electron E2E Suite for Build Persistence & Resume Architecture
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');
const bp = require('../../electron/buildPersistence.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'mb50-11-persistence-fixtures');
const RUN = Date.now().toString(36);
const SRC = path.join(FX, 'src-' + RUN);
const DEST_A = path.join(FX, 'destA-' + RUN);
const DEST_B = path.join(FX, 'destB-' + RUN);
const SETTINGS = path.join(E2E_DIR, 'mb50-11-settings.json');
const SCANHIST = path.join(E2E_DIR, 'mb50-11-scanhist.json');
const JOBSTATE = path.join(E2E_DIR, 'mb50-11-jobstate.json');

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
  const R = { suite: 'mb50-11-persistence-resume', items: {}, errors: [] };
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

  const geralBefore = countFiles(SOURCE);
  let ctx = null;
  let win = null;

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1500);

    const testPlan = {
      planId: 'plan-e2e-' + RUN,
      totalFiles: 2,
      totalBytes: buf1.length + buf2.length,
      safetyMarginPercent: 5,
      discs: [
        {
          discLabel: 'DISC_001',
          discNumber: 1,
          destinationId: 'dest-1',
          destinationPath: DEST_A,
          files: [
            { name: 'doc1.txt', path: file1, destPath: path.join(DEST_A, 'doc1.txt'), sizeBytes: buf1.length, size: buf1.length },
            { name: 'photo2.jpg', path: file2, destPath: path.join(DEST_A, 'photo2.jpg'), sizeBytes: buf2.length, size: buf2.length },
          ],
        },
      ],
      options: {
        sourceRoots: [SRC],
      },
    };

    // Create physical file for doc1.txt in DEST_A
    fs.writeFileSync(path.join(DEST_A, 'doc1.txt'), buf1);

    // Create state file using canonical serializer
    const stateFileA = path.join(DEST_A, '.archive-state.json');
    const stateDataA = bp.serializeCanonicalState({
      buildId: 'build-e2e-' + RUN,
      lifecycleStatus: 'INTERRUPTED',
      outputPath: DEST_A,
      projectId: 'proj-e2e-' + RUN,
      plan: testPlan,
      destinations: [{ id: 'dest-1', path: DEST_A, order: 0 }],
      completedFiles: [
        {
          sourcePath: file1,
          destPath: path.join(DEST_A, 'doc1.txt'),
          sizeBytes: buf1.length,
          discLabel: 'DISC_001',
          completedAt: Date.now(),
        },
      ],
    });
    fs.writeFileSync(stateFileA, JSON.stringify(stateDataA, null, 2));

    // 1. Get Persisted State via IPC
    const getStateRes = await win.evaluate(async (args) => {
      return await window.archiveMaster.getPersistedBuildState(args.statePath);
    }, { statePath: stateFileA });

    result('ipc-get-persisted-build-state', getStateRes && getStateRes.ok === true && getStateRes.state?.buildId === stateDataA.buildId, 'Loaded state with buildId: ' + getStateRes?.state?.buildId);

    // 2. Evaluate Resume Eligibility via IPC
    const evalRes = await win.evaluate(async (args) => {
      return await window.archiveMaster.evaluateResumeEligibility({
        stateOrPath: args.statePath,
        expectedProjectId: args.projectId,
        destinations: [{ id: 'dest-1', path: args.destA }],
      });
    }, { statePath: stateFileA, projectId: 'proj-e2e-' + RUN, destA: DEST_A });

    result('ipc-evaluate-resume-eligibility', evalRes && evalRes.ok === true && evalRes.result?.eligible === true && evalRes.result?.status === 'RESUME_READY', 'Resume eligibility status: ' + evalRes?.result?.status);

    // 3. Foreign project ownership blocks resume
    const foreignRes = await win.evaluate(async (args) => {
      return await window.archiveMaster.evaluateResumeEligibility({
        stateOrPath: args.statePath,
        expectedProjectId: 'different-foreign-proj-id',
        destinations: [{ id: 'dest-1', path: args.destA }],
      });
    }, { statePath: stateFileA, destA: DEST_A });

    result('ipc-evaluate-resume-blocked-ownership', foreignRes && foreignRes.ok === true && foreignRes.result?.eligible === false && foreignRes.result?.code === 'PROJECT_ID_MISMATCH', 'Blocked mismatch: ' + foreignRes?.result?.code);

    // 4. Missing destination triggers replanning requirement
    const missingDestRes = await win.evaluate(async (args) => {
      return await window.archiveMaster.evaluateResumeEligibility({
        stateOrPath: args.statePath,
        expectedProjectId: args.projectId,
        destinations: [{ id: 'dest-1', path: args.missingDest }],
      });
    }, { statePath: stateFileA, projectId: 'proj-e2e-' + RUN, missingDest: path.join(FX, 'non_existent_dest') });

    result('ipc-evaluate-resume-requires-replan', missingDestRes && missingDestRes.ok === true && missingDestRes.result?.requiresReplan === true, 'Requires replan: ' + missingDestRes?.result?.requiresReplan);

    // 5. File collision detection
    fs.writeFileSync(path.join(DEST_A, 'doc1.txt'), Buffer.from('CONFLICTING_TAMPERED_CONTENT_CORRUPT'));
    const collisionRes = await win.evaluate(async (args) => {
      return await window.archiveMaster.evaluateResumeEligibility({
        stateOrPath: args.statePath,
        expectedProjectId: args.projectId,
        destinations: [{ id: 'dest-1', path: args.destA }],
      });
    }, { statePath: stateFileA, projectId: 'proj-e2e-' + RUN, destA: DEST_A });

    result('ipc-evaluate-resume-file-collision', collisionRes && collisionRes.ok === true && collisionRes.result?.eligible === false && collisionRes.result?.code === 'FILE_COLLISION', 'Collision detected: ' + collisionRes?.result?.code);

    // Restore valid file content
    fs.writeFileSync(path.join(DEST_A, 'doc1.txt'), buf1);

    // 6. List Resumable Builds
    const listRes = await win.evaluate(async (args) => {
      return await window.archiveMaster.listResumableBuilds([args.destA]);
    }, { destA: DEST_A });

    result('ipc-list-resumable-builds', listRes && listRes.ok === true && Array.isArray(listRes.builds) && listRes.builds.length >= 1, 'Discovered resumable builds: ' + listRes?.builds?.length);

    // 7. Discard Persisted State
    const discardRes = await win.evaluate(async (args) => {
      return await window.archiveMaster.discardPersistedBuildState(args.statePath);
    }, { statePath: stateFileA });

    const existsAfterDiscard = fs.existsSync(stateFileA);
    result('ipc-discard-persisted-build-state', discardRes && discardRes.ok === true && !existsAfterDiscard, 'Discarded state, exists: ' + existsAfterDiscard);

    // 8. Geral source integrity check
    const geralAfter = countFiles(SOURCE);
    result('e2e-source-untouched', geralBefore === geralAfter && geralBefore === 1468, 'Source dataset untouched: before=' + geralBefore + ' after=' + geralAfter);

  } catch (err) {
    fail('unhandled-e2e-error', err.message);
  } finally {
    if (ctx) {
      await H.closeApp(ctx);
    }
  }

  const outPath = path.join(E2E_DIR, 'mb50-11-persistence-resume-result.json');
  fs.writeFileSync(outPath, JSON.stringify(R, null, 2));
  console.log('MB50.11 E2E Result:', JSON.stringify(R, null, 2));
  if (R.errors.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Fatal E2E error:', err);
  process.exit(1);
});
