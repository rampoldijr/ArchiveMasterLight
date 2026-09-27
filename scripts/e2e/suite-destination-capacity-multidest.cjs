// Destination Capacity & Continuous Multi-Destination Build E2E Suite
const fs = require('fs');
const path = require('path');
const os = require('os');
const H = require('./helpers.cjs');
const { SOURCE } = require('./config.cjs');

const E2E_DIR = path.join(os.tmpdir(), 'archivemaster-e2e');
const FX = path.join(E2E_DIR, 'multidest-fixtures');
const RUN = Date.now().toString(36);
const SRC = path.join(FX, `src-${RUN}`);
const DEST1 = path.join(FX, `dest1-${RUN}`);
const DEST2 = path.join(FX, `dest2-${RUN}`);
const DEST3 = path.join(FX, `dest3-${RUN}`);
const SETTINGS = path.join(E2E_DIR, 'multidest-settings.json');
const SCANHIST = path.join(E2E_DIR, 'multidest-scan-history.json');
const JOBSTATE = path.join(E2E_DIR, 'multidest-job-state.json');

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
  const R = { suite: 'destination-capacity-multidest', items: {}, errors: [] };
  const pass = (n, d) => { R.items[n] = 'PASS' + (d ? ` (${d})` : ''); console.log(`[PASS] ${n}`, d || ''); };
  const fail = (n, e) => { R.items[n] = `FAIL: ${e}`; R.errors.push(`${n}: ${e}`); console.error(`[FAIL] ${n} :: ${e}`); };
  const result = (n, ok, d) => (ok ? pass(n, d) : fail(n, d));

  fs.rmSync(FX, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true }); fs.rmSync(SCANHIST, { force: true }); fs.rmSync(JOBSTATE, { force: true });
  fs.mkdirSync(SRC, { recursive: true });
  fs.mkdirSync(DEST1, { recursive: true });
  fs.mkdirSync(DEST2, { recursive: true });
  fs.mkdirSync(DEST3, { recursive: true });

  // Create 6 test files of 200 KB each = 1,200 KB
  for (let i = 1; i <= 6; i++) {
    const fPath = path.join(SRC, `test_file_${i}.bin`);
    fs.writeFileSync(fPath, Buffer.alloc(200 * 1024, 0x30 + i));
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
    result('E2E-MultiDest-001: StartScan', !!scanRes?.scanId, `scanId=${scanRes?.scanId}`);

    // Wait for scan to finish
    let scanDone = false;
    for (let i = 0; i < 30; i++) {
      await H.sleep(200);
      const page = await win.evaluate(async (scanId) => {
        return await window.archiveMaster.loadScanPage(scanId, 0, 10);
      }, scanRes.scanId).catch(() => null);
      if (page && page.total === 6) {
        scanDone = true;
        break;
      }
    }
    result('E2E-MultiDest-002: ScanCompletion', scanDone, '6 files indexed');

    // 2. Build Plan with 3 small destinations (usable 500 KB each, discs 400 KB each)
    const destinationsInput = [
      { id: 'dest_1', destinationId: 'dest_1', path: DEST1, order: 0, usableCapacity: 500 * 1024, usableBytes: 500 * 1024 },
      { id: 'dest_2', destinationId: 'dest_2', path: DEST2, order: 1, usableCapacity: 500 * 1024, usableBytes: 500 * 1024 },
      { id: 'dest_3', destinationId: 'dest_3', path: DEST3, order: 2, usableCapacity: 500 * 1024, usableBytes: 500 * 1024 },
    ];

    const planResult = await win.evaluate(async ({ sId, src, dests }) => {
      return await window.archiveMaster.buildPlan({
        scanId: sId,
        profileKey: 'custom',
        profileSizeGb: 400 / (1024 * 1024),
        sourceFolders: [src],
        destinations: dests,
        options: {
          customSize: 400 * 1024,
          customSizeUnit: 'B',
          safetyMargin: 0,
          destinations: dests,
        },
      });
    }, { sId: scanRes.scanId, src: SRC, dests: destinationsInput });

    result('E2E-MultiDest-003: PlanDistributionFeasible', planResult.distributionFeasible === true, `feasible=${planResult.distributionFeasible}`);
    result('E2E-MultiDest-004: AggregateStatusSufficient', planResult.conditions?.aggregateStatus === 'AGGREGATE_CAPACITY_SUFFICIENT', `aggregateStatus=${planResult.conditions?.aggregateStatus}`);
    result('E2E-MultiDest-005: MultiDestAllocationsPresent', Array.isArray(planResult.destinations) && planResult.destinations.length === 3, `destCount=${planResult.destinations?.length}`);

    // Check that discs are distributed across multiple destination paths
    const discDestPaths = new Set(planResult.discs.map((d) => d.destinationPath));
    result('E2E-MultiDest-006: DiscsDistributedAcrossDestinations', discDestPaths.size > 1, `uniqueDestRoots=${discDestPaths.size}`);

    // 3. Pre-build validation
    const validationResult = await win.evaluate(async ({ plan, src, dests }) => {
      return await window.archiveMaster.validatePreBuild({
        plan,
        sourceFolders: [src],
        destinations: dests,
        projectId: 'proj_e2e_multidest',
        safetyMarginPercent: 0,
      });
    }, { plan: planResult, src: SRC, dests: destinationsInput });

    result('E2E-MultiDest-007: PreBuildValidationCanProceed', validationResult.canProceed === true && validationResult.summary?.blockingCount === 0, `blockingCount=${validationResult.summary?.blockingCount}`);

    // 4. Start build and verify physical execution across destinations
    const buildResult = await win.evaluate(async ({ planId, outPath, src, dests }) => {
      return await window.archiveMaster.startBuild(planId, {
        outputPath: outPath,
        sourceFolders: [src],
        destinations: dests,
        parallelCopies: 2,
        projectId: 'proj_e2e_multidest',
        projectName: 'MultiDestE2EProject',
      });
    }, { planId: planResult.planId, outPath: DEST1, src: SRC, dests: destinationsInput });

    result('E2E-MultiDest-008: StartBuildInitiated', !!buildResult.buildId, `buildId=${buildResult.buildId}`);

    // Wait for build completion by checking files and state
    let buildCompleted = false;
    const stateFile = path.join(DEST1, '.archive-state.json');
    for (let i = 0; i < 40; i++) {
      await H.sleep(300);
      const totalWritten = countFiles(DEST1) + countFiles(DEST2) + countFiles(DEST3);
      if (fs.existsSync(stateFile)) {
        try {
          const st = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
          if (st.copied && st.copied.length >= 6) {
            buildCompleted = true;
            break;
          }
        } catch {}
      }
      if (totalWritten >= 6) {
        buildCompleted = true;
        break;
      }
    }
    result('E2E-MultiDest-009: BuildExecutionCompleted', buildCompleted, 'Discs written across destinations');

    // 5. Verify physical distribution on filesystem
    const dest1Files = countFiles(DEST1);
    const dest2Files = countFiles(DEST2);
    result('E2E-MultiDest-010: PhysicalDest1FilesWritten', dest1Files > 0, `dest1Files=${dest1Files}`);
    result('E2E-MultiDest-011: PhysicalDest2FilesWritten', dest2Files > 0, `dest2Files=${dest2Files}`);

    // 6. Dataset integrity invariant
    const geralAfter = countFiles(SOURCE);
    result('E2E-MultiDest-012: ReferenceDatasetPristine', geralBefore === geralAfter, `files=${geralAfter}`);

  } catch (err) {
    fail('E2E-MultiDest-UNHANDLED', err.message);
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
