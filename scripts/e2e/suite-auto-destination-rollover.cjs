// Automatic Destination Rollover E2E Suite
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'autorollover-fixtures');
const RUN = Date.now().toString(36);
const SRC = path.join(FX, `src-${RUN}`);
const DEST_W = path.join(FX, `destW-${RUN}`);
const DEST_X = path.join(FX, `destX-${RUN}`);
const DEST_Y = path.join(FX, `destY-${RUN}`);
const DEST_Z = path.join(FX, `destZ-${RUN}`);
const DEST_E = path.join(FX, `destE-${RUN}`);
const SETTINGS = path.join(E2E_DIR, 'autorollover-settings.json');
const SCANHIST = path.join(E2E_DIR, 'autorollover-scan-history.json');
const JOBSTATE = path.join(E2E_DIR, 'autorollover-job-state.json');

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
  const R = { suite: 'auto-destination-rollover', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  fs.mkdirSync(SRC, { recursive: true });
  fs.mkdirSync(DEST_W, { recursive: true });
  fs.mkdirSync(DEST_X, { recursive: true });
  fs.mkdirSync(DEST_Y, { recursive: true });
  fs.mkdirSync(DEST_Z, { recursive: true });
  fs.mkdirSync(DEST_E, { recursive: true });

  // Create 5 test files of 200 KB each = 1,000 KB
  for (let i = 1; i <= 5; i++) {
    const fPath = path.join(SRC, `doc_file_${i}.bin`);
    fs.writeFileSync(fPath, Buffer.alloc(200 * 1024, 0x41 + i));
  }

  const geralBefore = countFiles(SOURCE);
  let ctx = null;
  let win = null;

  try {
    ctx = await H.launchApp();
    win = ctx.win;
    await H.sleep(1500);

    // 1. Scan source directory
    const scanRes = await win.evaluate(async (srcPath) => {
      return await window.archiveMaster.startScan([srcPath], {
        recursive: true,
        includeHidden: false,
        followSymlinks: false,
        dateSources: ['modified'],
      });
    }, SRC);
    result('E2E-AutoRollover-001: StartScan', !!scanRes?.scanId, `scanId=${scanRes?.scanId}`);

    // Wait for scan to finish
    let scanDone = false;
    for (let i = 0; i < 30; i++) {
      await H.sleep(200);
      const page = await win.evaluate(async (scanId) => {
        return await window.archiveMaster.loadScanPage(scanId, 0, 10);
      }, scanRes.scanId).catch(() => null);
      if (page && page.total === 5) {
        scanDone = true;
        break;
      }
    }
    result('E2E-AutoRollover-002: ScanCompletion', scanDone, '5 files indexed');

    // 2. Build Plan across 5 destinations (each with 200 KB capacity for 1 disc each)
    const destPaths = [DEST_W, DEST_X, DEST_Y, DEST_Z, DEST_E];
    const destinationsInput = destPaths.map((p, idx) => ({
      id: `dest_${idx + 1}`,
      destinationId: `dest_${idx + 1}`,
      path: p,
      order: idx,
      usableCapacity: 200 * 1024, usableBytes: 200 * 1024,
    }));

    const planResult = await win.evaluate(async ({ sId, src, dests }) => {
      return await window.archiveMaster.buildPlan({
        scanId: sId,
        profileKey: 'custom',
        profileSizeGb: 200 / (1024 * 1024),
        sourceFolders: [src],
        destinations: dests,
        options: {
          customSize: 200 * 1024,
          customSizeUnit: 'B',
          safetyMargin: 0,
          generateThumbnails: false,
          destinations: dests,
        },
      });
    }, { sId: scanRes.scanId, src: SRC, dests: destinationsInput });

    result('E2E-AutoRollover-003: PlanGenerated', Array.isArray(planResult.discs) && planResult.discs.length === 5, `discs=${planResult.discs?.length}`);
    console.log('PLAN DISCS:', JSON.stringify(planResult.discs.map(d => ({ label: d.label, destPath: d.destinationPath, destId: d.destinationId })), null, 2));

    // 3. Pre-build validation
    const validationResult = await win.evaluate(async ({ plan, src, dests }) => {
      return await window.archiveMaster.validatePreBuild({
        plan,
        sourceFolders: [src],
        destinations: dests,
        projectId: 'proj_e2e_rollover',
        safetyMarginPercent: 0,
      });
    }, { plan: planResult, src: SRC, dests: destinationsInput });

    result('E2E-AutoRollover-004: PreBuildValidationCanProceed', validationResult.canProceed === true, `blockingCount=${validationResult.summary?.blockingCount}`);

    // 4. Start build
    const buildResult = await win.evaluate(async ({ planId, outPath, src, dests }) => {
      return await window.archiveMaster.startBuild(planId, {
        outputPath: outPath,
        sourceFolders: [src],
        destinations: dests,
        parallelCopies: 2,
        projectId: 'proj_e2e_rollover',
        projectName: 'AutoRolloverProject',
      });
    }, { planId: planResult.planId, outPath: DEST_W, src: SRC, dests: destinationsInput });

    result('E2E-AutoRollover-005: BuildStarted', !!buildResult.buildId, `buildId=${buildResult.buildId}`);

    // 5. Wait for build to complete across all 5 destinations
    let buildCompleted = false;
    for (let i = 0; i < 60; i++) {
      await H.sleep(300);
      const allWritten = destPaths.every((d) => fs.existsSync(d) && fs.readdirSync(d).some((e) => e.includes('DISC_')));
      if (allWritten) {
        buildCompleted = true;
        break;
      }
    }
    result('E2E-AutoRollover-006: BuildCompletedAcrossAllDestinations', buildCompleted, '5 discs written');

    // 6. Verify each destination contains its expected disc
    let allDestinationsWritten = true;
    for (let i = 0; i < 5; i++) {
      const dFiles = countFiles(destPaths[i]);
      const entries = fs.readdirSync(destPaths[i]);
      console.log('DEST ' + i + ' (' + destPaths[i] + ') file count: ' + dFiles + ', entries: ' + JSON.stringify(entries));
      if (entries.length === 0) allDestinationsWritten = false;
    }
    result('E2E-AutoRollover-007: EveryDestinationContainsDiscs', allDestinationsWritten, 'W, X, Y, Z, E all written');

    // 7. Reference dataset invariance
    const geralAfter = countFiles(SOURCE);
    result('E2E-AutoRollover-008: ReferenceDatasetPristine', geralBefore === geralAfter, `files=${geralAfter}`);

  } catch (err) {
    fail('E2E-AutoRollover-UNHANDLED', err.message);
  } finally {
    if (ctx) await H.closeApp(ctx);
    fs.rmSync(FX, { recursive: true, force: true });
    fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  }

  console.log('\n========================================');
  console.log(`E2E SUITE: ${R.suite}`);
  console.log(`Passed: ${Object.values(R.items).filter((v) => v.startsWith('PASS')).length}/${Object.keys(R.items).length}`);
  console.log(`Failed: ${R.errors.length}`);
  console.log('========================================\n');

  if (R.errors.length > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
